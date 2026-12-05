import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
const entry = new URL('../' + pkg.exports['./client'], import.meta.url);
let plugin;
vm.runInNewContext(readFileSync(entry, 'utf8'), {window:{__ModuleLoader__:{load(module) {
  assert.equal(module.id, pkg.name);
  plugin = module.factory(id => { assert.equal(id, 'react'); return {}; });
}}}});
const plain = value => JSON.parse(JSON.stringify(value));
const qwen = {provider:'local', model:'Qwen4'};
const flash = {provider:'cloud', model:'Flash'};
const key = route => JSON.stringify([route.provider, route.model]);
const groups = [
  {id:'local', models:[{id:'Qwen4'}]},
  {id:'cloud', models:[{id:'Qwen4'}, {id:'Flash'}]},
];

test('the Web package registers the settings form and the session graph tab', () => {
  const entries = new Map();
  let onCalls = 0;
  const allowed = new Set([...plugin.inject, 'effect', 'on']);
  const ctx = new Proxy({
    slots: {
      inject(name, action) { action(); },
      register(entry, component) { entries.set(entry.name, {entry, component}); },
    },
    locale: {register() { return () => {}; }},
    configForms: {get(ns) { assert.equal(ns, 'subagent-model-selection-settings'); return {}; }},
    remote: {session:{modelCatalog:() => groups}, $on() { onCalls++; return () => {}; }},
    effect(fn) { fn(); }, on() { return () => {}; },
  }, {get(target, property) {
    assert.ok(allowed.has(property), 'service missing from client inject: ' + property);
    return target[property];
  }});
  plugin.apply(ctx);
  const settings = entries.get('settings.section');
  const bundle = entries.get('plugins.bundle.config');
  const graph = entries.get('conversation.view');
  assert.equal(settings.entry.label(), 'Oh My DSH');
  assert.equal(bundle.entry.key, pkg.name);
  assert.equal(settings.component, bundle.component);
  assert.equal(graph.entry.id, 'omd-graph');
  assert.equal(typeof graph.component, 'function');
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'));
  const face = settings.entry.inject();
  assert.equal(face.getCatalog(), groups);
  face.watchCatalog(() => {})();
  assert.equal(onCalls, 2);
});

test('the picker intersects live adapters with exact host-authorized provider and model pairs', () => {
  const policy = {enabled:true, allowedModels:[qwen, flash, {provider:'missing', model:'Qwen4'}]};
  const choices = plugin.authorizedChoices(groups, policy);
  assert.deepEqual([...choices.keys()], [key(qwen), key(flash)]);
  assert.equal(plugin.authorizedChoices(groups, {...policy, enabled:false}).size, 0);
  assert.equal(plugin.authorizedChoices(groups).size, 0);
});

test('staged picks, inheritance and reversions preserve unrelated chains and aliases', () => {
  const routes = {research:[{use:'qwen4'}], deep:[flash, qwen], review:[qwen]};
  const choices = plugin.authorizedChoices(groups, {enabled:true, allowedModels:[qwen,flash]});
  const changes = plugin.stageSelection(routes, {}, ['research','forensics','review'], key(qwen), choices);
  assert.deepEqual(plain(changes), {research:qwen, forensics:qwen});
  const reverted = plugin.stageSelection(routes, changes, ['research'], JSON.stringify(['qwen4']), choices);
  assert.deepEqual(plain(reverted), {forensics:qwen});
  const inherit = plugin.stageSelection(routes, reverted, ['deep','review'], '', choices);
  assert.deepEqual(plain(inherit), {forensics:qwen, deep:null, review:null});
  assert.deepEqual(routes.deep, [flash,qwen]);
});

test('a provider outage cannot make a shared model ID appear unambiguous', () => {
  const second = {provider:'other', model:qwen.model};
  const alias = {use:'q'}, models = {q:qwen.model};
  const policy = {enabled:true, allowedModels:[qwen,second]};
  const choices = plugin.authorizedChoices([groups[0]],policy);
  assert.deepEqual([...choices.keys()],[key(qwen)]);
  assert.deepEqual(plain(plugin.aliasSelection(alias,models,policy,choices)), {message:'ambiguous'});
  assert.deepEqual(plain(plugin.aliasSelection(alias,models,{...policy,allowedModels:[second]},choices)), {message:'unavailable'});
  assert.deepEqual(plain(plugin.aliasSelection(alias,models,{...policy,allowedModels:[qwen]},choices)), {key:key(qwen)});
});
