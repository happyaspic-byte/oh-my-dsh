// DSH 0.2.2-rc.5 current session JSONL, including the physical session header.
import { existsSync, readFileSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import { resolve } from 'node:path'

function session(file) {
  const bytes = readFileSync(file)
  const jsonl = file.endsWith('.zstd') ? zstdDecompressSync(bytes) : bytes
  const [header, ...rows] = jsonl.toString('utf8').trimEnd().split('\n').map(JSON.parse)
  if (header.type !== 'session' || header.version !== 4 || typeof header.id !== 'string') {
    throw new Error('Expected DSH v4 session JSONL in ' + file)
  }
  const seedEnd = rows.findLastIndex(row => row.type === 'session/end-seed' && row.data.inherited)
  if (header.isSeeded && seedEnd < 0) throw new Error('Incomplete seeded session in ' + file)
  return { header, rows: rows.slice(seedEnd + 1) }
}

function text(message) {
  return message?.content?.filter(part => part.type === 'text').map(part => part.text).join('\n') ?? ''
}

export function readEvidence(folder, cwd, value) {
  const sessionFile = name => ['.jsonl.zstd', '.jsonl'].map(ext => resolve(folder, name + ext)).find(existsSync)
  const parentFile = sessionFile('parent')
  const childFile = sessionFile('child')
  if (!parentFile || !childFile) return false
  const parent = session(parentFile)
  const child = session(childFile)
  const linked = child.header.origin === 'subagent' && child.header.parentSession === parent.header.id
    && child.header.id !== parent.header.id && parent.header.cwd === cwd
  if (!linked) return false

  const file = resolve(cwd, 'reading.txt')
  const calls = child.rows.filter(row => {
    if (row.type !== 'tool/call' || row.data.name !== 'read') return false
    const args = JSON.parse(row.data.arguments)
    return typeof args.file_path === 'string' && resolve(child.header.cwd ?? cwd, args.file_path) === file
  })
  const result = child.rows.find(row => row.type === 'tool/result' && !row.data.message.isError
    && calls.some(call => call.data.callId === row.data.message.toolCallId && call.seq < row.seq)
    && text(row.data.message).includes(value))
  const delivered = parent.rows.find(row => {
    const message = row.data
    return row.type === 'user/message' && ['agent-message', 'subagent-settled'].includes(message?.source?.kind)
      && message.source.senderSessionId === child.header.id && text(message).includes(value)
      && result && row.time >= result.time
  })
  const final = parent.rows.findLast(row => row.type === 'assistant/message')
  return Boolean(delivered && final && !final.data.interrupted && final.seq > delivered.seq
    && text(final.data.message).trim() === value)
}
