import { describe, expect, it } from 'vitest';
import { coverageGaps, merge, overlaps, subtract, unionLength } from '../lib/intervals';

describe('intervals helper', () => {
  it('treats adjacent intervals as non-overlapping', () => {
    expect(overlaps({ start: 0, end: 500 }, { start: 500, end: 1000 })).toBe(false);
    expect(overlaps({ start: 500, end: 1000 }, { start: 0, end: 500 })).toBe(false);
  });

  it('detects overlapping intervals', () => {
    expect(overlaps({ start: 0, end: 501 }, { start: 500, end: 1000 })).toBe(true);
    expect(overlaps({ start: 200, end: 400 }, { start: 100, end: 600 })).toBe(true);
  });

  it('merges unsorted, overlapping, and adjacent intervals', () => {
    expect(
      merge([
        { start: 10700, end: 11000 },
        { start: 10000, end: 10500 },
        { start: 10500, end: 10600 },
        { start: 10200, end: 10400 },
      ]),
    ).toEqual([
      { start: 10000, end: 10600 },
      { start: 10700, end: 11000 },
    ]);
    expect(merge([])).toEqual([]);
  });

  it('subtracts coverage and computes coverageGaps', () => {
    const base = { start: 10000, end: 11000 };
    const approved = [
      { start: 9500, end: 10500 },
      { start: 10700, end: 11200 },
    ];

    expect(subtract(base, approved)).toEqual([{ start: 10500, end: 10700 }]);
    expect(coverageGaps(base, approved)).toEqual([{ start: 10500, end: 10700 }]);
    expect(coverageGaps(base, [{ start: 10000, end: 11000 }])).toEqual([]);
    expect(coverageGaps(base, [])).toEqual([base]);
  });

  it('computes unionLength counting overlaps and duplicates once', () => {
    expect(
      unionLength([
        { start: 0, end: 500 },
        { start: 0, end: 500 },
        { start: 250, end: 1000 },
        { start: 2000, end: 2500 },
      ]),
    ).toBe(1500);
    expect(unionLength([])).toBe(0);
  });

  it('throws on invalid inputs (start >= end, floats, negatives)', () => {
    expect(() => overlaps({ start: 500, end: 500 }, { start: 0, end: 100 })).toThrow();
    expect(() => overlaps({ start: 600, end: 500 }, { start: 0, end: 100 })).toThrow();
    expect(() => merge([{ start: 0.5, end: 10 }])).toThrow();
    expect(() => subtract({ start: -1, end: 10 }, [])).toThrow();
    expect(() => unionLength([{ start: 10, end: 10 }])).toThrow();
  });
});
