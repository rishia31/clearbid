import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEMA } from './schema.ts';
import { DEFAULT_FEE_RULES } from '../domain/fees.ts';
import { DEFAULT_SETTINGS } from '../domain/rules.ts';
import { PLATFORMS } from '../domain/types.ts';
import type {
  ActionKind,
  ActivityEvent,
  AppNotification,
  BidWindow,
  Cents,
  Delist,
  FeeRules,
  FeeSchedule,
  Item,
  ItemStatus,
  Listing,
  ListingStatus,
  NotificationAction,
  Offer,
  OfferStatus,
  OutboundAction,
  OutreachMode,
  Platform,
  Sale,
  SaleStatus,
  Settings,
  WindowPrice,
  WindowStatus,
} from '../domain/types.ts';

type Row = Record<string, unknown>;
type SqlValue = string | number | null | bigint;

const num = (v: unknown): number => Number(v);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

function toItem(r: Row): Item {
  return {
    id: num(r.id),
    sku: str(r.sku),
    title: str(r.title),
    description: str(r.description),
    brand: str(r.brand),
    size: str(r.size),
    condition: str(r.condition),
    category: str(r.category),
    photoUrl: str(r.photo_url),
    cogsCents: num(r.cogs_cents),
    floorNetCents: num(r.floor_net_cents),
    targetNetCents: num(r.target_net_cents),
    shippingSubsidyCents: num(r.shipping_subsidy_cents),
    status: str(r.status) as ItemStatus,
    createdAt: num(r.created_at),
    updatedAt: num(r.updated_at),
  };
}

function toListing(r: Row): Listing {
  return {
    id: num(r.id),
    itemId: num(r.item_id),
    platform: str(r.platform) as Platform,
    externalId: str(r.external_id),
    url: str(r.url),
    status: str(r.status) as ListingStatus,
    listPriceCents: num(r.list_price_cents),
    basePriceCents: num(r.base_price_cents),
    likers: num(r.likers),
    createdAt: num(r.created_at),
    updatedAt: num(r.updated_at),
  };
}

function toOffer(r: Row): Offer {
  return {
    id: num(r.id),
    itemId: num(r.item_id),
    listingId: num(r.listing_id),
    platform: str(r.platform) as Platform,
    externalId: str(r.external_id),
    amountCents: num(r.amount_cents),
    netCents: num(r.net_cents),
    buyer: str(r.buyer),
    status: str(r.status) as OfferStatus,
    receivedAt: num(r.received_at),
    expiresAt: num(r.expires_at),
    round: num(r.round),
    counterCents: numOrNull(r.counter_cents),
    windowId: numOrNull(r.window_id),
  };
}

function toWindow(r: Row): BidWindow {
  return {
    id: num(r.id),
    itemId: num(r.item_id),
    offerId: num(r.offer_id),
    status: str(r.status) as WindowStatus,
    offerNetCents: num(r.offer_net_cents),
    reserveNetCents: num(r.reserve_net_cents),
    bumpBps: num(r.bump_bps),
    outreach: str(r.outreach) as OutreachMode,
    openedAt: num(r.opened_at),
    closesAt: num(r.closes_at),
    closedAt: numOrNull(r.closed_at),
    outcomeNetCents: numOrNull(r.outcome_net_cents),
    liftCents: numOrNull(r.lift_cents),
    originalWithdrawn: num(r.original_withdrawn) === 1,
    note: str(r.note),
  };
}

function toWindowPrice(r: Row): WindowPrice {
  return {
    windowId: num(r.window_id),
    listingId: num(r.listing_id),
    platform: str(r.platform) as Platform,
    grossCents: num(r.gross_cents),
    previousPriceCents: num(r.previous_price_cents),
    mode: str(r.mode) as 'private' | 'public',
    sentCount: num(r.sent_count),
    ok: num(r.ok) === 1,
    error: r.error === null ? null : str(r.error),
  };
}

function toSale(r: Row): Sale {
  return {
    id: num(r.id),
    itemId: num(r.item_id),
    listingId: num(r.listing_id),
    platform: str(r.platform) as Platform,
    externalOrderId: str(r.external_order_id),
    grossCents: num(r.gross_cents),
    netCents: num(r.net_cents),
    buyer: str(r.buyer),
    soldAt: num(r.sold_at),
    status: str(r.status) as SaleStatus,
    windowId: numOrNull(r.window_id),
  };
}

