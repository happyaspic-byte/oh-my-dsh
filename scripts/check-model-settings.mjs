import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localRoute, flashRoute } from './check-native-capacity.mjs';

// Use the same authenticated shared-channel handler as the Web settings card.
// The capacity probe subsequently dispatches real native children on these saved routes.
export async function checkModelSettings(ctx) {
  const entry = ctx.clientModules.graph().entries.find(row => row.id === '@happyaspic-byte/oh-my-dsh');
  assert.ok(entry, 'The packed plugin must advertise a browser settings entry');
  const bundleUrl = new URL(entry.url, 'http://localhost/');
  const bundle = await ctx.clientModules.fetchBundle(new Request(bundleUrl));
  assert.equal(bundle.status, 200, 'The advertised browser module must be loadable');
  await bundle.body.cancel();
  for (const file of ['client.graph.js', 'client.graph-layout.js']) {
    const url = new URL(entry.id + '/' + file, bundleUrl);
    url.searchParams.set('rev', entry.rev);
    const chunk = await ctx.clientModules.fetchBundle(new Request(url));
    assert.equal(chunk.status, 200, 'Missing graph tab chunk: ' + file);
    await chunk.body.cancel();
  }

  const handler = ctx.connection.createSharedFetchHandler('/api');
  const endpoint = 'http://localhost/api/omd/model-settings';
  const read = () => handler.fetch(new Request(endpoint), ctx.connection.browserPeer);
  const save = (revision, changes) => handler.fetch(new Request(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision, changes }),
  }), ctx.connection.browserPeer);

  const initial = await read();
  assert.equal(initial.status, 200);
  const before = await initial.json();
  assert.ok(before.categories.includes('architect'));
  assert.equal(before.models.qwen, localRoute.model);
  const choices = { architect: { use: 'qwen' }, synthesize: flashRoute };
  const changed = await save(before.revision, choices);
  assert.equal(changed.status, 200);
  const after = await changed.json();
  assert.notEqual(after.revision, before.revision);
  assert.deepEqual(after.routes.architect, [choices.architect]);
  assert.deepEqual(after.routes.synthesize, [flashRoute]);

  const stale = await save(before.revision, { synthesize: null });
  assert.equal(stale.status, 409, 'A stale settings tab cannot overwrite the saved choices');
  const fresh = await (await read()).json();
  assert.deepEqual(fresh.routes, after.routes);
  const stored = JSON.parse(await readFile(join(process.env.DSH_HOME, 'oh-my-dsh', 'config.json'), 'utf8'));
  assert.deepEqual(stored.routes.explore, before.routes.explore);
  assert.deepEqual(stored.providerLimits, { [localRoute.provider]: 1 });
  assert.deepEqual(stored.routes.architect, [choices.architect]);
  assert.deepEqual(stored.routes.synthesize, [flashRoute]);
  console.error('DSH Web: loaded the settings module and persisted category choices through the owner endpoint.');
}
