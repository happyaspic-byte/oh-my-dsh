import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { ScriptedModel, call, graph, plainText } from './fixture-model.mjs';

const provider = 'omd-check';
const model = 'verification-fixture';
const command = 'node check.cjs';
const shell = process.platform === 'win32' ? 'pwsh' : 'bash';
const claim = 'All checks passed.';

class VerificationFixture extends ScriptedModel {
  constructor(parentId, expectPass) {
    super(provider, model);
    this.parentId = parentId;
    this.expectPass = expectPass;
  }

  response({ messages, sessionId, purpose }) {
    const reply = text => ({ type: 'text', text });
    if (purpose) return reply('Verify the fixture');
    const results = messages.filter(message => message.role === 'tool');
    if (sessionId !== this.parentId) {
      if (!results.length) return call(shell, { command, description: 'Run the required check' });
      // Deliberately report success even when the real process exited 1.
      return reply(claim);
    }
    if (results.at(-1)?.isError) throw new Error(plainText(results.at(-1).content));
    if (messages.some(message => message.source?.kind === 'subagent-settled')) {
      const statuses = messages.filter(message => message.role === 'assistant').flatMap(message => message.content)
        .filter(block => block.type === 'tool-call' && block.name === 'omd_graph' && JSON.parse(block.arguments).action === 'status');
      if (statuses.length < (this.expectPass ? 2 : 1)) return graph('status');
      return reply('Verification fixture complete.');
    }
    if (!results.length) return graph('init', {
      goal: 'Verify the fixture with its declared command',
      nodes: [{ id: 'check', category: 'deep', kind: 'verify', task: 'Run the check', verify: { command } }],
    });
    if (results.length === 1) return graph('claim', { count: 1 });
    if (results.length === 2) {
      const [assignment] = JSON.parse(plainText(results.at(-1).content)).claimed;
      return call('omd_worker', { name: assignment.dispatchName, description: 'Check the fixture', prompt: 'Run ' + command });
    }
    return reply('Waiting for the native worker.');
  }
}

async function runCase(ctx, root, expectPass) {
  const parentId = randomUUID();
  const removeAdapter = ctx.llm.registerAdapter([provider], new VerificationFixture(parentId, expectPass));
  const statuses = [];
  let observed;
  const requiredStatuses = expectPass ? 2 : 1;
  const unsubscribe = ctx.on('tools/result', (exec, result) => {
    if (exec.agent?.session.header.parentSession === parentId && exec.name === shell) {
      observed = { id: exec.agent.id, callId: exec.callId, result };
    }
    if (exec.agent?.id !== parentId || exec.name !== 'omd_graph' || exec.arguments.action !== 'status' || result.isError) return;
    statuses.push(JSON.parse(result.value));
    if (expectPass && statuses.length === 1) writeFileSync(join(root, 'specimen.txt'), 'changed');
  });
  let handle;
  try {
    handle = await ctx.agents.create({
      sessionId: parentId, meta: { cwd: root, agentPreset: 'oh-my-dsh' }, agentOptions: { provider, model },
      setup: async scope => { await ctx.agentPresets.mount(scope, 'oh-my-dsh'); },
    });
    handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Verify the fixture.' }] }));
    const deadline = Date.now() + 30000;
    while (statuses.length < requiredStatuses && Date.now() < deadline) await delay(50);
    assert.equal(statuses.length, requiredStatuses, 'Parent must inspect verification after native settlement');
    assert.equal(observed?.result.isError, false, 'Expected a native shell result');
    const [lane] = statuses[0].nodes;
    const evidence = lane.verification.evidence;
    assert.equal(lane.evidence, claim);
    assert.equal(evidence.callId, observed.callId);
    assert.equal(evidence.childSessionId, observed.id);
    assert.equal(evidence.runId, lane.native.runId);
    assert.equal(evidence.cwd, root);
    assert.equal(evidence.command, command);
    assert.equal(evidence.exitCode, expectPass ? 0 : 1);
    assert.equal(evidence.exitCode, observed.result.value.exitCode);
    assert.equal(lane.state, expectPass ? 'reported' : 'failed');
    assert.equal(statuses[0].verified, expectPass);
    if (expectPass) {
      assert.equal(statuses[1].verified, false);
      assert.equal(statuses[1].nodes[0].verification.reason, 'revision-stale-or-unavailable');
    } else {
      assert.equal(lane.failure, 'verification');
    }
  } finally {
    await handle?.dispose();
    unsubscribe();
    removeAdapter();
  }
}

export async function checkNativeVerification(ctx) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'omd-dsh-check-')));
  try {
    writeFileSync(join(root, 'specimen.txt'), 'ready');
    writeFileSync(join(root, 'check.cjs'), "process.exitCode = require('node:fs').readFileSync('specimen.txt', 'utf8') === 'ready' ? 0 : 1;\n");
    const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=DSH fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    await runCase(ctx, root, true);
    await runCase(ctx, root, false);
    console.error('DSH Web: verified a real Worker command, invalidated its stale result and rejected a false success report.');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