function toDelist(r: Row): Delist {
  return {
    id: num(r.id),
    saleId: num(r.sale_id),
    listingId: num(r.listing_id),
    platform: str(r.platform) as Platform,
    requestedAt: num(r.requested_at),
    completedAt: numOrNull(r.completed_at),
    latencyMs: numOrNull(r.latency_ms),
    ok: r.ok === null ? null : num(r.ok) === 1,
    error: r.error === null ? null : str(r.error),
  };
}

function toAction(r: Row): OutboundAction {
  return {
    id: num(r.id),
    itemId: num(r.item_id),
    listingId: numOrNull(r.listing_id),
    platform: str(r.platform) as Platform,
    kind: str(r.kind) as ActionKind,
    amountCents: numOrNull(r.amount_cents),
    netCents: numOrNull(r.net_cents),
    status: str(r.status) as OutboundAction['status'],
    error: r.error === null ? null : str(r.error),
    createdAt: num(r.created_at),
    completedAt: numOrNull(r.completed_at),
    windowId: numOrNull(r.window_id),
    offerId: numOrNull(r.offer_id),
  };
}

function toNotification(r: Row): AppNotification {
  return {
    id: num(r.id),
    kind: str(r.kind),
    title: str(r.title),
    body: str(r.body),
    actions: JSON.parse(str(r.actions_json) || '[]') as NotificationAction[],
    data: JSON.parse(str(r.data_json) || '{}') as Record<string, unknown>,
    createdAt: num(r.created_at),
    readAt: numOrNull(r.read_at),
    resolvedAt: numOrNull(r.resolved_at),
  };
}

function toEvent(r: Row): ActivityEvent {
  return {
    id: num(r.id),
    ts: num(r.ts),
    type: str(r.type),
    itemId: numOrNull(r.item_id),
    message: str(r.message),
    data: JSON.parse(str(r.data_json) || '{}') as Record<string, unknown>,
  };
}

function toFeeSchedule(r: Row): FeeSchedule {
  return {
    id: num(r.id),
    platform: str(r.platform) as Platform,
    version: num(r.version),
    effectiveFrom: num(r.effective_from),
    rules: JSON.parse(str(r.rules_json)) as FeeRules,
    sourceNote: str(r.source_note),
    verified: num(r.verified) === 1,
    createdAt: num(r.created_at),
  };
}

export class FloorGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FloorGuardError';
  }
}

export interface NewItem {
  sku: string;
  title: string;
  description?: string;
  brand?: string;
  size?: string;
  condition?: string;
  category?: string;
  photoUrl?: string;
  cogsCents?: Cents;
  floorNetCents: Cents;
  targetNetCents: Cents;
  shippingSubsidyCents?: Cents;
}

/** Synchronous data access over node:sqlite. One Store per process. */
export class Store {
  readonly db: DatabaseSync;
  private txDepth = 0;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /**
   * Run fn in a transaction. The outermost call takes SQLite's write lock up front
   * (BEGIN IMMEDIATE); nested calls use savepoints. fn must be synchronous.
   */
  tx<T>(fn: () => T): T {
    const depth = this.txDepth++;
    const sp = `sp${depth}`;
    this.db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
    try {
      const out = fn();
      this.db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
      return out;
    } catch (err) {
      this.db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw err;
    } finally {
      this.txDepth--;
    }
  }

  private run(sql: string, ...params: SqlValue[]): { changes: number; id: number } {
    const res = this.db.prepare(sql).run(...params);
    return { changes: Number(res.changes), id: Number(res.lastInsertRowid) };
  }
  private get(sql: string, ...params: SqlValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined;
  }
  private all(sql: string, ...params: SqlValue[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[];
  }

  // ---------- seeding ----------

  /** Seed settings and fee schedules if the database is new. */
  ensureDefaults(now: number): void {
    if (!this.get('SELECT 1 FROM settings WHERE key = ?', 'settings')) {
      this.saveSettings(DEFAULT_SETTINGS);
    }
    for (const p of PLATFORMS) {
      if (!this.get('SELECT 1 FROM fee_schedules WHERE platform = ?', p)) {
        const d = DEFAULT_FEE_RULES[p];
        this.addFeeSchedule(p, d.rules, d.note, false, 0, now);
      }
    }
  }

  // ---------- settings ----------

  getSettings(): Settings {
    const r = this.get('SELECT value FROM settings WHERE key = ?', 'settings');
    const saved = r ? (JSON.parse(str(r.value)) as Partial<Settings>) : {};
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      offerTtlHours: { ...DEFAULT_SETTINGS.offerTtlHours, ...(saved.offerTtlHours ?? {}) },
      paymentWindowHours: { ...DEFAULT_SETTINGS.paymentWindowHours, ...(saved.paymentWindowHours ?? {}) },
      adapters: { ...DEFAULT_SETTINGS.adapters, ...(saved.adapters ?? {}) },
    };
  }

