import { describe, expect, it } from 'vitest';
import { formatINR, paiseToRupees, rupeesToPaise } from './money.js';

describe('rupeesToPaise', () => {
  it('converts whole and fractional rupees exactly', () => {
    expect(rupeesToPaise(343)).toBe(34_300);
    expect(rupeesToPaise(0.1 + 0.2)).toBe(30); // float noise is absorbed by rounding
    expect(rupeesToPaise(19.99)).toBe(1_999);
  });

  it('rejects negative, non-finite and sub-paisa amounts', () => {
    expect(() => rupeesToPaise(-1)).toThrow(RangeError);
    expect(() => rupeesToPaise(Number.NaN)).toThrow(RangeError);
    expect(() => rupeesToPaise(1.005)).toThrow(RangeError);
  });
});

describe('paiseToRupees', () => {
  it('converts integers and rejects fractional paise', () => {
    expect(paiseToRupees(34_350)).toBe(343.5);
    expect(() => paiseToRupees(10.5)).toThrow(RangeError);
  });
});

describe('formatINR', () => {
  it('uses Indian digit grouping and hides zero paise', () => {
    expect(formatINR(34_300)).toBe('₹343');
    expect(formatINR(2_500_00)).toBe('₹2,500');
    expect(formatINR(1_00_000_00)).toBe('₹1,00,000');
    expect(formatINR(34_350)).toBe('₹343.50');
  });
});
