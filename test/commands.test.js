import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply} from '../lib/commands.js';
import {createGraph} from '../lib/graph.js';
import {definitions} from '../lib/index.js';
import {graphPath, readGraph, writeGraph} from '../lib/store.js';

async function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'omd-commands-'));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    rmSync(home, {recursive:true, force:true});
  });
  const definitions = new Map();
  const messages = [];
  const events = [];
  const agent = {
    id:'parent', session:{get seq() {return events.length;}, eventAt:n => events[n]},
    followup(message) {
      events.push({type:'agent/inbox/spliced', data:{target:'next-turn',start:messages.length,inserted:[message]}});
      messages.push(message);
    },
  };
  await apply({
    loader: {
      config:{bareModuleBaseUrl:import.meta.url},
      internal:{async import(id) {
        assert.equal(id, '@deepseek-ai/dsh-llm');
        return {createUserMessage:message => ({...message, role:'user', id:randomUUID()})};
      }},
    },
    commands: {register:command => definitions.set(command.name, command)},
    agents: {get:() => undefined},
    sessionProjections: {snapshot:() => ({values:{subagentCatalog:[]}})},
  });
  const invoke = (name, rawInput = '', options = {}) => definitions.get(name).handler({
    agent, rawInput, attachments:[], signal:new AbortController().signal, ...options,
  });
  return {agent, messages, invoke, events};
}

test('/dag-ulw queues one unmodified user task with attachment blocks in the parent only', async t => {
  const {messages, invoke} = await setup(t);
  for (const preset of definitions()) {
    assert.equal(preset.plugins.some(row => row.id === 'omd-commands'), preset.id === 'oh-my-dsh');
  }
  const file = {type:'file', filename:'fixture.txt'};
  const rawInput = '  첫 줄\n  둘째 줄';
  assert.equal(invoke('dag-ulw', rawInput, {attachments:[file]}).kind, 'success');
  assert.deepEqual(messages, [{
    id:messages[0].id, role:'user',
    source:{kind:'user'}, content:[file, {type:'text',text:'/dag-ulw' + rawInput}],
  }]);
  assert.match(invoke('dag-ulw','  ',{attachments:[file]}).text, /\/dag-ulw <task>/);
  assert.throws(() => invoke('dag-ulw', rawInput, {signal:AbortSignal.abort()}), {name:'AbortError'});
  assert.equal(messages.length, 1);
  assert.equal(readGraph('parent'), null);
  assert.match(invoke('dag-status').text, /queued/);
  assert.equal(invoke('dag-ulw',' another job').kind, 'error');
  assert.equal(messages.length, 1);
});

test('/dag-status reports the session’s graph and recovery state without queuing a turn or changing it', async t => {
  const {agent, messages, invoke} = await setup(t);
  assert.match(invoke('dag-status').text, /No graph/);
  assert.equal(invoke('dag-status',' unexpected').kind, 'error');
  const graph = createGraph({goal:'inspect', nodes:[{id:'a',task:'inspect',kind:'read',category:'explore'}]});
  const node = graph.nodes[0];
  node.state = 'running';
  node.attempts = 1;
  node.native = {name:'a',attempt:1,callId:'call',runId:'lost-run',parentSessionId:agent.id,childSessionId:'child'};
  writeGraph(agent.id, graph);
  const path = graphPath(agent.id);
  const before = readFileSync(path);
  assert.equal(invoke('dag-ulw',' replacement task').kind, 'error');
  const result = invoke('dag-status');
  assert.equal(result.kind, 'success');
  assert.match(result.text, /needs-reconciliation.*0\/1 lanes reported.*OMD Graph/);
  assert.match(invoke('dag-status','',{agent:{id:'other'}}).text, /No graph/);
  assert.deepEqual(readFileSync(path), before);
  assert.equal(messages.length, 0);
});

test('a failure while submitting to the native inbox leaves the request visible and manually retryable', async t => {
  const {agent, invoke, messages} = await setup(t);
  const enqueue = agent.followup;
  agent.followup = () => { throw new Error('inbox unavailable'); };
  assert.throws(() => invoke('dag-ulw',' run lint'), /inbox unavailable/);
  assert.match(invoke('dag-status').text, /interrupted \(not-delivered\).*run lint/);
  assert.equal(messages.length, 0);
  agent.followup = enqueue;
  assert.equal(invoke('dag-ulw',' run lint').kind, 'success');
  assert.equal(messages.length, 1);
});
