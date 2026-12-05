import assert from 'node:assert/strict';
import test from 'node:test';
import { claim, createGraph, refreshReservation, report, retry } from '../lib/graph.js';
import { validateConfig } from '../lib/config.js';

const qwen = { provider: 'gateway', model: 'Qwen4' };
const flash = { provider: 'gateway', model: 'DeepSeek-4.1-Flash' };
const routes = { deep: [qwen], quick: [flash] };
const plan = (...categories) => ({
  goal: 'Read project files',
  nodes: categories.map((category, i) => ({ id: 'n' + i, kind: 'read', category, task: 'Read one file' })),
});
const ids = result => result.claimed.map(row => row.id);

test('inherited and explicit lanes share capacity in either order', () => {
  for (const categories of [['explore', 'deep'], ['deep', 'explore']]) {
    const graph = createGraph(plan(...categories), {providerLimits: {gateway: 1}, routes});
    const result = claim(graph, {count: 2}, qwen);
    assert.deepEqual(ids(result), ['n0']);
    assert.deepEqual(result.claimed[0].effectiveRoute, qwen);
    assert.deepEqual(ids(claim(result.graph, {}, qwen)), []);
  }
});

test('model limits separate two models behind one provider and still obey its total', () => {
  const graph = createGraph(plan('explore', 'deep', 'quick', 'quick'), {
    maxParallel: 4, providerLimits: {gateway: 2}, modelLimits: {gateway: {Qwen4: 1}}, routes,
  });
  const result = claim(graph, {count: 4}, qwen);
  assert.deepEqual(ids(result), ['n0', 'n2']);
  assert.deepEqual(result.claimed[0].route, {inherit: true});
  assert.deepEqual(result.graph.nodes[0].history[0].effectiveRoute, qwen);
  const failed = report(result.graph, {id: 'n0', outcome: 'failed', settled: true, failureKind: 'task', evidence: 'failed to dispatch'});
  const rescheduled = claim(retry(failed, {id: 'n0'}), {count: 4}, flash);
  assert.deepEqual(ids(rescheduled), ['n0']);
  assert.deepEqual(rescheduled.claimed[0].effectiveRoute, flash);
  assert.deepEqual(rescheduled.graph.nodes[0].history[0].effectiveRoute, qwen);
});

test('unresolved inheritance blocks only applicable route limits and ignores payload-supplied routes', () => {
  const graph = createGraph(plan('explore', 'deep'), {modelLimits: {gateway: {Qwen4: 1}}, routes});
  for (const parent of [undefined, {provider: 'gateway'}]) {
    const r = claim(graph, {count: 2, parentRoute: flash}, parent);
    assert.deepEqual(ids(r), ['n1']);
    assert.equal(r.blockedForRoute[0].id, 'n0');
    assert.match(r.blockedForRoute[0].reason, /inherit/i);
  }
  assert.deepEqual(ids(claim(graph, {}, {provider: 'other'})), ['n0']);
  const legacy = createGraph(plan('explore', 'research'), {providerLimits: {'@inherit': 1}});
  assert.deepEqual(ids(claim(legacy, {count: 2})), ['n0']);
});

test('an older running inherited lane with no snapshot counts against explicit capacity', () => {
  const graph = createGraph(plan('explore', 'deep'), {providerLimits: {gateway: 1}, routes});
  delete graph.config.modelLimits;
  graph.nodes[0].state = 'running';
  graph.nodes[0].attempts = 1;
  assert.deepEqual(ids(claim(graph, {}, {provider: 'other', model: 'other'})), []);
});

test('recheck a reservation before launch when the parent model changes', () => {
  const graph = createGraph(plan('deep', 'research', 'quick'), {maxParallel: 3, modelLimits: {gateway: {Qwen4: 1, [flash.model]: 1}}, routes});
  const result = claim(graph, {count: 2}, flash);
  assert.deepEqual(ids(result), ['n0', 'n1']);
  assert.throws(() => refreshReservation(result.graph, 'n1', qwen), /limit/);
  const moved = refreshReservation(result.graph, 'n1', {provider: 'other', model: 'other'});
  assert.deepEqual(moved.nodes[1].effectiveRoute, {provider: 'other', model: 'other'});
  assert.deepEqual(ids(claim(moved)), ['n2']);
  assert.deepEqual(result.graph.nodes[1].effectiveRoute, flash);
});

test('model limits validate provider and model keys and bounded integers', () => {
  for (const modelLimits of [{' ': {m: 1}}, {p: {' ': 1}}, {p: {m: 0}}, {p: {m: 9}}, {p: 1}])
    assert.throws(() => validateConfig({modelLimits}));
  const limits = JSON.parse('{"constructor":{"__proto__":1},"proxy":{"org/model:v1":3}}');
  assert.deepEqual(validateConfig({modelLimits: limits}).modelLimits, limits);
});

test('a prototype-named provider and model obey the same limits as any configured identifiers', () => {
  const route = {provider: 'constructor', model: '__proto__'};
  const graph = createGraph(plan('research', 'deep', 'quick'), {
    maxParallel: 3, modelLimits: JSON.parse('{"constructor":{"__proto__":1}}'),
    routes: {deep: [route], quick: [{provider: 'constructor', model: 'toString'}]},
  });
  assert.deepEqual(ids(claim(graph, {count: 3}, route)), ['n0', 'n2']);
});

test('the legacy @inherit limit still covers the literal provider with that name', () => {
  const graph = createGraph(plan('research', 'deep'), {
    providerLimits: {'@inherit': 1}, routes: {deep: [{provider: '@inherit', model: 'm'}]},
  });
  assert.deepEqual(ids(claim(graph, {count: 2}, qwen)), ['n0']);
});

test('a different parent selection on the next claim cannot move an already running reservation', () => {
  const graph = createGraph(plan('research', 'deep', 'research'), {
    maxParallel: 3, modelLimits: {gateway: {Qwen4: 1, [flash.model]: 1}}, routes,
  });
  const first = claim(graph, {}, qwen);
  assert.deepEqual(ids(claim(first.graph, {count: 2}, flash)), ['n2']);
});
