import type { Cents } from './types.ts';

/** Multiply cents by basis points, rounding half up to the nearest cent. */
export function bpsOf(cents: Cents, bps: number): Cents {
  return Math.round((cents * bps) / 10_000);
}

/** Multiply cents by basis points, always rounding up. Used when a value must not fall short. */
export function bpsOfCeil(cents: Cents, bps: number): Cents {
  return Math.ceil((cents * bps) / 10_000 - 1e-9);
}

export function dollars(cents: Cents): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}

export function toCents(value: number | string): Cents {
  const n = typeof value === 'string' ? Number(value.replace(/[$,\s]/g, '')) : value;
  if (!Number.isFinite(n)) throw new Error(`Not a money amount: ${value}`);
  return Math.round(n * 100);
}
