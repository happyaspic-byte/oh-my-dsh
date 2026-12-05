import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {claim, createGraph, retry} from '../lib/graph.js';
import {installLifecycle, lookupNativeAttempt, reserveNativeNames} from '../lib/lifecycle.js';
import {readGraph, writeGraph} from '../lib/store.js';

function setup(t, nodes, config) {
  const dir = mkdtempSync(join(tmpdir(), 'omd-native-'));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    rmSync(dir, {recursive: true, force: true});
  });
  const hooks = {}, children = new Map(), parent = {id: 'parent', route: {provider: 'local', model: 'qwen'}};
  const ctx = {
    on: (event, listener) => { hooks[event] = listener; },
    agents: {get: id => children.get(id)},
    subagents: {namesOf: child => ({self: child.name})},
  };
  installLifecycle(ctx, agent => agent.route);
  writeGraph(parent.id, createGraph({goal: 'native', nodes}, config));
  function assignments() {
    const result = reserveNativeNames(claim(readGraph(parent.id), {count: 8}, parent.route));
    writeGraph(parent.id, result.graph);
    return result.claimed;
  }
  function invocation(assignment, args = {}) {
    return {name: assignment.tool, callId: 'call-' + assignment.dispatchName, token: Symbol(), agent: parent,
      arguments: {name: assignment.dispatchName, ...args}};
  }
  function start(assignment, childId, runId) {
    const child = {id: childId, name: assignment.dispatchName, session: {header: {
      id: childId, origin: 'subagent', parentSession: parent.id,
      agentPreset: assignment.kind === 'read' ? 'omd-research' : 'omd-worker',
    }}};
    children.set(child.id, child);
    const event = {local: true, provider: 'spawn', parentSessionId: parent.id, id: child.id, runId};
    hooks['subagent/start'](event);
    return event;
  }
  function end(event, reason, text) {
    hooks['subagent/end']({...event, stopReason: reason, lastAssistantMessage: [{type: 'text', text}]});
  }
  return {parent, children, hooks, assignments, invocation, start, end,
    node: id => readGraph(parent.id).nodes.find(node => node.id === id)};
}

const read = id => ({id, task: 'Inspect ' + id, kind: 'read', category: 'explore'});

test('interleaved native starts bind exact host identities and reversed ends apply once', async t => {
  const h = setup(t, [read('a'), read('b')]);
  const [a, b] = h.assignments(), [ca, cb] = [h.invocation(a), h.invocation(b)];
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let ea, eb;
  const first = h.hooks['tools/execute'](ca, async () => {
    entered.resolve();
    await resume.promise;
    ea = h.start(a, 'child-a', 'run-a');
    h.hooks['subagent/start'](ea);
  });
  await entered.promise;
  await h.hooks['tools/execute'](cb, async () => { eb = h.start(b, 'child-b', 'run-b'); });
  resume.resolve();
  await first;
  assert.equal(lookupNativeAttempt(h.children.get('child-a')).node.id, 'a');
  assert.equal(lookupNativeAttempt({...h.children.get('child-a')}), undefined);
  h.hooks['tools/result'](ca, {isError: true, error: {message: 'dropped native receipt'}});
  assert.equal(h.node('a').state, 'running');
  h.end({...ea, runId: 'run-b'}, 'completed', 'wrong');
  h.end({...ea, parentSessionId: 'other'}, 'completed', 'wrong');
  assert.equal(h.node('a').state, 'running');
  h.end(eb, 'completed', 'answer b');
  h.end(ea, 'completed', 'answer a');
  h.end(ea, 'error', 'duplicate');
  assert.equal(h.node('b').evidence, 'answer b');
  assert.equal(h.node('a').evidence, 'answer a');
  assert.equal(h.node('a').history.filter(row => row.event === 'native-start').length, 1);
  assert.equal(h.node('a').history.filter(row => row.event === 'native-end').length, 1);
});

