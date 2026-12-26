import { APICallError, RetryError } from 'ai';
import { describe, expect, it } from 'vitest';
import { isProviderUnavailable, ModelCooldown } from '../src/genie/model-cooldown.js';

const apiError = (statusCode: number) =>
  new APICallError({
    message: `HTTP ${statusCode}`,
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode,
  });

describe('ModelCooldown', () => {
  it('pauses model calls for the cooldown period after a trip', () => {
    let now = 1_000_000;
    const cooldown = new ModelCooldown(60_000, () => now);
    expect(cooldown.isCoolingDown()).toBe(false);
    cooldown.trip();
    expect(cooldown.isCoolingDown()).toBe(true);
    now += 45_000;
    expect(cooldown.secondsLeft()).toBe(15);
    now += 15_000;
    expect(cooldown.isCoolingDown()).toBe(false);
  });

  it('never pauses with a zero cooldown', () => {
    const cooldown = new ModelCooldown(0);
    cooldown.trip();
    expect(cooldown.isCoolingDown()).toBe(false);
  });
});

describe('isProviderUnavailable', () => {
  it('counts overload, server errors and timeouts', () => {
    expect(isProviderUnavailable(apiError(503))).toBe(true);
    expect(isProviderUnavailable(apiError(429))).toBe(true);
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    expect(isProviderUnavailable(timeout)).toBe(true);
    expect(
      isProviderUnavailable(
        new RetryError({
          message: 'gave up',
          reason: 'maxRetriesExceeded',
          errors: [apiError(503)],
        }),
      ),
    ).toBe(true);
  });

  it('does not count our own mistakes', () => {
    expect(isProviderUnavailable(apiError(400))).toBe(false);
    expect(isProviderUnavailable(new Error('bad tool input'))).toBe(false);
  });
});
