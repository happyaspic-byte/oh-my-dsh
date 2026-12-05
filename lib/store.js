import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {rootDir} from './config.js';

export function graphPath(sessionId, root=rootDir()) {
  if(typeof sessionId!=='string'||!sessionId.trim())throw new Error('native agent session id required');
  return join(root,'graphs',createHash('sha256').update(sessionId).digest('hex')+'.json');
}
export function readGraph(sessionId, root=rootDir()) {
  try { const graph=JSON.parse(readFileSync(graphPath(sessionId,root),'utf8'));if(graph.schemaVersion!==1||!Array.isArray(graph.nodes))throw new Error('unsupported/corrupt graph');return graph; }
  catch(err){if(err.code==='ENOENT')return null;throw err;}
}
export function writeGraph(sessionId,graph,root=rootDir()) {
  const dir=join(root,'graphs');mkdirSync(dir,{recursive:true,mode:0o700});
  const path=graphPath(sessionId,root),tmp=path+'.'+randomUUID()+'.tmp';
  try{writeFileSync(tmp,JSON.stringify(graph,null,2)+'\n',{flag:'wx',mode:0o600});renameSync(tmp,path);}finally{try{unlinkSync(tmp);}catch(err){if(err.code!=='ENOENT')throw err;}}
}
// Calls are serialized across a DSH process by synchronous operations. Do not run
// multiple DSH hosts against the same profile/session concurrently in this alpha.
