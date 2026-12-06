// The bidding window's rules as pure functions. See the spec's Rules table.

import { grossForNet, netFromGross } from './fees.ts';
import { bpsOfCeil } from './money.ts';
import { MINUTE } from './clock.ts';
import type {
  Cents,
  FeeRules,
  Item,
  Listing,
  Offer,
  OutreachMode,
  Platform,
  Settings,
  WindowPlan,
} from './types.ts';

export const DEFAULT_SETTINGS: Settings = {
  windowShareBps: 2500, // 25% of the offer's remaining time
  windowCapMinutes: 6 * 60,
  windowExpiryBufferMinutes: 60, // always close at least 1 h before the offer expires
  windowMinMinutes: 10,
  minBumpBps: 500, // reserve is at least the offer's net + 5%
  likersPerStep: 5,
  bumpPerStepBps: 200, // +2% for every 5 likers
  defaultOutreach: 'private',
  maxPublicDropsPerWeek: 2,
  offerTtlHours: { ebay: 48, poshmark: 24, mercari: 24, depop: 24, grailed: 24 },
  paymentWindowHours: { ebay: 96, poshmark: 1, mercari: 1, depop: 24, grailed: 1 },
  adapters: { ebay: 'sim', poshmark: 'sim', mercari: 'sim', depop: 'sim', grailed: 'sim' },
};

export interface WindowLength {
  ok: boolean;
  minutes: number;
  maxMinutes: number;
  reason: string | null;
}

/** Default: 25% of the offer's remaining time, capped at 6 h, ending at least 1 h before expiry. */
export function windowLength(
  now: number,
  offerExpiresAt: number,
  settings: Settings,
  overrideMinutes?: number,
): WindowLength {
  const remaining = offerExpiresAt - now;
  const maxMinutes = Math.floor((remaining - settings.windowExpiryBufferMinutes * MINUTE) / MINUTE);
  if (maxMinutes < settings.windowMinMinutes) {
    return {
      ok: false,
      minutes: 0,
      maxMinutes: Math.max(0, maxMinutes),
      reason: `Offer expires too soon for a window (needs at least ${settings.windowMinMinutes} min plus a ${settings.windowExpiryBufferMinutes} min buffer).`,
    };
  }
  let minutes: number;
  if (overrideMinutes !== undefined) {
    minutes = Math.round(overrideMinutes);
  } else {
    minutes = Math.floor(((remaining * settings.windowShareBps) / 10_000) / MINUTE);
    minutes = Math.min(minutes, settings.windowCapMinutes);
  }
  minutes = Math.max(settings.windowMinMinutes, Math.min(minutes, maxMinutes));
  return { ok: true, minutes, maxMinutes, reason: null };
}

/**
 * Bump over the offer's net, in basis points. At least the minimum (5%), plus 2% for every
 * 5 likers, capped so the reserve never exceeds the seller's target net. A seller override
 * can go higher than the cap but never below the minimum.
 */
export function bumpBps(
  offerNetCents: Cents,
  targetNetCents: Cents,
  likers: number,
  settings: Settings,
  overrideBps?: number,
): number {
  if (overrideBps !== undefined) return Math.max(settings.minBumpBps, Math.round(overrideBps));
  const dynamic =
    settings.minBumpBps + Math.floor(likers / settings.likersPerStep) * settings.bumpPerStepBps;
  const capBps =
    offerNetCents > 0 ? Math.floor(((targetNetCents - offerNetCents) / offerNetCents) * 10_000) : 0;
  return Math.max(settings.minBumpBps, Math.min(dynamic, capBps));
}

export function reserveNet(offerNetCents: Cents, bump: number): Cents {
  return offerNetCents + bpsOfCeil(offerNetCents, bump);
}

/**
 * A counteroffer on the offer's own platform, as a gross price. Below the floor the first
 * counter anchors at the target; between floor and target it splits the gap 60/40 in the
 * seller's favour, then 50/50, then holds at the floor. Returns null when no counter makes sense.
 */
