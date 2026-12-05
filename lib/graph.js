import { normalizeVerification, verificationStatus, workspaceRevision } from './verification.js';
import { CATEGORIES, KINDS, routesFor, validateConfig } from './config.js';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const fail = message => { throw new Error(message); };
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
function normalizeNode(raw,config,allowedRoutes) {
  exact(raw,['id','task','category','kind','deps','writeScopes','verify'],'node');
  const nodeId=id(raw.id), task=string(raw.task,'task',4000);
  if(!CATEGORIES.includes(raw.category))fail(`unknown category for ${nodeId}`);
  if(!KINDS.includes(raw.kind))fail(`unknown kind for ${nodeId}`);
  const deps=[...new Set(arr(raw.deps??[],'deps').map(v=>id(v,'dependency')))];
  const writeScopes=[...new Set(arr(raw.writeScopes??[],'writeScopes',32).map(normalizeScope))];
  if(raw.kind==='write'&&!writeScopes.length)fail(`${nodeId}: write nodes need declared scopes`);
  if(raw.kind==='read'&&writeScopes.length)fail(`${nodeId}: read nodes cannot declare writes`);
  const verify = normalizeVerification(raw.verify,raw.kind);
  return {...(verify && {verify}),id:nodeId,task,category:raw.category,kind:raw.kind,deps,writeScopes,state:'planned',attempts:0,routeIndex:0,routes:routesFor(config,raw.category,allowedRoutes),history:[]};
}
export function createGraph(plan, config={}, allowedRoutes) {
  exact(plan,['goal','nodes'],'plan'); config=validateConfig(config);
  const goal=string(plan.goal,'goal',4000),nodes=arr(plan.nodes,'nodes').map(n=>normalizeNode(n,config,allowedRoutes));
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
// All gates in one operation observe the same worktree snapshot.
function currentRevision(graph) {
  let revision;
  return () => {
    if (revision === undefined) revision = workspaceRevision(graph.projectRoot);
    return revision;
  };
}
function dependencyCheck(graph, revision, allowUnchecked = false) {
  const ready = new Map();
  function completed(id) {
    if (!ready.has(id)) {
      const node = nodeFor(graph,id);
      let complete = node.state === 'reported' && node.deps.every(completed);
      if (complete && node.verify) {
        const gate = verificationStatus(node, graph.projectRoot, revision);
        complete = gate.verified || (allowUnchecked && gate.reason === 'revision-not-checked');
      }
      ready.set(id, complete);
    }
    return ready.get(id);
  }
  return node => node.deps.every(completed);
}
function requestedRoute(node) { return node.routes[node.routeIndex]; }
function effectiveRoute(node, parentRoute) {
  const route = requestedRoute(node).inherit ? parentRoute : requestedRoute(node);
  const effective = {};
  for (const key of ['provider', 'model']) {
    const value = route?.[key];
    if (typeof value === 'string' && value.trim() && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value))
      effective[key] = value.trim();
  }
  return effective;
}
function lookup(map, key, fallback) {
  return map && key !== undefined && Object.hasOwn(map, key) ? map[key] : fallback;
}
function routeBlock(config, node, route, running) {
  const {provider, model} = route;
  const {providerLimits = {}, modelLimits = {}} = config;
  const models = lookup(modelLimits, provider, {});
  if (!provider && (Object.keys(providerLimits).some(p => p !== '@inherit') ||
                    Object.values(modelLimits).some(limits => Object.keys(limits).length)))
    return 'Inherited provider is unavailable. Select a provider in the parent session or configure an explicit route.';
  if (!model && Object.keys(models).length)
    return 'Inherited model is unavailable. Select a model in the parent session or configure an explicit route.';

  // @inherit was the accounting key for every inherited lane in schema 1.
  const usesInheritKey = n => (requestedRoute(n).provider ?? '@inherit') === '@inherit';
  if (usesInheritKey(node) && running.filter(usesInheritKey).length >= lookup(providerLimits, '@inherit', Infinity))
    return 'Inherited route limit reached.';
  // Older running attempts may lack a snapshot. Until settlement they can occupy any matching lane.
  const matching = running.map(n => n.effectiveRoute ?? effectiveRoute(n))
    .filter(r => !r.provider || r.provider === provider);
  if (matching.length >= lookup(providerLimits, provider, Infinity))
    return `Provider limit reached for ${provider}.`;
  if (matching.filter(r => !r.model || r.model === model).length >= lookup(models, model, Infinity))
    return `Model limit reached for ${provider}/${model}.`;
}
function compatible(g,n){return !active(g).some(r=>r.writeScopes.some(a=>n.writeScopes.some(b=>overlap(a,b))));}
function push(n,event){n.history.push({at:now(),...event});}
export function claim(graph, {count=1}={}, parentRoute) {
  if(!Number.isInteger(count)||count<1||count>8)fail('count must be 1..8');
  const g = copy(graph), claimed = [], blockedForRoute = [];
  const ready = dependencyCheck(g, currentRevision(g));
  const running = active(g);
  for (const n of g.nodes) {
    if (claimed.length >= count || running.length >= g.config.maxParallel) break;
    if (n.state !== 'planned' || !ready(n) || !compatible(g,n)) continue;
    const route = requestedRoute(n), effective = effectiveRoute(n, parentRoute);
    const reason = routeBlock(g.config, n, effective, running);
    if (reason) {
      blockedForRoute.push({id: n.id, reason});
      continue;
    }
    if(n.attempts>=g.config.maxAttempts)fail(`attempt budget exhausted for ${n.id}`);
    n.state = 'running';
    n.attempts++;
    n.effectiveRoute = effective;
    delete n.child;
    delete n.failure;
    running.push(n);
    push(n, {event: 'claimed', attempt: n.attempts, route, effectiveRoute: effective});
    claimed.push({
      id: n.id, task: n.task, category: n.category, kind: n.kind, writeScopes: n.writeScopes,
      ...(n.verify && {verify: n.verify}),
      route, effectiveRoute: effective, tool: n.kind === 'read' ? 'omd_research' : 'omd_worker',
      attempt: n.attempts, dependencies: n.deps.map(id => ({id, evidence: nodeFor(g, id).evidence ?? ''})),
    });
  }
  return {graph:g, claimed, blockedForRoute};
}

