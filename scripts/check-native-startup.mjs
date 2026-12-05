import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createUserMessage, LlmError } from '@deepseek-ai/dsh-llm';
import { call, graph, plainText, ScriptedModel } from './fixture-model.mjs';

const route = { provider: 'omd-ci-startup', model: 'readme-fixture' };
const firstTask = 'Summarize the local README.';
const nextTask = 'Plan a second README review.';
const plainTask = 'Read the README directly.';
const marker = 'The local project sorts book titles.';
const reply = text => ({ type: 'text', text });

class StartupModel extends ScriptedModel {
  constructor() {
    super(route.provider, route.model);
    this.firstRequest = Promise.withResolvers();
    this.releaseRead = Promise.withResolvers();
    this.requests = 0;
  }

  async response({ messages, purpose }) {
    if (purpose) return reply('README review');
    this.requests++;
    const index = messages.findLastIndex(message => message.role === 'user' && message.source?.kind === 'user');
    const task = plainText(messages[index].content);
    const result = messages.slice(index + 1).findLast(message => message.role === 'tool');
    if (task.includes(firstTask)) {
      if (!result) {
        this.firstRequest.resolve();
        await this.releaseRead.promise;
        return call('read', { file_path: 'README.md' });
      }
      throw LlmError.fromFailure({ code: 'PI_AI_ERROR', message: 'Local fixture stopped before graph initialization.' });
    }
    if (task.includes(plainTask)) {
      if (!result) return call('read', { file_path: 'README.md' });
      assert.equal(result.isError, false);
      assert.ok(plainText(result.content).includes(marker));
      return reply(marker);
    }
    assert.ok(task.includes(nextTask), 'Unexpected user task');
    if (!result) return graph('init', {
      goal: nextTask, nodes: [{ id: 'readme', kind: 'read', category: 'quick', task: 'Read README.md' }],
    });
    assert.equal(result.isError, false);
    return reply('Created the README review graph.');
  }
}

export async function checkNativeStartup(ctx) {
  const cwd = await mkdtemp(join(tmpdir(), 'omd-readme-startup-'));
  const parentId = randomUUID();
  const fixture = new StartupModel();
  const releaseAdapter = ctx.llm.registerAdapter([route.provider], fixture);
  const startTurn = Promise.withResolvers();
  const readResults = [];
  const stopObserving = ctx.on('tools/result', (exec, result) => {
    if (exec.agent?.id === parentId && exec.name === 'read') readResults.push(result);
  });
  let handle;
  try {
    await writeFile(join(cwd, 'README.md'), marker + '\n');
    handle = await ctx.agents.create({
      sessionId: parentId, meta: { cwd, agentPreset: 'oh-my-dsh' }, agentOptions: route,
      setup: async scope => { await ctx.agentPresets.mount(scope, 'oh-my-dsh'); },
    });
    const parent = handle.agent;
    const execute = line => ctx.commands.execute(parent, line, [], AbortSignal.timeout(10000));
    const fetch = ctx.connection.createSharedFetchHandler('/api');
    const snapshot = async () => {
      const response = await fetch.fetch(new Request('http://localhost/api/omd/graph?sessionId=' + parentId), ctx.connection.browserPeer);
      assert.equal(response.status, 200);
      return response.json();
    };

    // An actual DSH maintenance task holds waking input without entering a model turn.
    const idleWork = parent.runMaintenance(() => startTurn.promise);
    assert.equal((await execute('/dag-ulw ' + firstTask)).result.kind, 'success');
    const queued = await snapshot();
    assert.equal(fixture.requests, 0);
    assert.equal(queued.status, 'planning');
    assert.equal(queued.request.state, 'queued');
    assert.equal(queued.request.task, firstTask);
    assert.deepEqual(queued.nodes, []);
    assert.match((await execute('/dag-status')).result.text, /queued/);
    assert.equal((await execute('/dag-ulw ' + nextTask)).result.kind, 'error');
    assert.deepEqual((await snapshot()).request, queued.request);

    startTurn.resolve();
    await idleWork;
    const modelTimeout = delay(10000, null, { ref: false }).then(() => {
      throw new Error('Parent never received the queued task');
    });
    await Promise.race([fixture.firstRequest.promise, modelTimeout]);
    const active = await snapshot();
    assert.equal(active.request.state, 'awaiting-plan');
    assert.deepEqual(active.nodes, []);
    fixture.releaseRead.resolve();
    await parent.whenIdle();
    assert.equal(readResults.length, 1);
    assert.equal(readResults[0].isError, true);
    assert.match(plainText(readResults[0].content), /omd_graph.*init/i);
    const terminal = parent.session.snapshotEvents().findLast(row => row.type === 'turn/end');
    assert.equal(terminal.data.reason.kind, 'error');
    assert.equal(terminal.data.reason.error.code, 'PI_AI_ERROR');
    const failed = await snapshot();
    assert.equal(failed.status, 'planning-failed');
    assert.equal(failed.request.state, 'failed');
    assert.equal(failed.request.task, firstTask);
    assert.equal(failed.request.reason, terminal.data.reason.error.code);
    assert.deepEqual(failed.nodes, []);
    const commandStatus = (await execute('/dag-status')).result.text;
    assert.match(commandStatus, /failed/);
    assert.ok(commandStatus.includes(terminal.data.reason.error.code));

    parent.followup(createUserMessage({ source: { kind: 'user' }, content: [reply(plainTask)] }));
    await parent.whenIdle();
    assert.equal(readResults.length, 2);
    assert.equal(readResults[1].isError, false);
    assert.ok(parent.session.deriveMessages().some(message => message.role === 'assistant' && plainText(message.content) === marker));
    const afterChat = await snapshot();
    assert.deepEqual(afterChat.request, failed.request, 'An unrelated successful turn cannot relabel the failed request');
    assert.equal((await execute('/dag-ulw ' + nextTask)).result.kind, 'success');
    await parent.whenIdle();
    const recovered = await snapshot();
    assert.equal(recovered.status, 'planned');
    assert.equal(recovered.goal, nextTask);
    assert.equal(recovered.request, undefined);
    assert.deepEqual(recovered.nodes.map(node => [node.id, node.state]), [['readme', 'planned']]);
    console.error('DSH Web: the README request showed PI_AI_ERROR from the native parent turn. Later chat and graph requests succeeded.');
  } finally {
    startTurn.resolve();
    fixture.releaseRead.resolve();
    await handle?.dispose();
    stopObserving();
    releaseAdapter();
    await rm(cwd, { recursive: true, force: true });
  }
}
