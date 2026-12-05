import {loadConfig, routesFor} from './config.js';
import {createGraph, claim, attach, report, retry, cancel} from './graph.js';
import {readGraph, writeGraph} from './store.js';
import {importHostModule, loadParentRoute} from './parent-route.js';
import {reserveNativeNames} from './lifecycle.js';
import {allowedModelRoutes} from './route-profiles.js';
import {assertOutsidePlanMode} from './plan-mode.js';
import {activePlanningRequest} from './dag-request.js';
import {sessionGraphStatus} from './session-graph-status.js';

export const name = 'omd-workflow';
export const inject = ['agents', 'loader', 'sessionProjections', 'tools', 'workingDirectory'];

export async function apply(ctx) {
  const {defineTool} = await importHostModule(ctx, '@deepseek-ai/dsh-tools');
  const getParentRoute = await loadParentRoute(ctx);
  if (typeof defineTool !== 'function') throw new Error('OMD: defineTool unavailable');
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'omd_graph',
    description: 'Manage the approved task graph. init takes {goal,nodes:[{id,task,category,kind,deps?,writeScopes?,verify?}]}. Each write needs a downstream verify lane. For an independent command check specify verify:{command,cwd?} on that lane. claim {count?} returns ready lanes, exact dispatchName, tool and route. Launch through that tool with name=dispatchName. DSH records graph starts and settlements. status reads results. retry {id} retries within budget. cancel {id} cancels pending work. route {category} lists model routes. attach/report are for legacy claims.',
    parameters: {
      action: {type:'string', required:true, enum:['init','claim','attach','report','retry','cancel','status','route']},
      payload: {type:'string', description:'JSON object as text, omit for status.'},
    },
    output: {schema:{type:'string'}, render:(_args,value) => [{type:'text',text:value}]},
    async execute(args, exec) {
      const sid = exec.agent?.id;
      if (typeof sid !== 'string' || !sid.trim()) throw new Error('OMD needs a native agent session');
      exec.signal?.throwIfAborted();
      const raw = args.payload ?? '{}';
      if (raw.length > 150000) throw new Error('payload exceeds limit');
      const payload = JSON.parse(raw);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('payload must be a JSON object');
      // Resolve aliases against this session's policy once, only if a used category needs it.
      let modelRoutes;
      const allowedRoutes = () => modelRoutes ??= allowedModelRoutes(exec.agent, getParentRoute);
      if (args.action === 'route') return JSON.stringify(routesFor(loadConfig(), payload.category, allowedRoutes), null, 2);

      const observe = graph => sessionGraphStatus(graph, exec.agent, ctx);
      if (args.action === 'status') return JSON.stringify(observe(readGraph(sid)), null, 2);
      assertOutsidePlanMode(ctx, exec.agent);
      let projectRoot, request;
      if (args.action === 'init') {
        request = activePlanningRequest(exec.agent, () => readGraph(sid));
        projectRoot = await ctx.workingDirectory.ensure(exec.agent, exec.signal);
        exec.signal?.throwIfAborted();
        // A mode change can commit while workspace resolution is pending.
        assertOutsidePlanMode(ctx, exec.agent);
      }
      const existing = readGraph(sid);
      let graph, result;
      if (args.action === 'init') {
        if (existing?.nodes.some(n => ['planned','running'].includes(n.state))) {
          throw new Error('existing graph is unfinished; settle/cancel its nodes before replacing');
        }
        graph = createGraph(payload, loadConfig(), allowedRoutes);
        graph.nativeTracking = true;
        graph.projectRoot = projectRoot;
        if (request) {
          if (activePlanningRequest(exec.agent, existing)?.messageId !== request.messageId) {
            throw new Error('The DAG request changed before initialization. Check the current session status.');
          }
          graph.planningRequestId = request.messageId;
        } else {
          // Replacing a settled graph from an ordinary conversation must not
          // revive its previously consumed slash request or claim it as this plan's origin.
          const consumed = existing?.planningRequestId ?? existing?.lastPlanningRequestId;
          if (consumed) graph.lastPlanningRequestId = consumed;
        }
      } else {
        if (!existing) throw new Error('create a graph first');
        switch (args.action) {
          case 'claim': {
            const r = claim(existing, payload, getParentRoute(exec.agent));
            reserveNativeNames(r);
            graph = r.graph;
            result = {claimed:r.claimed, blockedForRoute:r.blockedForRoute, status:observe(graph)};
            break;
          }
          case 'attach': graph = attach(existing, payload); break;
          case 'report': graph = report(existing, payload); break;
          case 'retry': graph = retry(existing, payload); break;
          case 'cancel': graph = cancel(existing, payload); break;
          default: throw new Error('unknown action');
        }
      }
      writeGraph(sid, graph);
      return JSON.stringify(result ?? observe(graph), null, 2);
    },
  })), 'omd graph ledger');
}
