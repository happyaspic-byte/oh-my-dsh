import {loadConfig,routesFor} from './config.js';
import {createGraph,claim,attach,report,retry,cancel,status} from './graph.js';
import {readGraph,writeGraph} from './store.js';

export const name='omd-workflow';
export const inject=['loader','tools'];

// Uses native host resolution instead of installing a second dsh-tools instance.
export async function apply(ctx){
  const loader=ctx.loader;
  const base=loader?.config?.bareModuleBaseUrl??loader?.ctx?.baseUrl??loader?.config?.baseUrl;
  if(!base||typeof loader?.internal?.import!=='function')throw new Error('OMD: host module loader unavailable');
  const {defineTool}=await loader.internal.import('@deepseek-ai/dsh-tools',base,{});
  if(typeof defineTool!=='function')throw new Error('OMD: defineTool unavailable');
  ctx.effect(()=>ctx.tools.register(defineTool({
    name:'omd_graph',
    description:'OMD task graph ledger. Simple work does not need a graph. Use only after plan approval when required. init creates a DAG; claim returns ready non-overlapping lanes and configured native model routes; attach records the native child handle; report records settled outcomes (not verified); retry allows bounded retries/fallback; status reads; cancel cancels a planned node; route lists category routes. Native child launch and settlement are separate calls. JSON payload examples: init {"goal":"...","nodes":[{"id":"scan","task":"...","category":"explore","kind":"read","deps":[],"writeScopes":[]}]}; claim {"count":2}; attach {"id":"scan","child":"agent-1"}; report {"id":"scan","outcome":"reported","evidence":"...","settled":true}; retry/cancel {"id":"scan"}; route {"category":"deep"}. Never mark a running child settled prematurely. Write nodes require a downstream verify node.',
    parameters:{action:{type:'string',required:true,enum:['init','claim','attach','report','retry','cancel','status','route']},payload:{type:'string',description:'JSON object as text, omit for status.'}},
    output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
    async execute(args,exec){
      if(exec.signal?.aborted)throw exec.signal.reason??new Error('aborted');
      const sid=exec.agent?.id;if(typeof sid!=='string'||!sid.trim())throw new Error('OMD needs a native agent session');
      const raw=args.payload??'{}';if(raw.length>150000)throw new Error('payload exceeds limit');
      const payload=JSON.parse(raw);if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new Error('payload must be a JSON object');
      if(args.action==='route')return JSON.stringify(routesFor(loadConfig(),payload.category),null,2);
      const existing=readGraph(sid);
      if(args.action==='status')return JSON.stringify(status(existing),null,2);
      let graph,result;
      if(args.action==='init'){
        if(existing&&existing.nodes.some(n=>['planned','running'].includes(n.state)))throw new Error('existing graph is unfinished; settle/cancel its nodes before replacing');
        graph=createGraph(payload,loadConfig());result=status(graph);
      }else{
        if(!existing)throw new Error('create a graph first');
        switch(args.action){
          case 'claim':{const r=claim(existing,payload);graph=r.graph;result={claimed:r.claimed,status:status(graph)};break;}
          case 'attach':graph=attach(existing,payload);break;
          case 'report':graph=report(existing,payload);break;
          case 'retry':graph=retry(existing,payload);break;
          case 'cancel':graph=cancel(existing,payload);break;
          default:throw new Error('unknown action');
        }
      }
      writeGraph(sid,graph);return JSON.stringify(result??status(graph),null,2);
    }
  })),'omd graph ledger');
}
