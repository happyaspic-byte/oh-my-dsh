import {AsyncLocalStorage} from 'node:async_hooks';
import {randomBytes} from 'node:crypto';
import {refreshReservation} from './graph.js';
import {readGraph, writeGraph} from './store.js';
import {verificationStatus} from './verification.js';
import {assertOutsidePlanMode, inPlanMode} from './plan-mode.js';
import {activePlanningRequest} from './dag-request.js';

const dispatchNamePattern = /^omd-[a-f0-9]{24}$/;
const activeChildRuns = new WeakMap();
const pendingDispatches = new WeakMap();
const providerFailures = new Set(['UNKNOWN_MODEL', 'NO_ADAPTER', 'MODEL_UNSUPPORTED', 'QUOTA',
  'ACCOUNT_QUOTA', 'RATE_LIMIT', 'SERVER', 'TRANSPORT']);

export function isCurrentNativeRun(childAgent, runId) {
  return Boolean(runId && activeChildRuns.get(childAgent) === runId);
}

export function isCurrentNativeDispatch(parentAgent, node) {
  return Boolean(node.native?.callId &&
    pendingDispatches.get(parentAgent)?.get(node.native.name) === node.native.callId);
}
const delegationTools = new Set(['omd_research', 'omd_worker']);

export function reserveNativeNames(result) {
  for (const assignment of result.claimed) {
    const node = result.graph.nodes.find(node => node.id === assignment.id);
    const name = 'omd-' + randomBytes(12).toString('hex');
    node.native = {name, attempt: node.attempts};
    assignment.dispatchName = name;
  }
  return result;
}

function record(node, event, details) {
  node.history.push({at: new Date().toISOString(), event, attempt: node.attempts, source: 'dsh', ...details});
}

function runningNode(graph, name) {
  return graph?.nodes.find(node => node.state === 'running' &&
    node.native?.attempt === node.attempts && node.native.name === name);
}

function tracksUnfinishedWork(graph) {
  return graph?.nodes.some(node =>
    (graph.nativeTracking && (node.state === 'planned' || node.state === 'running')) ||
    (node.state === 'running' && node.native));
}

// DSH publishes start after making the local child resident and before submitting its prompt.
// Accept the edge only from the native invocation admitted for this particular claim.
function bindStart(ctx, dispatch, event) {
  if (!dispatch || !event.local || event.provider !== 'spawn' || !event.id || !event.runId ||
      event.parentSessionId !== dispatch.parentSessionId) return;
  const graph = readGraph(dispatch.parentSessionId);
  const node = runningNode(graph, dispatch.name);
  if (!node || node.native.callId !== dispatch.callId || node.native.runId) return;
  const child = ctx.agents.get(event.id);
  const header = child?.session.header;
  const preset = node.kind === 'read' ? 'omd-research' : 'omd-worker';
  if (header?.origin !== 'subagent' || header.parentSession !== event.parentSessionId ||
      header.agentPreset !== preset || ctx.subagents.namesOf(child).self.split('/').at(-1) !== dispatch.name) return;
  Object.assign(node.native, {parentSessionId: event.parentSessionId, childSessionId: event.id, runId: event.runId});
  node.child = dispatch.name;
  activeChildRuns.set(child, event.runId);
  record(node, 'native-start', {...node.native});
  writeGraph(dispatch.parentSessionId, graph);
  return child.session;
}

function boundNode(graph, parentId, childId) {
  return graph?.nodes.find(node => node.state === 'running' && node.native?.attempt === node.attempts &&
    node.native.parentSessionId === parentId && node.native.childSessionId === childId && node.native.runId);
}

export function lookupNativeAttempt(childAgent) {
  const header = childAgent?.session?.header;
  if (header?.origin !== 'subagent' || !header.parentSession || header.id !== childAgent.id) return;
  const graph = readGraph(header.parentSession);
  const node = boundNode(graph, header.parentSession, childAgent.id);
  // A cold resume can reuse the child session id with a different live Agent and run id.
  if (node && isCurrentNativeRun(childAgent, node.native.runId)) return {graph, node, parentSessionId: header.parentSession, childSessionId: childAgent.id,
    attempt: node.attempts, runId: node.native.runId};
}

