import {createHash, randomUUID} from 'node:crypto';
import {mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {basename, dirname, join} from 'node:path';
import {rootDir} from './config.js';
import {graphPath, readGraph} from './store.js';

const taskLimit = 240;
const observations = new WeakMap();
const residentRecords = new WeakMap();
const publicErrorCodes = new Set([
  'UNKNOWN', 'UNKNOWN_MODEL', 'MODEL_UNSUPPORTED', 'NO_ADAPTER', 'AUTH', 'ACCOUNT_QUOTA',
  'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID', 'MISSING_CREDENTIAL', 'INVALID_CREDENTIAL',
  'QUOTA', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'PI_AI_ERROR', 'EMPTY_RESPONSE', 'CONTENT_REFUSED',
  'CONTEXT_WINDOW_EXCEEDED', 'STREAM_CLOSED', 'TOOL_ACTIVATION_FAILED', 'ABORTED',
]);

const taskHash = task => createHash('sha256').update(task.trim()).digest('hex');
function originalMessage(message, record) {
  if (message.id !== record.messageId || message.source?.kind !== 'user') return false;
  const text = message.content?.at(-1);
  return text?.type === 'text' && /^\/dag-ulw\s/.test(text.text) &&
    taskHash(text.text.slice('/dag-ulw'.length)) === record.taskHash;
}

function requestPath(sessionId) {
  return join(rootDir(), 'requests', basename(graphPath(sessionId)));
}

function readRequest(sessionId) {
  try {
    const record = JSON.parse(readFileSync(requestPath(sessionId), 'utf8'));
    if (record.schemaVersion !== 1 || typeof record.messageId !== 'string' || !record.messageId ||
        !/^[0-9a-f]{64}$/.test(record.taskHash) ||
        !Number.isSafeInteger(record.offset) || record.offset < 0 || typeof record.task !== 'string' ||
        record.task.length > taskLimit || typeof record.acceptedAt !== 'string') throw new Error('Invalid OMD planning request');
    return record;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function forAgent(agent) {
  if (!residentRecords.has(agent)) residentRecords.set(agent, readRequest(agent.id));
  return residentRecords.get(agent);
}

function consumed(graph, record) {
  return graph?.planningRequestId === record.messageId || graph?.lastPlanningRequestId === record.messageId;
}

function outcome(reason) {
  const kind = reason?.kind;
  if (kind === 'completed') return {state:'finished-without-plan'};
  if (['aborted','interrupted','forked'].includes(kind)) return {state:'interrupted', reason:kind};
  // Provider response bodies can contain credentials or private prompts.
  const code = reason?.error?.code;
  if (kind === 'error') return {state:'failed', reason:publicErrorCodes.has(code) ? code : 'error'};
  return {state:'failed', reason:['blocked','max-tokens'].includes(kind) ? kind : 'turn-ended'};
}

// DSH persists normalized inbox splices. Follow the one accepted item, even
// when the user moves it from the next turn to the current turn's next step.
function observeSplice(view, splice, record) {
  const removed = splice.removedCount ?? 0;
  if (view.target === splice.target && view.index >= splice.start) {
    if (view.index < splice.start + removed) {
      view.target = undefined;
      if (splice.outcome === 'canceled') view.result = {state:'interrupted',reason:'canceled'};
      else view.claimedTurn = view.openTurn;
    } else {
      view.index += splice.inserted.length - removed;
    }
  }
  const inserted = splice.inserted.findIndex(item => originalMessage(item, record));
  if (inserted >= 0) {
    view.target = splice.target;
    view.index = splice.start + inserted;
    view.result = {state:'queued'};
  }
}

function observe(session, record) {
  let view = observations.get(session);
  if (view?.id !== record.messageId || view.next > session.seq) {
    view = {id:record.messageId, next:record.offset, openTurn:record.openTurn, result:{state:'interrupted',reason:'not-delivered'}};
    observations.set(session, view);
  }
  for (; !view.done && view.next < session.seq; view.next++) {
    const event = session.eventAt(view.next);
    if (!event) continue;
    const data = event.data;
    switch (event.type) {
      case 'turn/start': view.openTurn = data.turn; view.current = false; break;
      case 'agent/inbox/spliced': observeSplice(view, data, record); break;
      case 'user/message':
        if (data.source?.kind !== 'user' || view.openTurn === undefined ||
            (event.surfaceOp && event.surfaceOp !== 'append')) break;
        if (originalMessage(data, record)) {
          view.claimedTurn = view.openTurn;
          view.result = {state:'awaiting-plan'};
          view.current = true;
        } else if (view.current) {
          // A later human steer owns the rest of the open turn.
          view.current = false;
          view.result = {state:'interrupted', reason:'superseded'};
        }
        break;
      case 'turn/end':
        if (data.turn === view.claimedTurn) {
          if (view.result.reason !== 'superseded') view.result = outcome(data.reason);
          view.done = true;
        }
        view.current = false;
        view.openTurn = undefined;
        break;
    }
  }
  return view;
}

function isPending(state) {
  return state === 'queued' || state === 'awaiting-plan';
}

// A queued command can later be steered into the ordinary turn already open
// at acceptance. Capture its boundary without copying the session history.
function openTurnAt(session) {
  for (let n = session.seq - 1; n >= 0; n--) {
    const event = session.eventAt(n);
    if (event?.type === 'turn/start') return event.data.turn;
    if (event?.type === 'turn/end') break;
  }
}

// Called synchronously before followup. A later submission may replace a
// terminal request, but cannot displace an earlier live queued or planning turn.
export function acceptPlanningRequest(agent, messageId, task) {
  const previous = forAgent(agent);
  if (previous && isPending(observe(agent.session, previous).result.state) &&
      !consumed(readGraph(agent.id), previous)) return false;
  const text = task.trim();
  const record = {
    schemaVersion:1, messageId, taskHash:taskHash(text), offset:agent.session.seq,
    openTurn:openTurnAt(agent.session), acceptedAt:new Date().toISOString(),
    task:text.length > taskLimit ? text.slice(0, taskLimit - 1) + '…' : text,
  };
  const path = requestPath(agent.id);
  mkdirSync(dirname(path), {recursive:true, mode:0o700});
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify(record) + '\n', {flag:'wx', mode:0o600, flush:true});
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, {force:true});
  }
  residentRecords.set(agent, record);
  return true;
}

export function planningRequestStatus(sessionId, session, graph) {
  const record = readRequest(sessionId);
  if (!record || consumed(graph, record)) return undefined;
  const {result} = observe(session, record);
  return {task:record.task, acceptedAt:record.acceptedAt, ...result};
}

export function activePlanningRequest(agent, graph) {
  if (!agent?.session) return undefined;
  let record;
  try {
    record = forAgent(agent);
  } catch {
    // A damaged optional receipt cannot identify the owner of this tool call.
    // Explicit status and command requests still report the storage failure.
    return undefined;
  }
  if (!record || !observe(agent.session, record).current) return undefined;
  const existing = typeof graph === 'function' ? graph() : graph;
  if (consumed(existing, record) || existing?.nodes.some(node => node.state === 'planned' || node.state === 'running')) return undefined;
  return record;
}
