import { bpsOf } from './money.ts';
import type { Cents, FeeRules, Platform } from './types.ts';

/**
 * Starting fee schedules. These are approximate and change often: they are seeded into the
 * database as version 1, marked unverified, and the seller can publish new versions in
 * Settings. Engine code never reads these constants directly; it reads the database.
 */
export const DEFAULT_FEE_RULES: Record<Platform, { rules: FeeRules; note: string }> = {
  ebay: {
    rules: {
      percentBps: 1360,
      fixedCents: 40,
      processingBps: 0,
      processingFixedCents: 0,
      smallSale: { thresholdCents: 1001, fixedCents: 30 },
    },
    note: 'Approximate: most categories 13.6% final value fee + $0.40 per order ($0.30 at $10 or less). Category rates differ.',
  },
  poshmark: {
    rules: {
      percentBps: 2000,
      fixedCents: 0,
      processingBps: 0,
      processingFixedCents: 0,
      smallSale: { thresholdCents: 1500, flatFeeCents: 295 },
    },
    note: 'Approximate: 20% at $15 and up, flat $2.95 under $15.',
  },
  mercari: {
    rules: { percentBps: 1000, fixedCents: 0, processingBps: 0, processingFixedCents: 0 },
    note: 'Approximate: 10% selling fee. Mercari has changed fees several times; verify.',
  },
  depop: {
    rules: { percentBps: 0, fixedCents: 0, processingBps: 330, processingFixedCents: 45 },
    note: 'Approximate (US): no selling fee, payment processing about 3.3% + $0.45. Verify.',
  },
  grailed: {
    rules: { percentBps: 900, fixedCents: 0, processingBps: 349, processingFixedCents: 49 },
    note: 'Approximate: 9% commission + processing about 3.49% + $0.49. Verify.',
  },
};

export interface FeeBreakdown {
  grossCents: Cents;
  commissionCents: Cents;
  fixedCents: Cents;
  processingCents: Cents;
  shippingSubsidyCents: Cents;
  totalFeesCents: Cents;
  netCents: Cents;
}

export function feeBreakdown(grossCents: Cents, rules: FeeRules, shippingSubsidyCents = 0): FeeBreakdown {
  if (!Number.isInteger(grossCents) || grossCents < 0) throw new Error(`Bad gross amount: ${grossCents}`);
  let commission = 0;
  let fixed = 0;
  let processing = 0;
  const small = rules.smallSale && grossCents < rules.smallSale.thresholdCents ? rules.smallSale : undefined;
  if (small?.flatFeeCents !== undefined) {
    commission = Math.min(small.flatFeeCents, grossCents);
  } else {
    commission = bpsOf(grossCents, rules.percentBps);
    fixed = small?.fixedCents ?? rules.fixedCents;
    processing = bpsOf(grossCents, rules.processingBps) + rules.processingFixedCents;
  }
  const total = commission + fixed + processing;
  return {
    grossCents,
    commissionCents: commission,
    fixedCents: fixed,
    processingCents: processing,
    shippingSubsidyCents,
    totalFeesCents: total,
    netCents: grossCents - total - shippingSubsidyCents,
  };
}

export function netFromGross(grossCents: Cents, rules: FeeRules, shippingSubsidyCents = 0): Cents {
  return feeBreakdown(grossCents, rules, shippingSubsidyCents).netCents;
}

/**
 * The smallest whole-cent price on a platform whose net payout is at least `netCents`.
 * Handles small-sale rules, where net is not monotonic around the threshold.
 */
export function grossForNet(netCents: Cents, rules: FeeRules, shippingSubsidyCents = 0): Cents {
  if (netCents <= 0) return 0;
  const candidates: Cents[] = [];

  // Regular regime: net = g * (1 - p) - fixed - procFixed - subsidy.
  const rate = 1 - (rules.percentBps + rules.processingBps) / 10_000;
  if (rate <= 0) throw new Error('Fee rate of 100% or more');
  const fixedAll = rules.fixedCents + rules.processingFixedCents + shippingSubsidyCents;
  candidates.push(tighten(Math.ceil((netCents + fixedAll) / rate), netCents, rules, shippingSubsidyCents));

  // Small-sale regime, if one exists and can reach the target below its threshold.
  if (rules.smallSale) {
    const s = rules.smallSale;
    const smallFixed = s.flatFeeCents ?? (s.fixedCents ?? rules.fixedCents) + rules.processingFixedCents;
    const smallRate = s.flatFeeCents !== undefined ? 1 : rate;
    const guess = Math.ceil((netCents + smallFixed + shippingSubsidyCents) / smallRate);
    if (guess < s.thresholdCents) candidates.push(tighten(guess, netCents, rules, shippingSubsidyCents));
  }

  const valid = candidates.filter((g) => netFromGross(g, rules, shippingSubsidyCents) >= netCents);
  if (valid.length === 0) throw new Error('No price reaches that net payout');
  return Math.min(...valid);
}

/**
 * Nudge a price estimate to the exact smallest cent that reaches the target. Two fee parts
 * are each rounded to the cent, so net is not strictly monotonic: a price a few cents lower
 * can sometimes still reach the target. Scan a small band below to catch those.
 */
function tighten(guess: Cents, target: Cents, rules: FeeRules, subsidy: Cents): Cents {
  let g = Math.max(0, guess);
  let guard = 0;
  while (netFromGross(g, rules, subsidy) < target && guard++ < 1000) g++;
  let best = g;
  for (let lower = g - 1, misses = 0; lower >= 0 && misses < 12; lower--) {
    if (netFromGross(lower, rules, subsidy) >= target) {
      best = lower;
      misses = 0;
    } else misses++;
  }
  return best;
}
