import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { LlmAdapter } from '@deepseek-ai/dsh-llm';

export const plainText = blocks => blocks.filter(block => block.type === 'text').map(block => block.text).join('\n');

export function call(name, args) {
  return { type: 'tool-call', id: randomUUID(), name, arguments: JSON.stringify(args) };
}

export function graph(action, payload) {
  return call('omd_graph', { action, ...(payload && { payload: JSON.stringify(payload) }) });
}

// Exercise DSH's native agent loop and tool calls through the same streaming
// adapter contract as a network provider, without remote requests in CI.
export class ScriptedModel extends LlmAdapter {
  constructor(provider, model) {
    super();
    this.provider = provider;
    this.model = model;
  }

  async listModels() {
    return [{ provider: this.provider, id: this.model, name: this.model }];
  }

  async *stream(options) {
    options.signal?.throwIfAborted();
    const block = await this.response(options);
    yield { type: 'block-start', index: 0, blockType: block.type };
    if (block.type === 'tool-call') {
      yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments };
    } else {
      yield { type: 'text-delta', index: 0, text: block.text };
    }
    yield { type: 'block-end', index: 0, block };
    yield { type: 'finish', reason: { kind: block.type === 'tool-call' ? 'tool-calls' : 'stop' } };
  }
}

export async function waitForReply(agent, expected, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const messages = agent.session.deriveMessages();
    if (messages.some(message => message.role === 'assistant' && plainText(message.content) === expected)) return messages;
    const error = messages.findLast(message => message.role === 'tool' && message.isError);
    if (error) throw new Error('DSH tool failed: ' + plainText(error.content));
    const failure = messages.find(message => message.source?.kind === 'subagent-settled' && message.source.stopReason !== 'completed');
    if (failure) throw new Error('DSH child stopped with ' + failure.source.stopReason);
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for the DSH parent reply');
}
