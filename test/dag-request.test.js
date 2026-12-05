import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {acceptPlanningRequest, activePlanningRequest, planningRequestStatus} from '../lib/dag-request.js';

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'omd-request-'));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    rmSync(home, {recursive:true, force:true});
  });
  const events = [];
  const session = () => ({get seq() { return events.length; }, eventAt:n => events[n]});
  const agent = {id:'parent',session:session()};
  const emit = (type, data) => events.push({type,data});
  const message = (id, text) => ({id,role:'user',source:{kind:'user'},content:[{type:'text',text}]});
  const splice = (target, start, inserted, removedCount = 0, outcome) =>
    emit('agent/inbox/spliced', {target,start,inserted,removedCount,outcome});
  const read = graph => planningRequestStatus(agent.id, session(), graph);
  return {home, agent, emit, message, splice, read};
}

test('a queued request survives a separate session read and cannot own an earlier human turn', t => {
  const {agent,emit,message,splice,read} = setup(t);
  const task = 'check docs', queued = message('id', '/dag-ulw ' + task);
  emit('turn/start', {turn:4});
  emit('user/message', message('ordinary', 'hello'));
  assert.ok(acceptPlanningRequest(agent,'id',task));
  splice('next-turn', 1, [queued]);
  assert.equal(read().state, 'queued');
  assert.equal(activePlanningRequest(agent, () => assert.fail('opened unrelated graph')), undefined);
  assert.equal(acceptPlanningRequest(agent,'another','next task'), false);
  emit('turn/end', {turn:4,reason:{kind:'completed'}});
  emit('turn/start', {turn:5});
  splice('next-turn', 0, [], 1);
  emit('user/message', message('ahead','first'));
  emit('turn/end', {turn:5,reason:{kind:'error',error:{code:'AUTH'}}});
  assert.equal(read().state, 'queued');
  emit('turn/start', {turn:6});
  splice('next-turn', 0, [], 1);
  emit('user/message', queued);
  assert.equal(read().state, 'awaiting-plan');
  assert.equal(activePlanningRequest(agent).messageId,'id');
  assert.equal(activePlanningRequest(agent, {nodes:[{state:'planned'}]}), undefined);
  const graph = {nodes:[],planningRequestId:'id'};
  assert.equal(activePlanningRequest(agent, graph), undefined);
  assert.equal(read(graph), undefined);
  assert.equal(read({lastPlanningRequestId:'id'}), undefined);
  emit('turn/end', {turn:6,reason:{kind:'error',error:{code:'PI_AI_ERROR',message:'private diagnostic'}}});
  emit('turn/start', {turn:7});
  emit('user/message', message('other','another question'));
  emit('turn/end', {turn:7,reason:{kind:'completed'}});
  const status = read();
  assert.equal(status.state,'failed');
  assert.equal(status.reason,'PI_AI_ERROR');
  assert.ok(!JSON.stringify(status).includes('private diagnostic'));
  assert.ok(acceptPlanningRequest(agent,'retry',task));
});

test('canceled or edited queued messages cannot activate the original slash request', t => {
  const {agent,emit,message,splice,read} = setup(t);
  const queued = message('id', '/dag-ulw lint tests');
  acceptPlanningRequest(agent,'id','lint tests');
  splice('next-turn', 0, [queued]);
  const replacement = message('id','ordinary new question');
  splice('next-turn', 0, [replacement], 1, 'canceled');
  emit('turn/start', {turn:1});
  splice('next-turn', 0, [], 1);
  emit('user/message', replacement);
  assert.equal(activePlanningRequest(agent), undefined);
  assert.equal(read().state, 'interrupted');
  assert.ok(acceptPlanningRequest(agent,'retry','new task'));
});

test('the same original request can be moved into the next step of an already-open turn', t => {
  const {agent,emit,message,splice,read} = setup(t);
  emit('turn/start', {turn:3});
  emit('user/message',message('a','ordinary chat'));
  const queued = message('b', '/dag-ulw add a regression test');
  acceptPlanningRequest(agent,'b','add a regression test');
  splice('next-turn', 0, [queued]);
  splice('next-turn', 0, [], 1, 'canceled');
  splice('next-step', 0, [queued]);
  assert.equal(read().state,'queued');
  splice('next-step', 0, [], 1);
  emit('user/message',queued);
  assert.equal(activePlanningRequest(agent).messageId,'b');
  emit('user/message',message('c','switch to this question'));
  assert.equal(activePlanningRequest(agent), undefined);
  assert.equal(read().state,'interrupted');
});

test('failed native admission, interrupted turn, and failure before enqueue do not strand the next request', t => {
  const {agent,emit,message,splice,read} = setup(t);
  acceptPlanningRequest(agent,'never-sent','check formatting');
  assert.equal(read().reason,'not-delivered');
  for (const [turn,reason,state] of [[1,{kind:'blocked'},'failed'],[2,{kind:'interrupted'},'interrupted'],[3,{kind:'completed'},'finished-without-plan']]) {
    const id = 'msg-' + turn;
    const task = 'check formatting ' + turn;
    assert.ok(acceptPlanningRequest(agent,id,task));
    splice('next-turn',0,[message(id,'/dag-ulw ' + task)]);
    emit('turn/start',{turn});
    splice('next-turn',0,[],1);
    emit('turn/end',{turn,reason});
    assert.equal(read().state,state);
    assert.equal(activePlanningRequest(agent),undefined);
  }
});

test('the sidecar keeps bounded task text and no attachments; a damaged receipt cannot lock unrelated chats', t => {
  const {agent,home,read} = setup(t);
  const text = 'Review docs. '.repeat(100);
  acceptPlanningRequest(agent,'one',text);
  assert.ok(read().task.length <= 240);
  assert.ok(read().task.endsWith('…'));
  const dir = join(home,'oh-my-dsh','requests');
  const [file] = readdirSync(dir);
  writeFileSync(join(dir,file), 'not json');
  const reopened = {...agent};
  assert.equal(activePlanningRequest(reopened, () => assert.fail()),undefined);
  assert.throws(read);
});
