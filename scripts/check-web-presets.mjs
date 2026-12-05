import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runProfile } from '@deepseek-ai/dsh/profile-boot';
import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot';
import { checkNativePipeline } from './check-native-pipeline.mjs';
import { checkNativeStartup } from './check-native-startup.mjs';
import { checkModelSettings } from './check-model-settings.mjs';
import { checkNativeVerification } from './check-native-verification.mjs';
import { checkNativeCapacity, flashRoute, localRoute } from './check-native-capacity.mjs';
import { checkNativeRead, readChildRoute } from './check-native-read.mjs';

const expected = ['oh-my-dsh', 'omd-research', 'omd-worker'];
// These overlays belong only to the disposable profile boot. A real child
// provider can be supplied by the host's environment or an explicit overlay.
const configDir = join(process.env.DSH_HOME, 'oh-my-dsh');
await mkdir(configDir, { recursive: true });
await writeFile(join(configDir, 'config.json'), JSON.stringify({
  maxParallel: 3,
  providerLimits: { [localRoute.provider]: 1 },
  models: { qwen: localRoute.model },
  routes: { explore: [readChildRoute()] },
}), { flag: 'wx' });
const selectionPatch = join(process.env.DSH_HOME, 'test-model-selection.patch.yml');
await writeFile(selectionPatch, JSON.stringify([{
  id: 'subagent-model-selection-settings',
  config: { enabled: true, allowedModels: [readChildRoute(), localRoute, flashRoute] },
}]), { flag: 'wx' });
const patchFiles = [process.env.OMD_E2E_PROVIDER_PATCH, selectionPatch].filter(Boolean);
const { ctx, shutdown } = await runProfile({
  environment: loadLayeredEnv('dsh'),
  profile: 'web',
  patchFiles,
  args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
});

let exitCode = 0;
try {
  const registry = ctx.agentPresets;
  assert.equal(registry.defaultId, 'standard');

  // The plugin registers its presets asynchronously during host startup.
  const deadline = Date.now() + 15000;
  let roster = await registry.list();
  while (!expected.every(id => roster.some(row => row.id === id)) && Date.now() < deadline) {
    await delay(100);
    roster = await registry.list();
  }
  for (const id of expected) {
    const row = roster.find(preset => preset.id === id);
    assert.ok(row, `Missing DSH preset: ${id}`);
    assert.equal(row.broken, undefined, `${id}: ${row.broken}`);
  }

  const scope = await registry.acquireScope('oh-my-dsh');
  try {
    for (const name of ['omd_graph', 'omd_research', 'omd_worker', 'list_subagent_models']) {
      assert.ok(ctx.tools.get(name, scope.key), `Missing parent tool: ${name}`);
    }
  } finally {
    await scope[Symbol.asyncDispose]();
  }
  console.error(`DSH Web: ${expected.join(', ')} active, four parent tools visible, default standard.`);
  await checkNativeRead(ctx);
  await checkModelSettings(ctx);
  await checkNativeCapacity(ctx);
  await checkNativeVerification(ctx);
  await checkNativePipeline(ctx);
  await checkNativeStartup(ctx);
} catch (error) {
  exitCode = 1;
  console.error(error);
} finally {
  await shutdown.shutdown(exitCode);
}
