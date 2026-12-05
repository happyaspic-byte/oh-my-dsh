import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createVerificationObserver, normalizeVerification, verificationStatus, workspaceRevision } from '../lib/verification.js';

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'omd-verify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'commit.gpgSign=false', ...args], {stdio:'pipe', env});
  git('init', '-q');
  writeFileSync(join(root, '.gitignore'), 'ignored\n');
  writeFileSync(join(root, 'tracked'), 'initial\n');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'baseline');
  return { root, git };
}

function fixture(root, contract = { command: 'npm test', cwd: '.' }) {
  const node = { state: 'running', attempts: 1, verify: contract, native: { childSessionId: 'child', runId: 'run', stopReason: 'completed' } };
  const agent = { id: 'child' };
  const binding = { projectRoot: root, attempt: 1, ...node.native, verify: contract };
  const observer = createVerificationObserver({
    lookup: caller => caller === agent ? binding : null,
    record: (_binding, evidence) => { node.verificationEvidence = evidence; },
  });
  const exec = { callId: 'host-call', name: 'bash', agent, arguments: { command: contract.command } };
  const value = { kind: 'foreground', exitCode: 0, timedOut: false, signal: null, aborted: false, cwd: root };
  function observe(result, call = exec, during) {
    const returned = observer.execute(call, () => { during?.(); return result; });
    assert.equal(returned, result);
    assert.equal(observer.result(call, result), undefined);
    return node.verificationEvidence;
  }
  return { node, observer, exec, value, observe };
}

test('verification contract preserves the literal command and constrains the working directory', () => {
  assert.equal(normalizeVerification(undefined, 'verify'), undefined);
  assert.deepEqual(normalizeVerification({ command: 'cmd\n' }, 'verify'), { command: 'cmd\n', cwd: '.' });
  for (const value of [{ command: ' ' }, { command: 'x', cwd: '../other' }, { command: 'x', cwd: '/tmp' },
    { command: 'x', cwd: 'C:\\repo' }, { command: 'x', passed: true }, []]) {
    assert.throws(() => normalizeVerification(value, 'verify'));
  }
  assert.throws(() => normalizeVerification({ command: 'x' }, 'read'));
});

test('only the bound child and exact native command can produce a passing result', t => {
  const { root } = repository(t);
  const { node, exec, value, observe, observer } = fixture(root);
  const result = { isError: false, value };
  for (const call of [{ ...exec, agent: { id: 'parent' } }, { ...exec, name: 'other' },
    { ...exec, arguments: { command: 'npm test || true' } }]) {
    assert.equal(observe(result, call), undefined);
  }
  // A caller-supplied tool result or a copy with an identical call ID cannot supply the pre-dispatch snapshot.
  observer.execute(exec, () => result);
  observer.result({ ...exec }, result);
  assert.equal(node.verificationEvidence.passed, false);
  observer.result(exec, result);
  assert.equal(node.verificationEvidence.passed, true);
  const replaced = { ...exec };
  observer.execute(replaced, () => { replaced.arguments = { command: 'true' }; });
  observer.result(replaced, result);
  assert.equal(node.verificationEvidence.reason, 'command-changed');
  observe(result);
  assert.equal(verificationStatus(node, root).verified, false);
  node.state = 'reported';
  assert.equal(verificationStatus(node, root).verified, true);
  const rebound = { ...node, native: { ...node.native, runId: 'another' } };
  assert.equal(verificationStatus(rebound, root).verified, false);
  assert.equal(verificationStatus({ ...node, attempts: 2 }, root).verified, false);
});

test('nonzero exits, tool failures, cancellation, timeout and non-foreground results cannot verify', t => {
  const { root } = repository(t);
  const { node, value, observe } = fixture(root);
  const cases = [
    [{ ...value, exitCode: 3 }, 'unsuccessful-exit'],
    [{ ...value, timedOut: true }, 'timed-out'],
    [{ ...value, aborted: true }, 'cancelled'],
    [{ ...value, signal: 'SIGTERM' }, 'stopped'],
    [{ ...value, stopped: 'interrupted' }, 'stopped'],
    [{ ...value, kind: 'promoted' }, 'no-foreground-result'],
    [{ ...value, kind: 'background' }, 'no-foreground-result'],
    [{ ...value, timedOut: undefined }, 'unsuccessful-exit'],
    [{ ...value, sandbox: { denied: true } }, 'sandbox-failure'],
    [{ ...value, cwd: dirname(root) }, 'wrong-working-directory'],
  ];
  for (const [output, reason] of cases) {
    const evidence = observe({ isError: false, value: output });
    assert.equal(evidence.reason, reason);
    assert.equal(evidence.passed, false);
  }
  assert.equal(observe({ isError: true, content: [{ type: 'text', text: 'PASS' }] }).reason, 'tool-error');
  assert.equal(observe({ isError: true, error: { info: { code: 'ABORTED' } } }).reason, 'cancelled');
  node.state = 'reported';
  assert.equal(verificationStatus(node, root).verified, false);
});

