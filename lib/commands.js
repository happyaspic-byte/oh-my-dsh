import {acceptPlanningRequest} from './dag-request.js';
import {importHostModule} from './parent-route.js';
import {sessionGraphStatus} from './session-graph-status.js';
import {readGraph} from './store.js';

export const name = 'omd-commands';
export const inject = ['agents', 'commands', 'loader', 'sessionProjections'];

export async function apply(ctx) {
  const {createUserMessage} = await importHostModule(ctx, '@deepseek-ai/dsh-llm');
  ctx.commands.register({
    name: 'dag-ulw',
    description: 'Run a task with the Oh My DSH orchestrator',
    input: {hint:'<task>', attachments:true},
    recordInput: false,
    handler({agent, rawInput, attachments, signal}) {
      signal.throwIfAborted();
      if (!rawInput.trim()) return {kind:'error', text:'Use /dag-ulw <task> to describe the work for Oh My DSH.'};
      const graph = readGraph(agent.id);
      if (graph?.nodes.some(node => node.state === 'planned' || node.state === 'running')) {
        return {kind:'error', text:'This session already has unfinished work. Continue it in chat or use /dag-status to check progress.'};
      }
      const message = createUserMessage({
        source: {kind:'user'},
        content: [...attachments, {type:'text', text:'/dag-ulw' + rawInput}],
      });
      if (!acceptPlanningRequest(agent, message.id, rawInput)) {
        return {kind:'error', text:'A planning request is already pending. Use /dag-status to check progress.'};
      }
      agent.followup(message);
      return {kind:'success', text:'Task queued for Oh My DSH.'};
    },
  });
  ctx.commands.register({
    name: 'dag-status',
    description: 'Show progress for this session’s Oh My DSH graph',
    handler({agent, rawInput, signal}) {
      signal.throwIfAborted();
      if (rawInput.trim()) return {kind:'error', text:'Use /dag-status by itself to see graph progress.'};
      const graph = readGraph(agent.id);
      const summary = sessionGraphStatus(graph, agent, ctx);
      const lines = [];
      if (summary.request) {
        const {state, task, reason} = summary.request;
        lines.push(`Planning request is ${state}${reason ? ' (' + reason + ')' : ''}. ${task}`);
      }
      if (graph) {
        const reported = summary.nodes.filter(node => node.state === 'reported').length;
        lines.push(`Graph status is ${summary.status}. ${reported}/${summary.nodes.length} lanes reported. See the OMD Graph tab for details.`);
      }
      return {kind:'success', text:lines.join('\n') || 'No graph in this session. Start one with /dag-ulw <task>.'};
    },
  });
}
