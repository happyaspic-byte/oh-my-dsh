import test from 'node:test';
import assert from 'node:assert/strict';
import { lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configuredRoutesFor, loadConfigDocument, routesFor, saveConfigDocument, validateConfig } from '../lib/config.js';
import { allowedModelRoutes } from '../lib/route-profiles.js';

const qwen = {provider:'local', model:'vendor/q4'};
const flash = {provider:'gateway', model:'flash'};
const template = JSON.parse(readFileSync(new URL('../examples/config-rea-coding.json',import.meta.url),'utf8'));

test('the portable template requires only two model IDs and preserves inheritance elsewhere', () => {
  const config = validateConfig({...template, models:{qwen4:qwen.model, flash:flash.model}});
  for (const category of ['explore','research','forensics','review','test']) {
    assert.deepEqual(routesFor(config,category,[qwen,flash]),[qwen]);
  }
  for (const category of ['architect','deep']) assert.deepEqual(routesFor(config,category,[qwen,flash]),[flash]);
  assert.deepEqual(routesFor(config,'writing'),[{inherit:true}]);
  assert.deepEqual(configuredRoutesFor(config,'deep'),[{use:'flash'}]);
  assert.deepEqual(validateConfig(config),config);
});

test('named routes reject unknown, unavailable and ambiguous models and never guess a provider', () => {
  const config = validateConfig({...template, models:{qwen4:qwen.model, flash:flash.model}});
  assert.throws(() => routesFor(config,'forensics'), /current DSH session/);
  assert.throws(() => routesFor(config,'forensics',[flash]), /unavailable/);
  assert.throws(() => routesFor(config,'forensics',[{...qwen,model:'vendor/Q4'}]), /unavailable/);
  assert.throws(() => routesFor(config,'forensics',[qwen,{...qwen,provider:'remote'}]), /several allowed providers/);
  assert.throws(() => validateConfig({routes:{deep:[{use:'constructor'}]}}), /unknown model alias/);
  assert.throws(() => validateConfig({models:{x:'a'},routes:{deep:[{use:'x',provider:'p'}]}}), /unknown field/);
});

test('named and provider-qualified routes coexist in existing fallback chains', () => {
  const config = validateConfig({
    models:{q:qwen.model}, routes:{deep:[{use:'q',effort:'low'},flash],review:[qwen]},
  });
  assert.deepEqual(routesFor(config,'deep',() => [qwen]),[{...qwen,effort:'low'},flash]);
  assert.deepEqual(routesFor(config,'review',() => assert.fail('unexpected policy lookup')),[qwen]);
  const duplicate = validateConfig({models:{q:qwen.model},routes:{test:[{use:'q'},qwen]}});
  assert.deepEqual(routesFor(duplicate,'test',[qwen]),[qwen]);
});

test('the same first native policy as DSH owns the possible providers, with only parent fallback when absent', () => {
  const policy = allowedModels => ({type:'subagent/model-selection-policy',data:{allowedModels}});
  const agent = (...events) => ({session:{snapshotEvents:() => events}});
  const parent = () => ({...flash,more:'context'});
  assert.deepEqual(allowedModelRoutes(agent({type:'turn/start'}),parent),[flash]);
  assert.deepEqual(allowedModelRoutes(agent(policy([qwen]),policy([flash])),parent),[qwen]);
  assert.throws(() => allowedModelRoutes(agent(policy([])),parent), /Invalid DSH/);
  assert.throws(() => allowedModelRoutes(agent(policy([{}])),parent), /Invalid DSH/);
  assert.throws(() => allowedModelRoutes(agent(policy([qwen,qwen])),parent), /duplicate route/);
  assert.deepEqual(allowedModelRoutes(agent(),() => ({})),[]);
});

test('a stale browser or external edit is preserved, and an invalid file is never overwritten', t => {
  const dir = mkdtempSync(join(tmpdir(),'omd-model-settings-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'nested','config.json');
  assert.equal(loadConfigDocument(path).revision,null);
  const saved = saveConfigDocument(template,null,path);
  assert.deepEqual(loadConfigDocument(path),saved);
  assert.throws(() => saveConfigDocument({},null,path),{code:'OMD_CONFIG_CONFLICT'});
  const changed = {...saved.config,maxParallel:3};
  writeFileSync(path,JSON.stringify(changed));
  assert.throws(() => saveConfigDocument({},saved.revision,path),{code:'OMD_CONFIG_CONFLICT'});
  assert.deepEqual(loadConfigDocument(path).config,changed);
  writeFileSync(path,'malformed');
  assert.throws(() => saveConfigDocument({},saved.revision,path), /OMD config/);
  assert.equal(readFileSync(path,'utf8'),'malformed');
  assert.throws(() => saveConfigDocument({models:{qwen:3}},null,join(dir,'other','config.json')), /model ID/);
});

test('saving a linked config keeps both the link and the edited target', t => {
  const dir = mkdtempSync(join(tmpdir(), 'omd-linked-settings-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const target = join(dir, 'dotfiles.json'), path = join(dir,'config.json');
  writeFileSync(target, '{"maxParallel":3}');
  symlinkSync('dotfiles.json',path,'file');
  const before = loadConfigDocument(path);
  const saved = saveConfigDocument({...before.config,maxParallel:4},before.revision,path);
  assert.equal(lstatSync(path).isSymbolicLink(), true);
  assert.deepEqual(loadConfigDocument(target), saved);
  writeFileSync(target, '{"maxParallel":5}');
  assert.equal(loadConfigDocument(path).config.maxParallel, 5);
  assert.throws(() => saveConfigDocument(before.config,saved.revision,path),{code:'OMD_CONFIG_CONFLICT'});
  rmSync(target);
  assert.throws(() => saveConfigDocument({},null,path), /missing file/);
  assert.equal(lstatSync(path).isSymbolicLink(), true);
});
