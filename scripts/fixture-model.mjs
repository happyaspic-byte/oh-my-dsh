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
    const block = this.response(options);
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
