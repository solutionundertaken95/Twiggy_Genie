import { describe, expect, it } from 'vitest';
import { safeNextPath } from './safe-next';

describe('safeNextPath', () => {
  it('keeps in-app paths', () => {
    expect(safeNextPath('/orders/abc?x=1')).toBe('/orders/abc?x=1');
  });
  it('rejects external and protocol-relative URLs (open redirect)', () => {
    expect(safeNextPath('https://evil.example')).toBe('/restaurants');
    expect(safeNextPath('//evil.example')).toBe('/restaurants');
    expect(safeNextPath(null, '/')).toBe('/');
  });
});
