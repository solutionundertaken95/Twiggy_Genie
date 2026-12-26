import { APICallError } from '@ai-sdk/provider';
import type { LanguageModelV4, LanguageModelV4CallOptions } from '@ai-sdk/provider';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { FallbackModel } from '../src/genie/fallback-model.js';
import { ModelCooldown } from '../src/genie/model-cooldown.js';

const options = { prompt: [] } as unknown as LanguageModelV4CallOptions;

function answering(text: string, modelId: string) {
  return new MockLanguageModelV4({
    modelId,
    doGenerate: {
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });
}

function failing(error: unknown): LanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: () => Promise.reject(error instanceof Error ? error : new Error(String(error))),
  });
}

const overloaded = new APICallError({
  message: 'The model is overloaded',
  url: 'https://example.test',
  requestBodyValues: {},
  statusCode: 503,
});

function textOf(result: Awaited<ReturnType<LanguageModelV4['doGenerate']>>) {
  const part = result.content[0];
  return part?.type === 'text' ? part.text : undefined;
}

describe('FallbackModel', () => {
  it('uses the primary when it answers', async () => {
    const reasons: string[] = [];
    const model = new FallbackModel(
      answering('primary', 'p'),
      answering('fallback', 'f'),
      new ModelCooldown(60_000),
      5_000,
      (r) => reasons.push(r),
    );
    expect(textOf(await model.doGenerate(options))).toBe('primary');
    expect(reasons).toEqual([]);
  });

  it('switches to the fallback on 503 and skips the primary while it cools down', async () => {
    const primary = failing(overloaded) as MockLanguageModelV4;
    const reasons: string[] = [];
    const model = new FallbackModel(
      primary,
      answering('fallback', 'f'),
      new ModelCooldown(60_000),
      5_000,
      (r) => reasons.push(r),
    );

    expect(textOf(await model.doGenerate(options))).toBe('fallback');
    expect(textOf(await model.doGenerate(options))).toBe('fallback');
    expect(primary.doGenerateCalls).toHaveLength(1); // second call went straight to the fallback
    expect(reasons).toEqual(['primary unavailable']);
  });

  it('switches to the fallback when the primary does not respond in time', async () => {
    const hanging = new MockLanguageModelV4({
      doGenerate: ({ abortSignal }) =>
        new Promise((_, reject) =>
          abortSignal?.addEventListener('abort', () => reject(abortSignal.reason as Error)),
        ),
    });
    const reasons: string[] = [];
    const model = new FallbackModel(
      hanging,
      answering('fallback', 'f'),
      new ModelCooldown(60_000),
      50,
      (r) => reasons.push(r),
    );
    expect(textOf(await model.doGenerate(options))).toBe('fallback');
    expect(reasons).toEqual(['primary timed out']);
  });

  it('rethrows errors that are not about availability', async () => {
    const badRequest = new APICallError({
      message: 'Invalid argument',
      url: 'https://example.test',
      requestBodyValues: {},
      statusCode: 400,
    });
    const fallback = answering('fallback', 'f');
    const model = new FallbackModel(
      failing(badRequest),
      fallback,
      new ModelCooldown(60_000),
      5_000,
    );
    await expect(model.doGenerate(options)).rejects.toThrow('Invalid argument');
    expect(fallback.doGenerateCalls).toHaveLength(0);
  });

  it('does not call the fallback when the caller cancelled the turn', async () => {
    const controller = new AbortController();
    const hanging = new MockLanguageModelV4({
      doGenerate: ({ abortSignal }) =>
        new Promise((_, reject) =>
          abortSignal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    });
    const fallback = answering('fallback', 'f');
    const model = new FallbackModel(hanging, fallback, new ModelCooldown(60_000), 5_000);
    const pending = model.doGenerate({ ...options, abortSignal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow('aborted');
    expect(fallback.doGenerateCalls).toHaveLength(0);
  });
});
