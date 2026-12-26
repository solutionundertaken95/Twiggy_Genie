import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { MockLanguageModelV4, convertArrayToReadableStream } from 'ai/test';

/**
 * A stand-in for Gemini. Each model call (one "step" of the agent loop) plays the next
 * scripted step: either some tool calls or a text answer. Everything else in a Genie test
 * is real: MCP over HTTP, the services and the database.
 */
export type ScriptedStep =
  | { tools: Array<{ name: string; input: Record<string, unknown> }> }
  | { text: string }
  /** Never answers (like an overloaded provider); only the abort signal ends it. */
  | { hang: true };

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};

function partsFor(
  step: Exclude<ScriptedStep, { hang: true }>,
  callNumber: number,
): LanguageModelV4StreamPart[] {
  const parts: LanguageModelV4StreamPart[] = [{ type: 'stream-start', warnings: [] }];
  if ('text' in step) {
    const id = `text-${callNumber}`;
    parts.push(
      { type: 'text-start', id },
      { type: 'text-delta', id, delta: step.text },
      { type: 'text-end', id },
      { type: 'finish', finishReason: { unified: 'stop', raw: 'STOP' }, usage },
    );
  } else {
    step.tools.forEach((call, index) =>
      parts.push({
        type: 'tool-call',
        toolCallId: `call-${callNumber}-${index}`,
        toolName: call.name,
        input: JSON.stringify(call.input),
      }),
    );
    parts.push({ type: 'finish', finishReason: { unified: 'tool-calls', raw: 'STOP' }, usage });
  }
  return parts;
}

export function scriptedModel() {
  let queue: ScriptedStep[] = [];
  const calls: LanguageModelV4CallOptions[] = [];
  const model = new MockLanguageModelV4({
    provider: 'test',
    modelId: 'scripted',
    doStream: (options) => {
      calls.push(options);
      const step = queue.shift() ?? { text: '(no more scripted steps)' };
      if ('hang' in step) {
        return new Promise((_resolve, reject) => {
          // Like a real fetch: reject with the signal's reason (a TimeoutError/AbortError).
          options.abortSignal?.addEventListener('abort', () => {
            reject(options.abortSignal?.reason as Error);
          });
        });
      }
      return Promise.resolve({
        stream: convertArrayToReadableStream(partsFor(step, calls.length)),
      });
    },
  });
  return {
    model,
    calls,
    /** Replaces the steps the next model calls will play. */
    script(steps: ScriptedStep[]) {
      queue = [...steps];
    },
    /** Names of the tools offered to the model in a given call. */
    toolNames(call: LanguageModelV4CallOptions | undefined) {
      return (call?.tools ?? []).map((t) => t.name).sort();
    },
    systemPrompt(call: LanguageModelV4CallOptions | undefined) {
      const first = call?.prompt[0];
      return first?.role === 'system' ? first.content : '';
    },
  };
}