test('dirty files, staged changes, untracked contents, and HEAD changes invalidate evidence', t => {
  const { root, git } = repository(t);
  const changed = join(root, 'tracked');
  const untracked = join(root, 'new');
  writeFileSync(changed, 'dirty A');
  writeFileSync(untracked, 'new-A');
  const { node, value, observe } = fixture(root);
  const result = { isError: false, value };
  observe(result);
  node.state = 'reported';
  const verified = () => verificationStatus(node, root).verified;
  assert.equal(verified(), true);
  writeFileSync(join(root, 'ignored'), 'cache');
  assert.equal(verified(), true);
  writeFileSync(changed, 'dirty B');
  assert.equal(verified(), false);
  writeFileSync(changed, 'dirty A');
  assert.equal(verified(), true);
  writeFileSync(untracked, 'new-B');
  assert.equal(verified(), false);
  writeFileSync(untracked, 'new-A');
  git('add', 'tracked');
  assert.equal(verified(), false);
  assert.equal(observe(result).passed, true);
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'change revision');
  assert.equal(verified(), false);
  assert.equal(observe(result, undefined, () => writeFileSync(changed, 'during-test')).reason, 'workspace-changed');
  assert.equal(verified(), false);
});

test('a check can run in a real subdirectory; escaping symlinks and missing Git revisions fail closed', t => {
  const { root } = repository(t);
  const contract = { command: 'npm test', cwd: 'app' };
  const { value, observe } = fixture(root, contract);
  const app = join(root, 'app');
  mkdirSync(app);
  const check = () => observe({ isError: false, value: { ...value, cwd: app } });
  assert.equal(check().passed, true);
  renameSync(app, join(root, 'previous-app'));
  symlinkSync(tmpdir(), app, 'dir');
  assert.equal(check().passed, false);
  rmSync(join(root, '.git'), { recursive: true });
  assert.equal(workspaceRevision(root), null);
});

test('symlinks must resolve to a file covered by the worktree snapshot', t => {
  const { root } = repository(t);
  const link = join(root, 'test-script');
  symlinkSync('tracked', link);
  assert.ok(workspaceRevision(root));
  rmSync(link);
  writeFileSync(join(root, 'ignored'), 'uncovered');
  symlinkSync('ignored', link);
  assert.equal(workspaceRevision(root), null);
  rmSync(link);
  symlinkSync(process.execPath, link);
  assert.equal(workspaceRevision(root), null);
});

test('removing owner execute permission invalidates a previously passing script', {
  skip: process.platform === 'win32',
}, t => {
  const { root } = repository(t);
  const script = join(root, 'check');
  writeFileSync(script, '#!/bin/sh\nexit 0\n');
  chmodSync(script, 0o755);
  const command = './check';
  const run = () => spawnSync('sh', ['-c', command], { cwd: root }).status;
  const { node, value, observe } = fixture(root, { command, cwd: '.' });
  assert.equal(observe({ isError: false, value: { ...value, exitCode: run() } }).passed, true);
  node.state = 'reported';
  assert.equal(verificationStatus(node, root).verified, true);

  chmodSync(script, 0o655);
  if (process.getuid() !== 0) assert.notEqual(run(), 0);
  assert.equal(verificationStatus(node, root).verified, false);
});

test('a check inside an ignored directory or a separate checkout needs its own tracked workspace', t => {
  const { root, git } = repository(t);
  const directory = join(root, 'ignored');
  mkdirSync(directory);
  writeFileSync(join(directory, 'check.js'), 'process.exitCode = 0;\n');
  const command = 'node check.js';
  const run = () => spawnSync(process.execPath, ['check.js'], { cwd: directory }).status;
  function check(projectRoot, cwd) {
    const { value, observe } = fixture(projectRoot, { command, cwd });
    return observe({ isError: false, value: { ...value, cwd: directory, exitCode: run() } });
  }
  assert.equal(run(), 0);
  assert.equal(check(root, 'ignored').passed, false);
  assert.equal(check(directory, '.').passed, false);
  const outerRevision = workspaceRevision(root);
  writeFileSync(join(directory, 'check.js'), 'process.exitCode = 1;\n');
  assert.equal(run(), 1);
  assert.deepEqual(workspaceRevision(root), outerRevision);

  writeFileSync(join(directory, 'check.js'), 'process.exitCode = 0;\n');
  git('-C', directory, 'init', '-q');
  git('-C', directory, 'add', 'check.js');
  git('-C', directory, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'inner');
  assert.equal(check(root, 'ignored').passed, false);
  assert.equal(check(directory, '.').passed, true);
});

test('an ignore rule added outside the worktree invalidates evidence for that working directory', t => {
  const { root } = repository(t);
  const app = join(root, 'app');
  mkdirSync(app);
  const { node, value, observe } = fixture(root, { command: 'node --version', cwd: 'app' });
  observe({ isError: false, value: { ...value, cwd: app } });
  node.state = 'reported';
  assert.equal(verificationStatus(node, root).verified, true);
  writeFileSync(join(root, '.git/info/exclude'), 'app/\n');
  assert.deepEqual(workspaceRevision(root), node.verificationEvidence.revision);
  assert.equal(verificationStatus(node, root).reason, 'revision-stale-or-unavailable');
});