export function counterSuggestion(
  offerNetCents: Cents,
  offerAmountCents: Cents,
  item: Pick<Item, 'floorNetCents' | 'targetNetCents' | 'shippingSubsidyCents'>,
  round: number,
  rules: FeeRules,
): Cents | null {
  const { floorNetCents: floor, targetNetCents: target } = item;
  if (offerNetCents >= target) return null;
  let counterNet: Cents;
  if (offerNetCents < floor) {
    counterNet = round <= 1 ? target : round === 2 ? Math.round((target + floor) / 2) : floor;
  } else {
    const gap = target - offerNetCents;
    counterNet =
      round <= 1
        ? offerNetCents + Math.round(gap * 0.6)
        : round === 2
          ? offerNetCents + Math.round(gap * 0.5)
          : Math.max(floor, offerNetCents);
  }
  counterNet = Math.max(counterNet, floor);
  const gross = grossForNet(counterNet, rules, item.shippingSubsidyCents);
  return gross > offerAmountCents ? gross : null;
}

export interface PlanInput {
  now: number;
  item: Item;
  offer: Offer;
  listings: Listing[];
  rules: Record<Platform, FeeRules>;
  settings: Settings;
  supportsPrivateOffers: (p: Platform) => boolean;
  publicDropsThisWeek: number;
  overrides?: { windowMinutes?: number; bumpBps?: number; outreach?: OutreachMode };
}

/** Everything the window would do for one offer, without doing it. */
export function planWindow(input: PlanInput): WindowPlan {
  const { now, item, offer, listings, rules, settings } = input;
  const subsidy = item.shippingSubsidyCents;
  const offerNet = netFromGross(offer.amountCents, rules[offer.platform], subsidy);
  const others = listings.filter(
    (l) => l.platform !== offer.platform && l.status === 'active' && l.itemId === item.id,
  );
  const likers = others.reduce((sum, l) => sum + l.likers, 0);
  const bump = bumpBps(offerNet, item.targetNetCents, likers, settings, input.overrides?.bumpBps);
  const reserve = reserveNet(offerNet, bump);
  const len = windowLength(now, offer.expiresAt, settings, input.overrides?.windowMinutes);
  const outreach = input.overrides?.outreach ?? settings.defaultOutreach;
  const publicAllowed = input.publicDropsThisWeek < settings.maxPublicDropsPerWeek;

  const prices = others.map((l) => {
    const gross = grossForNet(reserve, rules[l.platform], subsidy);
    const privateOk = input.supportsPrivateOffers(l.platform);
    let action: WindowPlan['prices'][number]['action'] = 'none';
    let note = '';
    if (gross >= l.listPriceCents) {
      action = 'price_raise';
      note = 'Current price nets less than the reserve, so it rises for the window.';
    } else if ((outreach === 'private' || outreach === 'both') && privateOk) {
      action = 'private_offer';
      note = `Private offer to ${l.likers} liker${l.likers === 1 ? '' : 's'}.`;
    } else if ((outreach === 'public' || outreach === 'both') && publicAllowed) {
      action = 'price_drop';
      note = 'Public price drop for the window.';
    } else if (outreach === 'private' && !privateOk) {
      note = 'No private offers on this platform. The listing stays at its current price, which already beats the reserve.';
    } else {
      note = `Public drop limit reached (${settings.maxPublicDropsPerWeek} per week). Listing stays at its current price.`;
    }
    return {
      listingId: l.id,
      platform: l.platform,
      currentCents: l.listPriceCents,
      grossCents: gross,
      netCents: netFromGross(gross, rules[l.platform], subsidy),
      likers: l.likers,
      supportsPrivateOffers: privateOk,
      action,
      note,
    };
  });

  let eligible = true;
  let reason: string | null = null;
  if (offer.status !== 'pending') {
    eligible = false;
    reason = `Offer is ${offer.status}.`;
  } else if (item.status === 'in_window') {
    eligible = false;
    reason = 'A window is already open for this item.';
  } else if (item.status !== 'active') {
    eligible = false;
    reason = `Item is ${item.status}.`;
  } else if (offerNet < item.floorNetCents) {
    eligible = false;
    reason = 'Offer is below your floor. Counter instead.';
  } else if (others.length === 0) {
    eligible = false;
    reason = 'Item is not listed on any other platform.';
  } else if (!len.ok) {
    eligible = false;
    reason = len.reason;
  }

  return {
    eligible,
    reason,
    offerNetCents: offerNet,
    floorNetCents: item.floorNetCents,
    targetNetCents: item.targetNetCents,
    bumpBps: bump,
    reserveNetCents: reserve,
    windowMinutes: len.minutes,
    maxWindowMinutes: len.maxMinutes,
    closesAt: now + len.minutes * MINUTE,
    outreach,
    prices,
    counterSuggestionCents: counterSuggestion(
      offerNet,
      offer.amountCents,
      item,
      offer.round,
      rules[offer.platform],
    ),
  };
}
