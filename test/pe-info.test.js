import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {definitions} from '../lib/index.js';
import {apply} from '../lib/pe-info.js';

function fixture({machine=0x14c, magic=0x10b, subsystem=3}={}) {
  const pe = 0x80;
  const size = magic === 0x20b ? 240 : 224;
  const bytes = Buffer.alloc(pe + 24 + size);
  bytes.write('MZ');
  bytes.writeUInt32LE(pe,0x3c);
  bytes.write('PE\0\0',pe);
  bytes.writeUInt16LE(machine,pe + 4);
  bytes.writeUInt16LE(size,pe + 20);
  bytes.writeUInt16LE(magic,pe + 24);
  bytes.writeUInt16LE(subsystem,pe + 24 + 68);
  return bytes;
}

async function host(bytes,info={type:'file'}) {
  let tool;
  let reads = 0;
  const target = {displayPath:'/native/work/sample.exe'};
  const exec = {agent:{id:'test'}, signal:new AbortController().signal};
  await apply({
    loader:{config:{baseUrl:import.meta.url}, internal:{import:async () => ({defineTool:def => def})}},
    effect:fn => fn(),
    tools:{register(def){ tool = def; }},
    workingDirectory:{
      ensure(agent,signal){ assert.equal(agent,exec.agent); assert.equal(signal,exec.signal); return '/native/work'; },
    },
    fs:{
      resolve(path,{cwd,signal}) {
        assert.equal(path,'sample.exe'); assert.equal(cwd,'/native/work'); assert.equal(signal,exec.signal);
        return target;
      },
      stat(resolved,signal){ assert.equal(resolved,target); assert.equal(signal,exec.signal); return info; },
      readBytes(resolved,signal,limit) {
        reads++;
        assert.equal(resolved,target); assert.equal(signal,exec.signal); assert.equal(limit,64 * 1024 * 1024);
        return bytes;
      },
    },
  });
  return {read:async () => JSON.parse(await tool.execute({file_path:'sample.exe'},exec)), reads:() => reads};
}

test('PE inventory is scoped to Research; a single native read supplies the actual digest, byte count and fields', async () => {
  const owners = definitions().filter(p => p.plugins.some(row => row.id === 'omd-pe-info'));
  assert.deepEqual(owners.map(owner => owner.id),['omd-research']);
  const bytes = fixture();
  const h = await host(bytes,{type:'file',size:32}); // stat is advisory
  const result = await h.read();
  assert.deepEqual(result,{
    bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),
    pe:{status:'ok',format:'PE32',machine:{code:0x14c,name:'x86'},subsystem:{code:3,name:'Windows console'}},
  });
  assert.equal(h.reads(),1);
});

test('PE32+ and unrecognized numeric fields are represented without assuming x86/console', async () => {
  const bytes = fixture({magic:0x20b,machine:0xaa64,subsystem:2});
  const padded = Buffer.concat([Buffer.from([1,2,3,4]),bytes]).subarray(4);
  const {pe} = await (await host(padded)).read();
  assert.deepEqual(pe,{status:'ok',format:'PE32+',machine:{code:0xaa64,name:'ARM64'},subsystem:{code:2,name:'Windows GUI'}});
  const unknown = await (await host(fixture({machine:0x1234,subsystem:0x3456}))).read();
  assert.deepEqual(unknown.pe.subsystem,{code:0x3456,name:'Unknown'});
  assert.deepEqual(unknown.pe.machine,{code:0x1234,name:'Unknown'});
});

test('non-PEs and incomplete headers still provide exact hash and size, with a distinct inspection status', async () => {
  const truncated = fixture().subarray(0,0x80 + 30);
  const overflow = fixture();
  overflow.writeUInt32LE(0xffffffff,0x3c);
  const wrongSignature = fixture();
  wrongSignature.write('NE',0x80);
  for (const [bytes,status] of [[Buffer.alloc(0),'not-pe'],[Buffer.from('MZ'),'malformed'],
    [overflow,'malformed'],[truncated,'malformed'],[wrongSignature,'not-pe'],[fixture({magic:0x107}),'unsupported']]) {
    const result = await (await host(bytes)).read();
    assert.equal(result.pe.status,status);
    assert.equal(result.bytes,bytes.length);
    assert.equal(result.sha256,createHash('sha256').update(bytes).digest('hex'));
    assert.equal(result.pe.machine,undefined);
  }
});

test('a directory, missing file or file above the size limit makes no byte read', async () => {
  for (const [info,error] of [[null,/not found/i],[{type:'directory'},/regular file/],[{type:'file',size:2**28},/64 MiB/]]) {
    const h = await host(null,info);
    await assert.rejects(h.read(),error);
    assert.equal(h.reads(),0);
  }
});
