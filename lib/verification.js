import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readlinkSync, readSync, realpathSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export function normalizeVerification(raw, kind) {
  if (raw === undefined) return undefined;
  if (kind !== 'verify') throw new Error('only verify nodes accept a verify contract');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.keys(raw).some(key => !['command', 'cwd'].includes(key))) {
    throw new Error('verify requires {command, cwd?}');
  }
  const { command, cwd = '.' } = raw;
  if (typeof command !== 'string' || !command.trim() || command.length > 4000 || command.includes('\0')) {
    throw new Error('verify.command must be a nonempty command of at most 4000 characters');
  }
  if (typeof cwd !== 'string' || cwd.length > 500 || /[\\:\x00-\x1f\x7f]/.test(cwd) ||
      (cwd !== '.' && cwd.split('/').some(part => !part || part === '.' || part === '..'))) {
    throw new Error('verify.cwd must be a literal project-relative directory');
  }
  return { command, cwd };
}

const MAX_BYTES = 256 * 1024 * 1024;
const MAX_FILES = 20000;
const hash = () => createHash('sha256');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const paths = bytes => bytes.length ? utf8.decode(bytes).slice(0, -1).split('\0') : [];

function git(cwd, args) {
  return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', cwd, ...args], {
    stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, maxBuffer: 8 * 1024 * 1024,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  });
}

function worktreeRoot(directory) {
  const path = utf8.decode(git(directory, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '');
  return realpathSync(path);
}

function within(root, path) {
  const delta = relative(root, path);
  return !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep);
}

function expectedCwd(projectRoot, verify) {
  if (!projectRoot || !isAbsolute(projectRoot)) return null;
  try {
    const root = realpathSync(projectRoot);
    const cwd = realpathSync(resolve(root, verify.cwd));
    return within(root, cwd) ? cwd : null;
  } catch {
    return null;
  }
}

// Git's index identifies staged changes. Hash the actual tracked and non-ignored
// untracked files too, including dirty-to-dirty edits and executable-bit changes.
// An unsupported tree never produces a passing stamp.
export function workspaceRevision(projectRoot) {
  if (!projectRoot || !isAbsolute(projectRoot)) return null;
  try {
    const root = worktreeRoot(projectRoot);
    const head = utf8.decode(git(root, ['rev-parse', '--verify', 'HEAD'])).trim();
    const index = git(root, ['ls-files', '--stage', '-z']);
    const files = new Set(paths(git(root, ['ls-files', '--others', '--exclude-standard', '-z'])));
    for (const entry of paths(index)) {
      const tab = entry.indexOf('\t');
      if (tab < 0 || entry.startsWith('160000 ')) return null; // submodule contents require a separate snapshot
      files.add(entry.slice(tab + 1));
    }
    if (files.size > MAX_FILES) return null;
    const tree = hash().update(hash().update(index).digest());
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytes = 0;
    for (const name of [...files].sort()) {
      const file = resolve(root, name);
      if (!within(root, file)) return null;
      tree.update(name).update('\0');
      let stat;
      try {
        // A replaced directory may now be a link outside the repository.
        if (realpathSync(dirname(file)) !== dirname(file)) return null;
        stat = lstatSync(file);
      } catch (err) {
        if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
        tree.update('deleted\0');
        continue;
      }
      if (stat.isSymbolicLink()) {
        const target = realpathSync(file);
        const targetName = relative(root, target).split(sep).join('/');
        if (!within(root, target) || !files.has(targetName)) return null;
        tree.update('link\0').update(targetName).update('\0').update(readlinkSync(file, { encoding: 'buffer' })).update('\0');
        continue;
      }
      if (!stat.isFile() || bytes + stat.size > MAX_BYTES) return null;
      const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const opened = fstatSync(fd);
        if (!opened.isFile()) return null;
        const executableBits = opened.mode & 0o111;
        tree.update(executableBits ? `executable-${executableBits.toString(8)}\0` : 'file\0');
        const content = hash();
        let count;
        while ((count = readSync(fd, buffer)) > 0) {
          bytes += count;
          if (bytes > MAX_BYTES) return null;
          content.update(buffer.subarray(0, count));
        }
        tree.update(content.digest());
      } finally {
        closeSync(fd);
      }
    }
    return { head, tree: tree.digest('hex'), root };
  } catch {
    return null;
  }
}

// The command may run below the project root, including inside a nested
// checkout or an ignored build directory whose files the outer stamp omits.
function revisionAtCwd(projectRoot, cwd, revision = workspaceRevision) {
  const snapshot = revision(projectRoot);
  if (!snapshot || snapshot.root === cwd) return snapshot;
  try {
    if (worktreeRoot(cwd) !== snapshot.root) return null;
  } catch {
    return null;
  }
  try {
    git(cwd, ['check-ignore', '--quiet', '--', '.']);
    return null;
  } catch (error) {
    // check-ignore exits 1 for a directory that is included in the worktree.
    return error.status === 1 ? snapshot : null;
  }
}

