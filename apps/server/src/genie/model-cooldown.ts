import { APICallError, RetryError } from 'ai';

/**
 * A small circuit breaker for the LLM provider. When Gemini is overloaded (HTTP 429/5xx) or
 * doesn't answer in time, every further request is likely to fail too, and each one can still
 * cost quota. After one such failure Genie stops calling the model for `cooldownMs` and answers
 * "busy" straight away. Order confirmation needs no model, so it keeps working meanwhile.
 *
 * In memory, per server process: good enough for one instance; resets on restart.
 */
export class ModelCooldown {
  private until = 0;

  constructor(
    private readonly cooldownMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  isCoolingDown(): boolean {
    return this.now() < this.until;
  }

  secondsLeft(): number {
    return Math.max(0, Math.ceil((this.until - this.now()) / 1000));
  }

  trip(): void {
    this.until = this.now() + this.cooldownMs;
  }
}

/** True for failures that mean "the provider is unavailable right now", not "bad request". */
export function isProviderUnavailable(error: unknown): boolean {
  if (RetryError.isInstance(error)) return isProviderUnavailable(error.lastError);
  if (APICallError.isInstance(error)) {
    const status = error.statusCode ?? 0;
    return status === 429 || status >= 500;
  }
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}
