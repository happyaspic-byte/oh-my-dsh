import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {acceptPlanningRequest} from '../lib/dag-request.js';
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
  const plan = {active:false};
  const ctx = {
    on: (event, listener) => { hooks[event] = listener; },
    sessionProjections: {snapshot: () => ({values:{plan}})},
    agents: {get: id => children.get(id)},
    subagents: {
      namesOf: child => ({self: child.name}),
      resolveName: async (_parent, name) => [...children.values()].find(child => child.name === name)?.id ?? name,
    },
  };
  installLifecycle(ctx, agent => agent.route);
  if (nodes) writeGraph(parent.id, createGraph({goal: 'native', nodes}, config));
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
    const events = [];
    const child = {id: childId, name: assignment.dispatchName, session: {events, seq: 0, snapshotEvents: offset => events.slice(offset), header: {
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
  return {parent, children, hooks, assignments, invocation, start, end, plan,
    node: id => readGraph(parent.id).nodes.find(node => node.id === id)};
}

const read = id => ({id, task: 'Inspect ' + id, kind: 'read', category: 'explore'});

function planningTurn(t, nodes) {
  const {hooks, parent, plan} = setup(t, nodes);
  const events = [];
  parent.session = {
    get seq() { return events.length; },
    eventAt: offset => events[offset],
  };
  const append = (type, data) => events.push({seq: events.length, type, data});
  const message = (id, text) => ({id, role: 'user', source: {kind: 'user'}, content: [{type: 'text', text}]});
  const request = message('slash-message', '/dag-ulw Review the README');
  function queue() {
    assert.ok(acceptPlanningRequest(parent, request.id, 'Review the README'));
    append('agent/inbox/spliced', {target: 'next-turn', start: 0, inserted: [request]});
  }
  function admit(turn) {
    append('turn/start', {turn});
    append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: []});
    append('step/start', {turn, step: 1});
    append('user/message', request);
  }
  const execute = (name, args = {}) => hooks['tools/execute']({agent: parent, name, arguments: args}, () => 'admitted');
  return {plan, append, message, queue, admit, execute};
}

test('only the admitted slash turn requires init, and a later human steer can use ordinary tools', t => {
  const h = planningTurn(t);
  h.append('turn/start', {turn: 1});
  h.append('step/start', {turn: 1, step: 1});
  h.append('user/message', h.message('earlier', 'Read the README'));
  h.queue();
  assert.equal(h.execute('read'), 'admitted');
  h.append('step/end', {turn: 1, step: 1});
  h.append('turn/end', {turn: 1, reason: {kind: 'completed'}});
  h.admit(2);
  for (const action of ['status', 'route', 'init']) assert.equal(h.execute('omd_graph', {action}), 'admitted');
  for (const tool of ['ask_user_question', 'list_subagent_models']) assert.equal(h.execute(tool), 'admitted');
  for (const name of ['read', 'omd_worker', 'omd_research']) assert.throws(() => h.execute(name), /waiting for a plan/);
  assert.throws(() => h.execute('omd_graph', {action: 'claim'}), /waiting for a plan/);
  h.append('step/end', {turn: 2, step: 1});
  h.append('step/start', {turn: 2, step: 2});
  h.append('user/message', {...h.message('notice', 'Background progress'), source: {kind: 'runtime-context'}});
  assert.throws(() => h.execute('read'), /waiting for a plan/);
  h.append('step/end', {turn: 2, step: 2});
  h.append('step/start', {turn: 2, step: 3});
  h.append('user/message', h.message('steer', 'Stop the review and read the license'));
  assert.equal(h.execute('read'), 'admitted');
});

test('host Plan mode can inspect and request approval before the slash gate resumes on the approved step', t => {
  const h = planningTurn(t);
  h.queue();
  h.plan.active = true;
  h.admit(1);
  assert.equal(h.execute('read'), 'admitted');
  assert.equal(h.execute('exit_plan_mode'), 'admitted');
  assert.throws(() => h.execute('omd_worker'), /plan mode is active/);
  h.append('step/end', {turn: 1, step: 1});
  h.plan.active = false;
  h.append('step/start', {turn: 1, step: 2});
  assert.throws(() => h.execute('read'), /waiting for a plan/);
  assert.equal(h.execute('omd_graph', {action: 'init'}), 'admitted');
});

test('an unfinished graph can still be claimed or cancelled from a new slash turn', t => {
  const h = planningTurn(t, [read('previous')]);
  h.queue();
  h.admit(1);
  assert.equal(h.execute('omd_graph', {action: 'claim'}), 'admitted');
  assert.equal(h.execute('omd_graph', {action: 'cancel'}), 'admitted');
});

test('plan mode blocks graph dispatch and direct workers but keeps native settlements and standalone research', async t => {
  const h = setup(t, [read('a'), read('b')]);
  const [a, b] = h.assignments();
  let started;
  await h.hooks['tools/execute'](h.invocation(a), () => { started = h.start(a, 'child', 'run'); });
  h.plan.active = true;
  const blocked = () => assert.fail('plan mode dispatched a new lane');
  assert.throws(() => h.hooks['tools/execute'](h.invocation(b), blocked), /plan mode is active/);
  assert.equal(h.node('b').native.callId, undefined);
  const direct = {...h.invocation(b), agent:{id:'new-session'}, arguments:{name:'standalone'}};
  assert.throws(() => h.hooks['tools/execute']({...direct,name:'omd_worker'}, blocked), /plan mode is active/);
  assert.equal(h.hooks['tools/execute'](direct, () => 'read-only'), 'read-only');
  h.end(started,'completed','observed result');
  assert.equal(h.node('a').evidence, 'observed result');
  h.plan.active = false;
  await h.hooks['tools/execute'](h.invocation(b), () => {});
  assert.ok(h.node('b').native.callId);
});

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