  saveSettings(s: Settings): void {
    this.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      'settings',
      JSON.stringify(s),
    );
  }

  // ---------- fees ----------

  addFeeSchedule(
    platform: Platform,
    rules: FeeRules,
    sourceNote: string,
    verified: boolean,
    effectiveFrom: number,
    now: number,
  ): FeeSchedule {
    const v = this.get('SELECT COALESCE(MAX(version), 0) AS v FROM fee_schedules WHERE platform = ?', platform);
    const version = num(v?.v) + 1;
    const { id } = this.run(
      'INSERT INTO fee_schedules (platform, version, effective_from, rules_json, source_note, verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      platform,
      version,
      effectiveFrom,
      JSON.stringify(rules),
      sourceNote,
      verified ? 1 : 0,
      now,
    );
    return toFeeSchedule(this.get('SELECT * FROM fee_schedules WHERE id = ?', id)!);
  }

  /** The schedule in force at `at`: the highest version whose effective date has passed. */
  currentFeeSchedule(platform: Platform, at: number): FeeSchedule {
    const r = this.get(
      'SELECT * FROM fee_schedules WHERE platform = ? AND effective_from <= ? ORDER BY effective_from DESC, version DESC LIMIT 1',
      platform,
      at,
    );
    if (!r) throw new Error(`No fee schedule for ${platform}`);
    return toFeeSchedule(r);
  }

  currentFeeRules(at: number): Record<Platform, FeeRules> {
    const out = {} as Record<Platform, FeeRules>;
    for (const p of PLATFORMS) out[p] = this.currentFeeSchedule(p, at).rules;
    return out;
  }

  listFeeSchedules(): FeeSchedule[] {
    return this.all('SELECT * FROM fee_schedules ORDER BY platform, version DESC').map(toFeeSchedule);
  }

  // ---------- items ----------

  createItem(input: NewItem, now: number): Item {
    const { id } = this.run(
      `INSERT INTO items (sku, title, description, brand, size, condition, category, photo_url, cogs_cents,
         floor_net_cents, target_net_cents, shipping_subsidy_cents, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      input.sku,
      input.title,
      input.description ?? '',
      input.brand ?? '',
      input.size ?? '',
      input.condition ?? '',
      input.category ?? '',
      input.photoUrl ?? '',
      input.cogsCents ?? 0,
      input.floorNetCents,
      input.targetNetCents,
      input.shippingSubsidyCents ?? 0,
      now,
      now,
    );
    return this.item(id)!;
  }

  updateItem(id: number, patch: Partial<NewItem>, now: number): Item {
    const map: Record<string, string> = {
      sku: 'sku',
      title: 'title',
      description: 'description',
      brand: 'brand',
      size: 'size',
      condition: 'condition',
      category: 'category',
      photoUrl: 'photo_url',
      cogsCents: 'cogs_cents',
      floorNetCents: 'floor_net_cents',
      targetNetCents: 'target_net_cents',
      shippingSubsidyCents: 'shipping_subsidy_cents',
    };
    const sets: string[] = [];
    const vals: SqlValue[] = [];
    for (const [k, col] of Object.entries(map)) {
      const v = (patch as Record<string, unknown>)[k];
      if (v !== undefined) {
        sets.push(`${col} = ?`);
        vals.push(v as SqlValue);
      }
    }
    if (sets.length) {
      sets.push('updated_at = ?');
      vals.push(now);
      this.run(`UPDATE items SET ${sets.join(', ')} WHERE id = ?`, ...vals, id);
    }
    return this.item(id)!;
  }

  setItemStatus(id: number, status: ItemStatus, now: number): void {
    this.run('UPDATE items SET status = ?, updated_at = ? WHERE id = ?', status, now, id);
  }

  item(id: number): Item | undefined {
    const r = this.get('SELECT * FROM items WHERE id = ?', id);
    return r ? toItem(r) : undefined;
  }

  itemBySku(sku: string): Item | undefined {
    const r = this.get('SELECT * FROM items WHERE sku = ?', sku);
    return r ? toItem(r) : undefined;
  }

  items(): Item[] {
    return this.all('SELECT * FROM items ORDER BY updated_at DESC, id DESC').map(toItem);
  }

  deleteItem(id: number): void {
    this.run('DELETE FROM items WHERE id = ?', id);
  }

  // ---------- listings ----------

  upsertListing(
    itemId: number,
    platform: Platform,
    fields: { externalId: string; url: string; priceCents: Cents; status: ListingStatus },
    now: number,
  ): Listing {
    this.run(
      `INSERT INTO listings (item_id, platform, external_id, url, status, list_price_cents, base_price_cents, likers, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(item_id, platform) DO UPDATE SET external_id = excluded.external_id, url = excluded.url,
         status = excluded.status, list_price_cents = excluded.list_price_cents,
         base_price_cents = excluded.base_price_cents, updated_at = excluded.updated_at`,
      itemId,
      platform,
      fields.externalId,
      fields.url,
      fields.status,
      fields.priceCents,
      fields.priceCents,
      now,
      now,
    );
    return this.listingFor(itemId, platform)!;
  }

  listing(id: number): Listing | undefined {
    const r = this.get('SELECT * FROM listings WHERE id = ?', id);
    return r ? toListing(r) : undefined;
  }

  listingFor(itemId: number, platform: Platform): Listing | undefined {
    const r = this.get('SELECT * FROM listings WHERE item_id = ? AND platform = ?', itemId, platform);
    return r ? toListing(r) : undefined;
  }

  listingByExternal(platform: Platform, externalId: string): Listing | undefined {
    const r = this.get('SELECT * FROM listings WHERE platform = ? AND external_id = ?', platform, externalId);
    return r ? toListing(r) : undefined;
  }

  listingsForItem(itemId: number): Listing[] {
    return this.all('SELECT * FROM listings WHERE item_id = ? ORDER BY platform', itemId).map(toListing);
  }

  allListings(): Listing[] {
    return this.all('SELECT * FROM listings').map(toListing);
  }

  setListingPrice(id: number, priceCents: Cents, now: number, alsoBase = false): void {
    this.run(
      `UPDATE listings SET list_price_cents = ?, ${alsoBase ? 'base_price_cents = ?,' : ''} updated_at = ? WHERE id = ?`,
      ...(alsoBase ? [priceCents, priceCents, now, id] : [priceCents, now, id]),
    );
  }

  setListingStatus(id: number, status: ListingStatus, now: number): void {
    this.run('UPDATE listings SET status = ?, updated_at = ? WHERE id = ?', status, now, id);
  }

  setListingLikers(id: number, likers: number, now: number): void {
    this.run('UPDATE listings SET likers = ?, updated_at = ? WHERE id = ?', likers, now, id);
  }

  // ---------- offers ----------

  insertOffer(
    o: Omit<Offer, 'id' | 'status' | 'counterCents' | 'windowId'> & { status?: OfferStatus },
  ): Offer | undefined {
    const existing = this.get('SELECT id FROM offers WHERE platform = ? AND external_id = ?', o.platform, o.externalId);
    if (existing) return undefined;
    const { id } = this.run(
      `INSERT INTO offers (item_id, listing_id, platform, external_id, amount_cents, net_cents, buyer, status, received_at, expires_at, round)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      o.itemId,
      o.listingId,
      o.platform,
      o.externalId,
      o.amountCents,
      o.netCents,
      o.buyer,
      o.status ?? 'pending',
      o.receivedAt,
      o.expiresAt,
      o.round,
    );
    return this.offer(id);
  }

  offer(id: number): Offer | undefined {
    const r = this.get('SELECT * FROM offers WHERE id = ?', id);
    return r ? toOffer(r) : undefined;
  }

  offerByExternal(platform: Platform, externalId: string): Offer | undefined {
    const r = this.get('SELECT * FROM offers WHERE platform = ? AND external_id = ?', platform, externalId);
    return r ? toOffer(r) : undefined;
  }

  offers(filter: { status?: OfferStatus; itemId?: number } = {}): Offer[] {
    const where: string[] = [];
    const vals: SqlValue[] = [];
    if (filter.status) {
      where.push('status = ?');
      vals.push(filter.status);
    }
    if (filter.itemId !== undefined) {
      where.push('item_id = ?');
      vals.push(filter.itemId);
    }
    const sql = `SELECT * FROM offers ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY received_at DESC`;
    return this.all(sql, ...vals).map(toOffer);
  }

  setOfferStatus(id: number, status: OfferStatus): void {
    this.run('UPDATE offers SET status = ? WHERE id = ?', status, id);
  }

  setOfferCounter(id: number, counterCents: Cents): void {
    this.run("UPDATE offers SET status = 'countered', counter_cents = ? WHERE id = ?", counterCents, id);
  }

  setOfferWindow(id: number, windowId: number): void {
    this.run('UPDATE offers SET window_id = ? WHERE id = ?', windowId, id);
  }

  setOfferNet(id: number, netCents: Cents): void {
    this.run('UPDATE offers SET net_cents = ? WHERE id = ?', netCents, id);
  }

  // ---------- windows ----------

  insertWindow(w: Omit<BidWindow, 'id' | 'status' | 'closedAt' | 'outcomeNetCents' | 'liftCents' | 'originalWithdrawn' | 'note'>): BidWindow {
    const { id } = this.run(
      `INSERT INTO windows (item_id, offer_id, status, offer_net_cents, reserve_net_cents, bump_bps, outreach, opened_at, closes_at)
       VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?)`,
      w.itemId,
      w.offerId,
      w.offerNetCents,
      w.reserveNetCents,
      w.bumpBps,
      w.outreach,
      w.openedAt,
      w.closesAt,
    );
    return this.window(id)!;
  }

  window(id: number): BidWindow | undefined {
    const r = this.get('SELECT * FROM windows WHERE id = ?', id);
    return r ? toWindow(r) : undefined;
  }

  openWindowForItem(itemId: number): BidWindow | undefined {
    const r = this.get("SELECT * FROM windows WHERE item_id = ? AND status = 'open'", itemId);
    return r ? toWindow(r) : undefined;
  }

  windows(filter: { status?: WindowStatus; itemId?: number } = {}): BidWindow[] {
    const where: string[] = [];
    const vals: SqlValue[] = [];
    if (filter.status) {
      where.push('status = ?');
      vals.push(filter.status);
    }
    if (filter.itemId !== undefined) {
      where.push('item_id = ?');
      vals.push(filter.itemId);
    }
    return this.all(
      `SELECT * FROM windows ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY opened_at DESC`,
      ...vals,
    ).map(toWindow);
  }

  /** Close an open window. Returns false if it was already closed (someone else won the race). */
  closeWindow(
    id: number,
    status: Exclude<WindowStatus, 'open'>,
    now: number,
    outcomeNetCents: Cents | null,
    note: string,
  ): boolean {
    const w = this.window(id);
    if (!w || w.status !== 'open') return false;
    const lift = outcomeNetCents === null ? null : outcomeNetCents - w.offerNetCents;
    const { changes } = this.run(
      "UPDATE windows SET status = ?, closed_at = ?, outcome_net_cents = ?, lift_cents = ?, note = ? WHERE id = ? AND status = 'open'",
      status,
      now,
      outcomeNetCents,
      lift,
      note,
      id,
    );
    return changes === 1;
  }

  markWindowOriginalWithdrawn(id: number): void {
    this.run('UPDATE windows SET original_withdrawn = 1 WHERE id = ?', id);
  }

  insertWindowPrice(p: WindowPrice): void {
    this.run(
      `INSERT INTO window_prices (window_id, listing_id, platform, gross_cents, previous_price_cents, mode, sent_count, ok, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.windowId,
      p.listingId,
      p.platform,
      p.grossCents,
      p.previousPriceCents,
      p.mode,
      p.sentCount,
      p.ok ? 1 : 0,
      p.error,
    );
  }

  windowPrices(windowId: number): WindowPrice[] {
    return this.all('SELECT * FROM window_prices WHERE window_id = ?', windowId).map(toWindowPrice);
  }

  // ---------- sales ----------

  /**
   * Record a purchase. Inside one write transaction: if the item has no completed sale it
   * becomes the winning sale and the item is marked sold; otherwise it is stored as a
   * conflict (a double-sell). The unique index backs this up even if the check is bypassed.
   */
  claimSale(s: Omit<Sale, 'id' | 'status'>, now: number): { sale: Sale; won: boolean; duplicate: boolean } {
    return this.tx(() => {
      const dup = this.get('SELECT * FROM sales WHERE platform = ? AND external_order_id = ?', s.platform, s.externalOrderId);
      if (dup) return { sale: toSale(dup), won: false, duplicate: true };
      const already = this.get("SELECT id FROM sales WHERE item_id = ? AND status = 'completed'", s.itemId);
      const status: SaleStatus = already ? 'conflict' : 'completed';
      const { id } = this.run(
        `INSERT INTO sales (item_id, listing_id, platform, external_order_id, gross_cents, net_cents, buyer, sold_at, status, window_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        s.itemId,
        s.listingId,
        s.platform,
        s.externalOrderId,
        s.grossCents,
        s.netCents,
        s.buyer,
        s.soldAt,
        status,
        s.windowId,
      );
      if (status === 'completed') {
        this.run("UPDATE items SET status = 'sold', updated_at = ? WHERE id = ?", now, s.itemId);
        this.run("UPDATE listings SET status = 'sold', updated_at = ? WHERE id = ?", now, s.listingId);
      }
      return { sale: toSale(this.get('SELECT * FROM sales WHERE id = ?', id)!), won: status === 'completed', duplicate: false };
    });
  }

  sales(filter: { itemId?: number; status?: SaleStatus } = {}): Sale[] {
    const where: string[] = [];
    const vals: SqlValue[] = [];
    if (filter.itemId !== undefined) {
      where.push('item_id = ?');
      vals.push(filter.itemId);
    }
    if (filter.status) {
      where.push('status = ?');
      vals.push(filter.status);
    }
    return this.all(
      `SELECT * FROM sales ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sold_at DESC`,
      ...vals,
    ).map(toSale);
  }

  // ---------- delists ----------

  insertDelist(saleId: number, listingId: number, platform: Platform, requestedAt: number): number {
    return this.run(
      'INSERT INTO delists (sale_id, listing_id, platform, requested_at) VALUES (?, ?, ?, ?)',
      saleId,
      listingId,
      platform,
      requestedAt,
    ).id;
  }

  finishDelist(id: number, completedAt: number, latencyMs: number, ok: boolean, error: string | null): void {
    this.run(
      'UPDATE delists SET completed_at = ?, latency_ms = ?, ok = ?, error = ? WHERE id = ?',
      completedAt,
      latencyMs,
      ok ? 1 : 0,
      error,
      id,
    );
  }

  delistsForSale(saleId: number): Delist[] {
    return this.all('SELECT * FROM delists WHERE sale_id = ?', saleId).map(toDelist);
  }

  allDelists(): Delist[] {
    return this.all('SELECT * FROM delists').map(toDelist);
  }

  // ---------- outbound actions ----------

  /**
   * Record an outbound action before it is sent. Throws FloorGuardError if the database
   * refuses it because its net payout is below the item's floor.
   */
  insertAction(a: {
    itemId: number;
    listingId: number | null;
    platform: Platform;
    kind: ActionKind;
    amountCents: Cents | null;
    netCents: Cents | null;
    windowId?: number | null;
    offerId?: number | null;
    now: number;
  }): number {
    try {
      return this.run(
        `INSERT INTO actions (item_id, listing_id, platform, kind, amount_cents, net_cents, status, created_at, window_id, offer_id)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        a.itemId,
        a.listingId,
        a.platform,
        a.kind,
        a.amountCents,
        a.netCents,
        a.now,
        a.windowId ?? null,
        a.offerId ?? null,
      ).id;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('FLOOR_GUARD')) throw new FloorGuardError(msg.replace(/^.*FLOOR_GUARD:\s*/, ''));
      throw err;
    }
  }

  finishAction(id: number, ok: boolean, error: string | null, now: number): void {
    this.run(
      'UPDATE actions SET status = ?, error = ?, completed_at = ? WHERE id = ?',
      ok ? 'ok' : 'failed',
      error,
      now,
      id,
    );
  }

  actions(filter: { itemId?: number; limit?: number } = {}): OutboundAction[] {
    const where = filter.itemId !== undefined ? 'WHERE item_id = ?' : '';
    const vals: SqlValue[] = filter.itemId !== undefined ? [filter.itemId] : [];
    return this.all(
      `SELECT * FROM actions ${where} ORDER BY id DESC LIMIT ${Math.max(1, Math.min(filter.limit ?? 200, 1000))}`,
      ...vals,
    ).map(toAction);
  }

  countPublicDrops(itemId: number, since: number): number {
    const r = this.get(
      "SELECT COUNT(DISTINCT window_id) AS n FROM actions WHERE item_id = ? AND kind = 'update_price' AND window_id IS NOT NULL AND status = 'ok' AND created_at >= ? AND amount_cents < (SELECT base_price_cents FROM listings WHERE listings.id = actions.listing_id)",
      itemId,
      since,
    );
    return num(r?.n ?? 0);
  }

  // ---------- notifications ----------

  insertNotification(
    n: { kind: string; title: string; body: string; actions?: NotificationAction[]; data?: Record<string, unknown> },
    now: number,
  ): AppNotification {
    const { id } = this.run(
      'INSERT INTO notifications (kind, title, body, actions_json, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      n.kind,
      n.title,
      n.body,
      JSON.stringify(n.actions ?? []),
      JSON.stringify(n.data ?? {}),
      now,
    );
    return this.notification(id)!;
  }

  notification(id: number): AppNotification | undefined {
    const r = this.get('SELECT * FROM notifications WHERE id = ?', id);
    return r ? toNotification(r) : undefined;
  }

  notifications(limit = 100): AppNotification[] {
    return this.all('SELECT * FROM notifications ORDER BY id DESC LIMIT ?', limit).map(toNotification);
  }

  markNotificationRead(id: number, now: number): void {
    this.run('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?', now, id);
  }

  resolveNotification(id: number, now: number): void {
    this.run(
      'UPDATE notifications SET resolved_at = COALESCE(resolved_at, ?), read_at = COALESCE(read_at, ?) WHERE id = ?',
      now,
      now,
      id,
    );
  }

  markAllNotificationsRead(now: number): void {
    this.run('UPDATE notifications SET read_at = ? WHERE read_at IS NULL', now);
  }

  /** Resolve every unresolved notification whose data points at this offer or window. */
  resolveNotifications(key: 'offerId' | 'windowId', id: number, now: number): void {
    this.run(
      `UPDATE notifications SET resolved_at = ? WHERE resolved_at IS NULL AND json_extract(data_json, '$.${key}') = ?`,
      now,
      id,
    );
  }

  // ---------- activity ----------

  logEvent(type: string, itemId: number | null, message: string, data: Record<string, unknown>, now: number): ActivityEvent {
    const { id } = this.run(
      'INSERT INTO events (ts, type, item_id, message, data_json) VALUES (?, ?, ?, ?, ?)',
      now,
      type,
      itemId,
      message,
      JSON.stringify(data),
    );
    return toEvent(this.get('SELECT * FROM events WHERE id = ?', id)!);
  }

  events(filter: { itemId?: number; limit?: number } = {}): ActivityEvent[] {
    const where = filter.itemId !== undefined ? 'WHERE item_id = ?' : '';
    const vals: SqlValue[] = filter.itemId !== undefined ? [filter.itemId] : [];
    return this.all(
      `SELECT * FROM events ${where} ORDER BY id DESC LIMIT ${Math.max(1, Math.min(filter.limit ?? 200, 1000))}`,
      ...vals,
    ).map(toEvent);
  }

  // ---------- timers ----------

  setTimer(kind: string, refId: number, fireAt: number): void {
    this.run(
      'INSERT INTO timers (kind, ref_id, fire_at, done) VALUES (?, ?, ?, 0) ON CONFLICT(kind, ref_id) DO UPDATE SET fire_at = excluded.fire_at, done = 0',
      kind,
      refId,
      fireAt,
    );
  }

  finishTimer(kind: string, refId: number): void {
    this.run('UPDATE timers SET done = 1 WHERE kind = ? AND ref_id = ?', kind, refId);
  }

  pendingTimers(): Array<{ kind: string; refId: number; fireAt: number }> {
    return this.all('SELECT * FROM timers WHERE done = 0').map((r) => ({
      kind: str(r.kind),
      refId: num(r.ref_id),
      fireAt: num(r.fire_at),
    }));
  }

  // ---------- reset ----------

  wipe(): void {
    this.db.exec(`
      DELETE FROM timers; DELETE FROM events; DELETE FROM notifications; DELETE FROM actions;
      DELETE FROM delists; DELETE FROM sales; DELETE FROM window_prices; DELETE FROM offers;
      DELETE FROM windows; DELETE FROM listings; DELETE FROM items;
    `);
  }
}
