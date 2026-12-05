import { importHostModule } from './parent-route.js';
import { lookupNativeAttempt } from './lifecycle.js';
import { readGraph, writeGraph } from './store.js';
import { createVerificationObserver } from './verification.js';

export const name = 'omd-verification';
export const inject = ['tools', 'loader', 'fs'];

export async function apply(ctx) {
  // The shell may be backed by a remote process exposing identical path strings.
  // Only certify the pinned local executor (and its native sandbox subclass)
  // running over the local subprocess service with a shared filesystem mapping.
  const shellPackage = process.platform === 'win32' ? 'dsh-pwsh-local' : 'dsh-bash-local';
  const backends = await Promise.all([shellPackage, 'dsh-subprocess-local'].map(async name => {
    try { return (await importHostModule(ctx, '@deepseek-ai/' + name)).default; }
    catch { return null; }
  }));
  const [LocalShell, LocalSubprocess] = backends;
  const observer = createVerificationObserver({
    lookup(agent) {
      const bound = lookupNativeAttempt(agent);
      if (!bound?.node.verify || bound.node.state !== 'running') return null;
      const root = bound.graph.projectRoot;
      const local = LocalShell && LocalSubprocess && ctx.get('shell') instanceof LocalShell &&
        ctx.get('subprocess') instanceof LocalSubprocess && typeof root === 'string' &&
        ctx.fs.processPathFromHostPath(root) === root;
      return {
        parentSessionId: bound.parentSessionId, nodeId: bound.node.id, runId: bound.runId,
        childSessionId: bound.childSessionId, attempt: bound.attempt,
        verify: bound.node.verify, projectRoot: local ? root : null,
      };
    },
    record(binding, evidence) {
      // Other graph actions can run while this tool is pending. Update only
      // the same native attempt in the latest graph, within one synchronous turn.
      const graph = readGraph(binding.parentSessionId);
      const node = graph?.nodes.find(item => item.id === binding.nodeId);
      if (node?.state !== 'running' || node.attempts !== binding.attempt ||
          node.native?.runId !== binding.runId || node.native?.childSessionId !== binding.childSessionId) return;
      node.verificationEvidence = evidence;
      writeGraph(binding.parentSessionId, graph);
    },
  });
  ctx.on('tools/execute', observer.execute);
  ctx.on('tools/result', observer.result);
}
