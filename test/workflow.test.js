import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply} from '../lib/workflow.js';

test('mocked host tool registration and per-session graph lifecycle',async()=>{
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
  }finally{if(previous===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=previous;rmSync(home,{recursive:true,force:true});}
});
