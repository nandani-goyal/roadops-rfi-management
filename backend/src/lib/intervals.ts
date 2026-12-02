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

export interface PaintedSegment<T extends string = string> {
  start: number;
  end: number;
  status: T;
}

export interface PrecedenceLayer<T extends string = string> {
  status: T;
  intervals: readonly Interval[];
}

/**
 * Splits `range` at every interval boundary, labels each elementary segment
 * with the highest-precedence status covering it (or `defaultStatus`), and
 * coalesces adjacent segments with identical status.
 */
export function paintSegments<T extends string>(
  range: Interval,
  layersByPrecedence: readonly PrecedenceLayer<T>[],
  defaultStatus: T,
): PaintedSegment<T>[] {
  assertValidInterval(range, 'range');

  const boundaries = new Set<number>([range.start, range.end]);
  const normalizedLayers = layersByPrecedence.map((layer) => {
    const merged = merge(layer.intervals);
    for (const iv of merged) {
      if (iv.end <= range.start || iv.start >= range.end) {
        continue;
      }
      boundaries.add(Math.max(range.start, iv.start));
      boundaries.add(Math.min(range.end, iv.end));
    }
    return { status: layer.status, intervals: merged };
  });

  const sortedPoints = Array.from(boundaries).sort((a, b) => a - b);
  const result: PaintedSegment<T>[] = [];

  for (let i = 0; i < sortedPoints.length - 1; i += 1) {
    const segStart = sortedPoints[i];
    const segEnd = sortedPoints[i + 1];
    if (segStart >= segEnd) {
      continue;
    }

    let status: T = defaultStatus;
    for (const layer of normalizedLayers) {
      const covered = layer.intervals.some((iv) => iv.start <= segStart && iv.end >= segEnd);
      if (covered) {
        status = layer.status;
        break;
      }
    }

    const prev = result[result.length - 1];
    if (prev && prev.status === status && prev.end === segStart) {
      prev.end = segEnd;
    } else {
      result.push({ start: segStart, end: segEnd, status });
    }
  }

  return result;
}
