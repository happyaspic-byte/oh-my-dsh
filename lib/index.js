import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {registerModelSettings} from './settings.js';
import {registerGraphView} from './graph-view.js';

export const name='omd-native-presets';
export const inject=['agentPresets','loader'];
const pkg=(id,suffix=id,config)=>({id,name:`@deepseek-ai/dsh-${suffix}`,...(config?{config}:{})});
const js=expr=>({__jsExpr:expr});
const nativeWorkflow=new URL('./workflow.js',import.meta.url).href;
const nativeCommands=new URL('./commands.js',import.meta.url).href;
const nativeLifecycle=new URL('./lifecycle-plugin.js',import.meta.url).href;
const peInventory=new URL('./pe-info.js',import.meta.url).href;
const verificationWorker=new URL('./verification-worker.js',import.meta.url).href;
const parentPrompt=`You are OMD, a practical DeepSeek Harness orchestrator. Answer simple requests directly. For large multi-part jobs, use the graph and respect the host plan mode and user approval. For /dag-ulw, start with omd_graph status. If this request needs a new graph, call omd_graph init with the goal and nodes before running task tools. Ask for clarification if needed. In Plan mode, submit the plan for approval first. Continue matching unfinished work and ask before replacing unrelated work. Construct a DAG using omd_graph init with goal, nodes (id, task, category, kind read/write/verify, deps, writeScopes). A write node must have a separate downstream verification node. Paths are declared project-relative, never overlapping in simultaneous write lanes. Call omd_graph claim for ready nodes. For each claim use its dispatchName verbatim as the native tool's name argument. Send the task scope and dependency evidence to omd_research for read lanes and omd_worker for write/verify lanes. For executable analysis, ask Research to identify the file using omd_pe_info and use available REA tools for deeper inspection. For an explicit regression-test request, declare the actual command and working directory on the final verify node and report the observed exit status. Use the returned model route only through the host's actual supported model-selection parameters; if inherit, omit overrides. If a requested route is not available, report the dispatch failure, never silently substitute. DSH records each native child's start, final message when available, and settlement automatically. Wait for its completion notice and inspect omd_graph status. Only a matching, observed verification result on the current worktree can establish a passed gate. Dispatch independent lanes together only within claim limits. Do not duplicate a running lane or release a lane on an interim report. Never treat another model's claim as verified: inspect native test output/exit status, review findings, or other real evidence separately. Stop on exhausted retry budget. Never edit credentials, authorization policy or user configuration without authorization. A declared write scope is a scheduling contract, not a security sandbox. Do not bypass native permissions or global MCP policy. Report any blockers honestly. Use Korean when the user speaks Korean.`;
const readPrompt='You are an OMD research lane. Inspect only the assigned scope, collect facts with paths and line references, and report concise evidence and uncertainty. For an assigned EXE, use omd_pe_info to report its size, hash and PE headers; use available REA tools for any requested deeper inspection. No file changes, shell execution, mutation-capable MCP calls, delegation or reconfiguration. Do not claim unobserved results.';
const workPrompt='You are an OMD implementation or verification lane. Follow the exact assigned task, dependency evidence and declared write scope. Do not modify other files or spawn more agents. Use native tools and obey permissions. For verification report the exact commands and exit results, failures and gaps. Never report planned work as executed.';
const basicCompaction=()=>({id:'compaction',name:'cordis:group',group:true,isolate:{compaction:true,toolResultPruner:true},config:[pkg('compaction-basic'),pkg('command-compact'),pkg('tool-result-pruner','compaction-tool-result-pruner',{thresholdChars:8192,headChars:4096,tailChars:1024})]});
const planMode=()=>({id:'planning',name:'cordis:group',group:true,isolate:{planMode:true},config:[pkg('plan-mode','plan-mode',{section:'You are in plan mode. Explore using non-mutating tools only. Do not edit files, change configuration, run code generation that rewrites files, dispatch implementation, or mutate the OMD graph. State the goal, changes, tests, risks, assumptions, and done criteria. Submit the complete plan through exit_plan_mode. Wait for explicit host approval; conversational agreement alone does not authorize implementation. If that tool is unavailable, ask the user to switch modes; do not implement.'})]});
const persona=prefix=>pkg('persona','persona',{prefix});
function tools({readOnly=false}={}){
  return [pkg('agent-instructions','agent-instructions',{maxBytes:65536}),pkg('time-context'),
    ...(!readOnly?[{...pkg('tool-bash'),disabled:js("process.platform === 'win32'")},{...pkg('tool-pwsh'),disabled:js("process.platform !== 'win32'")},pkg('tool-jobs')]:[]),
    pkg('tool-fs','tool-fs',readOnly?{read:true,readImage:true,write:false,edit:false,applyPatch:false}:{applyPatch:false}),
    pkg('tool-fs-search','tool-fs-search',{sampleOverCapGlobResults:false}),pkg('skill-filesystem'),pkg('tool-skill'),pkg('tool-web','tool-web',{fetch:true,searchTimeoutMs:60000}),basicCompaction()];
}
const delegation=()=>({id:'delegation',name:'cordis:group',group:true,isolate:{workflowEngine:true},config:[
  pkg('tool-subagent-control','tool-subagent-control',{interrupt:true}),
  pkg('omd-research','tool-subagent',{provider:'spawn',toolName:'omd_research',agentPreset:'omd-research',maxDepth:1,modelSelection:true,modelDiscovery:true}),
  pkg('omd-worker','tool-subagent',{provider:'spawn',toolName:'omd_worker',agentPreset:'omd-worker',maxDepth:1,modelSelection:true})
]});
export function definitions(){
  return [
    {id:'oh-my-dsh',name:'Oh My DSH (Alpha)',description:'OMH-inspired DAG orchestration, category model routes, bounded retries and evidence ledger.',order:20,plugins:[persona(parentPrompt),...tools(),planMode(),delegation(),pkg('tool-ask-user'),pkg('tool-todo','tool-todo',{allowParallelInProgress:true}),{id:'omd-graph',name:nativeWorkflow},{id:'omd-commands',name:nativeCommands},{id:'omd-lifecycle',name:nativeLifecycle},pkg('present','tool-present')]},
    {id:'omd-research',name:'OMD · Research lane',description:'Read-focused specialist; not a security boundary for inherited MCP.',order:21,plugins:[persona(readPrompt),...tools({readOnly:true}),{id:'omd-pe-info',name:peInventory}]},
    {id:'omd-worker',name:'OMD · Worker lane',description:'Bounded implementation and verification, without further native delegation.',order:22,plugins:[persona(workPrompt),...tools(),{id:'omd-verification',name:verificationWorker}]}
  ];
}
export function resolveDefinitions(ctx){
  const loader=ctx.loader;
  const base=loader?.config?.bareModuleBaseUrl??loader?.ctx?.baseUrl??loader?.config?.baseUrl;
  if(!base)throw new Error('OMD: cannot resolve native DSH packages; use supported CLI profile');
  const requireHost=createRequire(base);
  function resolveRows(rows){return rows.map(row=>({...row,...(row.name.startsWith('@deepseek-ai/')?{name:pathToFileURL(requireHost.resolve(row.name)).href}:{}),...(row.group?{config:resolveRows(row.config)}:{})}));}
  return definitions().map(def=>({...def,plugins:resolveRows(def.plugins)}));
}
export async function apply(ctx){
  if(typeof ctx.agentPresets?.register!=='function')throw new Error('OMD: native agent preset registry unavailable');
  ctx.inject(['connection'], registerModelSettings);
  ctx.inject(['connection','sessionQuery','agents','agentPresets','sessionProjections'], registerGraphView);
  const releases = [];
  async function unregister() {
    while (releases.length) await releases.pop()();
  }
  try {
    for (const definition of resolveDefinitions(ctx)) {
      releases.push(await ctx.agentPresets.register(definition));
    }
  } catch (error) {
    await unregister();
    throw error;
  }
  return unregister;
}
