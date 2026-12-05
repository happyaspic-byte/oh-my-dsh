import assert from 'node:assert/strict';
import test from 'node:test';
import {claim, createGraph, status} from '../lib/graph.js';
import {withRecoveryStatus} from '../lib/recovery.js';

const parent = {id: 'parent', session: {header: {id: 'parent'}}};
const catalogRow = {mode: 'continuable', name: 'omd-worker-name', id: 'child'};
const attempt = {attempt: 1, callId: 'call', parentSessionId: parent.id, childSessionId: 'child', runId: 'epoch-1', name: catalogRow.name};

function graphFor(native) {
  const node = {id:'read', task:'read a file', kind:'read', category:'research'};
  const graph = claim(createGraph({goal:'read files', nodes:[node, {...node, id:'next'}]}, {maxParallel:1})).graph;
  graph.nodes[0].native = native;
  return graph;
}

function observe(graph, entries, residentChild) {
  const ctx = {
    agents: {get: () => residentChild},
    sessionProjections: {
      snapshot: (session, keys) => {
        assert.equal(session, parent.session);
        assert.deepEqual(keys, ['subagentCatalog']);
        return {values: {subagentCatalog: entries}};
      },
    },
  };
  return withRecoveryStatus(status(graph), graph, parent, ctx);
}

test('a persisted catalog row and same resident session after restart cannot prove the recorded run finished', () => {
  const graph = graphFor(attempt);
  const before = structuredClone(graph);
  // An idle resident of a newer epoch can still have a completed turn.
  const result = observe(graph, [catalogRow], {id: 'child', status: 'idle', stopReason: 'completed'});
  assert.equal(result.status, 'needs-reconciliation');
  assert.equal(result.nodes[0].state, 'running');
  assert.deepEqual(result.nodes[0].reconciliation, {
    state: 'needs-reconciliation', reason: 'exact-run-unconfirmed', residentChild: true, catalog: 'child-session-matches',
  });
  assert.deepEqual(graph, before);
  assert.deepEqual(claim(graph).claimed, []);
});

test('a lost dispatch before binding can be found by its name without attaching that child', () => {
  const graph = graphFor({attempt: 1, callId: 'call', name: catalogRow.name});
  const result = observe(graph, [catalogRow]);
  assert.equal(result.nodes[0].reconciliation.reason, 'dispatch-start-unconfirmed');
  assert.equal(result.nodes[0].reconciliation.catalog, 'dispatch-name-matches');
  assert.equal(result.nodes[0].native.runId, undefined);
});

test('unavailable, absent, or conflicting catalog records cannot free a reservation', () => {
  const graph = graphFor(attempt);
  for (const [rows, expected] of [[undefined, 'unavailable'], [[], 'not-listed'], [[{...catalogRow, id:'other'}], 'identity-mismatch']]) {
    assert.equal(observe(graph, rows).nodes[0].reconciliation.catalog, expected);
    assert.deepEqual(claim(graph).claimed, []);
  }
});

test('legacy reports and unused reservations remain readable without the host catalog', () => {
  for (const native of [undefined, {attempt: 1, name:'reserved'}]) {
    const graph = graphFor(native);
    const summary = status(graph);
    assert.equal(withRecoveryStatus(summary, graph, parent, {}), summary);
    graph.nodes[0].state = 'reported';
    assert.equal(observe(graph).nodes[0].state, 'reported');
  }
  const empty = status(null);
  assert.equal(withRecoveryStatus(empty, null, parent, {}), empty);
});
