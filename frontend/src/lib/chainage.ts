/**
 * Format non-negative integer metres (e.g. 12300) into "12+300".
 */
export function formatChainage(metres: number): string {
  if (!Number.isInteger(metres) || metres < 0) {
    return String(metres);
  }
  const km = Math.floor(metres / 1000);
  const rem = metres % 1000;
  return `${km}+${String(rem).padStart(3, '0')}`;
}

/**
 * Parses either "12+300" or integer metres "12300" into integer metres.
 * Returns null if the input cannot be parsed as a non-negative integer chainage.
 */
export function parseChainageInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  const plusMatch = /^(\d+)\+(\d{3})$/.exec(trimmed);
  if (plusMatch) {
    return Number(plusMatch[1]) * 1000 + Number(plusMatch[2]);
  }

  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }

  return null;
}
