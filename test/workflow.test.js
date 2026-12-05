import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {acceptPlanningRequest} from '../lib/dag-request.js';
import {readGraph} from '../lib/store.js';
import {apply} from '../lib/workflow.js';

test('mocked host tool registration and per-session graph lifecycle',async t=>{
  const home=mkdtempSync(join(tmpdir(),'omd-workflow-')); const previous=process.env.DSH_HOME;process.env.DSH_HOME=home;
  try{
    let tool, afterEnsure;
    const plan = {active:false, pending:false};
    await apply({
      sessionProjections: {
        snapshot(_session, keys) {
          assert.deepEqual(keys, ['plan']);
          return {values:{plan}};
        },
      },
      workingDirectory: {async ensure() { afterEnsure?.(); return home; }},
      loader: {
        config: {bareModuleBaseUrl:import.meta.url},
        internal: {
          async import(spec) {
            if (spec === '@deepseek-ai/dsh-subagent') return {parentAgentOptionsForDelegation:agent => agent.route};
            assert.equal(spec, '@deepseek-ai/dsh-tools');
            return {defineTool:definition => definition};
          },
        },
      },
      tools: {register(definition) { tool = definition; return () => {}; }},
      effect(fn) { return fn(); },
    });
    assert.equal(tool.name,'omd_graph');
    const call=async(action,payload={},session='parent')=>JSON.parse(await tool.execute({action,payload:JSON.stringify(payload)},{agent:{id:session,route:{provider:'gateway',model:'Qwen4'}},signal:new AbortController().signal}));
    const proposed = {goal:'mock test',nodes:[{id:'a',task:'inspect',kind:'read',category:'explore'}]};
    afterEnsure = () => { plan.active = true; };
    await assert.rejects(call('init', proposed), /plan mode is active/);
    afterEnsure = undefined;
    assert.equal((await call('status')).status,'no-plan');
    assert.deepEqual(await call('route',{category:'explore'}), [{inherit:true}]);
    // An exit awaiting the next accepted step still leaves this step in plan mode.
    plan.pending = true;
    for (const action of ['init','claim','attach','report','retry','cancel']) {
      await assert.rejects(call(action, action === 'init' ? proposed : {}), /plan mode is active/);
    }
    assert.equal((await call('status')).status,'no-plan');
    plan.active = false;
    plan.pending = false;
    await call('init', proposed);
    assert.equal((await call('status',{},'other')).status,'no-plan');
    const claimed=(await call('claim',{provider:'spoofed'})).claimed[0];
    assert.equal(claimed.tool,'omd_research');
    assert.deepEqual(claimed.effectiveRoute,{provider:'gateway',model:'Qwen4'});
    assert.ok(claimed.dispatchName);
    await assert.rejects(call('attach',{id:'a',child:'agent-1'}), /recorded by DSH/);
    await assert.rejects(call('report',{id:'a',outcome:'reported',evidence:'mock settlement',settled:true}), /recorded by DSH/);
    const done=await call('cancel',{id:'a'});
    assert.equal(done.nodes[0].state,'cancelled');
    assert.equal(done.verified,false);
    const verify={command:'node --test',cwd:'.'};
    await call('init',{goal:'run checks',nodes:[{id:'checks',task:'run tests',kind:'verify',category:'test',verify}]});
    assert.deepEqual((await call('claim')).claimed[0].verify,verify);
    assert.deepEqual(await call('route',{category:'quick'}),[{inherit:true}]);
    await assert.rejects(()=>tool.execute({action:'status'},{agent:{},signal:new AbortController().signal}),/native agent/);

    await t.test('only the slash turn creating a valid graph consumes the request', async () => {
      const events = [];
      const id = 'request-parent';
      const agent = {id, session:{id, get seq() { return events.length; }, eventAt:seq => events[seq]}};
      const exec = {agent, signal:new AbortController().signal};
      const run = async (action, payload = {}) => JSON.parse(await tool.execute({action, payload:JSON.stringify(payload)}, exec));
      const messageId = 'request-message';
      const message = {id:messageId, source:{kind:'user'}, content:[{type:'text', text:'/dag-ulw ' + proposed.goal}]};
      acceptPlanningRequest(agent, messageId, proposed.goal);
      events.push({type:'agent/inbox/spliced', data:{target:'next-turn', start:0, inserted:[message]}});
      assert.equal((await run('status')).request.state, 'queued');
      events.push({type:'turn/start', data:{turn:1}},
                  {type:'user/message', data:message});
      await assert.rejects(run('init', {goal:proposed.goal, nodes:[]}), /no nodes/);
      assert.equal((await run('status')).request.state, 'awaiting-plan');
      assert.equal((await run('init', proposed)).request, undefined);
      assert.equal(readGraph(id).planningRequestId, messageId);
      await assert.rejects(run('init', proposed), /unfinished/);
      await run('cancel', {id:'a'});
      events.push({type:'turn/end', data:{turn:1, reason:{kind:'completed'}}},
                  {type:'turn/start', data:{turn:2}},
                  {type:'user/message', data:{id:'ordinary', source:{kind:'user'}}});
      assert.equal((await run('init', {...proposed, goal:'New ordinary plan'})).request, undefined);
      assert.equal(readGraph(id).planningRequestId, undefined);
      assert.equal(readGraph(id).lastPlanningRequestId, messageId);
      await run('cancel', {id:'a'});
      events.push({type:'turn/end', data:{turn:2, reason:{kind:'completed'}}});

      const late = {id:'late-plan', source:{kind:'user'}, content:[{type:'text', text:'/dag-ulw Inspect another file'}]};
      acceptPlanningRequest(agent, late.id, 'Inspect another file');
      events.push({type:'turn/start', data:{turn:3}},
                  {type:'user/message', data:late});
      afterEnsure = () => events.push({type:'turn/end', data:{turn:3, reason:{kind:'completed'}}});
      await assert.rejects(run('init', proposed), /request changed/);
      assert.equal(readGraph(id).goal, 'New ordinary plan');
      assert.equal((await run('status')).request.state, 'finished-without-plan');
    });
  }finally{if(previous===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=previous;rmSync(home,{recursive:true,force:true});}
});