test('normal child stop cannot pass a verification node without matching native tool evidence', async t => {
  const h = setup(t, [{id: 'gate', task: 'verify', kind: 'verify', category: 'test'}]);
  const graph = readGraph(h.parent.id);
  graph.nodes[0].verify = {command: 'npm test', cwd: '.'};
  writeGraph(h.parent.id, graph);
  const [a] = h.assignments();
  let event;
  await h.hooks['tools/execute'](h.invocation(a), async () => { event = h.start(a, 'worker', 'run'); });
  h.end(event, 'completed', 'everything passed');
  assert.equal(h.node(a.id).native.stopReason, 'completed');
  assert.equal(h.node(a.id).failure, 'verification');
  assert.equal(h.node(a.id).evidence, 'everything passed');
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

test('messages can steer the current attempt but cannot reopen a settled child while the next lane runs', async t => {
  const h = setup(t, [read('a'), read('b')], {maxParallel: 1});
  const graph = readGraph(h.parent.id);
  graph.nativeTracking = true;
  writeGraph(h.parent.id, graph);
  const send = (agent, target) => ({agent, name: 'send_message', arguments: {agent: target}, signal: new AbortController().signal});
  const [a] = h.assignments();
  let first;
  await h.hooks['tools/execute'](h.invocation(a), () => { first = h.start(a, 'child-a', 'run-a'); });
  const live = send(h.parent, a.dispatchName);
  assert.equal(await h.hooks['tools/execute'](live, () => 'delivered'), 'delivered');

  const racing = send(h.parent, 'child-a');
  const original = racing.signal;
  await assert.rejects(h.hooks['tools/execute'](racing, async () => {
    h.end(first, 'completed', 'evidence');
    racing.signal.throwIfAborted();
  }), {name: 'AbortError'});
  assert.equal(racing.signal, original);
  assert.equal(original.aborted, false);

  const [b] = h.assignments();
  await h.hooks['tools/execute'](h.invocation(b), () => { h.start(b, 'child-b', 'run-b'); });
  for (const target of [a.dispatchName, 'child-a', 'untracked-child']) {
    await assert.rejects(h.hooks['tools/execute'](send(h.parent, target), () => assert.fail('cold start')), /live child/);
  }
  assert.equal(await h.hooks['tools/execute'](send({id: 'standalone'}, 'other'), () => 'ordinary'), 'ordinary');
  assert.equal(h.node('a').evidence, 'evidence');
  assert.equal(h.node('b').state, 'running');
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

test('a terminal typed provider error after child startup can select a fallback', async t => {
  const h = setup(t, [read('a'), read('b')], {routes: {explore: [
    {provider: 'local', model: 'qwen'}, {provider: 'remote', model: 'flash'},
  ]}});
  for (const a of h.assignments()) {
    const exec = h.invocation(a, {provider: 'local', model: 'qwen'});
    let event;
    await h.hooks['tools/execute'](exec, async () => { event = h.start(a, a.id, 'run-' + a.id); });
    const {events} = h.children.get(a.id).session;
    events.push({type: 'turn/end', data: {reason: {kind: 'error', error: {code: 'RATE_LIMIT'}}}});
    if (a.id === 'b') events.push({type: 'turn/end', data: {reason: {kind: 'completed'}}});
    h.end(event, 'error', 'failed');
    writeGraph(h.parent.id, retry(readGraph(h.parent.id), {id: a.id}));
  }
  assert.equal(h.node('a').routeIndex, 1);
  assert.equal(h.node('b').routeIndex, 0);
});

test('a parent model switch that saturates the new provider returns the unlaunched claim to the queue', async t => {
  const h = setup(t, [read('a'), {...read('b'), category: 'quick'}], {
    maxAttempts: 1, providerLimits: {remote: 1}, routes: {quick: [{provider: 'remote', model: 'flash'}]},
  });
  const [inherited, explicit] = h.assignments();
  h.parent.route = {provider: 'remote', model: 'flash'};
  const first = h.invocation(inherited);
  assert.throws(() => h.hooks['tools/execute'](first, () => assert.fail('saturated route')), {code: 'OMD_DEFERRED'});
  h.hooks['tools/result'](first, {isError: true, error: {message: 'provider limit'}});
  const deferred = h.node('a');
  assert.equal(deferred.state, 'planned');
  assert.equal(deferred.attempts, 0);
  assert.equal(deferred.native, undefined);
  assert.equal(deferred.effectiveRoute, undefined);
  const event = deferred.history.at(-1);
  assert.equal(event.event, 'dispatch-deferred');
  assert.equal(event.name, inherited.dispatchName);
  assert.equal(event.attempt, 1);
  assert.match(event.reason, /limit/i);
  assert.equal(h.node('b').state, 'running');
  assert.deepEqual(h.assignments(), []);
  let child;
  await h.hooks['tools/execute'](h.invocation(explicit, h.parent.route), async () => {
    child = h.start(explicit, 'b-child', 'b-run');
  });
  h.end(child, 'completed', 'b done');
  const [next] = h.assignments();
  assert.equal(next.id, 'a');
  assert.equal(next.attempt, 1);
  assert.notEqual(next.dispatchName, inherited.dispatchName);
  assert.throws(() => h.hooks['tools/execute'](first, () => assert.fail('stale dispatch')), /dispatchName/);
  await h.hooks['tools/execute'](h.invocation(next), async () => h.start(next, 'a-child', 'a-run'));
  assert.equal(h.node('a').native.runId, 'a-run');
});
