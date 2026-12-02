import { describe, expect, it } from 'vitest';
import {
  coverageGaps,
  merge,
  overlaps,
  paintSegments,
  subtract,
  unionLength,
} from '../lib/intervals';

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

  it('paintSegments splits at boundaries, enforces precedence, merges adjacent same-status, and fills gaps', () => {
    const painted = paintSegments(
      { start: 0, end: 10000 },
      [
        {
          status: 'approved',
          intervals: [
            { start: 0, end: 2000 },
            { start: 2000, end: 3000 }, // adjacent approved -> merges to 0..3000
          ],
        },
        {
          status: 'under_inspection',
          intervals: [{ start: 2500, end: 5000 }], // overlaps approved 2500..3000; approved wins
        },
        {
          status: 'rejected',
          intervals: [{ start: 4500, end: 7000 }], // overlaps under_inspection 4500..5000; under_inspection wins
        },
      ],
      'not_started',
    );

    expect(painted).toEqual([
      { start: 0, end: 3000, status: 'approved' },
      { start: 3000, end: 5000, status: 'under_inspection' },
      { start: 5000, end: 7000, status: 'rejected' },
      { start: 7000, end: 10000, status: 'not_started' },
    ]);
  });
});
