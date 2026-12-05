import {createHash} from 'node:crypto';
import {sessionGraphStatus} from './session-graph-status.js';
import {readGraph} from './store.js';

function json(body, code = 200) {
  return Response.json(body, {status:code, headers:{'cache-control':'no-store'}});
}

function executionPhase(node) {
  if (node.state !== 'running') return undefined;
  if (node.reconciliation) return 'needs-reconciliation';
  if (!node.native) return node.child ? 'unconfirmed' : 'reserved';
  if (node.native.runId) return 'running';
  return node.native.callId ? 'dispatching' : 'reserved';
}

function verificationView({verified, reason, evidence}) {
  let result = null;
  if (evidence) {
    const {source, tool, command, exitCode, signal, aborted, timedOut, passed, reason, attempt} = evidence;
    result = {source, tool, command, exitCode, signal, aborted, timedOut, passed, reason, attempt};
    if (evidence.revision) result.revision = {head:evidence.revision.head, tree:evidence.revision.tree};
  }
  return {verified, reason, evidence:result};
}

function sessionView(ctx, sessionId, session, checkRevision) {
  const header = session.header;
  // An ordinary session fork owns its own ledger. A delegated child is never
  // an entry point into its parent's graph.
  if (header.id !== sessionId || header.origin === 'subagent') return undefined;
  const empty = {sessionId, graphVersion:null, status:'no-plan', nodes:[]};
  if (ctx.agentPresets.presetForSession(session) !== 'oh-my-dsh') return {...empty, available:false};
  const graph = readGraph(sessionId);

  // A cold read borrows the prepared session (and its catalog) without activating it.
  const parent = ctx.agents.get(sessionId) ?? {id:sessionId, session};
  const summary = sessionGraphStatus(graph, parent, ctx, {checkRevision});
  if (!graph) return {...empty, ...summary};
  const nodes = summary.nodes.map((node, index) => {
    const {id, category, kind, state, attempts, route, effectiveRoute, evidence, failure, reconciliation} = node;
    const {task, deps, writeScopes, verify} = graph.nodes[index];
    return {
      id, task, category, kind, deps, writeScopes, state, execution:executionPhase(node),
      attempts, route, effectiveRoute, failure, evidence, reconciliation, verify,
      verification:node.verification && verificationView(node.verification),
    };
  });
  // This token identifies a ledger edit, independent of the current worktree.
  const graphVersion = createHash('sha256').update(JSON.stringify(graph)).digest('hex');
  const {goal, status:graphStatus, verified, verification} = summary;
  return {sessionId, graphVersion, goal, status:graphStatus, verified, verification, nodes,
    ...(summary.request && {request:summary.request})};
}

export function registerGraphView(ctx) {
  ctx.connection.fetch.register({
    path:'/api/omd/graph', methods:['GET'], requestBody:'buffered',
    async fetch(request) {
      const query = new URL(request.url).searchParams;
      const sessionId = query.get('sessionId');
      if (!sessionId?.trim() || sessionId.length > 256 || /[/\\:\x00-\x1f\x7f]/.test(sessionId) ||
          sessionId === '.' || sessionId === '..' || query.getAll('sessionId').length !== 1 ||
          Array.from(query.keys()).some(key => key !== 'sessionId' && key !== 'checkRevision') ||
          query.getAll('checkRevision').length > 1 || (query.has('checkRevision') && query.get('checkRevision') !== '1')) {
        return json({error:'Expected one session ID and an optional revision check.'}, 400);
      }
      // The connection transport admits only its owner to exact Fetch routes.
      // Resolve the session through DSH before opening its keyed ledger.
      try {
        const result = await ctx.sessionQuery.inspectSession(sessionId,
          session => sessionView(ctx, sessionId, session, query.has('checkRevision')), request.signal);
        if (result) return json(result);
      } catch (error) {
        if (error.code !== 'SESSION_QUERY_SESSION_NOT_FOUND') return json({error:'Cannot read the session graph.'}, 500);
      }
      return json({error:'Session not found.'}, 404);
    },
  });
}
