let clockProvider: () => Date = () => new Date();

/**
 * Returns the current timestamp. Overridable in tests via `setNow`.
 */
export function now(): Date {
  return clockProvider();
}

export function setNow(fn: () => Date): void {
  clockProvider = fn;
}

export function resetNow(): void {
  clockProvider = () => new Date();
}
