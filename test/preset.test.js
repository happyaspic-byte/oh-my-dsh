import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {definitions,apply as registerPresets} from '../lib/index.js';
const walk=rows=>rows.flatMap(r=>[r,...(r.group?walk(r.config):[])]);
test('exact target manifest and profile-local bundle',()=>{const p=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));assert.equal(p.engines.dsh,'0.2.2-rc.5');assert.equal(p.private,true);assert.equal(p.dsh.bundle.patch,'./cordis.patch.yml');});
test('distinct preset IDs; research and worker omit native delegation and graph',()=>{let defs=definitions();assert.equal(new Set(defs.map(d=>d.id)).size,3);let parent=walk(defs[0].plugins);let tools=parent.filter(r=>r.config?.toolName);assert.deepEqual(tools.map(t=>t.config.toolName),['omd_research','omd_worker']);for(const r of tools){assert.equal(r.config.maxDepth,1);assert.ok(defs.some(d=>d.id===r.config.agentPreset));}for(const def of defs.slice(1)){const rows=walk(def.plugins);assert.equal(rows.some(r=>r.config?.toolName||r.id==='omd-graph'),false);}assert.equal(walk(defs[1].plugins).some(r=>r.id==='tool-bash'),false);});
test('all preset rows have unique IDs within a composition',()=>{for(const d of definitions()){const ids=walk(d.plugins).map(r=>r.id);assert.equal(new Set(ids).size,ids.length);}});
test('both delegation tools can select a model and share one discovery tool', () => {
  const parent = definitions().find(preset => preset.id === 'oh-my-dsh');
  const delegates = walk(parent.plugins).filter(row => row.config?.toolName);
  assert.ok(delegates.every(row => row.config.modelSelection === true));
  const discovery = delegates.filter(row => row.config.modelDiscovery === true);
  assert.deepEqual(discovery.map(row => row.config.toolName), ['omd_research']);
});
test('missing host registry fails loudly',async()=>assert.rejects(async()=>registerPresets({}),/registry unavailable/));

test('startup reports registration errors and releases presets mounted before the failure', async t => {
  const root = mkdtempSync(join(tmpdir(), 'omd-preset-start-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  for (const row of definitions().flatMap(def => walk(def.plugins))) {
    if (!row.name.startsWith('@deepseek-ai/')) continue;
    const dir = join(root, 'node_modules', row.name);
    mkdirSync(dir, {recursive:true});
    writeFileSync(join(dir, 'index.js'), '');
  }

  const released = [];
  const ctx = {
    loader:{config:{bareModuleBaseUrl:pathToFileURL(join(root, 'host.js')).href}},
    inject() {},
    effect(setup) { return setup(); },
    agentPresets:{async register(definition) {
      if (definition.id === 'omd-worker') throw new Error('Duplicate agent preset: omd-worker');
      return () => released.push(definition.id);
    }},
  };
  await assert.rejects(async () => registerPresets(ctx), /Duplicate agent preset: omd-worker/);
  assert.deepEqual(released, ['omd-research', 'oh-my-dsh']);
});
