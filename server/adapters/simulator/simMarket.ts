// An in-process stand-in for every marketplace. It keeps its own listings and offers, and
// simulated buyers react to prices, private offers and counters the way real ones roughly
// do. ClearBid talks to it only through the MarketplaceAdapter interface, exactly as it
// would talk to a real platform.

import type { Clock, TimerHandle } from '../../domain/clock.ts';
import { MINUTE, HOUR } from '../../domain/clock.ts';
import type { Cents, Item, Platform } from '../../domain/types.ts';
import { PLATFORM_CAPABILITIES } from '../capabilities.ts';
import { AdapterError } from '../types.ts';
import type { AdapterCapabilities, AdapterSink, MarketplaceAdapter, PublishResult } from '../types.ts';
import { Rng, buyerName } from './rng.ts';

interface SimListing {
  platform: Platform;
  externalId: string;
  sku: string;
  title: string;
  priceCents: Cents;
  status: 'active' | 'paused' | 'sold';
  /** Hidden: what the market thinks the item is worth on this platform. */
  valueCents: Cents;
  likers: Map<string, Cents>; // buyer -> reservation price
}

interface SimOffer {
  externalId: string;
  platform: Platform;
  listingId: string;
  amountCents: Cents;
  buyer: string;
  reservationCents: Cents;
  status: 'pending' | 'accepted' | 'declined' | 'countered' | 'withdrawn' | 'expired';
  expiresAt: number;
  round: number;
}

export interface SimOptions {
  clock: Clock;
  seed?: number;
  /** Real-time latency range for each API call, in ms. */
  latencyMs?: [number, number];
  failureRate?: number;
  /** Simulated minutes between automatic buyer activity ticks. */
  tickMinutes?: number;
  offerTtlHours?: Partial<Record<Platform, number>>;
  /** Chance a buyer pays after a non-binding offer is accepted. */
  payProbability?: number;
}

export interface SimSnapshot {
  auto: boolean;
  latencyMs: [number, number];
  failureRate: number;
  listings: Array<{
    platform: Platform;
    externalId: string;
    sku: string;
    title: string;
    priceCents: Cents;
    status: SimListing['status'];
    valueCents: Cents;
    likers: number;
  }>;
  offers: Array<Omit<SimOffer, 'reservationCents'>>;
}

export class SimMarket {
  readonly clock: Clock;
  readonly rng: Rng;
  private listings = new Map<string, SimListing>();
  private offers = new Map<string, SimOffer>();
  private sinks = new Map<Platform, AdapterSink>();
  private timers = new Set<TimerHandle>();
  private autoTimer: TimerHandle | null = null;
  private seq = 1;
  latencyMs: [number, number];
  failureRate: number;
  tickMinutes: number;
  offerTtlHours: Partial<Record<Platform, number>>;
  payProbability: number;
  auto = false;

  constructor(opts: SimOptions) {
    this.clock = opts.clock;
    this.rng = new Rng(opts.seed ?? 42);
    this.latencyMs = opts.latencyMs ?? [120, 650];
    this.failureRate = opts.failureRate ?? 0;
    this.tickMinutes = opts.tickMinutes ?? 10;
    this.offerTtlHours = opts.offerTtlHours ?? {};
    this.payProbability = opts.payProbability ?? 0.92;
  }

  adapter(platform: Platform): MarketplaceAdapter {
    return new SimAdapter(platform, this);
  }

  attach(platform: Platform, sink: AdapterSink): void {
    this.sinks.set(platform, sink);
  }
  detach(platform: Platform): void {
    this.sinks.delete(platform);
  }

  // ----- helpers -----

  private id(prefix: string): string {
    return `${prefix}${(this.seq++).toString(36).padStart(5, '0')}`;
  }

  private later(delayMs: number, fn: () => void): void {
    const h = this.clock.at(this.clock.now() + delayMs, () => {
      this.timers.delete(h);
      fn();
    });
    this.timers.add(h);
  }

  /** Simulated network call: latency and optional injected failure. */
  async call<T>(platform: Platform, what: string, fn: () => T): Promise<T> {
    const [lo, hi] = this.latencyMs;
    const ms = hi > 0 ? this.rng.between(lo, hi) : 0;
    if (ms > 0) await new Promise((r) => setTimeout(r, ms));
    if (this.failureRate > 0 && this.rng.chance(this.failureRate)) {
      throw new AdapterError(`${what} failed (simulated outage)`, platform, true);
    }
    return fn();
  }

