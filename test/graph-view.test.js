import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {acceptPlanningRequest} from '../lib/dag-request.js';
import {createGraph} from '../lib/graph.js';
import {registerGraphView} from '../lib/graph-view.js';
import {graphPath, writeGraph} from '../lib/store.js';
import {workspaceRevision} from '../lib/verification.js';

const read = {id:'inspect', category:'research', kind:'read', task:'Read the program'};
const check = {id:'check', category:'test', kind:'verify', task:'Run tests', verify:{command:'npm test'}};

function api(t) {
  const previous = process.env.DSH_HOME;
  const home = mkdtempSync(join(tmpdir(), 'omd-graph-view-'));
  process.env.DSH_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    rmSync(home, {recursive:true, force:true});
  });
  const headers = new Map(['parent', 'other'].map(id => [id, {id, agentPreset:'oh-my-dsh'}]));
  const selectedPresets = new Map();
  const residents = new Map();
  const histories = new Map();
  const sessionFor = id => ({
    id, header:headers.get(id), get seq() { return histories.get(id)?.length ?? 0; },
    eventAt:seq => histories.get(id)?.[seq],
  });
  let route;
  registerGraphView({
    connection:{fetch:{register(entry) { route = entry; }}},
    agents:{get:id => residents.get(id)},
    agentPresets:{presetForSession:session => selectedPresets.get(session.header.id) ?? session.header.agentPreset},
    sessionQuery:{
      async inspectSession(id, inspect, signal) {
        signal.throwIfAborted();
        const header = headers.get(id);
        if (!header) throw Object.assign(new Error(), {code:'SESSION_QUERY_SESSION_NOT_FOUND'});
        return inspect(sessionFor(id));
      },
    },
    sessionProjections:{snapshot:() => ({values:{subagentCatalog:[]}})},
  });
  assert.deepEqual(route.methods, ['GET']);
  assert.equal(route.path, '/api/omd/graph');
  const get = query => route.fetch(new Request('http://localhost' + route.path + '?' + query));
  return {get, headers, selectedPresets, residents, histories, sessionFor, snapshot:async (id, refresh = false) =>
    (await get('sessionId=' + id + (refresh ? '&checkRevision=1' : ''))).json()};
}

test('ordinary sessions read their own graph and forks never fall back to their parent', async t => {
  const {get, snapshot, headers} = api(t);
  const graph = createGraph({goal:'Analyze', nodes:[read, {...check, deps:['inspect']}]});
  graph.projectRoot = '/private/project';
  graph.config.models = {private:'unrelated-model'};
  graph.nodes[0].evidence = 'Reviewed the inputs';
  writeGraph('parent', graph);
  const response = await get('sessionId=parent');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  assert.equal(data.sessionId, 'parent');
  assert.equal(data.goal, 'Analyze');
  assert.match(data.graphVersion, /^[a-f0-9]{64}$/);
  assert.equal(data.nodes[0].evidence, 'Reviewed the inputs');
  assert.equal(data.nodes[0].task, read.task);
  assert.deepEqual(data.nodes[0].route, {inherit:true});
  assert.equal(data.nodes[0].attempts, 0);
  assert.deepEqual(data.nodes[1].deps, ['inspect']);
  assert.equal(data.nodes[1].state, 'blocked');
  assert.deepEqual(data.nodes[1].verify, {command:'npm test', cwd:'.'});
  assert.doesNotMatch(JSON.stringify(data), /private\/project|unrelated-model|projectRoot/);
  for (const [id, fields] of [['other', {}], ['fork', {parentSession:'parent'}]]) {
    headers.set(id, {id, agentPreset:'oh-my-dsh', ...fields});
    assert.deepEqual(await snapshot(id), {sessionId:id, graphVersion:null, status:'no-plan', nodes:[]});
  }
  graph.nodes[0].evidence = 'Updated report';
  writeGraph('parent', graph);
  assert.notEqual((await snapshot('parent')).graphVersion, data.graphVersion);
});

test('an accepted slash request has zero lanes until init and cannot borrow an older graph’s outcome', async t => {
  const {snapshot, histories, sessionFor} = api(t);
  const session = sessionFor('parent');
  const task = 'Summarize the project README';
  const message = {id:'message-a', source:{kind:'user'}, content:[{type:'text', text:'/dag-ulw ' + task}]};
  acceptPlanningRequest({id:session.id, session}, 'message-a', task);
  const events = [{type:'agent/inbox/spliced', data:{target:'next-turn', start:0, inserted:[message]}}];
  histories.set('parent', events);
  const waiting = await snapshot('parent');
  assert.equal(waiting.status, 'planning');
  assert.equal(waiting.request.state, 'queued');
  assert.equal(waiting.request.task, task);
  assert.deepEqual(waiting.nodes, []);
  assert.equal(waiting.graphVersion, null);
  assert.equal((await snapshot('other')).status, 'no-plan');

  events.push(
    {type:'turn/start', data:{turn:1}},
    {type:'user/message', data:message},
    {type:'turn/end', data:{turn:1, reason:{kind:'error', error:{code:'UNKNOWN', message:'private-error-detail'}}}},
  );
  const failed = await snapshot('parent');
  assert.equal(failed.status, 'planning-failed');
  assert.equal(failed.request.state, 'failed');
  assert.deepEqual(failed.nodes, []);
  assert.doesNotMatch(JSON.stringify(failed), /private-error-detail/);

  const old = createGraph({goal:'Read the index', nodes:[read]});
  for (const [laneState, expected] of [['planned','planned'], ['reported','reported-complete']]) {
    old.nodes[0].state = laneState;
    writeGraph('parent', old);
    const stored = readFileSync(graphPath('parent'));
    const separate = await snapshot('parent');
    assert.equal(separate.status, expected);
    assert.equal(separate.goal, old.goal);
    assert.equal(separate.request.state, 'failed');
    assert.equal(separate.nodes[0].state, laneState);
    assert.deepEqual(readFileSync(graphPath('parent')), stored);
  }
});