// Preflight runs synchronously before admission. The caller can return a deferred reservation to the queue.
export function refreshReservation(graph, id, parentRoute) {
  const g = copy(graph), node = nodeFor(g, id);
  if (node.state !== 'running' || node.child) fail(`${id}: expected an unbound running node`);
  const route = effectiveRoute(node, parentRoute);
  const reason = dependencyCheck(g, currentRevision(g))(node)
    ? routeBlock(g.config, node, route, active(g).filter(n => n !== node))
    : 'a verification prerequisite is stale or incomplete';
  if (reason) throw Object.assign(new Error(id + ': ' + reason), {code:'OMD_DEFERRED'});
  if (!node.effectiveRoute || node.effectiveRoute.provider !== route.provider || node.effectiveRoute.model !== route.model) {
    node.effectiveRoute = route;
    push(node, {event: 'route-rechecked', attempt: node.attempts, effectiveRoute: route});
  }
  return g;
}
export function attach(graph,{id:key,child}) {
  const g=copy(graph),n=nodeFor(g,key);child=string(child,'native child handle',200);
  if(n.native)fail('native attachment is recorded by DSH');
  if(n.state!=='running'||n.child)fail(`${key}: not an unbound running node`);
  if(g.nodes.some(x=>x.child===child||x.history.some(h=>h.child===child)))fail('child already assigned');
  n.child=child;push(n,{event:'attached',child});return g;
}
export function report(graph,{id:key,outcome,evidence,failureKind,settled}) {
  const g=copy(graph),n=nodeFor(g,key);if(n.state!=='running')fail(`${key}: not running`);
  if(n.native)fail('native settlement is recorded by DSH');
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
  const g=copy(graph),n=nodeFor(g,key);const invalidated = n.state === 'reported' && n.verify && !verificationStatus(n,g.projectRoot).verified;
  if(n.state!=='failed' && !invalidated)fail('only failed nodes or invalidated verification may retry');
  if(n.failure==='cancelled')fail('cancelled node needs a new approved plan');
  if(n.attempts>=g.config.maxAttempts)fail('retry budget exhausted');
  if(n.failure==='provider'&&n.routeIndex+1<n.routes.length)n.routeIndex++;
  n.state='planned';delete n.native;delete n.verificationEvidence;delete n.effectiveRoute;delete n.child;delete n.evidence;delete n.failure;push(n,{event:'retry-approved',nextRoute:n.routes[n.routeIndex]});return g;
}
export function cancel(graph,{id:key}) {
  const g=copy(graph),n=nodeFor(g,key);
  const reservedOnly = n.state === 'running' && n.native && !n.native.callId && !n.native.runId && !n.child;
  if(n.state==='running' && !reservedOnly)fail('wait for the native child to settle before releasing its lane');
  if(n.state!=='planned' && !reservedOnly)fail('only planned nodes can be cancelled');
  n.state='cancelled';push(n,{event:'cancelled'});return g;
}
export function status(graph, {checkRevision = true} = {}) {
  if (!graph) return {status:'no-plan'};
  const revision = checkRevision ? currentRevision(graph) : null;
  const ready = dependencyCheck(graph,revision);
  const pendingRevision = !checkRevision && dependencyCheck(graph, revision, true);
  function laneState(node) {
    if (node.state !== 'planned' || ready(node)) return node.state;
    return pendingRevision && pendingRevision(node) ? 'awaiting-revision-check' : 'blocked';
  }
  const nodes = graph.nodes.map(n => ({
    id:n.id, category:n.category, kind:n.kind,
    state:laneState(n),
    attempts:n.attempts, child:n.child ?? null, route:requestedRoute(n), effectiveRoute:n.effectiveRoute ?? null,
    native:n.native ?? null, failure:n.failure ?? null, evidence:n.evidence ?? null,
    ...(n.kind === 'verify' && {verification:verificationStatus(n,graph.projectRoot,revision)}),
  }));
  const gates = nodes.filter(n => n.kind === 'verify');
  const allReported = nodes.every(n => n.state === 'reported');
  const verified = allReported && gates.length > 0 && gates.every(n => n.verification.verified);
  const needsAttention = nodes.some(n => n.state === 'failed' || n.state === 'cancelled' ||
    (n.verification?.reason === 'revision-stale-or-unavailable' || n.verification?.reason === 'wrong-working-directory'));
  let state = 'planned';
  if (nodes.some(n => n.state === 'running')) state = 'running';
  else if (needsAttention) state = 'needs-attention';
  else if (allReported) state = verified ? 'verified' : 'reported-complete';
  const verification = verified ? 'All declared verification commands passed for the current revision.'
    : gates.length ? 'See each verification lane for its command result and revision.'
    : 'No independent verification lane.';
  return {goal:graph.goal,status:state,verified,verification,nodes};
}