function settle(event, observed) {
  if (!event.local || event.provider !== 'spawn' || !event.parentSessionId || !event.id || !event.runId) return;
  const graph = readGraph(event.parentSessionId);
  const node = boundNode(graph, event.parentSessionId, event.id);
  if (!node || node.native.runId !== event.runId) return;
  const reason = event.stopReason;
  node.native.stopReason = reason;
  node.state = reason === 'completed' ? 'reported' : 'failed';
  if (node.state === 'failed') {
    node.failure = reason === 'aborted' ? 'cancelled' : 'task';
    if (reason === 'error' && observed) {
      // The pinned agent loop only commits a provider code for an LlmError.
      // Use the last committed turn of this exact activation, including later
      // turns that may supersede an earlier provider failure.
      const events = observed.session.snapshotEvents(observed.offset);
      const latestTurn = events.findLast(row => row.type === 'turn/start' || row.type === 'turn/end');
      const terminal = latestTurn?.type === 'turn/end' ? latestTurn.data.reason : undefined;
      if (terminal?.kind === 'error' && providerFailures.has(terminal.error?.code)) {
        node.failure = 'provider';
        node.native.providerError = terminal.error.code;
      }
    }
  }
  if (node.state === 'reported' && node.verify) {
    const gate = verificationStatus(node, graph.projectRoot);
    if (!gate.verified) {
      node.state = 'failed';
      node.failure = 'verification';
      record(node, 'verification-failed', {runId: event.runId, reason: gate.reason});
    }
  }
  // Delivery may have used send_message. Preserve the difference between a normal
  // native stop and the presence of a final assistant text in this specific edge.
  const text = (event.lastAssistantMessage ?? []).filter(block => block.type === 'text')
    .map(block => block.text).join('\n').slice(0, 4000);
  record(node, 'native-end', {childSessionId: event.id, runId: event.runId, stopReason: reason});
  if (text) {
    node.evidence = text;
    node.history.push({at: new Date().toISOString(), event: 'child-response', attempt: node.attempts,
      source: 'child', runId: event.runId, evidence: text});
  }
  writeGraph(event.parentSessionId, graph);
}

function validateArguments(node, exec) {
  const expected = node.kind === 'read' ? 'omd_research' : 'omd_worker';
  if (exec.name !== expected) throw new Error(`OMD: ${node.id} requires ${expected}`);
  const args = exec.arguments;
  const route = node.routes[node.routeIndex];
  if (args.provider !== route.provider || args.model !== route.model || args.reasoning_effort !== route.effort) {
    throw new Error(`OMD: use the claimed model route for ${node.id}`);
  }
}

// tools/result observes the final host decision. A dispatch failure cannot release a
// child already published by the host, even if an outer wrapper rejects the receipt.
function recordDispatchResult(dispatch, result) {
  const graph = readGraph(dispatch.parentSessionId);
  const node = runningNode(graph, dispatch.name);
  if (!node || node.native.callId !== dispatch.callId || node.native.runId) return;
  if (result.isError) {
    node.state = 'failed';
    const info = result.error?.info;
    if (info?.code === 'ABORTED' || info?.code === 'ABORTED_BEFORE_DISPATCH') node.failure = 'cancelled';
    else if (info?.name === 'LlmError' && providerFailures.has(info.code)) node.failure = 'provider';
    else node.failure = 'task';
    const message = result.error?.message?.slice(0, 4000) || 'Native dispatch failed';
    node.evidence = message;
    record(node, 'dispatch-failed', {callId: dispatch.callId, message, failureKind: node.failure, code: info?.code});
  } else {
    record(node, 'native-start-unobserved', {callId: dispatch.callId});
  }
  writeGraph(dispatch.parentSessionId, graph);
}

