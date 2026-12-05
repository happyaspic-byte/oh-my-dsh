import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { call, graph, plainText, ScriptedModel, waitForReply } from './fixture-model.mjs';

// Two independent test adapters. No public model identifiers or endpoints.
export const localRoute = { provider: 'omd-ci-local', model: 'qwen-fixture' };
export const flashRoute = { provider: 'omd-ci-flash', model: 'flash-fixture' };
const done = 'Capacity check complete';

class CapacityFixture extends ScriptedModel {
  constructor(route, parentId, bothActive) {
    super(route.provider, route.model);
    this.parentId = parentId;
    this.bothActive = bothActive;
  }

  async response({ messages, sessionId, purpose }) {
    const reply = text => ({ type: 'text', text });
    if (purpose) return reply('Route capacity');
    if (sessionId !== this.parentId) {
      await this.bothActive;
      return reply('Finished inspection');
    }
    const calls = messages.filter(m => m.role === 'assistant').flatMap(m => m.content).filter(b => b.type === 'tool-call');
    const results = messages.filter(m => m.role === 'tool');
    if (results.at(-1)?.isError) throw new Error(plainText(results.at(-1).content));
    if (!results.length) return graph('init', {
      goal: 'Exercise native route capacity',
      nodes: [
        { id: 'inherit', category: 'quick' },
        { id: 'explicit', category: 'architect' },
        { id: 'independent', category: 'synthesize' },
      ].map(node => ({ ...node, task: 'Inspect assigned lane', kind: 'read' })),
    });

    const claimCalls = calls.filter(b => b.name === 'omd_graph' && JSON.parse(b.arguments).action === 'claim');
    const claims = claimCalls.flatMap(b => {
      const result = results.find(m => m.toolCallId === b.id);
      return result ? JSON.parse(plainText(result.content)).claimed : [];
    });
    const dispatched = calls.filter(b => b.name === 'omd_research').map(b => JSON.parse(b.arguments).name);
    const next = claims.find(lane => !dispatched.includes(lane.dispatchName));
    if (next) return call('omd_research', {
      name: next.dispatchName, description: 'Inspect route capacity', prompt: 'Report completion.',
      ...(!next.route.inherit && { provider: next.route.provider, model: next.route.model }),
    });
    const settled = messages.filter(m => m.source?.kind === 'subagent-settled').length;
    if (settled === 3) return reply(done);
    if (!claimCalls.length || (settled === 2 && claimCalls.length === 1)) return graph('claim', { count: 3 });
    return reply('Waiting for native settlements');
  }
}

export async function checkNativeCapacity(ctx) {
  const parentId = randomUUID();
  const barrier = Promise.withResolvers();
  const active = new Map();
  const changes = [];
  const startedRoutes = [];
  const claims = [];
  const disposers = [localRoute, flashRoute].map(route => ctx.llm.registerAdapter([route.provider],
    new CapacityFixture(route, parentId, barrier.promise)));
  disposers.push(ctx.on('subagent/start', event => {
    if (event.parentSessionId !== parentId) return;
    const child = ctx.agents.get(event.id);
    startedRoutes.push({provider: child.options.provider, model: child.options.model});
    active.set(event.id, child.options.provider);
    changes.push([...active.values()].sort());
    if (active.size === 2) barrier.resolve();
  }));
  disposers.push(ctx.on('subagent/end', event => {
    if (event.parentSessionId === parentId) active.delete(event.id);
  }));
  disposers.push(ctx.on('tools/result', (exec, result) => {
    if (exec.agent?.id === parentId && exec.name === 'omd_graph' && exec.arguments.action === 'claim' && !result.isError)
      claims.push(JSON.parse(result.value));
  }));
  let handle;
  try {
    handle = await ctx.agents.create({
      sessionId: parentId, meta: { cwd: process.cwd(), agentPreset: 'oh-my-dsh' }, agentOptions: localRoute,
      setup: async agentCtx => { await ctx.agentPresets.mount(agentCtx, 'oh-my-dsh'); },
    });
    handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Check route capacity.' }] }));
    await waitForReply(handle.agent, done);
    assert.deepEqual(claims.map(result => result.claimed.map(lane => lane.id)), [['inherit', 'independent'], ['explicit']]);
    assert.ok(claims[0].blockedForRoute.some(lane => lane.id === 'explicit'));
    assert.deepEqual(changes, [[localRoute.provider], [flashRoute.provider, localRoute.provider].sort(), [localRoute.provider]]);
    assert.deepEqual(startedRoutes, [localRoute, flashRoute, localRoute]);
    assert.equal(active.size, 0);
    console.error('DSH Web: inherited and explicit local routes shared one slot while the independent route ran concurrently.');
  } finally {
    barrier.resolve();
    await handle?.dispose();
    for (const dispose of disposers.reverse()) dispose();
  }
}
