import { describe, expect, it } from 'vitest';
import { formatMinutes, formatRupees } from './format';

describe('format helpers', () => {
  it('formats rupee amounts the same way as the server (via paise)', () => {
    expect(formatRupees(343)).toBe('₹343');
    expect(formatRupees(343.5)).toBe('₹343.50');
    expect(formatRupees(2500)).toBe('₹2,500');
  });

  it('formats durations', () => {
    expect(formatMinutes(35)).toBe('35 min');
    expect(formatMinutes(60)).toBe('1 h');
    expect(formatMinutes(75)).toBe('1 h 15 min');
  });
});
