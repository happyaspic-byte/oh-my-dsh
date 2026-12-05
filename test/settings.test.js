import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {configPath, loadConfigDocument} from '../lib/config.js';
import {registerModelSettings} from '../lib/settings.js';

function setup(t) {
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'omd-settings-'));
  const home = process.env.DSH_HOME;
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    rmSync(home, {recursive:true, force:true});
  });
  let route;
  registerModelSettings({connection:{fetch:{register(entry){ route = entry; }}}});
  assert.equal(route.path, '/api/omd/model-settings');
  assert.deepEqual(route.methods, ['GET','POST']);
  const url = 'http://localhost' + route.path;
  return {
    read: () => route.fetch(new Request(url)),
    save: (document, type = 'application/json') => route.fetch(new Request(url, {
      method:'POST', headers:{'content-type':type}, body:JSON.stringify(document),
    })),
    install: value => {
      mkdirSync(join(home,'oh-my-dsh'), {recursive:true});
      writeFileSync(configPath(), typeof value === 'string' ? value : JSON.stringify(value));
    },
  };
}

test('the settings page reads defaults and saves the model shared with the graph loader', async t => {
  const api = setup(t);
  const initial = await (await api.read()).json();
  assert.equal(initial.revision, null);
  assert.ok(initial.categories.includes('forensics'));
  assert.deepEqual(initial.routes, {});
  const unchanged = await api.save({revision:null, changes:{quick:null}});
  assert.equal((await unchanged.json()).revision, null);
  const choice = {provider:'gateway', model:'qwen-live'};
  const saved = await api.save({revision:null, changes:{forensics:choice}});
  assert.equal(saved.status, 200);
  const {revision, routes} = await saved.json();
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(routes.forensics, [choice]);
  assert.deepEqual(loadConfigDocument().config.routes.forensics, [choice]);
  assert.equal((await api.save({revision:null, changes:{deep:choice}})).status, 409);
  assert.deepEqual(loadConfigDocument().config.routes, routes);
  assert.equal((await api.read()).headers.get('cache-control'), 'no-store');
});

test('editing primary routes preserves other categories, aliases, limits and fallback effort', async t => {
  const api = setup(t);
  const qwen = {use:'qwen4', effort:'medium'};
  const flash = {provider:'gateway', model:'flash', effort:'low'};
  const fallback = {provider:'local', model:'spare'};
  api.install({
    models:{qwen4:'qwen-id'},
    routes:{deep:[qwen, flash, fallback], research:[qwen], test:[fallback]},
    maxAttempts:3, providerLimits:{gateway:2}, modelLimits:{gateway:{flash:1}},
  });
  const {revision} = await (await api.read()).json();
  const update = await api.save({revision, changes:{deep:{provider:'gateway', model:'flash'}, research:{use:'qwen4'}, test:null}});
  assert.equal(update.status, 200);
  const {config} = loadConfigDocument();
  assert.deepEqual(config.routes.deep, [flash, fallback]);
  assert.deepEqual(config.routes.research, [qwen]);
  assert.equal(config.routes.test, undefined);
  assert.deepEqual(config.models, {qwen4:'qwen-id'});
  assert.deepEqual(config.modelLimits, {gateway:{flash:1}});
  assert.deepEqual(config.providerLimits, {gateway:2});
  assert.equal(config.maxAttempts, 3);
});

test('invalid and stale page edits leave the existing file intact', async t => {
  const api = setup(t);
  api.install({maxParallel:2});
  const before = readFileSync(configPath(),'utf8');
  const {revision} = await (await api.read()).json();
  for (const changes of [{quick:{model:'missing provider'}}, {quick:{use:'missing'}},
                         {deep:{provider:'p', model:'m', effort:'off'}}, JSON.parse('{"__proto__": null}')]) {
    assert.equal((await api.save({revision, changes})).status, 400);
  }
  assert.equal((await api.save({changes:{}})).status, 400);
  assert.equal((await api.save({revision, changes:{}}, 'text/plain')).status, 415);
  assert.equal(readFileSync(configPath(),'utf8'), before);
  api.install({maxParallel:3});
  assert.equal((await api.save({revision, changes:{quick:null}})).status, 409);
  api.install('invalid JSON');
  assert.equal((await api.read()).status, 500);
  assert.equal((await api.save({revision, changes:{}})).status, 500);
  assert.equal(readFileSync(configPath(),'utf8'), 'invalid JSON');
});
