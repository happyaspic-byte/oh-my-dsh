import {status} from './graph.js';
import {importHostModule} from './parent-route.js';
import {withRecoveryStatus} from './recovery.js';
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
      // Let the ordinary parent turn use its current workspace, graph and permissions.
      agent.followup(createUserMessage({
        source: {kind:'user'},
        content: [...attachments, {type:'text', text:'/dag-ulw' + rawInput}],
      }));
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
      if (!graph) return {kind:'success', text:'No graph in this session. Start one with /dag-ulw <task>.'};
      const summary = withRecoveryStatus(status(graph), graph, agent, ctx);
      const reported = summary.nodes.filter(node => node.state === 'reported').length;
      return {
        kind:'success',
        text: `Graph status is ${summary.status}. ${reported}/${summary.nodes.length} lanes reported. See the OMD Graph tab for details.`,
      };
    },
  });
}