test('the durable current preset overrides the initial draft preset in both live and cold sessions', async t => {
  const {headers, selectedPresets, residents, snapshot} = api(t);
  const header = {id:'parent', agentPreset:'standard'};
  headers.set('parent', header);
  selectedPresets.set('parent', 'oh-my-dsh');
  writeGraph('parent', createGraph({goal:'Switched draft', nodes:[read]}));
  residents.set('parent', {id:'parent', session:{header}});
  assert.equal((await snapshot('parent')).goal, 'Switched draft');
  residents.clear();
  assert.equal((await snapshot('parent')).goal, 'Switched draft');
  selectedPresets.set('parent','standard');
  assert.deepEqual(await snapshot('parent'), {
    sessionId:'parent', graphVersion:null, status:'no-plan', nodes:[], available:false,
  });
});

test('an orphan ledger, a child, a mismatched host identity and path inputs never yield another graph', async t => {
  const {get, headers, snapshot} = api(t);
  const graph = createGraph({goal:'Private session', nodes:[read]});
  for (const id of ['missing','child','mismatch','different-preset']) writeGraph(id, graph);
  headers.set('child', {id:'child', agentPreset:'oh-my-dsh', origin:'subagent', parentSession:'parent'});
  headers.set('mismatch', {id:'parent', agentPreset:'oh-my-dsh'});
  headers.set('different-preset', {id:'different-preset', agentPreset:'default'});
  for (const id of ['missing', 'child', 'mismatch']) assert.equal((await get('sessionId=' + id)).status, 404);
  assert.equal((await snapshot('different-preset')).available, false);
  for (const query of ['', 'sessionId=..%2Ffile', 'sessionId=%2Fabsolute', 'sessionId=parent&path=x',
                       'sessionId=parent&sessionId=other', 'sessionId=parent&checkRevision=0']) {
    assert.equal((await get(query)).status, 400);
  }
  writeFileSync(graphPath('parent'), 'invalid JSON');
  const broken = await get('sessionId=parent');
  assert.equal(broken.status, 500);
  assert.doesNotMatch(await broken.text(), /invalid JSON|\.json/);
});

test('cold native attempts distinguish reservations from runs needing reconciliation, without altering claims', async t => {
  const {snapshot} = api(t);
  const graph = createGraph({goal:'Research', nodes:[read, {...read,id:'another'}]});
  const [reserved, interrupted] = graph.nodes;
  Object.assign(reserved, {state:'running', attempts:1, native:{attempt:1, name:'queued'}});
  Object.assign(interrupted, {state:'running', attempts:1, native:{
    attempt:1, name:'child', parentSessionId:'parent', childSessionId:'child', callId:'call', runId:'old-run',
  }});
  writeGraph('parent', graph);
  const before = readFileSync(graphPath('parent'), 'utf8');
  const data = await snapshot('parent');
  assert.equal(data.nodes[0].execution, 'reserved');
  assert.equal(data.status, 'needs-reconciliation');
  assert.equal(data.nodes[1].execution, 'needs-reconciliation');
  assert.equal(data.nodes[1].reconciliation.reason, 'exact-run-unconfirmed');
  assert.equal(readFileSync(graphPath('parent'), 'utf8'), before);
});

test('a passive poll reports the observed exit, and an explicit check distinguishes unchanged and dirty worktrees', async t => {
  const {snapshot} = api(t);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'omd-graph-project-')));
  t.after(() => rmSync(root,{recursive:true, force:true}));
  const git = (...args) => execFileSync('git', args, {cwd:root, stdio:'ignore'});
  git('init','-q');
  writeFileSync(join(root,'program'), 'initial');
  git('add','program');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');
  const graph = createGraph({goal:'Check the result', nodes:[check, {...read, deps:['check']}]});
  graph.projectRoot = root;
  const [gate, dependent] = graph.nodes;
  gate.state = 'reported';
  gate.attempts = 1;
  gate.native = {attempt:1, childSessionId:'child', runId:'run', stopReason:'completed'};
  gate.verificationEvidence = {
    source:'dsh:tools/result', childSessionId:'child', runId:'run', tool:'bash', command:'npm test',
    attempt:1, cwd:root, exitCode:0, signal:null, aborted:false, timedOut:false,
    revision:workspaceRevision(root), passed:true, reason:'command-passed',
  };
  writeGraph('parent', graph);
  assert.equal((await snapshot('parent')).nodes[1].state, 'awaiting-revision-check');
  assert.equal((await snapshot('parent', true)).nodes[1].state, 'planned');
  dependent.state = 'reported';
  writeGraph('parent', graph);
  const passive = await snapshot('parent');
  assert.equal(passive.status, 'reported-complete');
  assert.equal(passive.verified, false);
  assert.equal(passive.nodes[0].verification.reason, 'revision-not-checked');
  assert.equal(passive.nodes[0].verification.evidence.exitCode, 0);
  assert.ok(!JSON.stringify(passive).includes(root));
  const checked = await snapshot('parent', true);
  assert.equal(checked.status, 'verified');
  assert.equal(checked.graphVersion, passive.graphVersion);
  writeFileSync(join(root,'program'), 'changed');
  assert.equal((await snapshot('parent')).verified, false);
  const stale = await snapshot('parent', true);
  assert.equal(stale.status, 'needs-attention');
  assert.equal(stale.nodes[0].verification.reason, 'revision-stale-or-unavailable');
  assert.equal(stale.graphVersion, checked.graphVersion);
});