test('retry gets a fresh dispatch name and stale events cannot finish the new attempt', async t => {
  const h = setup(t, [read('a')]);
  const [a] = h.assignments();
  let old;
  await h.hooks['tools/execute'](h.invocation(a), async () => { old = h.start(a, 'one', 'run-1'); });
  h.end(old, 'error', 'failure');
  assert.equal(h.node('a').failure, 'task');
  writeGraph(h.parent.id, retry(readGraph(h.parent.id), {id: 'a'}));
  const [next] = h.assignments();
  assert.notEqual(a.dispatchName, next.dispatchName);
  const call = h.invocation(next);
  let current;
  await h.hooks['tools/execute'](call, async () => { current = h.start(next, 'two', 'run-2'); });
  h.end(old, 'completed', 'stale');
  assert.equal(h.node('a').state, 'running');
  assert.equal(h.node('a').native.runId, 'run-2');
  h.end(current, 'aborted', 'interrupted');
  assert.equal(h.node('a').failure, 'cancelled');
});

test('rejects wrong route or tool and reserves only one admitted dispatch', async t => {
  const h = setup(t, [read('a')]);
  const [a] = h.assignments();
  function unexpected() { assert.fail('unexpected dispatch'); }
  assert.throws(() => h.hooks['tools/execute'](h.invocation(a, {model: 'override'}), unexpected), /route/);
  assert.throws(() => h.hooks['tools/execute']({...h.invocation(a), name: 'omd_worker'}, unexpected), /omd_research/);
  assert.throws(() => h.hooks['tools/execute'](h.invocation(a, {name: 'wrong'}), unexpected), /dispatchName/);
  h.start(a, 'unadmitted', 'unadmitted-run');
  assert.equal(h.node(a.id).native.runId, undefined);
  const exec = h.invocation(a);
  await h.hooks['tools/execute'](exec, async () => {});
  const duplicate = h.invocation(a);
  assert.throws(() => h.hooks['tools/execute'](duplicate, unexpected), /already dispatched/);
  const failure = {isError: true, error: {message: 'provider unavailable'}};
  h.hooks['tools/result'](duplicate, failure);
  assert.equal(h.node(a.id).state, 'running');
  h.hooks['tools/result'](exec, failure);
  assert.equal(h.node(a.id).state, 'failed');
  assert.equal(h.node(a.id).evidence, 'provider unavailable');
  assert.equal(h.node(a.id).failure, 'task');
});

test('blocks unclaimed calls in a tracked graph and preserves standalone delegation', async t => {
  const h = setup(t, [read('a')]);
  const graph = readGraph(h.parent.id);
  graph.nativeTracking = true;
  writeGraph(h.parent.id, graph);
  const exec = {agent: h.parent, name: 'omd_research', arguments: {}};
  assert.throws(() => h.hooks['tools/execute'](exec, () => assert.fail('unclaimed')), /dispatchName/);
  assert.equal(await h.hooks['tools/execute']({...exec, agent: {id: 'other'}}, () => 'ordinary'), 'ordinary');
});

test('only typed native model failures advance to fallback on retry', async t => {
  const h = setup(t, [read('a'), read('b')], {routes: {explore: [
    {provider: 'local', model: 'qwen'}, {provider: 'remote', model: 'flash'},
  ]}});
  for (const a of h.assignments()) {
    const exec = h.invocation(a, {provider: 'local', model: 'qwen'});
    await h.hooks['tools/execute'](exec, async () => {});
    const info = a.id === 'a' ? {name: 'PolicyError', code: 'DENIED'} : {name: 'LlmError', code: 'UNKNOWN_MODEL'};
    h.hooks['tools/result'](exec, {isError: true, error: {info, message: 'dispatch failed'}});
    writeGraph(h.parent.id, retry(readGraph(h.parent.id), {id: a.id}));
  }
  assert.equal(h.node('a').routeIndex, 0);
  assert.equal(h.node('b').routeIndex, 1);
});
