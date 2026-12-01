/**
 * Chainage helpers for road construction intervals.
 *
 * Domain invariant: chainage is always stored and computed as integer metres
 * (e.g. "12+300" === 12300). Floats are rejected to avoid rounding drift.
 */

const CHAINAGE_PATTERN = /^(\d+)\+(\d{3})$/;

/**
 * Parse a formatted chainage string like "12+300" into integer metres (12300).
 * Throws an Error if the format is invalid.
 */
export function parseChainage(value: string): number {
  if (typeof value !== 'string') {
    throw new Error('Chainage must be a string');
  }

  const trimmed = value.trim();
  const match = CHAINAGE_PATTERN.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid chainage format "${value}"; expected "KM+MMM" (e.g. "12+300")`);
  }

  const km = Number(match[1]);
  const metres = Number(match[2]);
  const totalMetres = km * 1000 + metres;

  if (!Number.isSafeInteger(totalMetres)) {
    throw new Error(`Chainage "${value}" exceeds safe integer range`);
  }

  return totalMetres;
}

/**
 * Format non-negative integer metres (e.g. 12300) into "12+300".
 * Rejects floats, NaN, and negative values.
 */
export function formatChainage(metres: number): string {
  if (typeof metres !== 'number' || !Number.isInteger(metres) || metres < 0) {
    throw new Error(`Chainage metres must be a non-negative integer; received ${String(metres)}`);
  }

  const km = Math.floor(metres / 1000);
  const rem = metres % 1000;
  return `${km}+${String(rem).padStart(3, '0')}`;
}
