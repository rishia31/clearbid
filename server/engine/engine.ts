// The ClearBid engine: offer intake, the bidding window, sale handling and cross-listing.
//
// Concurrency model:
//  - Every flow that touches an item runs under that item's lock (KeyedMutex), so flows on
//    one item never interleave.
//  - A sale is claimed *before* taking the lock, in one SQLite write transaction, so the
//    first purchase always wins even if the lock is busy. Follow-ups (delists, closing the
//    window) then run under the lock.
//  - Every outbound call is first written to the actions table, where a database trigger
//    refuses anything whose net payout is below the item's floor.

import { performance } from 'node:perf_hooks';
import type { Clock, TimerHandle } from '../domain/clock.ts';
import { DAY, HOUR, MINUTE } from '../domain/clock.ts';
import { grossForNet, netFromGross } from '../domain/fees.ts';
import { dollars } from '../domain/money.ts';
import { planWindow } from '../domain/rules.ts';
import { PLATFORM_LABEL, PLATFORMS } from '../domain/types.ts';
import type {
  ActionKind,
  BidWindow,
  Cents,
  Item,
  Listing,
  Metrics,
  NotificationAction,
  Offer,
  OutreachMode,
  Platform,
  Sale,
  WindowPlan,
  WindowStatus,
} from '../domain/types.ts';
import type { AdapterRegistry } from '../adapters/registry.ts';
import type { AdapterSink, MarketplaceAdapter } from '../adapters/types.ts';
import { FloorGuardError } from '../db/store.ts';
import type { NewItem, Store } from '../db/store.ts';
import { Bus, KeyedMutex, UserError } from './support.ts';

type TimerKind = 'window_close' | 'offer_expiry' | 'payment_timeout';

export interface EngineDeps {
  store: Store;
  clock: Clock;
  adapters: AdapterRegistry;
  bus: Bus;
}

export interface WindowOverrides {
  windowMinutes?: number;
  bumpBps?: number;
  outreach?: OutreachMode;
}

type ActResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export class Engine {
  readonly store: Store;
  readonly clock: Clock;
  readonly adapters: AdapterRegistry;
  readonly bus: Bus;
  private mutex = new KeyedMutex();
  private timers = new Map<string, TimerHandle>();

  constructor(deps: EngineDeps) {
    this.store = deps.store;
    this.clock = deps.clock;
    this.adapters = deps.adapters;
    this.bus = deps.bus;
  }

  // =====================================================================
  // plumbing
  // =====================================================================

  now(): number {
    return this.clock.now();
  }

  private lock<T>(itemId: number, fn: () => Promise<T>): Promise<T> {
    return this.mutex.run(`item:${itemId}`, fn);
  }

  private changed(scope: string, itemId: number | null = null): void {
    this.bus.emit({ type: 'change', scope, itemId });
  }

  private log(type: string, itemId: number | null, message: string, data: Record<string, unknown> = {}): void {
    this.store.logEvent(type, itemId, message, data, this.now());
  }

  private notify(n: {
    kind: string;
    title: string;
    body?: string;
    actions?: NotificationAction[];
    data?: Record<string, unknown>;
  }): void {
    const saved = this.store.insertNotification({ ...n, body: n.body ?? '' }, this.now());
    this.bus.emit({ type: 'notification', notification: saved });
  }

  private reportError = (where: string) => (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[engine] ${where}:`, msg);
    this.log('error', null, `${where}: ${msg}`);
    this.changed('events');
  };

  private netFor(item: Item, platform: Platform, grossCents: Cents): Cents {
    const rules = this.store.currentFeeSchedule(platform, this.now()).rules;
    return netFromGross(grossCents, rules, item.shippingSubsidyCents);
  }

  private mustItem(id: number): Item {
    const item = this.store.item(id);
    if (!item) throw new UserError('Item not found', 404);
    return item;
  }

  private mustOffer(id: number): Offer {
    const offer = this.store.offer(id);
    if (!offer) throw new UserError('Offer not found', 404);
    return offer;
  }

  /**
   * Record an outbound action, then perform it. Recording first means the database floor
   * guard sees it before any marketplace does; a refused action throws FloorGuardError and
   * never reaches the adapter.
   */
  private async act<T>(
    a: {
      item: Item;
      listing?: Listing | null;
      platform: Platform;
      kind: ActionKind;
      amountCents?: Cents | null;
      netCents?: Cents | null;
      windowId?: number | null;
      offerId?: number | null;
    },
    fn: (adapter: MarketplaceAdapter) => Promise<T>,
  ): Promise<ActResult<T>> {
    const id = this.store.insertAction({
      itemId: a.item.id,
      listingId: a.listing?.id ?? null,
      platform: a.platform,
      kind: a.kind,
      amountCents: a.amountCents ?? null,
      netCents: a.netCents ?? null,
      windowId: a.windowId ?? null,
      offerId: a.offerId ?? null,
      now: this.now(),
    });
    try {
      const value = await fn(this.adapters.get(a.platform));
      this.store.finishAction(id, true, null, this.now());
      return { ok: true, value };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.finishAction(id, false, msg, this.now());
      return { ok: false, error: msg };
    }
  }

  // =====================================================================
  // timers (persisted, so a restart picks them back up)
  // =====================================================================

  private schedule(kind: TimerKind, refId: number, at: number): void {
    this.store.setTimer(kind, refId, at);
    this.arm(kind, refId, at);
  }

  private arm(kind: TimerKind, refId: number, at: number): void {
    const key = `${kind}:${refId}`;
    this.timers.get(key)?.cancel();
    const handle = this.clock.at(at, () => {
      this.timers.delete(key);
      this.fire(kind, refId).catch(this.reportError(`timer ${key}`));
    });
    this.timers.set(key, handle);
  }

  private cancelTimer(kind: TimerKind, refId: number): void {
    const key = `${kind}:${refId}`;
    this.timers.get(key)?.cancel();
    this.timers.delete(key);
    this.store.finishTimer(kind, refId);
  }

  private async fire(kind: TimerKind, refId: number): Promise<void> {
    this.store.finishTimer(kind, refId);
    if (kind === 'window_close') await this.onWindowTimer(refId);
    else if (kind === 'offer_expiry') await this.onOfferExpiry(refId);
    else if (kind === 'payment_timeout') await this.onPaymentTimeout(refId);
  }

  /** Re-arm timers saved in the database (call once at startup). */
  recoverTimers(): number {
    const pending = this.store.pendingTimers();
    for (const t of pending) this.arm(t.kind as TimerKind, t.refId, t.fireAt);
    return pending.length;
  }

  stopTimers(): void {
    for (const t of this.timers.values()) t.cancel();
    this.timers.clear();
  }

  // =====================================================================
  // inbound marketplace events
  // =====================================================================

  sink(): AdapterSink {
    return {
      offerReceived: (e) => void this.onOfferReceived(e).catch(this.reportError('offerReceived')),
      offerClosed: (e) => void this.onOfferClosed(e).catch(this.reportError('offerClosed')),
      saleCompleted: (e) => void this.onSaleCompleted(e).catch(this.reportError('saleCompleted')),
      likesChanged: (e) => {
        const l = this.store.listingByExternal(e.platform, e.externalListingId);
        if (!l) return;
        this.store.setListingLikers(l.id, e.likers, this.now());
        this.changed('listings', l.itemId);
      },
    };
  }

  async onOfferReceived(e: Parameters<AdapterSink['offerReceived']>[0]): Promise<Offer | undefined> {
    const listing = this.store.listingByExternal(e.platform, e.externalListingId);
    if (!listing) {
      this.log('offer_unknown_listing', null, `Offer on an unknown ${PLATFORM_LABEL[e.platform]} listing (${e.externalListingId}) ignored.`);
      return undefined;
    }
    return this.lock(listing.itemId, async () => {
      const item = this.mustItem(listing.itemId);
      const now = this.now();
      const settings = this.store.getSettings();
      const net = this.netFor(item, e.platform, e.amountCents);
      const earlier = this.store
        .offers({ itemId: item.id })
        .filter((o) => o.platform === e.platform && o.buyer === e.buyer).length;
      const dead = item.status === 'sold' || item.status === 'archived';
      const offer = this.store.insertOffer({
        itemId: item.id,
        listingId: listing.id,
        platform: e.platform,
        externalId: e.externalOfferId,
        amountCents: e.amountCents,
        netCents: net,
        buyer: e.buyer,
        receivedAt: now,
        expiresAt: e.expiresAt ?? now + settings.offerTtlHours[e.platform] * HOUR,
        round: e.round && e.round > 1 ? e.round : earlier + 1,
        status: dead ? 'expired' : 'pending',
      });
      if (!offer) return undefined; // already seen
      this.log(
        'offer_received',
        item.id,
        `${dollars(offer.amountCents)} offer on ${PLATFORM_LABEL[offer.platform]} from ${offer.buyer} (nets ${dollars(net)}).`,
        { offerId: offer.id },
      );
      if (offer.status === 'pending') {
        this.schedule('offer_expiry', offer.id, offer.expiresAt);
        this.notifyForOffer(item, offer);
      }
      this.changed('offers', item.id);
      return offer;
    });
  }

  private notifyForOffer(item: Item, offer: Offer): void {
    const L = PLATFORM_LABEL[offer.platform];
    const head = `${dollars(offer.amountCents)} offer on ${L} → nets you ${dollars(offer.netCents)}`;
    const data = { offerId: offer.id, itemId: item.id };
    const win = this.store.openWindowForItem(item.id);
    if (win) {
      if (offer.netCents >= win.reserveNetCents) {
        this.notify({
          kind: 'offer_beats_reserve',
          title: `${head}, beating your reserve`,
          body: `${item.title} has a window open with a ${dollars(win.reserveNetCents)} reserve. Accepting this offer ends the window.`,
          actions: [
            { id: 'accept', label: 'Accept this offer', primary: true },
            { id: 'dismiss', label: 'Ignore' },
          ],
          data: { ...data, windowId: win.id },
        });
      } else {
        this.notify({
          kind: 'offer_during_window',
          title: head,
          body: `Below the ${dollars(win.reserveNetCents)} reserve of the open window for ${item.title}. It stays in your inbox.`,
          actions: [
            { id: 'counter', label: 'Counter' },
            { id: 'decline', label: 'Decline' },
            { id: 'dismiss', label: 'Later' },
          ],
          data: { ...data, windowId: win.id },
        });
      }
      return;
    }
    if (item.status === 'pending_payment') {
      this.notify({
        kind: 'offer',
        title: head,
        body: `${item.title} is waiting for another buyer's payment. This offer stays in your inbox as a backup.`,
        data,
      });
      return;
    }
    const plan = this.plan(offer.id);
    if (offer.netCents < item.floorNetCents) {
      const c = plan.counterSuggestionCents;
      this.notify({
        kind: 'offer_below_floor',
        title: `${head}, below your ${dollars(item.floorNetCents)} floor`,
        body: c ? `${item.title}. Suggested counter: ${dollars(c)} on ${L}.` : item.title,
        actions: [
          ...(c ? [{ id: 'counter', label: `Counter ${dollars(c)}`, primary: true }] : []),
          { id: 'decline', label: 'Decline' },
        ],
        data,
      });
    } else if (plan.eligible) {
      const meetsTarget = offer.netCents >= item.targetNetCents;
      this.notify({
        kind: 'offer_shop',
        title: head,
        body: `${item.title}. Shop it around for ${formatDuration(plan.windowMinutes)}? Others would need to net ${dollars(plan.reserveNetCents)}+.${meetsTarget ? ' It already meets your target.' : ''}`,
        actions: [
          { id: 'shop', label: 'Shop it', primary: !meetsTarget },
          { id: 'accept', label: 'Accept now', primary: meetsTarget },
          { id: 'counter', label: 'Counter' },
        ],
        data,
      });
    } else {
      this.notify({
        kind: 'offer',
        title: head,
        body: `${item.title}. ${plan.reason ?? ''}`.trim(),
        actions: [
          { id: 'accept', label: 'Accept now', primary: true },
          { id: 'counter', label: 'Counter' },
          { id: 'decline', label: 'Decline' },
        ],
        data,
      });
    }
  }

  async onOfferClosed(e: Parameters<AdapterSink['offerClosed']>[0]): Promise<void> {
    const offer = this.store.offerByExternal(e.platform, e.externalOfferId);
    if (!offer) return;
    await this.lock(offer.itemId, async () => {
      const o = this.store.offer(offer.id)!;
      if (o.status !== 'pending' && o.status !== 'countered') return;
      const status = e.reason === 'declined_counter' ? 'declined' : e.reason === 'withdrawn' ? 'withdrawn' : 'expired';
      this.store.setOfferStatus(o.id, status);
      this.cancelTimer('offer_expiry', o.id);
      this.store.resolveNotifications('offerId', o.id, this.now());
      const item = this.mustItem(o.itemId);
      const L = PLATFORM_LABEL[o.platform];
      this.log(`offer_${status}`, item.id, `${L} offer from ${o.buyer} was ${status === 'declined' ? 'closed (counter declined)' : status}.`, { offerId: o.id });
      const win = this.store.openWindowForItem(item.id);
      if (win && win.offerId === o.id) {
        this.store.markWindowOriginalWithdrawn(win.id);
        this.notify({
          kind: 'window_original_gone',
          title: `The ${L} buyer withdrew their offer`,
          body: `${item.title}: the window stays open. If no better buyer appears by the close, prices go back to normal.`,
          actions: [{ id: 'cancel_window', label: 'End window now' }],
          data: { windowId: win.id, itemId: item.id },
        });
      } else if (e.reason === 'declined_counter') {
        this.notify({
          kind: 'counter_declined',
          title: `${L} buyer declined your counter`,
          body: item.title,
          data: { itemId: item.id, offerId: o.id },
        });
      }
      this.changed('offers', item.id);
    });
  }

  async onSaleCompleted(e: Parameters<AdapterSink['saleCompleted']>[0]): Promise<Sale | undefined> {
    const t0 = performance.now();
    const listing = this.store.listingByExternal(e.platform, e.externalListingId);
    if (!listing) {
      this.log('sale_unknown_listing', null, `Sale on an unknown ${PLATFORM_LABEL[e.platform]} listing (${e.externalListingId}).`);
      return undefined;
    }
    const item = this.mustItem(listing.itemId);
    const now = this.now();
    const net = this.netFor(item, e.platform, e.amountCents);
    const win = this.store.openWindowForItem(item.id);
    const viaOffer = e.externalOfferId ? this.store.offerByExternal(e.platform, e.externalOfferId) : undefined;

    // The atomic claim: first completed sale wins; any other becomes a conflict.
    const claim = this.store.claimSale(
      {
        itemId: item.id,
        listingId: listing.id,
        platform: e.platform,
        externalOrderId: e.externalOrderId,
        grossCents: e.amountCents,
        netCents: net,
        buyer: e.buyer,
        soldAt: now,
        windowId: win?.id ?? null,
      },
      now,
    );
    if (claim.duplicate) return claim.sale;
    if (!claim.won) {
      const winner = this.store.sales({ itemId: item.id, status: 'completed' })[0];
      this.log('double_sell', item.id, `Double-sell: ${item.title} also sold on ${PLATFORM_LABEL[e.platform]} to ${e.buyer}.`, {
        saleId: claim.sale.id,
      });
      this.notify({
        kind: 'double_sell',
        title: `Double-sell: ${item.title}`,
        body: `It sold on ${winner ? PLATFORM_LABEL[winner.platform] : 'another platform'} first, then on ${PLATFORM_LABEL[e.platform]} to ${e.buyer} before the delist landed. Cancel the ${PLATFORM_LABEL[e.platform]} order and message the buyer.`,
        data: { itemId: item.id, saleId: claim.sale.id },
      });
      this.changed('sales', item.id);
      return claim.sale;
    }
    this.cancelTimer('payment_timeout', item.id);
    this.changed('sales', item.id);
    await this.lock(item.id, () => this.afterSale(item, listing, claim.sale, viaOffer, t0));
    return claim.sale;
  }

  private async afterSale(item: Item, listing: Listing, sale: Sale, viaOffer: Offer | undefined, t0: number): Promise<void> {
    const now = this.now();

    // 1. Take the item down everywhere else, in parallel, timing each delist.
    const others = this.store
      .listingsForItem(item.id)
      .filter((l) => l.id !== listing.id && (l.status === 'active' || l.status === 'paused'));
    await Promise.all(
      others.map(async (l) => {
        const delistId = this.store.insertDelist(sale.id, l.id, l.platform, now);
        const r = await this.act({ item, listing: l, platform: l.platform, kind: 'delist' }, (a) => a.delist(l.externalId));
        this.store.finishDelist(delistId, this.now(), Math.round(performance.now() - t0), r.ok, r.ok ? null : r.error);
        if (r.ok) this.store.setListingStatus(l.id, 'delisted', this.now());
        else {
          this.store.setListingStatus(l.id, 'error', this.now());
          this.notify({
            kind: 'delist_failed',
            title: `Remove ${item.title} from ${PLATFORM_LABEL[l.platform]} by hand`,
            body: `It sold on ${PLATFORM_LABEL[sale.platform]}, but the ${PLATFORM_LABEL[l.platform]} delist failed: ${r.error}`,
            data: { itemId: item.id, listingId: l.id },
          });
        }
      }),
    );

    // 2. Close out offers.
    if (viaOffer) {
      this.store.setOfferStatus(viaOffer.id, 'accepted');
      this.cancelTimer('offer_expiry', viaOffer.id);
    }
    for (const o of this.store.offers({ itemId: item.id })) {
      if (o.id === viaOffer?.id || (o.status !== 'pending' && o.status !== 'countered')) continue;
      await this.act({ item, listing: this.store.listing(o.listingId), platform: o.platform, kind: 'decline_offer', offerId: o.id }, (a) =>
        a.declineOffer(o.externalId),
      );
      this.store.setOfferStatus(o.id, 'superseded');
      this.cancelTimer('offer_expiry', o.id);
      this.store.resolveNotifications('offerId', o.id, this.now());
    }

    // 3. Close the window, if one was open when the sale landed.
    let lift = '';
    const win = sale.windowId ? this.store.window(sale.windowId) : undefined;
    if (win && win.status === 'open') {
      const isOriginal = viaOffer?.id === win.offerId;
      const status: WindowStatus = isOriginal ? 'accepted_original' : viaOffer ? 'accepted_other_offer' : 'won_better_sale';
      const note = isOriginal
        ? 'The original buyer completed the purchase.'
        : `Sold on ${PLATFORM_LABEL[sale.platform]} during the window.`;
      this.store.closeWindow(win.id, status, this.now(), sale.netCents, note);
      this.cancelTimer('window_close', win.id);
      this.store.resolveNotifications('windowId', win.id, this.now());
      const diff = sale.netCents - win.offerNetCents;
      lift = ` (${diff >= 0 ? '+' : ''}${dollars(diff)} net vs. the original offer)`;
      this.log('window_closed', item.id, `Window closed: ${status.replace(/_/g, ' ')}${lift}.`, { windowId: win.id });
    }
    if (viaOffer) this.store.resolveNotifications('offerId', viaOffer.id, this.now());

    const delists = this.store.delistsForSale(sale.id);
    const slowest = delists.reduce((m, d) => Math.max(m, d.latencyMs ?? 0), 0);
    const okCount = delists.filter((d) => d.ok).length;
    this.log('sold', item.id, `Sold on ${PLATFORM_LABEL[sale.platform]} for ${dollars(sale.grossCents)} to ${sale.buyer}, netting ${dollars(sale.netCents)}.`, {
      saleId: sale.id,
    });
    this.notify({
      kind: 'sold',
      title: `Sold on ${PLATFORM_LABEL[sale.platform]} for ${dollars(sale.grossCents)}${lift}`,
      body: `${item.title} nets you ${dollars(sale.netCents)}.${okCount ? ` Delisted from ${okCount} other platform${okCount === 1 ? '' : 's'} in ${slowest} ms.` : ''}`,
      data: { itemId: item.id, saleId: sale.id },
    });
    this.changed('sales', item.id);
  }

  // =====================================================================
  // offers
  // =====================================================================

  /** What a bidding window would do for this offer right now. */
  plan(offerId: number, overrides?: WindowOverrides): WindowPlan {
    const offer = this.mustOffer(offerId);
    const item = this.mustItem(offer.itemId);
    const now = this.now();
    return planWindow({
      now,
      item,
      offer,
      listings: this.store.listingsForItem(item.id).filter((l) => this.adapters.has(l.platform)),
      rules: this.store.currentFeeRules(now),
      settings: this.store.getSettings(),
      supportsPrivateOffers: (p) => this.adapters.has(p) && this.adapters.get(p).capabilities.privateOffers,
      publicDropsThisWeek: this.store.countPublicDrops(item.id, now - 7 * DAY),
      overrides,
    });
  }

  /** Inbox: pending offers, best net payout first, then soonest to expire. */
  inbox(): Array<Offer & { item: Item; plan: WindowPlan }> {
    return this.store
      .offers({ status: 'pending' })
      .map((o) => ({ ...o, item: this.store.item(o.itemId)!, plan: this.plan(o.id) }))
      .sort((a, b) => b.netCents - a.netCents || a.expiresAt - b.expiresAt);
  }

  openWindow(offerId: number, overrides?: WindowOverrides): Promise<BidWindow> {
    const offer = this.mustOffer(offerId);
    return this.lock(offer.itemId, () => this._openWindow(offerId, overrides));
  }

  private async _openWindow(offerId: number, overrides?: WindowOverrides): Promise<BidWindow> {
    const offer = this.mustOffer(offerId);
    const item = this.mustItem(offer.itemId);
    const plan = this.plan(offer.id, overrides);
    if (!plan.eligible) throw new UserError(plan.reason ?? 'This offer cannot be shopped around.');
    const now = this.now();
    const win = this.store.tx(() => {
      const w = this.store.insertWindow({
        itemId: item.id,
        offerId: offer.id,
        offerNetCents: plan.offerNetCents,
        reserveNetCents: plan.reserveNetCents,
        bumpBps: plan.bumpBps,
        outreach: plan.outreach,
        openedAt: now,
        closesAt: plan.closesAt,
      });
      this.store.setItemStatus(item.id, 'in_window', now);
      this.store.setOfferWindow(offer.id, w.id);
      this.store.setOfferNet(offer.id, plan.offerNetCents);
      return w;
    });
    this.schedule('window_close', win.id, win.closesAt);
    this.store.resolveNotifications('offerId', offer.id, now);
    this.log(
      'window_opened',
      item.id,
      `Window opened on the ${PLATFORM_LABEL[offer.platform]} offer: reserve ${dollars(plan.reserveNetCents)} net (+${plan.bumpBps / 100}%) for ${formatDuration(plan.windowMinutes)}.`,
      { windowId: win.id, offerId: offer.id },
    );
    this.changed('windows', item.id);

    const failures: string[] = [];
    for (const p of plan.prices) {
      if (p.action === 'none') continue;
      if (this.store.item(item.id)?.status !== 'in_window') break; // sold while we were working
      const listing = this.store.listing(p.listingId)!;
      const base = {
        item,
        listing,
        platform: p.platform,
        amountCents: p.grossCents,
        netCents: p.netCents,
        windowId: win.id,
        offerId: offer.id,
      };
      if (p.action === 'private_offer') {
        const r = await this.act({ ...base, kind: 'private_offer' }, (a) => a.sendPrivateOffer(listing.externalId, p.grossCents));
        this.store.insertWindowPrice({
          windowId: win.id,
          listingId: listing.id,
          platform: p.platform,
          grossCents: p.grossCents,
          previousPriceCents: listing.listPriceCents,
          mode: 'private',
          sentCount: r.ok ? r.value.sent : 0,
          ok: r.ok,
          error: r.ok ? null : r.error,
        });
        if (!r.ok) failures.push(`${PLATFORM_LABEL[p.platform]}: ${r.error}`);
      } else {
        const r = await this.act({ ...base, kind: 'update_price' }, (a) => a.updatePrice(listing.externalId, p.grossCents));
        if (r.ok) this.store.setListingPrice(listing.id, p.grossCents, this.now());
        this.store.insertWindowPrice({
          windowId: win.id,
          listingId: listing.id,
          platform: p.platform,
          grossCents: p.grossCents,
          previousPriceCents: listing.listPriceCents,
          mode: 'public',
          sentCount: 0,
          ok: r.ok,
          error: r.ok ? null : r.error,
        });
        if (!r.ok) failures.push(`${PLATFORM_LABEL[p.platform]}: ${r.error}`);
      }
    }

    const fresh = this.store.window(win.id)!;
    if (fresh.status === 'open') {
      const closes = new Date(fresh.closesAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      this.notify({
        kind: 'window_open',
        title: `Shopping around: ${item.title}`,
        body: `Reserve ${dollars(fresh.reserveNetCents)} net for ${formatDuration(plan.windowMinutes)}, closing at ${closes}.${failures.length ? ` Some platforms failed (${failures.join('; ')}).` : ''}`,
        actions: [
          { id: 'accept_original', label: `Accept ${PLATFORM_LABEL[offer.platform]} offer now` },
          { id: 'cancel_window', label: 'Cancel window' },
        ],
        data: { windowId: win.id, itemId: item.id, offerId: offer.id },
      });
    }
    this.changed('windows', item.id);
    return fresh;
  }

  acceptOffer(offerId: number): Promise<void> {
    const offer = this.mustOffer(offerId);
    return this.lock(offer.itemId, () => this._accept(offerId, 'manual'));
  }

  /**
   * Accept an offer. Other listings are paused first (the soft-lock), so nothing else can
   * sell while the buyer pays. If the buyer never pays, the payment timeout brings them back.
   */
  private async _accept(offerId: number, source: 'manual' | 'window_close' | 'window_early'): Promise<void> {
    const offer = this.mustOffer(offerId);
    const item = this.mustItem(offer.itemId);
    if (offer.status !== 'pending') throw new UserError(`This offer is ${offer.status}.`);
    if (item.status === 'sold' || item.status === 'archived' || item.status === 'pending_payment') {
      throw new UserError(`${item.title} is ${item.status.replace('_', ' ')}.`);
    }
    const now = this.now();
    const L = PLATFORM_LABEL[offer.platform];
    const win = this.store.openWindowForItem(item.id);
    const net = this.netFor(item, offer.platform, offer.amountCents);
    if (net < item.floorNetCents) {
      this.log('floor_guard_blocked', item.id, `Blocked accepting a ${dollars(offer.amountCents)} ${L} offer: nets ${dollars(net)}, below the floor.`);
      throw new UserError(`Blocked: this offer nets ${dollars(net)}, below your ${dollars(item.floorNetCents)} floor. Change the floor first if you mean it.`, 422);
    }

    // Soft-lock: pause every other active listing before accepting.
    const paused: Listing[] = [];
    for (const l of this.store.listingsForItem(item.id)) {
      if (l.id === offer.listingId || l.status !== 'active') continue;
      const r = await this.act({ item, listing: l, platform: l.platform, kind: 'delist', windowId: win?.id, offerId: offer.id }, (a) =>
        a.delist(l.externalId),
      );
      if (r.ok) {
        this.store.setListingStatus(l.id, 'paused', this.now());
        paused.push(l);
      } else {
        this.notify({
          kind: 'pause_failed',
          title: `Couldn't pause ${item.title} on ${PLATFORM_LABEL[l.platform]}`,
          body: r.error,
          data: { itemId: item.id, listingId: l.id },
        });
      }
    }

    let r: ActResult<void>;
    try {
      r = await this.act(
        {
          item,
          listing: this.store.listing(offer.listingId),
          platform: offer.platform,
          kind: 'accept_offer',
          amountCents: offer.amountCents,
          netCents: net,
          windowId: win?.id,
          offerId: offer.id,
        },
        (a) => a.acceptOffer(offer.externalId),
      );
    } catch (err) {
      if (err instanceof FloorGuardError) {
        await this.unpause(item, paused);
        throw new UserError(`Blocked by the floor guard: ${err.message}`, 422);
      }
      throw err;
    }
    if (!r.ok) {
      await this.unpause(item, paused);
      this.changed('offers', item.id);
      throw new UserError(`Couldn't accept on ${L}: ${r.error}`, 502);
    }

    this.store.setOfferStatus(offer.id, 'accepted');
    this.cancelTimer('offer_expiry', offer.id);
    this.store.resolveNotifications('offerId', offer.id, this.now());

    if (win && win.status === 'open') {
      const isOriginal = win.offerId === offer.id;
      const note =
        source === 'window_close'
          ? 'No better buyer before the window closed. Accepted the original offer.'
          : isOriginal
            ? 'Seller accepted the original offer early.'
            : `Accepted a better ${L} offer during the window.`;
      this.store.closeWindow(win.id, isOriginal ? 'accepted_original' : 'accepted_other_offer', this.now(), net, note);
      this.cancelTimer('window_close', win.id);
      this.store.resolveNotifications('windowId', win.id, this.now());
      this.log('window_closed', item.id, `Window closed: ${note}`, { windowId: win.id });
    }

    // Decline everything else outstanding on the item.
    for (const o of this.store.offers({ itemId: item.id })) {
      if (o.id === offer.id || (o.status !== 'pending' && o.status !== 'countered')) continue;
      await this.act({ item, listing: this.store.listing(o.listingId), platform: o.platform, kind: 'decline_offer', offerId: o.id }, (a) =>
        a.declineOffer(o.externalId),
      );
      this.store.setOfferStatus(o.id, 'superseded');
      this.cancelTimer('offer_expiry', o.id);
      this.store.resolveNotifications('offerId', o.id, this.now());
    }

    const after = this.store.item(item.id)!;
    this.log('offer_accepted', item.id, `Accepted ${dollars(offer.amountCents)} on ${L} (nets ${dollars(net)}).`, { offerId: offer.id });
    if (after.status !== 'sold') {
      // Binding platforms report the sale immediately; otherwise wait for payment.
      const hours = this.store.getSettings().paymentWindowHours[offer.platform];
      this.store.setItemStatus(item.id, 'pending_payment', this.now());
      this.schedule('payment_timeout', item.id, this.now() + hours * HOUR);
      this.notify({
        kind: 'offer_accepted',
        title: `Accepted ${dollars(offer.amountCents)} on ${L}, waiting for payment`,
        body: `${item.title}: ${paused.length} other listing${paused.length === 1 ? ' is' : 's are'} paused. If the buyer hasn't paid in ${hours} h, they go back up automatically.`,
        data: { itemId: item.id, offerId: offer.id },
      });
    }
    void now;
    this.changed('offers', item.id);
  }

  private async unpause(item: Item, listings: Listing[]): Promise<void> {
    for (const l of listings) {
      const current = this.store.listing(l.id)!;
      const r = await this.act({ item, listing: current, platform: l.platform, kind: 'relist', amountCents: current.listPriceCents }, (a) =>
        a.relist(l.externalId, current.listPriceCents),
      );
      if (r.ok) this.store.setListingStatus(l.id, 'active', this.now());
    }
  }

  declineOffer(offerId: number): Promise<void> {
    const offer = this.mustOffer(offerId);
    return this.lock(offer.itemId, async () => {
      const o = this.mustOffer(offerId);
      const item = this.mustItem(o.itemId);
      if (o.status !== 'pending' && o.status !== 'countered') throw new UserError(`This offer is ${o.status}.`);
      const r = await this.act({ item, listing: this.store.listing(o.listingId), platform: o.platform, kind: 'decline_offer', offerId: o.id }, (a) =>
        a.declineOffer(o.externalId),
      );
      if (!r.ok) throw new UserError(`Couldn't decline on ${PLATFORM_LABEL[o.platform]}: ${r.error}`, 502);
      this.store.setOfferStatus(o.id, 'declined');
      this.cancelTimer('offer_expiry', o.id);
      this.store.resolveNotifications('offerId', o.id, this.now());
      this.log('offer_declined', item.id, `Declined the ${dollars(o.amountCents)} ${PLATFORM_LABEL[o.platform]} offer.`, { offerId: o.id });
      const win = this.store.openWindowForItem(item.id);
      if (win && win.offerId === o.id) await this.endWindow(win, 'cancelled', 'Seller declined the original offer.');
      this.changed('offers', item.id);
    });
  }

  counterOffer(offerId: number, amountCents?: Cents): Promise<{ counterCents: Cents; netCents: Cents }> {
    const offer = this.mustOffer(offerId);
    return this.lock(offer.itemId, async () => {
      const o = this.mustOffer(offerId);
      const item = this.mustItem(o.itemId);
      if (o.status !== 'pending') throw new UserError(`This offer is ${o.status}.`);
      const win = this.store.openWindowForItem(item.id);
      if (win && win.offerId === o.id) throw new UserError('This offer is the reserve for an open window. Cancel the window first.');
      const amount = amountCents ?? this.plan(o.id).counterSuggestionCents;
      if (!amount) throw new UserError('No counter makes sense here: the offer already meets your target.');
      if (amount <= o.amountCents) throw new UserError('A counter has to be higher than the offer.');
      const net = this.netFor(item, o.platform, amount);
      let r: ActResult<void>;
      try {
        r = await this.act(
          { item, listing: this.store.listing(o.listingId), platform: o.platform, kind: 'counter_offer', amountCents: amount, netCents: net, offerId: o.id },
          (a) => a.counterOffer(o.externalId, amount),
        );
      } catch (err) {
        if (err instanceof FloorGuardError) {
          this.log('floor_guard_blocked', item.id, `Blocked a ${dollars(amount)} counter: nets ${dollars(net)}, below the floor.`);
          throw new UserError(`Blocked: a ${dollars(amount)} counter nets ${dollars(net)}, below your ${dollars(item.floorNetCents)} floor.`, 422);
        }
        throw err;
      }
      if (!r.ok) throw new UserError(`Couldn't counter on ${PLATFORM_LABEL[o.platform]}: ${r.error}`, 502);
      this.store.setOfferCounter(o.id, amount);
      this.store.resolveNotifications('offerId', o.id, this.now());
      this.log('offer_countered', item.id, `Countered the ${dollars(o.amountCents)} ${PLATFORM_LABEL[o.platform]} offer at ${dollars(amount)} (nets ${dollars(net)}).`, {
        offerId: o.id,
      });
      this.changed('offers', item.id);
      return { counterCents: amount, netCents: net };
    });
  }

  private async onOfferExpiry(offerId: number): Promise<void> {
    const offer = this.store.offer(offerId);
    if (!offer) return;
    await this.lock(offer.itemId, async () => {
      const o = this.store.offer(offerId)!;
      if (o.status !== 'pending' && o.status !== 'countered') return;
      this.store.setOfferStatus(o.id, 'expired');
      this.store.resolveNotifications('offerId', o.id, this.now());
      const win = this.store.openWindowForItem(o.itemId);
      if (win && win.offerId === o.id) this.store.markWindowOriginalWithdrawn(win.id);
      this.log('offer_expired', o.itemId, `The ${dollars(o.amountCents)} ${PLATFORM_LABEL[o.platform]} offer expired.`, { offerId: o.id });
      this.changed('offers', o.itemId);
    });
  }

  // =====================================================================
  // windows
  // =====================================================================

  cancelWindow(windowId: number, acceptOriginal: boolean): Promise<void> {
    const win = this.store.window(windowId);
    if (!win) throw new UserError('Window not found', 404);
    return this.lock(win.itemId, async () => {
      const w = this.store.window(windowId)!;
      if (w.status !== 'open') throw new UserError('This window is already closed.');
      if (acceptOriginal) {
        const o = this.store.offer(w.offerId)!;
        if (o.status !== 'pending') throw new UserError(`The original offer is ${o.status}; it can't be accepted.`);
        await this.endWindowPricesOnly(w);
        await this._accept(o.id, 'window_early');
      } else {
        await this.endWindow(w, 'cancelled', 'Cancelled by the seller.');
      }
    });
  }

  private async onWindowTimer(windowId: number): Promise<void> {
    const w0 = this.store.window(windowId);
    if (!w0) return;
    await this.lock(w0.itemId, async () => {
      const w = this.store.window(windowId)!;
      if (w.status !== 'open') return;
      const item = this.mustItem(w.itemId);
      const offer = this.store.offer(w.offerId)!;
      if (offer.status === 'pending') {
        await this.endWindowPricesOnly(w);
        try {
          await this._accept(offer.id, 'window_close');
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await this.endWindow(w, 'lost', `Couldn't accept the original offer at the close: ${msg}`);
          this.notify({
            kind: 'window_lost',
            title: `Window closed without a sale: ${item.title}`,
            body: `Accepting the original ${PLATFORM_LABEL[offer.platform]} offer failed: ${msg}`,
            data: { itemId: item.id, windowId: w.id },
          });
        }
      } else {
        await this.endWindow(w, 'lost', `No better buyer, and the original offer was ${offer.status}.`);
        this.notify({
          kind: 'window_lost',
          title: `No better buyer for ${item.title}`,
          body: `The original ${PLATFORM_LABEL[offer.platform]} offer was ${offer.status} before the window closed. Prices are back to normal.`,
          data: { itemId: item.id, windowId: w.id },
        });
      }
    });
  }

  /** Put public prices back. Private offers already sent can't be withdrawn; they stay above the reserve. */
  private async restorePrices(w: BidWindow): Promise<void> {
    const item = this.mustItem(w.itemId);
    for (const wp of this.store.windowPrices(w.id)) {
      if (wp.mode !== 'public' || !wp.ok) continue;
      const l = this.store.listing(wp.listingId)!;
      if (l.status !== 'active' || l.listPriceCents === l.basePriceCents) continue;
      const r = await this.act(
        { item, listing: l, platform: l.platform, kind: 'restore_price', amountCents: l.basePriceCents, windowId: w.id },
        (a) => a.updatePrice(l.externalId, l.basePriceCents),
      );
      if (r.ok) this.store.setListingPrice(l.id, l.basePriceCents, this.now());
    }
  }

  /** Before accepting at the close: undo window prices so paused listings come back at their normal price. */
  private async endWindowPricesOnly(w: BidWindow): Promise<void> {
    await this.restorePrices(w);
  }

  private async endWindow(w: BidWindow, status: 'cancelled' | 'lost', note: string): Promise<void> {
    await this.restorePrices(w);
    if (!this.store.closeWindow(w.id, status, this.now(), null, note)) return;
    this.cancelTimer('window_close', w.id);
    this.store.resolveNotifications('windowId', w.id, this.now());
    const item = this.store.item(w.itemId)!;
    if (item.status === 'in_window') this.store.setItemStatus(item.id, 'active', this.now());
    this.log('window_closed', w.itemId, `Window ${status}: ${note}`, { windowId: w.id });
    this.changed('windows', w.itemId);
  }

  private async onPaymentTimeout(itemId: number): Promise<void> {
    await this.lock(itemId, async () => {
      const item = this.store.item(itemId);
      if (!item || item.status !== 'pending_payment') return;
      const unpaid = this.store.offers({ itemId }).find((o) => o.status === 'accepted');
      if (unpaid) this.store.setOfferStatus(unpaid.id, 'expired');
      const paused = this.store.listingsForItem(itemId).filter((l) => l.status === 'paused');
      for (const l of paused) {
        const r = await this.act({ item, listing: l, platform: l.platform, kind: 'relist', amountCents: l.basePriceCents }, (a) =>
          a.relist(l.externalId, l.basePriceCents),
        );
        if (r.ok) {
          this.store.setListingStatus(l.id, 'active', this.now());
          this.store.setListingPrice(l.id, l.basePriceCents, this.now());
        }
      }
      this.store.setItemStatus(itemId, 'active', this.now());
      this.log('payment_timeout', itemId, `Buyer didn't pay in time. ${paused.length} listing(s) back up.`);
      this.notify({
        kind: 'payment_timeout',
        title: `Buyer didn't pay for ${item.title}`,
        body: `${paused.length} paused listing${paused.length === 1 ? ' is' : 's are'} back up at the normal price.`,
        data: { itemId },
      });
      this.changed('items', itemId);
    });
  }

  // =====================================================================
  // items and listings (cross-listing)
  // =====================================================================

  defaultPrice(item: Item, platform: Platform): Cents {
    const rules = this.store.currentFeeSchedule(platform, this.now()).rules;
    const exact = grossForNet(item.targetNetCents, rules, item.shippingSubsidyCents);
    return Math.ceil(exact / 100) * 100; // round up to a whole dollar
  }

  createItem(input: NewItem): Item {
    validateItemNumbers(input);
    if (this.store.itemBySku(input.sku)) throw new UserError(`SKU ${input.sku} already exists.`);
    const item = this.store.createItem(input, this.now());
    this.log('item_created', item.id, `Created ${item.title} (${item.sku}).`);
    this.changed('items', item.id);
    return item;
  }

  updateItem(id: number, patch: Partial<NewItem>): Item {
    const item = this.mustItem(id);
    validateItemNumbers({ ...item, ...patch });
    if (patch.sku && patch.sku !== item.sku && this.store.itemBySku(patch.sku)) throw new UserError(`SKU ${patch.sku} already exists.`);
    const out = this.store.updateItem(id, patch, this.now());
    this.log('item_updated', id, `Updated ${out.title}.`);
    this.changed('items', id);
    return out;
  }

  publish(itemId: number, platforms: Platform[], prices: Partial<Record<Platform, Cents>> = {}): Promise<Array<{ platform: Platform; ok: boolean; error?: string; priceCents?: Cents }>> {
    return this.lock(itemId, async () => {
      const item = this.mustItem(itemId);
      if (item.status === 'sold') throw new UserError('This item is sold.');
      const results: Array<{ platform: Platform; ok: boolean; error?: string; priceCents?: Cents }> = [];
      for (const p of platforms) {
        if (!PLATFORMS.includes(p)) {
          results.push({ platform: p, ok: false, error: 'Unknown platform' });
          continue;
        }
        if (!this.adapters.has(p)) {
          results.push({ platform: p, ok: false, error: `${PLATFORM_LABEL[p]} is turned off in Settings.` });
          continue;
        }
        const existing = this.store.listingFor(itemId, p);
        if (existing && (existing.status === 'active' || existing.status === 'paused')) {
          results.push({ platform: p, ok: false, error: 'Already listed.' });
          continue;
        }
        const price = prices[p] ?? this.defaultPrice(item, p);
        const net = this.netFor(item, p, price);
        if (net < item.floorNetCents) {
          results.push({ platform: p, ok: false, error: `${dollars(price)} nets ${dollars(net)}, below your floor.` });
          continue;
        }
        const r = await this.act({ item, platform: p, kind: 'publish', amountCents: price, netCents: net }, (a) => a.publish(item, price));
        if (!r.ok) {
          results.push({ platform: p, ok: false, error: r.error });
          continue;
        }
        this.store.upsertListing(itemId, p, { externalId: r.value.externalId, url: r.value.url, priceCents: price, status: 'active' }, this.now());
        results.push({ platform: p, ok: true, priceCents: price });
      }
      const listed = results.filter((r) => r.ok);
      const fresh = this.store.item(itemId)!;
      if (listed.length && (fresh.status === 'draft' || fresh.status === 'archived')) this.store.setItemStatus(itemId, 'active', this.now());
      if (listed.length) {
        this.log('published', itemId, `Listed ${item.title} on ${listed.map((r) => `${PLATFORM_LABEL[r.platform]} at ${dollars(r.priceCents!)}`).join(', ')}.`);
      }
      this.changed('listings', itemId);
      return results;
    });
  }

  setPrice(listingId: number, priceCents: Cents): Promise<Listing> {
    const listing = this.store.listing(listingId);
    if (!listing) throw new UserError('Listing not found', 404);
    return this.lock(listing.itemId, async () => {
      const l = this.store.listing(listingId)!;
      const item = this.mustItem(l.itemId);
      if (item.status === 'in_window') throw new UserError('A window is open for this item. Cancel it before changing prices.');
      if (l.status !== 'active') throw new UserError(`This listing is ${l.status}.`);
      const net = this.netFor(item, l.platform, priceCents);
      let r: ActResult<void>;
      try {
        r = await this.act({ item, listing: l, platform: l.platform, kind: 'update_price', amountCents: priceCents, netCents: net }, (a) =>
          a.updatePrice(l.externalId, priceCents),
        );
      } catch (err) {
        if (err instanceof FloorGuardError) {
          throw new UserError(`Blocked: ${dollars(priceCents)} on ${PLATFORM_LABEL[l.platform]} nets ${dollars(net)}, below your ${dollars(item.floorNetCents)} floor.`, 422);
        }
        throw err;
      }
      if (!r.ok) throw new UserError(`Couldn't update ${PLATFORM_LABEL[l.platform]}: ${r.error}`, 502);
      this.store.setListingPrice(l.id, priceCents, this.now(), true);
      this.log('price_changed', item.id, `${PLATFORM_LABEL[l.platform]} price set to ${dollars(priceCents)} (nets ${dollars(net)}).`);
      this.changed('listings', item.id);
      return this.store.listing(l.id)!;
    });
  }

  /** Take an item down everywhere (and close any open window). */
  endItem(itemId: number): Promise<void> {
    return this.lock(itemId, async () => {
      const item = this.mustItem(itemId);
      if (item.status === 'sold') throw new UserError('This item is sold.');
      const win = this.store.openWindowForItem(itemId);
      if (win) await this.endWindow(win, 'cancelled', 'Item taken down.');
      for (const l of this.store.listingsForItem(itemId)) {
        if (l.status !== 'active' && l.status !== 'paused') continue;
        const r = await this.act({ item, listing: l, platform: l.platform, kind: 'delist' }, (a) => a.delist(l.externalId));
        if (r.ok) this.store.setListingStatus(l.id, 'delisted', this.now());
      }
      this.cancelTimer('payment_timeout', itemId);
      this.store.setItemStatus(itemId, 'archived', this.now());
      this.log('item_ended', itemId, `Took ${item.title} down everywhere.`);
      this.changed('items', itemId);
    });
  }

  relistItem(itemId: number): Promise<void> {
    return this.lock(itemId, async () => {
      const item = this.mustItem(itemId);
      if (item.status === 'sold') throw new UserError('This item is sold.');
      let n = 0;
      for (const l of this.store.listingsForItem(itemId)) {
        if (l.status !== 'delisted' && l.status !== 'paused' && l.status !== 'error') continue;
        const r = await this.act({ item, listing: l, platform: l.platform, kind: 'relist', amountCents: l.basePriceCents }, (a) =>
          a.relist(l.externalId, l.basePriceCents),
        );
        if (r.ok) {
          this.store.setListingStatus(l.id, 'active', this.now());
          this.store.setListingPrice(l.id, l.basePriceCents, this.now());
          n++;
        }
      }
      if (n) this.store.setItemStatus(itemId, 'active', this.now());
      this.log('item_relisted', itemId, `Relisted ${item.title} on ${n} platform${n === 1 ? '' : 's'}.`);
      this.changed('items', itemId);
    });
  }

  deleteItem(itemId: number): void {
    const item = this.mustItem(itemId);
    if (this.store.listingsForItem(itemId).some((l) => l.status === 'active' || l.status === 'paused')) {
      throw new UserError('Take the item down everywhere before deleting it.');
    }
    this.store.deleteItem(itemId);
    this.log('item_deleted', null, `Deleted ${item.title} (${item.sku}).`);
    this.changed('items', null);
  }

  // =====================================================================
  // notifications
  // =====================================================================

  async notificationAction(notificationId: number, actionId: string): Promise<string> {
    const n = this.store.notification(notificationId);
    if (!n) throw new UserError('Notification not found', 404);
    const offerId = typeof n.data.offerId === 'number' ? n.data.offerId : undefined;
    const windowId = typeof n.data.windowId === 'number' ? n.data.windowId : undefined;
    let message = 'Done.';
    switch (actionId) {
      case 'shop': {
        if (!offerId) throw new UserError('No offer on this notification.');
        const w = await this.openWindow(offerId);
        message = `Window open until ${new Date(w.closesAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`;
        break;
      }
      case 'accept':
        if (!offerId) throw new UserError('No offer on this notification.');
        await this.acceptOffer(offerId);
        message = 'Offer accepted.';
        break;
      case 'counter': {
        if (!offerId) throw new UserError('No offer on this notification.');
        const c = await this.counterOffer(offerId);
        message = `Countered at ${dollars(c.counterCents)}.`;
        break;
      }
      case 'decline':
        if (!offerId) throw new UserError('No offer on this notification.');
        await this.declineOffer(offerId);
        message = 'Offer declined.';
        break;
      case 'accept_original':
        if (!windowId) throw new UserError('No window on this notification.');
        await this.cancelWindow(windowId, true);
        message = 'Original offer accepted.';
        break;
      case 'cancel_window':
        if (!windowId) throw new UserError('No window on this notification.');
        await this.cancelWindow(windowId, false);
        message = 'Window cancelled.';
        break;
      case 'dismiss':
        message = 'Dismissed.';
        break;
      default:
        throw new UserError(`Unknown action ${actionId}`);
    }
    this.store.resolveNotification(notificationId, this.now());
    this.changed('notifications');
    return message;
  }

  // =====================================================================
  // metrics (the spec's Validation and success metrics)
  // =====================================================================

  metrics(): Metrics {
    const windows = this.store.windows();
    const closed = windows.filter((w) => w.status !== 'open');
    const decided = closed.filter((w) => w.status !== 'cancelled');
    const beat = decided.filter(
      (w) => w.status === 'won_better_sale' || (w.status === 'accepted_other_offer' && (w.liftCents ?? 0) > 0),
    );
    const withOutcome = decided.filter((w) => w.liftCents !== null);
    const lost = decided.filter((w) => w.status === 'lost');
    const items = new Map(this.store.items().map((i) => [i.id, i]));
    const eligibleOffers = this.store
      .offers()
      .filter((o) => {
        const item = items.get(o.itemId);
        return item && o.netCents >= item.floorNetCents;
      });
    const completed = this.store.sales({ status: 'completed' });
    const delists = this.store.allDelists().filter((d) => d.ok && d.latencyMs !== null);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    const totalLift = withOutcome.reduce((s, w) => s + (w.liftCents ?? 0), 0);
    return {
      windowsClosed: closed.length,
      windowsOpen: windows.length - closed.length,
      beatRate: decided.length ? beat.length / decided.length : null,
      avgLiftCents: withOutcome.length ? Math.round(totalLift / withOutcome.length) : null,
      totalLiftCents: totalLift,
      lostOfferRate: decided.length ? lost.length / decided.length : null,
      tapRate: eligibleOffers.length ? windows.length / eligibleOffers.length : null,
      doubleSells: this.store.sales({ status: 'conflict' }).length,
      avgDelistLatencyMs: avg(delists.map((d) => d.latencyMs!)),
      salesCount: completed.length,
      grossCents: completed.reduce((s, x) => s + x.grossCents, 0),
      netCents: completed.reduce((s, x) => s + x.netCents, 0),
      profitCents: completed.reduce((s, x) => s + x.netCents - (items.get(x.itemId)?.cogsCents ?? 0), 0),
    };
  }
}

function validateItemNumbers(i: Partial<NewItem>): void {
  const money = ['cogsCents', 'floorNetCents', 'targetNetCents', 'shippingSubsidyCents'] as const;
  for (const k of money) {
    const v = i[k];
    if (v !== undefined && (!Number.isInteger(v) || v < 0)) throw new UserError(`${k} must be a non-negative amount.`);
  }
  if (i.floorNetCents !== undefined && i.targetNetCents !== undefined && i.targetNetCents < i.floorNetCents) {
    throw new UserError('Target net has to be at least the floor.');
  }
  if (i.title !== undefined && !i.title.trim()) throw new UserError('Title is required.');
  if (i.sku !== undefined && !i.sku.trim()) throw new UserError('SKU is required.');
}

export { MINUTE };