  listing(externalId: string, platform: Platform): SimListing {
    const l = this.listings.get(externalId);
    if (!l || l.platform !== platform) throw new AdapterError(`No such listing ${externalId}`, platform);
    return l;
  }

  private ttl(platform: Platform): number {
    return (this.offerTtlHours[platform] ?? (platform === 'ebay' ? 48 : 24)) * HOUR;
  }

  private reservation(l: SimListing): Cents {
    return Math.round(l.valueCents * this.rng.between(0.8, 1.18));
  }

  // ----- listing operations (called by SimAdapter) -----

  publish(platform: Platform, item: Item, priceCents: Cents): PublishResult {
    const externalId = this.id(platform.slice(0, 2));
    // Market value sits a little under the list price, with some spread per platform.
    const value = Math.round(priceCents * this.rng.between(0.72, 0.98));
    this.listings.set(externalId, {
      platform,
      externalId,
      sku: item.sku,
      title: item.title,
      priceCents,
      status: 'active',
      valueCents: value,
      likers: new Map(),
    });
    return { externalId, url: `sim://${platform}/listing/${externalId}` };
  }

  updatePrice(platform: Platform, externalId: string, priceCents: Cents): void {
    const l = this.listing(externalId, platform);
    if (l.status === 'sold') throw new AdapterError('Listing already sold', platform);
    const dropped = priceCents < l.priceCents;
    l.priceCents = priceCents;
    // Platforms notify likers of meaningful price drops; some of them bite.
    if (dropped && l.status === 'active') this.likersConsider(l, priceCents, 0.45, 'public');
  }

  delist(platform: Platform, externalId: string): void {
    const l = this.listing(externalId, platform);
    if (l.status === 'sold') return;
    l.status = 'paused';
    for (const o of this.offers.values()) {
      if (o.listingId === externalId && o.status === 'pending') o.status = 'expired';
    }
  }

  relist(platform: Platform, externalId: string, priceCents: Cents): void {
    const l = this.listing(externalId, platform);
    if (l.status === 'sold') throw new AdapterError('Listing already sold', platform);
    l.status = 'active';
    l.priceCents = priceCents;
  }

  sendPrivateOffer(platform: Platform, externalId: string, priceCents: Cents): number {
    const l = this.listing(externalId, platform);
    if (l.status !== 'active') throw new AdapterError('Listing is not active', platform);
    this.likersConsider(l, priceCents, 0.7, 'private');
    return l.likers.size;
  }

  /** Each liker whose reservation covers the price may buy after a while. */
  private likersConsider(l: SimListing, priceCents: Cents, p: number, via: 'private' | 'public'): void {
    for (const [buyer, reservation] of l.likers) {
      if (reservation >= priceCents && this.rng.chance(p)) {
        const delay = this.rng.between(via === 'private' ? 8 : 15, via === 'private' ? 150 : 240) * MINUTE;
        this.later(delay, () =>
          this.attemptPurchase(l.platform, l.externalId, priceCents, buyer, { belowList: via === 'private' }),
        );
      }
    }
  }

  /** A buyer tries to check out. Fails silently if the listing is no longer for sale. */
  attemptPurchase(
    platform: Platform,
    externalId: string,
    amountCents: Cents,
    buyer: string,
    opts: { externalOfferId?: string; belowList?: boolean } = {},
  ): boolean {
    const { externalOfferId } = opts;
    const l = this.listings.get(externalId);
    if (!l || l.platform !== platform || l.status !== 'active') return false;
    // A public-price purchase fails if the price has since gone back up. Offers and private
    // offers are honoured at their own price.
    if (externalOfferId === undefined && !opts.belowList && amountCents < l.priceCents) return false;
    l.status = 'sold';
    for (const o of this.offers.values()) {
      if (o.listingId === externalId && o.status === 'pending') o.status = 'expired';
    }
    this.sinks.get(platform)?.saleCompleted({
      platform,
      externalListingId: externalId,
      externalOrderId: this.id('ord'),
      amountCents,
      buyer,
      externalOfferId,
    });
    return true;
  }

  // ----- offers -----

