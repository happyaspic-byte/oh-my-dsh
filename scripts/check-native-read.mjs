import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createUserMessage } from '@deepseek-ai/dsh-llm';

import { call, graph, plainText, ScriptedModel } from './fixture-model.mjs';

const provider = 'omd-ci';
const model = 'read-fixture';
const tokenPattern = /omd-proof-[a-f0-9]{48}/;
// Only the provider is scripted. Its sole inputs are the filename and the
// ordinary model request. The random file contents stay in the test harness.
class ReadFixture extends ScriptedModel {
  constructor(parentId, path, route) {
    super(route.provider, route.model);
    this.parentId = parentId;
    this.path = path;
  }

  response({ messages, sessionId, purpose }) {
    const reply = text => ({ type: 'text', text });
    if (purpose) return reply('Read fixture');
    const results = messages.filter(message => message.role === 'tool');
    const result = results.at(-1);
    if (result?.isError) throw new Error('DSH tool failed: ' + plainText(result.content));
    if (sessionId !== this.parentId) {
      if (!result) return call('read', { file_path: this.path });
      const match = plainText(result.content).match(tokenPattern);
      assert.ok(match, 'Child read result must contain file evidence');
      return reply(match[0]);
    }

    const settlement = messages.find(message => message.source?.kind === 'subagent-settled');
    if (settlement) {
      const token = plainText(settlement.content).match(tokenPattern)?.[0];
      assert.ok(token, 'Native settlement must carry child evidence back to the parent');
      const statusRequested = messages.some(message => message.role === 'assistant' && message.content.some(block =>
        block.type === 'tool-call' && block.name === 'omd_graph' && JSON.parse(block.arguments).action === 'status'));
      if (!statusRequested) return graph('status');
      return reply(token);
    }
    if (!result) return graph('init', {
      goal: 'Inspect a file through a native Research lane',
      nodes: [{ id: 'scan', task: 'Read the evidence file', kind: 'read', category: 'explore' }],
    });
    if (results.length === 1) return graph('claim', { count: 1 });
    if (results.length === 2) {
      const [lane] = JSON.parse(plainText(result.content)).claimed;
      return call('omd_research', {
        name: lane.dispatchName,
        provider: lane.route.provider, model: lane.route.model,
        description: 'Read evidence file',
        prompt: 'Use read on ' + this.path + ' and return only the token in the file.',
      });
    }
    return reply('Waiting for the native Research result.');
  }

}

const useLiveChild = Boolean(process.env.OMD_E2E_CHILD_PROVIDER);
export function readChildRoute() {
  const provider = process.env.OMD_E2E_CHILD_PROVIDER;
  const model = process.env.OMD_E2E_CHILD_MODEL;
  assert.equal(Boolean(provider), Boolean(model), 'Set both OMD_E2E_CHILD_PROVIDER and OMD_E2E_CHILD_MODEL');
  return { provider: provider || 'omd-ci-child', model: model || 'research-fixture' };
}

export async function checkNativeRead(ctx) {
  const route = readChildRoute();
  const configDir = join(process.env.DSH_HOME, 'oh-my-dsh');
  await mkdir(configDir, { recursive: true });
  await writeFile(join(configDir, 'config.json'), JSON.stringify({ routes: { explore: [route] } }), { flag: 'wx' });
  const parentId = randomUUID();
  const path = join(process.cwd(), 'evidence.txt');
  const expected = 'omd-proof-' + randomBytes(24).toString('hex');
  await writeFile(path, expected + '\n', { flag: 'wx' });
  const before = await stat(path, { bigint: true });
  const removeAdapter = ctx.llm.registerAdapter([provider], new ReadFixture(parentId, path, { provider, model }));
  const removeChildAdapter = useLiveChild ? undefined
    : ctx.llm.registerAdapter([route.provider], new ReadFixture(parentId, path, route));
  const resultEvents = [];
  const starts = [];
  const ends = [];
  const releaseStart = ctx.on('subagent/start', event => { starts.push(event); });
  const releaseEnd = ctx.on('subagent/end', event => { ends.push(event); });
  const releaseResults = ctx.on('tools/result', (exec, result) => {
    resultEvents.push({ sessionId: exec.agent?.id, preset: exec.agent?.session.header.agentPreset, model: exec.agent?.options.model, provider: exec.agent?.options.provider, name: exec.name, args: exec.arguments, result });
  });
  let handle;
  try {
    handle = await ctx.agents.create({
      sessionId: parentId, meta: { cwd: process.cwd(), agentPreset: 'oh-my-dsh' }, agentOptions: { provider, model },
      setup: async agentCtx => { await ctx.agentPresets.mount(agentCtx, 'oh-my-dsh'); },
    });
    handle.agent.followup(createUserMessage({
      source: { kind: 'user' }, content: [{ type: 'text', text: 'Delegate a read of ' + path + ' to OMD Research and return its token.' }],
    }));
    const timeoutMs = useLiveChild ? 120000 : 30000;
    const deadline = Date.now() + timeoutMs;
    let messages;
    do {
      await delay(50);
      messages = handle.agent.session.deriveMessages();
      if (messages.some(message => message.role === 'assistant' && plainText(message.content) === expected)) break;
    } while (Date.now() < deadline);
    assert.ok(messages.some(message => message.role === 'assistant' && plainText(message.content) === expected),
      'Parent did not return child evidence; tools: ' + resultEvents.map(e => e.name + (e.result.isError ? ' (failed)' : '')).join(', '));
    assert.equal(starts.length, 1);
    const [start] = starts;
    assert.equal(start.parentSessionId, parentId);
    assert.equal(start.provider, 'spawn');
    const [end] = ends;
    const notice = messages.find(message => message.source?.kind === 'subagent-settled' && message.source.senderSessionId === start.id);
    assert.ok(notice && plainText(notice.content).includes(expected), 'Parent received native child evidence');
    assert.equal(ends.length, 1);
    assert.equal(end?.runId, start.runId);
    assert.equal(end.id, start.id);
    assert.equal(end.stopReason, 'completed');
    assert.equal(plainText(end.lastAssistantMessage), expected);
    const read = resultEvents.find(e => e.sessionId === start.id && e.name === 'read');
    assert.ok(read, 'A native read must come from the child session');
    assert.equal(read.preset, 'omd-research');
    assert.equal(read.provider, route.provider);
    assert.equal(read.model, route.model);
    assert.equal(read.args.file_path, path);
    assert.equal(read.result.isError, false);
    assert.ok(plainText(read.result.content).includes(expected));
    const status = resultEvents.find(e => e.sessionId === parentId && e.name === 'omd_graph' && e.args.action === 'status');
    assert.ok(status && !status.result.isError, 'Parent queried the settled graph');
    const lane = JSON.parse(status.result.value).nodes.find(node => node.id === 'scan');
    assert.equal(lane.state, 'reported');
    assert.equal(lane.native.childSessionId, start.id);
    assert.equal(lane.native.runId, start.runId);
    assert.equal(await readFile(path, 'utf8'), expected + '\n');
    assert.equal((await stat(path, { bigint: true })).mtimeNs, before.mtimeNs);
    console.error('DSH Web: OMD Research read the random token, returned it to its parent, and settled the graph lane.');
  } finally {
    await handle?.dispose();
    releaseStart();
    releaseEnd();
    releaseResults();
    removeChildAdapter?.();
    removeAdapter();
  }
}
