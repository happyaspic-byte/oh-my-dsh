import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call, graph, plainText, ScriptedModel, waitForReply } from './fixture-model.mjs';

const route = { provider: 'omd-ci-pipeline', model: 'pipeline-fixture' };
const shell = process.platform === 'win32' ? 'pwsh' : 'bash';
const command = 'node check.cjs';
const done = 'Verified the updated CLI.';
const reply = text => ({ type: 'text', text });
const plan = {
  goal: 'Update the CLI so it prints the current fingerprint of sample.exe.',
  nodes: [
    { id: 'scan', kind: 'read', category: 'forensics', task: 'Inspect sample.exe and report its SHA-256.' },
    { id: 'fix', kind: 'write', category: 'deep', deps: ['scan'], writeScopes: ['cli.cjs'], task: 'Update the CLI with the fingerprint from Research.' },
    { id: 'check', kind: 'verify', category: 'test', deps: ['fix'], verify: { command }, task: 'Execute the verification command.' },
  ],
};

// Build a metadata-only PE32 fixture with a fresh digest on every run.
function createFixture(root) {
  const peOffset = 0x80;
  const optional = peOffset + 24;
  const sample = Buffer.alloc(optional + 224);
  sample.write('MZ');
  sample.writeUInt32LE(peOffset, 0x3c);
  sample.write(randomUUID(), 0x40);
  sample.write('PE\0\0', peOffset);
  sample.writeUInt16LE(0x14c, peOffset + 4); // x86
  sample.writeUInt16LE(224, peOffset + 20);
  sample.writeUInt16LE(0x10b, optional); // PE32
  sample.writeUInt16LE(3, optional + 68); // console
  writeFileSync(join(root, 'sample.exe'), sample);
  writeFileSync(join(root, 'cli.cjs'), "console.log('draft');\n");
  writeFileSync(join(root, 'check.cjs'), [
    "const { execFileSync } = require('node:child_process');",
    "const { createHash } = require('node:crypto');",
    "const { readFileSync } = require('node:fs');",
    "const digest = createHash('sha256').update(readFileSync('sample.exe')).digest('hex');",
    "const output = execFileSync(process.execPath, ['cli.cjs'], { encoding: 'utf8' });",
    "require('node:assert/strict').equal(output.trimEnd(), digest);",
  ].join('\n'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', [
    '-c', 'user.name=DSH fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'CLI fixture',
  ], { cwd: root });
  assert.equal(spawnSync(process.execPath, ['check.cjs'], { cwd: root }).status, 1);
  return createHash('sha256').update(sample).digest('hex');
}

function coordinate(messages, result, text, calls, returnedTool) {
  if (!result) return graph('init', plan);
  assert.ok(calls.length <= 12, 'The coordinator must advance through its three lanes');
  if (returnedTool === 'omd_graph') {
    const state = JSON.parse(text);
    if (state.claimed) {
      const [lane] = state.claimed;
      assert.ok(lane, 'Each settled prerequisite must unlock its successor');
      return call(lane.tool, {
        name: lane.dispatchName,
        description: lane.task,
        prompt: JSON.stringify({ id: lane.id, dependencies: lane.dependencies }),
      });
    }
    if (state.verified) return reply(done);
    assert.ok(!state.nodes.some(node => node.state === 'failed'), 'The graph must verify every stage');
    return graph('claim', { count: 1 });
  }
  assert.ok(['omd_research', 'omd_worker'].includes(returnedTool));
  const dispatched = calls.filter(item => item.name === 'omd_research' || item.name === 'omd_worker').length;
  const settled = messages.filter(message => message.source?.kind === 'subagent-settled').length;
  return settled === dispatched ? graph('status') : reply('Waiting for the native child.');
}

class PipelineModel extends ScriptedModel {
  constructor(parentId) {
    super(route.provider, route.model);
    this.parentId = parentId;
  }