  createOffer(platform: Platform, externalId: string, amountCents: Cents, buyer?: string): SimOffer {
    const l = this.listing(externalId, platform);
    if (l.status !== 'active') throw new AdapterError('Listing is not active', platform);
    const who = buyer ?? buyerName(this.rng);
    const reservation = Math.max(amountCents, l.likers.get(who) ?? this.reservation(l));
    if (!l.likers.has(who)) {
      l.likers.set(who, reservation);
      this.sinks.get(platform)?.likesChanged({ platform, externalListingId: externalId, likers: l.likers.size });
    }
    const o: SimOffer = {
      externalId: this.id('of'),
      platform,
      listingId: externalId,
      amountCents,
      buyer: who,
      reservationCents: reservation,
      status: 'pending',
      expiresAt: this.clock.now() + this.ttl(platform),
      round: 1,
    };
    this.offers.set(o.externalId, o);
    this.later(this.ttl(platform), () => {
      if (o.status === 'pending') {
        o.status = 'expired';
        this.sinks.get(platform)?.offerClosed({ platform, externalOfferId: o.externalId, reason: 'expired' });
      }
    });
    this.sinks.get(platform)?.offerReceived({
      platform,
      externalOfferId: o.externalId,
      externalListingId: externalId,
      amountCents,
      buyer: who,
      expiresAt: o.expiresAt,
      round: o.round,
    });
    return o;
  }

  offer(externalOfferId: string, platform: Platform): SimOffer {
    const o = this.offers.get(externalOfferId);
    if (!o || o.platform !== platform) throw new AdapterError(`No such offer ${externalOfferId}`, platform);
    return o;
  }

  acceptOffer(platform: Platform, externalOfferId: string): void {
    const o = this.offer(externalOfferId, platform);
    if (o.status !== 'pending') throw new AdapterError(`Offer is ${o.status}`, platform);
    const l = this.listing(o.listingId, platform);
    if (l.status !== 'active') throw new AdapterError('Listing is no longer for sale', platform);
    o.status = 'accepted';
    if (PLATFORM_CAPABILITIES[platform].bindingOffers) {
      this.attemptPurchase(platform, o.listingId, o.amountCents, o.buyer, { externalOfferId: o.externalId });
    } else {
      // Non-binding: the buyer still has to pay. Most do, after a short while.
      const pays = this.rng.chance(this.payProbability);
      this.later(this.rng.between(2, 40) * MINUTE, () => {
        if (pays) this.attemptPurchase(platform, o.listingId, o.amountCents, o.buyer, { externalOfferId: o.externalId });
      });
    }
  }

  declineOffer(platform: Platform, externalOfferId: string): void {
    const o = this.offer(externalOfferId, platform);
    if (o.status === 'pending' || o.status === 'countered') o.status = 'declined';
  }

  counterOffer(platform: Platform, externalOfferId: string, priceCents: Cents): void {
    const o = this.offer(externalOfferId, platform);
    if (o.status !== 'pending') throw new AdapterError(`Offer is ${o.status}`, platform);
    o.status = 'countered';
    const delay = this.rng.between(5, 120) * MINUTE;
    this.later(delay, () => {
      if (o.status !== 'countered') return;
      if (o.reservationCents >= priceCents && this.rng.chance(0.8)) {
        o.status = 'accepted';
        this.attemptPurchase(platform, o.listingId, priceCents, o.buyer, { externalOfferId: o.externalId });
      } else if (this.rng.chance(0.5) && o.reservationCents > o.amountCents) {
        // Buyer comes back with a better offer, between their first offer and the counter.
        o.status = 'declined';
        this.sinks.get(platform)?.offerClosed({ platform, externalOfferId: o.externalId, reason: 'declined_counter' });
        const l = this.listings.get(o.listingId);
        if (l?.status === 'active') {
          const next = Math.min(o.reservationCents, Math.round((o.amountCents + priceCents) / 2 / 100) * 100);
          const nextOffer = this.createOffer(platform, o.listingId, Math.max(next, o.amountCents + 100), o.buyer);
          nextOffer.round = o.round + 1;
        }
      } else {
        o.status = 'declined';
        this.sinks.get(platform)?.offerClosed({ platform, externalOfferId: o.externalId, reason: 'declined_counter' });
      }
    });
  }

  withdrawOffer(externalOfferId: string): boolean {
    const o = this.offers.get(externalOfferId);
    if (!o || o.status !== 'pending') return false;
    o.status = 'withdrawn';
    this.sinks.get(o.platform)?.offerClosed({ platform: o.platform, externalOfferId, reason: 'withdrawn' });
    return true;
  }

  addLikers(platform: Platform, externalId: string, n: number): number {
    const l = this.listing(externalId, platform);
    for (let i = 0; i < n; i++) l.likers.set(buyerName(this.rng) + i, this.reservation(l));
    this.sinks.get(platform)?.likesChanged({ platform, externalListingId: externalId, likers: l.likers.size });
    return l.likers.size;
  }

