import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
test('missing host registry fails loudly',()=>assert.throws(()=>registerPresets({}),/registry unavailable/));