  response({ messages, sessionId, purpose }) {
    if (purpose) return reply('CLI fingerprint update');
    const result = messages.findLast(message => message.role === 'tool');
    const text = result && plainText(result.content);
    if (result?.isError) throw new Error(text);
    const calls = messages.filter(message => message.role === 'assistant')
      .flatMap(message => message.content).filter(block => block.type === 'tool-call');
    const returnedTool = result && calls.find(item => item.id === result.toolCallId)?.name;
    if (sessionId === this.parentId) return coordinate(messages, result, text, calls, returnedTool);

    // DSH appends its delivery instructions as a separate block after the prompt.
    const assignment = messages.find(message => message.source?.kind === 'user');
    const { id, dependencies } = JSON.parse(assignment.content[0].text);
    if (id === 'scan') {
      if (!result) return call('omd_pe_info', { file_path: 'sample.exe' });
      assert.equal(returnedTool, 'omd_pe_info');
      const { pe, sha256 } = JSON.parse(text);
      assert.deepEqual([pe.status, pe.format, pe.machine.name, pe.subsystem.name], ['ok', 'PE32', 'x86', 'Windows console']);
      return reply(sha256);
    }
    if (id === 'fix') {
      assert.equal(dependencies[0].id, 'scan');
      const digest = dependencies[0].evidence;
      assert.match(digest, /^[a-f0-9]{64}$/);
      if (!result) return call('read', { file_path: 'cli.cjs' });
      if (returnedTool === 'read') {
        assert.ok(text.includes('draft'));
        return call('edit', { file_path: 'cli.cjs', old_string: 'draft', new_string: digest });
      }
      assert.equal(returnedTool, 'edit');
      return reply('Updated CLI to ' + digest);
    }
    assert.equal(id, 'check');
    assert.equal(dependencies[0].id, 'fix');
    assert.match(dependencies[0].evidence, /^Updated CLI to [a-f0-9]{64}$/);
    if (!result) return call(shell, { command, description: 'Check the updated CLI' });
    assert.equal(returnedTool, shell);
    return reply('Ran the CLI check.');
  }
}