function sameRevision(a, b) {
  return Boolean(a && b && a.head === b.head && a.tree === b.tree);
}

function outcome(exec, result, value, cwd, expected, before, after) {
  if (exec.signal?.aborted || value?.aborted || result.error?.info?.code === 'ABORTED') return 'cancelled';
  if (result.isError !== false) return 'tool-error';
  if (value?.kind !== 'foreground') return 'no-foreground-result';
  if (value.timedOut) return 'timed-out';
  if (value.signal !== null || value.stopped !== undefined) return 'stopped';
  if (value.sandbox?.denied || value.sandbox?.runnerFailed) return 'sandbox-failure';
  if (value.exitCode !== 0 || value.timedOut !== false || value.aborted !== false) return 'unsuccessful-exit';
  if (!cwd || cwd !== expected) return 'wrong-working-directory';
  if (!before || !after) return 'revision-unavailable';
  return sameRevision(before, after) ? 'command-passed' : 'workspace-changed';
}

// DSH exposes the canonical execution object at both hooks. Reports, rendered
// content, and caller-supplied call IDs cannot substitute for this pairing.
export function createVerificationObserver({ lookup, record }) {
  const started = new WeakMap();
  function target(exec) {
    if (exec.name !== 'bash' && exec.name !== 'pwsh') return null;
    const binding = lookup(exec.agent);
    return binding?.verify && binding.verify.command === exec.arguments?.command ? binding : null;
  }
  return {
    execute(exec, next) {
      const binding = target(exec);
      if (binding) {
        const cwd = expectedCwd(binding.projectRoot, binding.verify);
        started.set(exec, { binding, cwd, revision: cwd && revisionAtCwd(binding.projectRoot, cwd) });
      }
      return next();
    },
    result(exec, result) {
      const start = started.get(exec);
      started.delete(exec);
      const binding = start?.binding ?? target(exec);
      if (!binding) return;
      const value = result.value;
      let cwd = null;
      if (typeof value?.cwd === 'string' && isAbsolute(value.cwd)) {
        try { cwd = realpathSync(value.cwd); } catch { /* rejected below */ }
      }
      const expected = expectedCwd(binding.projectRoot, binding.verify);
      const after = start?.revision && start.cwd === expected && expected === cwd ? revisionAtCwd(binding.projectRoot, cwd) : null;
      const reason = exec.arguments?.command !== binding.verify.command ? 'command-changed' :
        outcome(exec, result, value, cwd, expected, start?.revision, after);
      record(binding, {
        source: 'dsh:tools/result', childSessionId: binding.childSessionId, runId: binding.runId,
        attempt: binding.attempt, callId: exec.callId, tool: exec.name, command: binding.verify.command, cwd,
        exitCode: value?.exitCode ?? null, signal: value?.signal ?? null, timedOut: value?.timedOut ?? null,
        aborted: reason === 'cancelled' || (value?.aborted ?? null), revision: after,
        passed: reason === 'command-passed', reason,
      });
    },
  };
}

export function verificationStatus(node, projectRoot, revision = workspaceRevision) {
  const evidence = node.verificationEvidence ?? null;
  let reason;
  if (!node.verify) reason = 'no-command-required';
  else if (!evidence) reason = 'no-native-result';
  else if (evidence.source !== 'dsh:tools/result' || evidence.command !== node.verify.command ||
      node.attempts !== evidence.attempt || !node.native?.runId || node.native.runId !== evidence.runId ||
      !node.native.childSessionId || node.native.childSessionId !== evidence.childSessionId) reason = 'different-attempt';
  else if (evidence.passed !== true || evidence.reason !== 'command-passed' || evidence.exitCode !== 0 ||
      evidence.aborted !== false || evidence.timedOut !== false || evidence.signal !== null) {
    reason = evidence.reason && evidence.reason !== 'command-passed' ? evidence.reason : 'invalid-result';
  }
  else if (node.state !== 'reported' || node.native.stopReason !== 'completed') reason = 'lane-not-complete';
  else if (!evidence.cwd || evidence.cwd !== expectedCwd(projectRoot, node.verify)) reason = 'wrong-working-directory';
  else if (revision === null) reason = 'revision-not-checked';
  else if (!sameRevision(evidence.revision, revisionAtCwd(projectRoot, evidence.cwd, revision))) reason = 'revision-stale-or-unavailable';
  else reason = 'command-passed';
  return { verified: reason === 'command-passed', reason, evidence };
}