  // ----- automatic buyers -----

  setAuto(on: boolean): void {
    this.auto = on;
    if (on && !this.autoTimer) this.scheduleTick();
    if (!on && this.autoTimer) {
      this.autoTimer.cancel();
      this.autoTimer = null;
    }
  }

  private scheduleTick(): void {
    this.autoTimer = this.clock.at(this.clock.now() + this.tickMinutes * MINUTE, () => {
      this.autoTimer = null;
      if (!this.auto) return;
      try {
        this.tick();
      } finally {
        if (this.auto) this.scheduleTick();
      }
    });
  }

  /** One round of background buyer activity. */
  tick(): void {
    for (const l of this.listings.values()) {
      if (l.status !== 'active') continue;
      if (this.rng.chance(0.12)) this.addLikers(l.platform, l.externalId, 1);
      const hasPending = [...this.offers.values()].some((o) => o.listingId === l.externalId && o.status === 'pending');
      if (!hasPending && this.rng.chance(0.025)) {
        const reservation = this.reservation(l);
        const amount = Math.max(500, Math.round((Math.min(l.priceCents, reservation) * this.rng.between(0.62, 0.92)) / 100) * 100);
        this.createOffer(l.platform, l.externalId, amount);
      }
      if (this.rng.chance(0.004) && this.reservation(l) >= l.priceCents) {
        this.attemptPurchase(l.platform, l.externalId, l.priceCents, buyerName(this.rng));
      }
    }
    for (const o of this.offers.values()) {
      if (o.status === 'pending' && this.rng.chance(0.004)) this.withdrawOffer(o.externalId);
    }
  }

  snapshot(): SimSnapshot {
    return {
      auto: this.auto,
      latencyMs: this.latencyMs,
      failureRate: this.failureRate,
      listings: [...this.listings.values()].map((l) => ({
        platform: l.platform,
        externalId: l.externalId,
        sku: l.sku,
        title: l.title,
        priceCents: l.priceCents,
        status: l.status,
        valueCents: l.valueCents,
        likers: l.likers.size,
      })),
      offers: [...this.offers.values()].map(({ reservationCents: _r, ...o }) => o),
    };
  }

  reset(): void {
    for (const t of this.timers) t.cancel();
    this.timers.clear();
    this.listings.clear();
    this.offers.clear();
  }
}

export class SimAdapter implements MarketplaceAdapter {
  readonly kind = 'sim' as const;
  readonly platform: Platform;
  readonly capabilities: AdapterCapabilities;
  private market: SimMarket;

  constructor(platform: Platform, market: SimMarket) {
    this.platform = platform;
    this.market = market;
    this.capabilities = PLATFORM_CAPABILITIES[platform];
  }

  start(sink: AdapterSink): void {
    this.market.attach(this.platform, sink);
  }
  stop(): void {
    this.market.detach(this.platform);
  }
  publish(item: Item, priceCents: Cents): Promise<PublishResult> {
    return this.market.call(this.platform, 'publish', () => this.market.publish(this.platform, item, priceCents));
  }
  updatePrice(id: string, priceCents: Cents): Promise<void> {
    return this.market.call(this.platform, 'updatePrice', () => this.market.updatePrice(this.platform, id, priceCents));
  }
  delist(id: string): Promise<void> {
    return this.market.call(this.platform, 'delist', () => this.market.delist(this.platform, id));
  }
  relist(id: string, priceCents: Cents): Promise<void> {
    return this.market.call(this.platform, 'relist', () => this.market.relist(this.platform, id, priceCents));
  }
  async sendPrivateOffer(id: string, priceCents: Cents): Promise<{ sent: number }> {
    const sent = await this.market.call(this.platform, 'sendPrivateOffer', () =>
      this.market.sendPrivateOffer(this.platform, id, priceCents),
    );
    return { sent };
  }
  acceptOffer(offerId: string): Promise<void> {
    return this.market.call(this.platform, 'acceptOffer', () => this.market.acceptOffer(this.platform, offerId));
  }
  declineOffer(offerId: string): Promise<void> {
    return this.market.call(this.platform, 'declineOffer', () => this.market.declineOffer(this.platform, offerId));
  }
  counterOffer(offerId: string, priceCents: Cents): Promise<void> {
    return this.market.call(this.platform, 'counterOffer', () =>
      this.market.counterOffer(this.platform, offerId, priceCents),
    );
  }
}
