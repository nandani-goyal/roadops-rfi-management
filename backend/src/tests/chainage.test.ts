import { describe, expect, it } from 'vitest';
import { formatChainage, parseChainage } from '../lib/chainage';

describe('chainage helper', () => {
  it('parses valid chainage strings into integer metres', () => {
    expect(parseChainage('0+000')).toBe(0);
    expect(parseChainage('0+050')).toBe(50);
    expect(parseChainage('12+300')).toBe(12300);
    expect(parseChainage('20+000')).toBe(20000);
    expect(parseChainage('  12+300  ')).toBe(12300);
  });

  it('rejects invalid chainage strings', () => {
    expect(() => parseChainage('')).toThrow();
    expect(() => parseChainage('12.3')).toThrow();
    expect(() => parseChainage('12+30')).toThrow();
    expect(() => parseChainage('12+1000')).toThrow();
    expect(() => parseChainage('-1+000')).toThrow();
    expect(() => parseChainage('abc+123')).toThrow();
  });

  it('formats non-negative integer metres into chainage strings', () => {
    expect(formatChainage(0)).toBe('0+000');
    expect(formatChainage(5)).toBe('0+005');
    expect(formatChainage(50)).toBe('0+050');
    expect(formatChainage(12300)).toBe('12+300');
    expect(formatChainage(20000)).toBe('20+000');
  });

  it('rejects floats, negative numbers, and non-finite values when formatting', () => {
    expect(() => formatChainage(12.3)).toThrow();
    expect(() => formatChainage(-1)).toThrow();
    expect(() => formatChainage(Number.NaN)).toThrow();
    expect(() => formatChainage(Number.POSITIVE_INFINITY)).toThrow();
  });

  it('round-trips integers cleanly', () => {
    for (const m of [0, 1, 999, 1000, 10500, 10700, 12300, 20000]) {
      expect(parseChainage(formatChainage(m))).toBe(m);
    }
  });
});
