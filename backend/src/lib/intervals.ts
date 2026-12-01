/**
 * Pure half-open interval [start, end) utilities in integer metres.
 *
 * Adjacent intervals (a.end === b.start) do NOT overlap, and merge()
 * coalesces them into a single contiguous interval.
 */

export interface Interval {
  start: number;
  end: number;
}

function assertValidInterval(interval: Interval, label = 'interval'): void {
  if (!interval || typeof interval !== 'object') {
    throw new Error(`${label} must be an object with start and end`);
  }
  const { start, end } = interval;
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    throw new Error(`${label} bounds must be integers; received [${String(start)}, ${String(end)})`);
  }
  if (start < 0 || end < 0) {
    throw new Error(`${label} bounds must be non-negative; received [${start}, ${end})`);
  }
  if (start >= end) {
    throw new Error(`${label} must satisfy start < end; received [${start}, ${end})`);
  }
}

/**
 * Returns true if half-open intervals [a.start, a.end) and [b.start, b.end) overlap.
 * Adjacent intervals (a.end === b.start) return false.
 */
export function overlaps(a: Interval, b: Interval): boolean {
  assertValidInterval(a, 'interval a');
  assertValidInterval(b, 'interval b');
  return a.start < b.end && b.start < a.end;
}

/**
 * Sorts and merges overlapping or adjacent intervals into minimal
 * non-overlapping, sorted intervals.
 */
export function merge(intervals: readonly Interval[]): Interval[] {
  if (intervals.length === 0) {
    return [];
  }

  const sorted = intervals
    .map((iv, idx) => {
      assertValidInterval(iv, `intervals[${idx}]`);
      return { start: iv.start, end: iv.end };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: Interval[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i];
    const last = merged[merged.length - 1];
    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end);
    } else {
      merged.push(current);
    }
  }

  return merged;
}

/**
 * Returns the uncovered gaps inside `base` after subtracting `coverage`.
 */
export function subtract(base: Interval, coverage: readonly Interval[]): Interval[] {
  assertValidInterval(base, 'base');

  const mergedCoverage = merge(coverage);
  const gaps: Interval[] = [];
  let cursor = base.start;

  for (const cov of mergedCoverage) {
    if (cov.end <= cursor) {
      continue;
    }
    if (cov.start >= base.end) {
      break;
    }
    if (cov.start > cursor) {
      gaps.push({ start: cursor, end: Math.min(cov.start, base.end) });
    }
    cursor = Math.max(cursor, cov.end);
    if (cursor >= base.end) {
      break;
    }
  }

  if (cursor < base.end) {
    gaps.push({ start: cursor, end: base.end });
  }

  return gaps;
}

/**
 * Total length in metres covered by `intervals`, counting overlaps once.
 */
export function unionLength(intervals: readonly Interval[]): number {
  return merge(intervals).reduce((sum, iv) => sum + (iv.end - iv.start), 0);
}

/**
 * Gaps of `range` not covered by `approvedIntervals`.
 */
export function coverageGaps(
  range: Interval,
  approvedIntervals: readonly Interval[],
): Interval[] {
  return subtract(range, approvedIntervals);
}
