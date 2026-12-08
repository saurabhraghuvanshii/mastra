/**
 * A subscriber joining a local run mid-way must not lose the steps the run saves before it first reads: they are
 * trimmed from the run's buffer on save, and its history (if any) was read before that save.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod/v4';

import { Mastra } from '../../mastra';
import { MockMemory } from '../../memory/mock';
import { InMemoryStore } from '../../storage';
import { createTool } from '../../tools';
import { Agent } from '../agent';
import { agentThreadStreamRuntime } from '../thread-stream-runtime';
import { MockLanguageModelV2 } from './mock-model';

const STEPS = 4;
const threadId = 'late-subscriber-thread';
const resourceId = 'late-subscriber-user';
const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type Part = { type: string; payload?: any };

function setup() {
  const model = new MockLanguageModelV2({
    doStream: async ({ prompt }) => {
      const done = prompt.filter(message => message.role === 'tool').length;
      const last = done >= STEPS;
      const parts = [
        { type: 'stream-start' as const, warnings: [] },
        { type: 'text-start' as const, id: 't' },
        { type: 'text-delta' as const, id: 't', delta: last ? 'Done.' : `Step ${done + 1}. ` },
        { type: 'text-end' as const, id: 't' },
        ...(last ? [] : [{ type: 'tool-call' as const, toolCallId: `c${done}`, toolName: 'work', input: '{}' }]),
        { type: 'finish' as const, finishReason: last ? ('stop' as const) : ('tool-calls' as const), usage },
      ];
      return {
        rawCall: { rawPrompt: null, rawSettings: {} },
        warnings: [],
        stream: new ReadableStream({
          async start(controller) {
            for (const part of parts) {
              controller.enqueue(part);
              await wait(5);
            }
            controller.close();
          },
        }),
      };
    },
  });
  const work = createTool({
    id: 'work',
    description: 'work',
    inputSchema: z.object({}),
    execute: async () => {
      await wait(50);
      return { ok: true };
    },
  });
  const memory = new MockMemory();
  const mastra = new Mastra({
    agents: {
      agent: new Agent({
        id: 'late-subscriber-agent',
        name: 'Late Subscriber Agent',
        instructions: 'test',
        model,
        tools: { work },
        memory,
        defaultOptions: { maxSteps: 10 },
      }),
    },
    storage: new InMemoryStore(),
    logger: false,
  });
  return { agent: mastra.getAgent('agent'), memory };
}

const assistantText = (messages: any[]) =>
  messages
    .filter(message => message.role === 'assistant')
    .flatMap(message => message.content.parts ?? [])
    .filter((part: { type: string }) => part.type === 'text')
    .map((part: { text: string }) => part.text)
    .join('');

afterEach(() => {
  agentThreadStreamRuntime.resetForTests();
});

describe('subscribeToThread joining a local run', () => {
  it.each([
    ['with initial history', true],
    ['without initial history, reading late', false],
  ])('%s keeps the steps saved before its first read', async (_name, withInitialHistory) => {
    const { agent, memory } = setup();
    await memory.createThread({ threadId, resourceId });
    const stored = async () => assistantText((await memory.recall({ threadId, resourceId, perPage: 40 })).messages);

    const live = await agent.subscribeToThread({ resourceId, threadId, withRunStatus: true });
    let liveText = '';
    let firstDelta!: () => void;
    const sawFirstDelta = new Promise<void>(resolve => (firstDelta = resolve));
    const liveDone = (async () => {
      for await (const chunk of live.stream as AsyncIterable<Part>) {
        if (chunk.type === 'text-delta') {
          liveText += chunk.payload.text;
          firstDelta();
        }
        if (chunk.type === 'thread-run-status') break;
      }
      live.unsubscribe();
    })();
    void agent.sendMessage('go', { resourceId, threadId });
    await sawFirstDelta;

    const late = await agent.subscribeToThread({ resourceId, threadId, withRunStatus: true, withInitialHistory });
    const iterator = (late.stream as AsyncIterable<Part>)[Symbol.asyncIterator]();
    let historyText = '';
    if (withInitialHistory) {
      const history = (await iterator.next()).value as Part;
      expect(history.type).toBe('thread-history');
      historyText = assistantText(history.payload.messages);
    }
    // Hold off reading until the first step is saved, which trims it from the run's buffer.
    while (!(await stored()).includes('Step 1.')) await wait(5);

    let replayed = '';
    for (;;) {
      const { value, done } = await iterator.next();
      if (done) break;
      if (value.type === 'text-delta') replayed += value.payload.text;
      if (value.type === 'thread-run-status') break;
    }
    late.unsubscribe();
    await liveDone;

    const expected = 'Step 1. Step 2. Step 3. Step 4. Done.';
    expect(liveText).toBe(expected);
    expect(await stored()).toBe(expected);
    expect(historyText + replayed).toBe(expected);
  });
});
