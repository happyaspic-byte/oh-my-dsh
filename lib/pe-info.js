import {createHash} from 'node:crypto';
import {importHostModule} from './parent-route.js';

export const name = 'omd-pe-info';
export const inject = ['fs', 'loader', 'tools', 'workingDirectory'];
const MAX_BYTES = 64 * 1024 * 1024;

// Use the numeric COFF/optional header values even for an unlisted platform.
const machineNames = new Map([
  [0x014c, 'x86'], [0x8664, 'x64'], [0x01c4, 'ARM Thumb-2'],
  [0xaa64, 'ARM64'], [0xa641, 'ARM64EC'], [0xa64e, 'ARM64X'], [0x0200, 'Itanium'],
]);
const subsystemNames = new Map([
  [0, 'Unknown'], [1, 'Native'], [2, 'Windows GUI'], [3, 'Windows console'],
  [5, 'OS/2 console'], [7, 'POSIX console'], [8, 'Native Windows'], [9, 'Windows CE GUI'],
  [10, 'EFI application'], [11, 'EFI boot service driver'], [12, 'EFI runtime driver'],
  [13, 'EFI ROM'], [14, 'Xbox'], [16, 'Windows boot application'],
]);

function header(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 2 || view.getUint16(0,true) !== 0x5a4d) return {status:'not-pe'};
  if (bytes.length < 0x40) return {status:'malformed', reason:'Truncated DOS header'};
  const pe = view.getUint32(0x3c,true);
  if (pe < 0x40 || pe + 4 > bytes.length) return {status:'malformed', reason:'Invalid PE header offset'};
  if (view.getUint32(pe,true) !== 0x00004550) return {status:'not-pe', reason:'Missing PE signature'};
  const optional = pe + 24;  // PE signature and COFF file header
  if (optional > bytes.length) return {status:'malformed', reason:'Truncated COFF header'};
  const size = view.getUint16(pe + 20,true);
  if (size < 2 || optional + size > bytes.length) return {status:'malformed', reason:'Truncated optional header'};
  const magic = view.getUint16(optional,true);
  if (magic !== 0x10b && magic !== 0x20b) return {status:'unsupported', reason:'Unsupported optional header format'};
  // Subsystem lies at byte 68 for both PE32 and PE32+.
  if (size < 70) return {status:'malformed', reason:'Missing subsystem field'};
  const machine = view.getUint16(pe + 4,true);
  const subsystem = view.getUint16(optional + 68,true);
  return {
    status:'ok', format:magic === 0x10b ? 'PE32' : 'PE32+',
    machine:{code:machine, name:machineNames.get(machine) ?? 'Unknown'},
    subsystem:{code:subsystem, name:subsystemNames.get(subsystem) ?? 'Unknown'},
  };
}

async function inspect(ctx, filePath, exec) {
  if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('file_path is required');
  if (!exec.agent) throw new Error('OMD needs a native agent session');
  const {signal} = exec;
  signal?.throwIfAborted();
  const cwd = await ctx.workingDirectory.ensure(exec.agent,signal);
  const target = await ctx.fs.resolve(filePath,{cwd,signal});
  const info = await ctx.fs.stat(target,signal);
  if (!info) throw new Error('File not found: ' + target.displayPath);
  if (info.type !== 'file') throw new Error('Expected a regular file: ' + target.displayPath);
  if (info.size > MAX_BYTES) throw new Error('OMD PE inventory supports files up to 64 MiB');
  // The provider also enforces the bound when the size changed or was never known.
  const bytes = await ctx.fs.readBytes(target,signal,MAX_BYTES);
  signal?.throwIfAborted();
  return {bytes:bytes.byteLength, sha256:createHash('sha256').update(bytes).digest('hex'), pe:header(bytes)};
}

export async function apply(ctx) {
  const {defineTool} = await importHostModule(ctx,'@deepseek-ai/dsh-tools');
  ctx.effect(() => ctx.tools.register(defineTool({
    name:'omd_pe_info',
    description:'Inspect a file (up to 64 MiB) without executing it. Return byte length, SHA-256 and basic Windows PE machine and subsystem fields.',
    parameters:{file_path:{type:'string', required:true, description:'Path to the file in the DSH filesystem.'}},
    output:{schema:{type:'string'}, render:(_args,value) => [{type:'text',text:value}]},
    async execute(args,exec) {
      return JSON.stringify(await inspect(ctx,args.file_path,exec));
    },
  })), 'OMD read-only PE inventory');
}
