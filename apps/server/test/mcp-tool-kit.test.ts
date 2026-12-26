import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../src/lib/errors.js';
import { capToPaise, parseAllergens, parseCity, parseDatasetId } from '../src/mcp/inputs.js';
import { toToolError } from '../src/mcp/tool-kit.js';

const silent = pino({ level: 'silent' });

describe('MCP input normalisers', () => {
  it('maps city aliases and rejects unknown cities', () => {
    expect(parseCity('bangalore')).toBe('Bengaluru');
    expect(parseCity(undefined)).toBeUndefined();
    expect(parseCity('  ')).toBeUndefined();
    expect(() => parseCity('Kolkata')).toThrow(/Unsupported city/);
  });

  it('expands allergen aliases and refuses unknown allergens', () => {
    expect(parseAllergens(['nuts', 'milk'])).toEqual(['peanut', 'tree_nut', 'dairy']);
    expect(parseAllergens([])).toBeUndefined();
    expect(() => parseAllergens(['peanut', 'sesame'])).toThrow(/Unknown allergen\(s\): sesame/);
  });

  it('canonicalises dataset ids and turns malformed ones into NOT_FOUND', () => {
    expect(parseDatasetId(' r001 ', 'restaurant')).toBe('R001');
    expect(parseDatasetId('d0001', 'dish')).toBe('D0001');
    expect(() => parseDatasetId('R1', 'restaurant')).toThrow(AppError);
    expect(() => parseDatasetId('R001', 'dish')).toThrow(/does not exist/);
  });

  it('converts a rupee cap to paise, rounding down only', () => {
    expect(capToPaise(undefined)).toBeUndefined();
    expect(capToPaise(500)).toBe(50_000);
    expect(capToPaise(19.99)).toBe(1_999);
    expect(capToPaise(499.999)).toBe(49_999);
  });
});

describe('toToolError', () => {
  it('keeps AppError codes and adds guidance for the next step', () => {
    const body = toToolError(
      new AppError(409, 'CART_RESTAURANT_CONFLICT', 'other restaurant', {
        cartRestaurantId: 'R001',
      }),
      silent,
      'add_to_cart',
    );
    expect(body.error).toMatchObject({
      code: 'CART_RESTAURANT_CONFLICT',
      message: 'other restaurant',
      retryable: false,
      details: { cartRestaurantId: 'R001' },
    });
    expect(body.error.next_step).toMatch(/replace_existing_cart: true/);
  });

  it('reports zod failures as VALIDATION_ERROR', () => {
    const failure = z.object({ quantity: z.number() }).safeParse({ quantity: 'x' });
    expect(failure.success).toBe(false);
    const body = toToolError(failure.error, silent, 'add_to_cart');
    expect(body.error).toMatchObject({ code: 'VALIDATION_ERROR', retryable: false });
    expect(body.error.message).toMatch(/quantity/);
  });

  it('hides the details of unexpected errors', () => {
    const body = toToolError(new Error('connection string postgres://secret'), silent, 'get_menu');
    expect(body.error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong on our side',
      retryable: true,
    });
  });
});
