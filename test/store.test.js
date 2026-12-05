import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createGraph} from '../lib/graph.js';
import {readGraph,writeGraph,graphPath} from '../lib/store.js';

test('session-keyed atomic persistence and isolation',()=>{const root=mkdtempSync(join(tmpdir(),'omd-test-'));try{const g=createGraph({goal:'persist',nodes:[{id:'r',task:'read',kind:'read',category:'explore'}]});assert.equal(readGraph('a',root),null);writeGraph('a',g,root);assert.deepEqual(readGraph('a',root),g);assert.equal(readGraph('b',root),null);assert.equal(dirname(graphPath('../../x',root)),join(root,'graphs'));if(process.platform!=='win32')assert.equal(statSync(graphPath('a',root)).mode&0o777,0o600);g.goal='updated';writeGraph('a',g,root);assert.equal(readGraph('a',root).goal,'updated');assert.equal(readdirSync(join(root,'graphs')).length,1);}finally{rmSync(root,{recursive:true,force:true});}});
