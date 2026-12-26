import type { LanguageModelV4, LanguageModelV4CallOptions } from '@ai-sdk/provider';
import { isProviderUnavailable, type ModelCooldown } from './model-cooldown.js';

/**
 * Wraps two models: the primary (GEMINI_MODEL) and a fallback (GEMINI_FALLBACK_MODEL).
 *
 * For each model call (one agent step):
 * - primary in cooldown            → go straight to the fallback (no wasted request);
 * - primary answers 429/5xx        → trip the primary's cooldown, retry this call on the fallback;
 * - primary sends nothing back within `firstResponseMs` (overload often looks like a hang)
 *                                  → same as above.
 * Anything else (bad request, the user's turn being cancelled) is passed through unchanged.
 * The time limit only covers "until the response starts"; a stream that has started is not cut.
 */
export class FallbackModel implements LanguageModelV4 {
  readonly specificationVersion = 'v4';
  readonly provider: string;
  readonly modelId: string;

  constructor(
    private readonly primary: LanguageModelV4,
    private readonly fallback: LanguageModelV4,
    private readonly primaryCooldown: ModelCooldown,
    private readonly firstResponseMs: number,
    private readonly onFallback: (reason: string) => void = () => {},
  ) {
    this.provider = primary.provider;
    this.modelId = `${primary.modelId} (fallback ${fallback.modelId})`;
  }

  get supportedUrls() {
    return this.primary.supportedUrls;
  }

  doGenerate(options: LanguageModelV4CallOptions) {
    return this.run(options, (model, opts) => model.doGenerate(opts));
  }

  doStream(options: LanguageModelV4CallOptions) {
    return this.run(options, (model, opts) => model.doStream(opts));
  }

  private async run<T>(
    options: LanguageModelV4CallOptions,
    call: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => PromiseLike<T>,
  ): Promise<T> {
    if (this.primaryCooldown.isCoolingDown()) return call(this.fallback, options);

    // Our own signal for the primary: aborted by the caller's signal OR by the time limit.
    const controller = new AbortController();
    const outer = options.abortSignal;
    outer?.addEventListener('abort', () => controller.abort(outer.reason), { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException('No response from the primary model', 'TimeoutError'));
    }, this.firstResponseMs);

    try {
      return await call(this.primary, { ...options, abortSignal: controller.signal });
    } catch (error) {
      if (outer?.aborted) throw error; // the whole turn was cancelled: don't start another call
      if (!timedOut && !isProviderUnavailable(error)) throw error;
      this.primaryCooldown.trip();
      this.onFallback(timedOut ? 'primary timed out' : 'primary unavailable');
      return call(this.fallback, options);
    } finally {
      clearTimeout(timer);
    }
  }
}
