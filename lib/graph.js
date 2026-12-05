import { CATEGORIES, KINDS, routesFor, validateConfig } from './config.js';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const fail = message => { throw new Error(message); };
const ok = node => node.state === 'reported';
const copy = value => structuredClone(value);
const now = () => new Date().toISOString();
function string(v,label,max=2000) { if(typeof v !== 'string'||!v.trim()||v.length>max)fail(`${label} must be a nonempty string <= ${max} chars`); return v.trim(); }
function id(v,label='id') { if(typeof v!=='string'||!ID.test(v))fail(`invalid ${label}`);return v; }
function arr(v,label,max=64) { if(!Array.isArray(v)||v.length>max)fail(`${label} must be an array of <= ${max} items`);return v; }
function exact(o, keys, label) { if(!o||typeof o!=='object'||Array.isArray(o))fail(`${label} must be an object`);for(const k of Object.keys(o))if(!keys.includes(k))fail(`${label}: unknown field ${k}`); }

// Scope declarations are advisory project-relative paths, not OS access control.
export function normalizeScope(value) {
  const s=string(value,'write scope',500);
  if(s==='.') return '.';
  if(s.startsWith('/')||s.includes('\\')||/[\x00-\x1f\x7f:*?\[\]{}]/.test(s))fail(`invalid scope: ${s}`);
  const parts=s.replace(/\/+$/,'').split('/');
  if(parts.some(p=>!p||p==='.'||p==='..'))fail(`scope must be a literal project-relative path: ${s}`);
  // Conservative for the case-insensitive filesystems common on macOS.
  return parts.join('/').normalize('NFC').toLowerCase();
}
export function overlap(a,b) { return a==='.'||b==='.'||a===b||a.startsWith(b+'/')||b.startsWith(a+'/'); }
function normalizeNode(raw,config) {
  exact(raw,['id','task','category','kind','deps','writeScopes'],'node');
  const nodeId=id(raw.id), task=string(raw.task,'task',4000);
  if(!CATEGORIES.includes(raw.category))fail(`unknown category for ${nodeId}`);
  if(!KINDS.includes(raw.kind))fail(`unknown kind for ${nodeId}`);
  const deps=[...new Set(arr(raw.deps??[],'deps').map(v=>id(v,'dependency')))];
  const writeScopes=[...new Set(arr(raw.writeScopes??[],'writeScopes',32).map(normalizeScope))];
  if(raw.kind==='write'&&!writeScopes.length)fail(`${nodeId}: write nodes need declared scopes`);
  if(raw.kind==='read'&&writeScopes.length)fail(`${nodeId}: read nodes cannot declare writes`);
  return {id:nodeId,task,category:raw.category,kind:raw.kind,deps,writeScopes,state:'planned',attempts:0,routeIndex:0,routes:routesFor(config,raw.category),history:[]};
}
export function createGraph(plan, config={}) {
  exact(plan,['goal','nodes'],'plan'); config=validateConfig(config);
  const goal=string(plan.goal,'goal',4000),nodes=arr(plan.nodes,'nodes').map(n=>normalizeNode(n,config));
  if(!nodes.length)fail('plan has no nodes');
  const map=new Map(nodes.map(n=>[n.id,n])); if(map.size!==nodes.length)fail('duplicate node id');
  for(const n of nodes)for(const d of n.deps)if(!map.has(d)||d===n.id)fail(`invalid dependency ${n.id} -> ${d}`);
  const visiting=new Set(),visited=new Set();
  function visit(k){if(visiting.has(k))fail('dependency cycle');if(visited.has(k))return;visiting.add(k);for(const d of map.get(k).deps)visit(d);visiting.delete(k);visited.add(k);}
  for(const n of nodes)visit(n.id);
  function depends(n,target,seen=new Set()){if(seen.has(n.id))return false;seen.add(n.id);return n.deps.includes(target)||n.deps.some(d=>depends(map.get(d),target,seen));}
  // Each write lane needs a separate downstream verification lane.
  for(const n of nodes.filter(n=>n.kind==='write'))if(!nodes.some(v=>v.kind==='verify'&&depends(v,n.id)))fail(`${n.id}: add a dependent verification node`);
  return {schemaVersion:1,goal,createdAt:now(),config,nodes};
}
function nodeFor(g,key){const n=g.nodes.find(n=>n.id===key);if(!n)fail(`unknown node ${key}`);return n;}
function active(g){return g.nodes.filter(n=>n.state==='running');}
function depReady(g,n){return n.deps.every(d=>ok(nodeFor(g,d)));}
function providerKey(n){const r=n.routes[n.routeIndex];return r.provider??'@inherit';}
function capacity(g,n){const running=active(g);if(running.length>=g.config.maxParallel)return false;const key=providerKey(n);const lim=Object.hasOwn(g.config.providerLimits,key)?g.config.providerLimits[key]:g.config.maxParallel;return running.filter(x=>providerKey(x)===key).length<lim;}
function compatible(g,n){return !active(g).some(r=>r.writeScopes.some(a=>n.writeScopes.some(b=>overlap(a,b))));}
function push(n,event){n.history.push({at:now(),...event});}
export function claim(graph, {count=1}={}) {
  if(!Number.isInteger(count)||count<1||count>8)fail('count must be 1..8');
  const g=copy(graph),claimed=[];
  for(const n of g.nodes){
    if(claimed.length>=count)break;
    if(n.state!=='planned'||!depReady(g,n)||!capacity(g,n)||!compatible(g,n))continue;
    if(n.attempts>=g.config.maxAttempts)fail(`attempt budget exhausted for ${n.id}`);
    n.state='running';n.attempts++;delete n.child;delete n.failure;push(n,{event:'claimed',attempt:n.attempts,route:n.routes[n.routeIndex]});
    claimed.push({id:n.id,task:n.task,category:n.category,kind:n.kind,writeScopes:n.writeScopes,route:n.routes[n.routeIndex],tool:n.kind==='read'?'omd_research':'omd_worker',attempt:n.attempts,dependencies:n.deps.map(d=>({id:d,evidence:nodeFor(g,d).evidence??''}))});
  }
  return {graph:g,claimed};
}
export function attach(graph,{id:key,child}) {
  const g=copy(graph),n=nodeFor(g,key);child=string(child,'native child handle',200);
  if(n.state!=='running'||n.child)fail(`${key}: not an unbound running node`);
  if(g.nodes.some(x=>x.child===child||x.history.some(h=>h.child===child)))fail('child already assigned');
  n.child=child;push(n,{event:'attached',child});return g;
}
export function report(graph,{id:key,outcome,evidence,failureKind,settled}) {
  const g=copy(graph),n=nodeFor(g,key);if(n.state!=='running')fail(`${key}: not running`);
  if(!['reported','failed'].includes(outcome))fail('outcome must be reported or failed; this ledger cannot certify verified');
  if(settled!==true)fail('confirm the native child has settled (or the dispatch failed) before releasing its lane');
  if(outcome==='reported'&&!n.child)fail('attach the native child before reporting completion');
  evidence=string(evidence,'evidence',4000);
  if(outcome==='failed'&&!['provider','task','verification','cancelled'].includes(failureKind))fail('failureKind required for failed outcome');
  n.state=outcome;n.evidence=evidence;
  if(outcome==='failed')n.failure=failureKind;
  push(n,{event:outcome,child:n.child??null,evidence,source:'agent-reported',...(failureKind&&outcome==='failed'?{failureKind}:{})});return g;
}
export function retry(graph,{id:key}) {
  const g=copy(graph),n=nodeFor(g,key);if(n.state!=='failed')fail('only failed nodes may retry');
  if(n.failure==='cancelled')fail('cancelled node needs a new approved plan');
  if(n.attempts>=g.config.maxAttempts)fail('retry budget exhausted');
  if(n.failure==='provider'&&n.routeIndex+1<n.routes.length)n.routeIndex++;
  n.state='planned';delete n.child;delete n.evidence;delete n.failure;push(n,{event:'retry-approved',nextRoute:n.routes[n.routeIndex]});return g;
}
export function cancel(graph,{id:key}) {
  const g=copy(graph),n=nodeFor(g,key);
  if(n.state==='running')fail('stop/wait for native child, then report settled failure first');
  if(n.state!=='planned')fail('only planned nodes can be cancelled');
  n.state='cancelled';push(n,{event:'cancelled'});return g;
}
export function status(graph) {
  if(!graph)return {status:'no-plan'};
  const nodes=graph.nodes.map(n=>({id:n.id,category:n.category,kind:n.kind,state:n.state==='planned'&&!depReady(graph,n)?'blocked':n.state,attempts:n.attempts,child:n.child??null,route:n.routes[n.routeIndex],failure:n.failure??null,evidence:n.evidence??null}));
  const allReported=nodes.every(n=>n.state==='reported');
  const gates=nodes.filter(n=>n.kind==='verify');
  return {goal:graph.goal,status:allReported?'reported-complete':nodes.some(n=>n.state==='running')?'running':nodes.some(n=>n.state==='failed'||n.state==='cancelled')?'needs-attention':'planned',verified:false,verification:gates.length?'Verification lanes report evidence; inspect actual native test/review output before claiming verified.':'No verification lane; do not claim independently verified.',nodes};
}