export async function checkNativePipeline(ctx) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'omd-cli-pipeline-')));
  const parentId = randomUUID();
  const events = [];
  const disposers = [];
  let handle;
  try {
    const digest = createFixture(root);
    disposers.push(ctx.llm.registerAdapter([route.provider], new PipelineModel(parentId)));
    disposers.push(ctx.on('tools/result', (exec, result) => {
      const agent = exec.agent;
      if (agent?.id === parentId || agent?.session.header.parentSession === parentId) {
        events.push({
          id: agent.id, preset: agent.session.header.agentPreset, name: exec.name,
          callId: exec.callId, args: exec.arguments, result,
        });
      }
    }));
    handle = await ctx.agents.create({
      sessionId: parentId,
      meta: { cwd: root, agentPreset: 'oh-my-dsh' },
      agentOptions: route,
      setup: async scope => { await ctx.agentPresets.mount(scope, 'oh-my-dsh'); },
    });
    const parent = handle.agent;
    const executeCommand = line => ctx.commands.execute(parent, line, [], AbortSignal.timeout(10000));
    const handler = ctx.connection.createSharedFetchHandler('/api');
    const graphRequest = (id, options = {}) => {
      const url = new URL('http://localhost/api/omd/graph');
      url.searchParams.set('sessionId', id);
      if (options.checkRevision) url.searchParams.set('checkRevision', '1');
      return handler.fetch(new Request(url, { method: options.method ?? 'GET' }), ctx.connection.browserPeer);
    };
    const commands = ctx.commands.list(parent).map(entry => entry.name);
    for (const name of ['dag-ulw', 'dag-status']) assert.ok(commands.includes(name), name);
    const emptyView = await graphRequest(parentId);
    assert.equal(emptyView.status, 200);
    const empty = await emptyView.json();
    assert.equal(empty.sessionId, parentId);
    assert.equal(empty.status, 'no-plan');
    assert.deepEqual(empty.nodes, []);
    const emptyStatus = await executeCommand('/dag-status');
    assert.equal(emptyStatus.result.kind, 'success');
    assert.match(emptyStatus.result.text, /no graph/i);
    assert.equal((await executeCommand('/dag-ulw')).result.kind, 'error');
    assert.equal(parent.session.deriveMessages().filter(message => message.source?.kind === 'user').length, 0);

    const commandLine = '/dag-ulw ' + plan.goal;
    const launched = await executeCommand(commandLine);
    assert.equal(launched.result.kind, 'success');
    const messages = await waitForReply(parent, done, 60000);
    const submissions = messages.filter(message => message.source?.kind === 'user');
    assert.equal(submissions.length, 1, 'The native command must send exactly one user request to the coordinator');
    assert.equal(plainText(submissions[0].content), commandLine);

    const status = events.findLast(event => event.id === parentId && event.name === 'omd_graph' && event.args.action === 'status');
    const { nodes, verified } = JSON.parse(status.result.value);
    assert.equal(verified, true);
    assert.deepEqual(nodes.map(node => node.state), ['reported', 'reported', 'reported']);
    assert.equal(new Set(nodes.map(node => node.native.childSessionId)).size, 3);
    const [scan, fix, check] = nodes;
    const calls = node => events.filter(event => event.id === node.native.childSessionId);
    const tools = node => calls(node).map(event => [event.preset, event.name]);
    assert.deepEqual(tools(scan), [['omd-research', 'omd_pe_info']]);
    assert.deepEqual(tools(fix), [['omd-worker', 'read'], ['omd-worker', 'edit']]);
    assert.deepEqual(tools(check), [['omd-worker', shell]]);
    assert.equal(scan.evidence, digest);
    const [verifiedCommand] = calls(check);
    assert.equal(verifiedCommand.result.value.exitCode, 0);
    assert.equal(check.verification.evidence.callId, verifiedCommand.callId);
    assert.equal(check.verification.evidence.runId, check.native.runId);
    const summary = await executeCommand('/dag-status');
    assert.equal(summary.result.kind, 'success');
    assert.match(summary.result.text, /verified/);
    assert.match(summary.result.text, /3\/3/);
    const view = await graphRequest(parentId, { checkRevision: true });
    assert.equal(view.status, 200);
    const dashboard = await view.json();
    assert.equal(dashboard.sessionId, parentId);
    assert.equal(dashboard.status, 'verified');
    assert.equal(dashboard.verified, true);
    assert.ok(typeof dashboard.graphVersion === 'string' && dashboard.graphVersion.length > 0);
    assert.deepEqual(dashboard.nodes.map(node => [node.id, node.state, node.deps, node.writeScopes]), [
      ['scan', 'reported', [], []], ['fix', 'reported', ['scan'], ['cli.cjs']], ['check', 'reported', ['fix'], []],
    ]);
    assert.equal(dashboard.nodes[0].evidence, digest);
    assert.equal((await graphRequest(scan.native.childSessionId)).status, 404);
    assert.equal((await graphRequest(randomUUID())).status, 404);
    assert.ok((await graphRequest(parentId, { method: 'POST' })).status >= 400);
    const refreshed = await graphRequest(parentId);
    assert.equal(refreshed.status, 200);
    assert.equal((await refreshed.json()).graphVersion, dashboard.graphVersion);
    assert.equal(readFileSync(join(root, 'cli.cjs'), 'utf8'), "console.log('" + digest + "');\n");
    const gitOutput = execFileSync('git', ['diff', '--name-only'], { cwd: root, encoding: 'utf8' });
    assert.equal(gitOutput.trim(), 'cli.cjs');
    assert.equal(execFileSync(process.execPath, ['cli.cjs'], { cwd: root, encoding: 'utf8' }).trimEnd(), digest);

    writeFileSync(join(root, 'cli.cjs'), "console.log('changed since verification');\n");
    const recheck = await graphRequest(parentId, { checkRevision: true });
    assert.equal(recheck.status, 200);
    const stale = await recheck.json();
    assert.equal(stale.status, 'needs-attention');
    assert.equal(stale.verified, false);
    assert.equal(stale.graphVersion, dashboard.graphVersion);
    assert.equal(stale.nodes[2].verification.reason, 'revision-stale-or-unavailable');

    await handle.dispose();
    handle = undefined;
    const archived = await graphRequest(parentId);
    assert.equal(archived.status, 200);
    assert.equal((await archived.json()).graphVersion, dashboard.graphVersion);
    assert.equal(ctx.agents.get(parentId), undefined, 'Viewing a stored graph must leave its parent inactive');
    console.error('DSH Web: /dag-ulw ran PE inspection, a CLI edit and verification. /dag-status and the graph view confirmed the three lanes.');
  } finally {
    await handle?.dispose();
    for (const dispose of disposers.reverse()) dispose();
    rmSync(root, { recursive: true, force: true });
  }
}
