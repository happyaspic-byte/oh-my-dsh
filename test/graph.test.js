import test from 'node:test';
import assert from 'node:assert/strict';
import {createGraph,claim,attach,report,retry,cancel,status,normalizeScope,overlap,refreshReservation} from '../lib/graph.js';
import {validateConfig,routesFor} from '../lib/config.js';
const read=(id,deps=[])=>({id,task:`inspect ${id}`,kind:'read',category:'explore',deps});
const write=(id,scope,deps=[])=>({id,task:`implement ${id}`,kind:'write',category:'deep',writeScopes:[scope],deps});
const verify=(id,deps)=>({id,task:'execute independent tests',kind:'verify',category:'test',deps});
const plan=(...nodes)=>({goal:'test goal',nodes});
const finish=(g,id)=>report(attach(g,{id,child:`child-${id}-${g.nodes.find(n=>n.id===id).attempts}`}),{id,outcome:'reported',evidence:'Native result reported, not certified',settled:true});

test('default config inherits session, two lanes, two attempts',()=>{const cfg=validateConfig();assert.equal(cfg.maxParallel,2);assert.equal(cfg.maxAttempts,2);assert.deepEqual(routesFor(cfg,'deep'),[{inherit:true}]);});
test('reject bad config, duplicate and partial model routes',()=>{for(const config of [{maxParallel:0},{maxAttempts:9},{routes:{unknown:[]}},{routes:{deep:[{provider:'p'}]}},{routes:{deep:[{provider:'p',model:'m',effort:'extreme'}]}},{routes:{deep:[{provider:'p',model:'m'},{provider:'p',model:'m'}]}}])assert.throws(()=>validateConfig(config));});
test('reject cyclic graph',()=>assert.throws(()=>createGraph(plan(read('a',['b']),read('b',['a']))),/cycle/));
test('reject missing dependency and duplicate nodes',()=>{assert.throws(()=>createGraph(plan(read('a',['x']))),/dependency/);assert.throws(()=>createGraph(plan(read('a'),read('a'))),/duplicate/);});
test('reject empty plans, invalid id, missing verify node',()=>{assert.throws(()=>createGraph(plan()),/no nodes/);assert.throws(()=>createGraph(plan(read('../a'))),/invalid/);assert.throws(()=>createGraph(plan(write('a','src'))),/verification/);});
test('all writes require downstream verification',()=>{assert.throws(()=>createGraph(plan(write('a','a'),write('b','b'),verify('v',['a']))),/b: add/);assert.doesNotThrow(()=>createGraph(plan(write('a','a'),read('b',['a']),verify('v',['b']))));});
test('reject unsafe or ambiguous path declarations',()=>{for(const scope of ['/tmp','../x','a/../b','a//b','C:\\tmp','src/*','x\nq','src/[a]'])assert.throws(()=>normalizeScope(scope));assert.equal(normalizeScope('Src/API/'),'src/api');});
test('conflict checks parent, case, exact and independent paths',()=>{assert.equal(overlap('src','src/api'),true);assert.equal(overlap('.','anything'),true);assert.equal(overlap('src/a','src/ab'),false);assert.equal(overlap('src/a','src/a'),true);});
test('dependencies block until settled report',()=>{let g=createGraph(plan(read('a'),read('b',['a'])));let c=claim(g,{count:2});assert.deepEqual(c.claimed.map(n=>n.id),['a']);assert.equal(status(c.graph).nodes[1].state,'blocked');g=finish(c.graph,'a');c=claim(g);assert.deepEqual(c.claimed.map(n=>n.id),['b']);});
test('disjoint writes run concurrently, conflicting declared scopes do not',()=>{let g=createGraph(plan(write('a','src'),write('b','SRC/api'),write('c','docs'),verify('v',['a','b','c'])),{maxParallel:3});let c=claim(g,{count:3});assert.deepEqual(c.claimed.map(n=>n.id),['a','c']);g=finish(c.graph,'a');c=claim(g,{count:3});assert.deepEqual(c.claimed.map(n=>n.id),['b']);});
test('honor provider concurrency caps',()=>{let g=createGraph(plan(read('a'),read('b'),read('c')),{maxParallel:3,providerLimits:{local:1},routes:{explore:[{provider:'local',model:'m'}]}});let c=claim(g,{count:3});assert.equal(c.claimed.length,1);assert.equal(c.claimed[0].route.provider,'local');assert.equal(claim(c.graph).claimed.length,0);});
test('report needs settled native handle and cannot assert verified',()=>{let g=claim(createGraph(plan(read('a')))).graph;assert.throws(()=>report(g,{id:'a',outcome:'reported',settled:true,evidence:'ok'}),/attach/);g=attach(g,{id:'a',child:'agent-1'});assert.throws(()=>report(g,{id:'a',outcome:'reported',settled:false,evidence:'ok'}),/settled/);assert.throws(()=>report(g,{id:'a',outcome:'verified',settled:true,evidence:'ok'}),/cannot certify/);});
test('native child handles unique across lanes and attempts',()=>{let g=claim(createGraph(plan(read('a'),read('b'))),{count:2}).graph;g=attach(g,{id:'a',child:'agent-1'});assert.throws(()=>attach(g,{id:'b',child:'agent-1'}),/already assigned/);});
test('provider failures use configured fallback only on explicit retry',()=>{let g=createGraph(plan(read('a')),{maxAttempts:2,routes:{explore:[{provider:'a',model:'m'},{provider:'b',model:'n'}]}});g=claim(g).graph;g=report(g,{id:'a',outcome:'failed',failureKind:'provider',settled:true,evidence:'provider rejected'});assert.equal(status(g).nodes[0].route.provider,'a');g=retry(g,{id:'a'});let c=claim(g);assert.equal(c.claimed[0].route.provider,'b');g=report(c.graph,{id:'a',outcome:'failed',failureKind:'provider',settled:true,evidence:'provider rejected'});assert.throws(()=>retry(g,{id:'a'}),/budget/);});
test('task error retry preserves route',()=>{let g=claim(createGraph(plan(read('a')),{routes:{explore:[{provider:'p',model:'a'},{provider:'p',model:'b'}]}})).graph;g=report(g,{id:'a',outcome:'failed',failureKind:'task',settled:true,evidence:'task failure'});g=retry(g,{id:'a'});assert.equal(claim(g).claimed[0].route.model,'a');});
test('cancel does not release a running lane',()=>{let g=claim(createGraph(plan(read('a'),read('b',['a'])))).graph;assert.throws(()=>cancel(g,{id:'a'}),/native child/);g=cancel(g,{id:'b'});assert.equal(status(g).nodes[1].state,'cancelled');});
test('failed prerequisite blocks dependents',()=>{let g=claim(createGraph(plan(read('a'),read('b',['a'])))).graph;g=report(g,{id:'a',outcome:'failed',failureKind:'task',settled:true,evidence:'failed'});assert.deepEqual(claim(g,{count:2}).claimed,[]);assert.equal(status(g).nodes[1].state,'blocked');});
test('reported completion is explicitly not verified',()=>{let g=claim(createGraph(plan(write('a','src'),verify('v',['a'])))).graph;g=finish(g,'a');g=claim(g).graph;g=finish(g,'v');let s=status(g);assert.equal(s.status,'reported-complete');assert.equal(s.verified,false);});
test('operations preserve prior graph snapshots',()=>{let g=createGraph(plan(read('a')));let c=claim(g);assert.equal(g.nodes[0].state,'planned');assert.equal(c.graph.nodes[0].state,'running');});

test('a descendant cannot bypass a verification prerequisite whose evidence is missing', () => {
  const gate = {...verify('v', []), verify:{command:'node run-test.js'}};
  const graph = createGraph(plan(gate, read('middle',['v']), read('last',['middle'])));
  // An existing persisted dependency chain may predate a worktree change.
  graph.nodes[0].state = 'reported';
  graph.nodes[1].state = 'reported';
  assert.equal(status(graph).nodes[2].state, 'blocked');
  assert.deepEqual(claim(graph).claimed, []);
  assert.equal(retry(graph, {id:'v'}).nodes[0].state,'planned');
  graph.nodes[2].state = 'running';
  assert.throws(() => refreshReservation(graph,'last'), {code:'OMD_DEFERRED'});
});
