import {isCurrentNativeDispatch, isCurrentNativeRun} from './lifecycle.js';

// The parent-owned catalog survives a restart, but it records child sessions, not
// activation run IDs. A resumed child can have the same session ID and a new run.
function catalogEvidence(entries, native) {
  if (!Array.isArray(entries)) return 'unavailable';
  const matches = entries.filter(row => row.id === native.childSessionId || row.name === native.name);
  if (!matches.length) return 'not-listed';
  if (matches.length === 1 && matches[0].mode === 'continuable' && matches[0].name === native.name &&
      (!native.childSessionId || matches[0].id === native.childSessionId)) {
    return native.childSessionId ? 'child-session-matches' : 'dispatch-name-matches';
  }
  return 'identity-mismatch';
}

function readCatalog(ctx, parentAgent) {
  try {
    return ctx.sessionProjections.snapshot(parentAgent.session, ['subagentCatalog']).values.subagentCatalog;
  } catch {
    // A temporarily unavailable projection cannot prove execution or settlement.
    return undefined;
  }
}

export function withRecoveryStatus(summary, graph, parentAgent, ctx) {
  if (!graph) return summary;
  const unresolved = new Map();
  for (const node of graph.nodes) {
    const native = node.native;
    if (node.state !== 'running' || !native || (!native.callId && !native.runId)) continue;
    const child = native.childSessionId && ctx.agents.get(native.childSessionId);
    if (native.attempt === node.attempts) {
      if (native.runId && native.parentSessionId === parentAgent.id && isCurrentNativeRun(child, native.runId)) continue;
      if (!native.runId && isCurrentNativeDispatch(parentAgent, node)) continue;
    }
    unresolved.set(node.id, {
      state: 'needs-reconciliation',
      reason: native.runId ? 'exact-run-unconfirmed' : 'dispatch-start-unconfirmed',
      residentChild: Boolean(child),
    });
  }
  if (!unresolved.size) return summary;

  const catalog = readCatalog(ctx, parentAgent);
  return {
    ...summary, status: 'needs-reconciliation',
    nodes: summary.nodes.map(node => {
      const check = unresolved.get(node.id);
      if (!check) return node;
      return {...node, reconciliation: {...check, catalog: catalogEvidence(catalog, node.native)}};
    }),
  };
}