export function installLifecycle(ctx, getParentRoute) {
  const currentDispatch = new AsyncLocalStorage();
  const admitted = new Map();
  const sessionsByRun = new Map();

  async function steerRunningChild(exec, next) {
    const agent = exec.agent;
    const childId = await ctx.subagents.resolveName(agent, exec.arguments.agent, exec.signal);
    const graph = readGraph(agent.id);
    const node = boundNode(graph, agent.id, childId);
    const observed = node && sessionsByRun.get(node.native.runId);
    if (!observed || !isCurrentNativeRun(ctx.agents.get(childId), node.native.runId)) {
      throw new Error('OMD: send_message during a graph requires a live child of a running assignment. Claim a new assignment for follow-up work.');
    }
    assertOutsidePlanMode(ctx, agent);
    // Native send_message can restore a cold session even if the child was alive
    // when name resolution finished. Cancel delivery when this exact activation ends.
    const original = exec.signal;
    exec.signal = AbortSignal.any([original, observed.lifetime.signal]);
    try {
      return await next();
    } finally {
      exec.signal = original;
    }
  }

  ctx.on('tools/execute', (exec, next) => {
    // Only the parent turn started by this slash command needs a plan first.
    // Native Plan mode has its own read and approval flow.
    const planningTool = (exec.name === 'omd_graph' && ['init', 'status', 'route'].includes(exec.arguments?.action))
      || exec.name === 'ask_user_question' || exec.name === 'list_subagent_models';
    if (exec.agent && !planningTool &&
        activePlanningRequest(exec.agent, () => readGraph(exec.agent.id)) && !inPlanMode(ctx, exec.agent)) {
      throw new Error('OMD: this /dag-ulw request is waiting for a plan. Call omd_graph with action="init" and a JSON payload containing goal and nodes before running task tools. Use ask_user_question if you need clarification.');
    }
    if (exec.name === 'send_message' && exec.agent && tracksUnfinishedWork(readGraph(exec.agent.id))) {
      return steerRunningChild(exec, next);
    }
    if (!delegationTools.has(exec.name) || !exec.agent) return next();
    const parentSessionId = exec.agent.id;
    const name = exec.arguments?.name;
    const graph = readGraph(parentSessionId);
    const node = runningNode(graph, name);
    if (node || exec.name === 'omd_worker') assertOutsidePlanMode(ctx, exec.agent);
    if (!node) {
      if (tracksUnfinishedWork(graph) || (graph && dispatchNamePattern.test(name))) {
        throw new Error('OMD: call claim and use the dispatchName of a running assignment');
      }
      return next();
    }
    validateArguments(node, exec);
    if (node.native.callId || node.native.runId) throw new Error(`OMD: ${node.id} already dispatched`);
    const parentRoute = getParentRoute(exec.agent);
    let refreshed;
    try {
      refreshed = refreshReservation(graph, node.id, parentRoute);
    } catch (error) {
      if (error.code !== 'OMD_DEFERRED') throw error;
      record(node, 'dispatch-deferred', {source: 'scheduler', name, reason: error.message});
      node.state = 'planned';
      node.attempts--;
      delete node.native;
      delete node.effectiveRoute;
      writeGraph(parentSessionId, graph);
      throw error;
    }
    const claimed = runningNode(refreshed, name);
    const dispatch = {parentSessionId, name, callId: exec.callId};
    claimed.native.callId = exec.callId;
    record(claimed, 'dispatch', dispatch);
    writeGraph(parentSessionId, refreshed);
    let pending = pendingDispatches.get(exec.agent);
    if (!pending) {
      pending = new Map();
      pendingDispatches.set(exec.agent, pending);
    }
    pending.set(name, exec.callId);
    admitted.set(exec.token, dispatch);
    return currentDispatch.run(dispatch, next);
  });
  ctx.on('subagent/start', event => {
    const session = bindStart(ctx, currentDispatch.getStore(), event);
    if (session) sessionsByRun.set(event.runId, {session, offset: session.seq, lifetime: new AbortController()});
  });
  ctx.on('subagent/end', event => {
    if (!event.local || event.provider !== 'spawn') return;
    const observed = sessionsByRun.get(event.runId);
    if (observed && observed.session.header.id === event.id &&
        observed.session.header.parentSession === event.parentSessionId) {
      sessionsByRun.delete(event.runId);
      observed.lifetime.abort();
      settle(event, observed);
    } else {
      settle(event);
    }
  });
  ctx.on('tools/result', (exec, result) => {
    const dispatch = admitted.get(exec.token);
    if (!dispatch) return;
    admitted.delete(exec.token);
    pendingDispatches.get(exec.agent)?.delete(dispatch.name);
    recordDispatchResult(dispatch, result);
  });
}
