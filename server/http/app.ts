import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ScaledClock } from '../domain/clock.ts';
import { feeBreakdown, grossForNet } from '../domain/fees.ts';
import { PLATFORMS } from '../domain/types.ts';
import type { Cents, FeeRules, OutreachMode, Platform, Settings } from '../domain/types.ts';
import type { BridgeHub } from '../adapters/extension/bridge.ts';
import type { SimMarket } from '../adapters/simulator/simMarket.ts';
import { FloorGuardError } from '../db/store.ts';
import type { Engine, WindowOverrides } from '../engine/engine.ts';
import { importCsv } from '../engine/importCsv.ts';
import { UserError } from '../engine/support.ts';
import { DEMO_CSV } from '../seed.ts';

export interface AppDeps {
  engine: Engine;
  sim: SimMarket;
  clock: ScaledClock;
  hub: BridgeHub;
  serveWeb: boolean;
  applySettings: (s: Settings) => string[];
  resetDemo: (seed: boolean) => Promise<void>;
  warnings: () => string[];
}

// ---------- input helpers ----------

function intParam(req: Request, name: string): number {
  const v = Number(req.params[name]);
  if (!Number.isInteger(v) || v <= 0) throw new UserError(`Bad ${name}`);
  return v;
}

function cents(v: unknown, name: string, opts: { optional?: boolean; min?: number } = {}): Cents | undefined {
  if (v === undefined || v === null || v === '') {
    if (opts.optional) return undefined;
    throw new UserError(`${name} is required`);
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < (opts.min ?? 0)) throw new UserError(`${name} must be a whole number of cents${opts.min ? ` of at least ${opts.min}` : ''}`);
  return n;
}

function platform(v: unknown): Platform {
  if (typeof v !== 'string' || !(PLATFORMS as readonly string[]).includes(v)) throw new UserError(`Unknown platform ${String(v)}`);
  return v as Platform;
}

function platforms(v: unknown): Platform[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new UserError('platforms must be a list');
  return v.map(platform);
}

function overrides(src: Record<string, unknown>): WindowOverrides {
  const o: WindowOverrides = {};
  if (src.windowMinutes !== undefined && src.windowMinutes !== '') o.windowMinutes = Number(src.windowMinutes);
  if (src.bumpBps !== undefined && src.bumpBps !== '') o.bumpBps = Number(src.bumpBps);
  if (src.outreach !== undefined && src.outreach !== '') {
    if (!['private', 'public', 'both'].includes(String(src.outreach))) throw new UserError('outreach must be private, public or both');
    o.outreach = src.outreach as OutreachMode;
  }
  for (const [k, v] of Object.entries(o)) if (typeof v === 'number' && !Number.isFinite(v)) throw new UserError(`Bad ${k}`);
  return o;
}

function itemFields(b: Record<string, unknown>) {
  const s = (k: string) => (b[k] === undefined ? undefined : String(b[k]));
  return {
    sku: s('sku'),
    title: s('title'),
    description: s('description'),
    brand: s('brand'),
    size: s('size'),
    condition: s('condition'),
    category: s('category'),
    photoUrl: s('photoUrl'),
    cogsCents: cents(b.cogsCents, 'cogsCents', { optional: true }),
    floorNetCents: cents(b.floorNetCents, 'floorNetCents', { optional: true }),
    targetNetCents: cents(b.targetNetCents, 'targetNetCents', { optional: true }),
    shippingSubsidyCents: cents(b.shippingSubsidyCents, 'shippingSubsidyCents', { optional: true }),
  };
}

function validateSettings(input: Settings): Settings {
  const n = (v: unknown, name: string, min: number, max: number) => {
    const x = Number(v);
    if (!Number.isFinite(x) || x < min || x > max) throw new UserError(`${name} must be between ${min} and ${max}`);
    return x;
  };
  const out: Settings = {
    windowShareBps: n(input.windowShareBps, 'Window share', 100, 10_000),
    windowCapMinutes: n(input.windowCapMinutes, 'Window cap', 5, 72 * 60),
    windowExpiryBufferMinutes: n(input.windowExpiryBufferMinutes, 'Expiry buffer', 0, 24 * 60),
    windowMinMinutes: n(input.windowMinMinutes, 'Minimum window', 1, 24 * 60),
    minBumpBps: n(input.minBumpBps, 'Minimum bump', 500, 10_000), // the spec's floor: at least 5%
    likersPerStep: n(input.likersPerStep, 'Likers per step', 1, 1000),
    bumpPerStepBps: n(input.bumpPerStepBps, 'Bump per step', 0, 5000),
    defaultOutreach: ['private', 'public', 'both'].includes(input.defaultOutreach) ? input.defaultOutreach : 'private',
    maxPublicDropsPerWeek: n(input.maxPublicDropsPerWeek, 'Public drops per week', 0, 50),
    offerTtlHours: {} as Settings['offerTtlHours'],
    paymentWindowHours: {} as Settings['paymentWindowHours'],
    adapters: {} as Settings['adapters'],
  };
  for (const p of PLATFORMS) {
    out.offerTtlHours[p] = n(input.offerTtlHours?.[p], `${p} offer lifetime`, 1, 24 * 14);
    out.paymentWindowHours[p] = n(input.paymentWindowHours?.[p], `${p} payment window`, 0.1, 24 * 14);
    const a = input.adapters?.[p];
    if (!['sim', 'ebay', 'extension', 'off'].includes(a)) throw new UserError(`Bad adapter for ${p}`);
    out.adapters[p] = a;
  }
  return out;
}

function validateRules(r: FeeRules): FeeRules {
  const n = (v: unknown, name: string) => {
    const x = Number(v);
    if (!Number.isInteger(x) || x < 0) throw new UserError(`${name} must be a non-negative whole number`);
    return x;
  };
  const out: FeeRules = {
    percentBps: n(r.percentBps, 'percentBps'),
    fixedCents: n(r.fixedCents, 'fixedCents'),
    processingBps: n(r.processingBps, 'processingBps'),
    processingFixedCents: n(r.processingFixedCents, 'processingFixedCents'),
  };
  if (out.percentBps + out.processingBps >= 10_000) throw new UserError('Fees must total less than 100%');
  if (r.smallSale && r.smallSale.thresholdCents) {
    out.smallSale = { thresholdCents: n(r.smallSale.thresholdCents, 'threshold') };
    if (r.smallSale.flatFeeCents !== undefined && r.smallSale.flatFeeCents !== null) out.smallSale.flatFeeCents = n(r.smallSale.flatFeeCents, 'flatFeeCents');
    if (r.smallSale.fixedCents !== undefined && r.smallSale.fixedCents !== null) out.smallSale.fixedCents = n(r.smallSale.fixedCents, 'small fixedCents');
  }
  return out;
}

// ---------- the app ----------

export function createApp(deps: AppDeps): express.Express {
  const { engine, sim, clock } = deps;
  const store = engine.store;
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const api = express.Router();

  const simOnly = (p: Platform) => {
    if (store.getSettings().adapters[p] !== 'sim') throw new UserError(`${p} is not running on the simulator.`);
  };

  const itemDetail = (id: number) => {
    const item = store.item(id);
    if (!item) throw new UserError('Item not found', 404);
    const now = engine.now();
    const rules = store.currentFeeRules(now);
    const listings = store.listingsForItem(id).map((l) => ({
      ...l,
      ...feeBreakdown(l.listPriceCents, rules[l.platform], item.shippingSubsidyCents),
    }));
    const windows = store.windows({ itemId: id }).map((w) => ({ ...w, prices: store.windowPrices(w.id) }));
    const sales = store.sales({ itemId: id }).map((s) => ({ ...s, delists: store.delistsForSale(s.id) }));
    const quotes = PLATFORMS.map((p) => ({
      platform: p,
      enabled: engine.adapters.has(p),
      targetPriceCents: engine.defaultPrice(item, p),
      floorPriceCents: grossForNet(item.floorNetCents, rules[p], item.shippingSubsidyCents),
    }));
    return {
      item,
      listings,
      offers: store.offers({ itemId: id }),
      windows,
      sales,
      quotes,
      actions: store.actions({ itemId: id, limit: 100 }),
      events: store.events({ itemId: id, limit: 100 }),
    };
  };

  // ----- app state -----

  api.get('/bootstrap', (_req, res) => {
    res.json({
      now: engine.now(),
      speed: clock.speed,
      settings: store.getSettings(),
      adapters: engine.adapters.describe(),
      warnings: deps.warnings(),
      bridge: deps.hub.status(),
    });
  });

  api.get('/clock', (_req, res) => {
    res.json({ now: engine.now(), speed: clock.speed });
  });

  api.get('/dashboard', (_req, res) => {
    const items = store.items();
    const counts: Record<string, number> = {};
    for (const i of items) counts[i.status] = (counts[i.status] ?? 0) + 1;
    const open = store.windows({ status: 'open' }).map((w) => ({
      ...w,
      item: store.item(w.itemId),
      offer: store.offer(w.offerId),
      prices: store.windowPrices(w.id),
    }));
    res.json({
      now: engine.now(),
      metrics: engine.metrics(),
      counts,
      pendingOffers: store.offers({ status: 'pending' }).length,
      openWindows: open,
      recentSales: store.sales().slice(0, 8).map((s) => ({ ...s, item: store.item(s.itemId) })),
      events: store.events({ limit: 15 }),
    });
  });

  // ----- items and listings -----

  api.get('/items', (_req, res) => {
    const items = store.items().map((item) => ({
      ...item,
      listings: store.listingsForItem(item.id),
      pendingOffers: store.offers({ itemId: item.id, status: 'pending' }).length,
      openWindow: store.openWindowForItem(item.id) ?? null,
    }));
    res.json(items);
  });

  api.post('/items', async (req, res) => {
    const f = itemFields(req.body ?? {});
    if (!f.sku || !f.title || f.floorNetCents === undefined || f.targetNetCents === undefined) {
      throw new UserError('SKU, title, floor and target are required.');
    }
    const item = engine.createItem({ ...f, sku: f.sku, title: f.title, floorNetCents: f.floorNetCents, targetNetCents: f.targetNetCents });
    const pubs = platforms(req.body?.publish);
    const prices: Partial<Record<Platform, Cents>> = {};
    for (const [k, v] of Object.entries((req.body?.prices ?? {}) as Record<string, unknown>)) {
      const c = cents(v, `${k} price`, { optional: true, min: 1 });
      if (c !== undefined) prices[platform(k)] = c;
    }
    const results = pubs.length ? await engine.publish(item.id, pubs, prices) : [];
    res.status(201).json({ item: store.item(item.id), results });
  });

  api.get('/items/:id', (req, res) => {
    res.json(itemDetail(intParam(req, 'id')));
  });

  api.patch('/items/:id', (req, res) => {
    const f = itemFields(req.body ?? {});
    res.json(engine.updateItem(intParam(req, 'id'), f));
  });

  api.delete('/items/:id', (req, res) => {
    engine.deleteItem(intParam(req, 'id'));
    res.status(204).end();
  });

  api.post('/items/:id/publish', async (req, res) => {
    const prices: Partial<Record<Platform, Cents>> = {};
    for (const [k, v] of Object.entries((req.body?.prices ?? {}) as Record<string, unknown>)) {
      const c = cents(v, `${k} price`, { optional: true, min: 1 });
      if (c !== undefined) prices[platform(k)] = c;
    }
    res.json(await engine.publish(intParam(req, 'id'), platforms(req.body?.platforms), prices));
  });

  api.post('/items/:id/end', async (req, res) => {
    await engine.endItem(intParam(req, 'id'));
    res.json(itemDetail(intParam(req, 'id')));
  });

  api.post('/items/:id/relist', async (req, res) => {
    await engine.relistItem(intParam(req, 'id'));
    res.json(itemDetail(intParam(req, 'id')));
  });

  api.post('/listings/:id/price', async (req, res) => {
    res.json(await engine.setPrice(intParam(req, 'id'), cents(req.body?.priceCents, 'priceCents', { min: 1 })!));
  });

  api.get('/import/sample', (_req, res) => {
    res.type('text/csv').send(DEMO_CSV);
  });

  api.post('/import', async (req, res) => {
    if (typeof req.body?.csv !== 'string') throw new UserError('Send the CSV text as "csv".');
    res.json(await importCsv(engine, req.body.csv, platforms(req.body.publishTo)));
  });

  // ----- offers -----

  api.get('/offers', (req, res) => {
    if (req.query.view === 'all') {
      res.json(store.offers().map((o) => ({ ...o, item: store.item(o.itemId) })));
    } else {
      res.json(engine.inbox());
    }
  });

  api.get('/offers/:id', (req, res) => {
    const offer = store.offer(intParam(req, 'id'));
    if (!offer) throw new UserError('Offer not found', 404);
    const item = store.item(offer.itemId)!;
    const rules = store.currentFeeRules(engine.now());
    res.json({
      offer,
      item,
      breakdown: feeBreakdown(offer.amountCents, rules[offer.platform], item.shippingSubsidyCents),
      window: offer.windowId ? { ...store.window(offer.windowId)!, prices: store.windowPrices(offer.windowId) } : null,
      history: store.offers({ itemId: item.id }).filter((o) => o.id !== offer.id),
    });
  });

  api.get('/offers/:id/plan', (req, res) => {
    res.json(engine.plan(intParam(req, 'id'), overrides(req.query as Record<string, unknown>)));
  });

  api.post('/offers/:id/shop', async (req, res) => {
    res.json(await engine.openWindow(intParam(req, 'id'), overrides(req.body ?? {})));
  });

  api.post('/offers/:id/accept', async (req, res) => {
    await engine.acceptOffer(intParam(req, 'id'));
    res.json(store.offer(intParam(req, 'id')));
  });

  api.post('/offers/:id/decline', async (req, res) => {
    await engine.declineOffer(intParam(req, 'id'));
    res.json(store.offer(intParam(req, 'id')));
  });

  api.post('/offers/:id/counter', async (req, res) => {
    res.json(await engine.counterOffer(intParam(req, 'id'), cents(req.body?.amountCents, 'amountCents', { optional: true, min: 1 })));
  });

  // ----- windows -----

  api.get('/windows', (req, res) => {
    const status = typeof req.query.status === 'string' ? (req.query.status as never) : undefined;
    res.json(
      store.windows({ status }).map((w) => ({
        ...w,
        item: store.item(w.itemId),
        offer: store.offer(w.offerId),
        prices: store.windowPrices(w.id),
      })),
    );
  });

  api.post('/windows/:id/cancel', async (req, res) => {
    await engine.cancelWindow(intParam(req, 'id'), Boolean(req.body?.acceptOriginal));
    res.json(store.window(intParam(req, 'id')));
  });

  // ----- sales, metrics, activity -----

  api.get('/sales', (_req, res) => {
    res.json(store.sales().map((s) => ({ ...s, item: store.item(s.itemId), delists: store.delistsForSale(s.id) })));
  });

  api.get('/metrics', (_req, res) => {
    res.json(engine.metrics());
  });

  api.get('/events', (req, res) => {
    const itemId = req.query.itemId ? Number(req.query.itemId) : undefined;
    res.json(store.events({ itemId, limit: Number(req.query.limit ?? 200) }));
  });

  api.get('/actions', (req, res) => {
    const itemId = req.query.itemId ? Number(req.query.itemId) : undefined;
    res.json(store.actions({ itemId, limit: Number(req.query.limit ?? 200) }));
  });

  // ----- notifications -----

  api.get('/notifications', (_req, res) => {
    res.json(store.notifications(100));
  });

  api.post('/notifications/read-all', (_req, res) => {
    store.markAllNotificationsRead(engine.now());
    res.json({ ok: true });
  });

  api.post('/notifications/:id/read', (req, res) => {
    store.markNotificationRead(intParam(req, 'id'), engine.now());
    res.json({ ok: true });
  });

  api.post('/notifications/:id/action', async (req, res) => {
    const action = String(req.body?.action ?? '');
    res.json({ message: await engine.notificationAction(intParam(req, 'id'), action) });
  });

  // ----- fees -----

  api.get('/fees', (_req, res) => {
    const now = engine.now();
    res.json({
      current: PLATFORMS.map((p) => store.currentFeeSchedule(p, now)),
      history: store.listFeeSchedules(),
    });
  });

  api.post('/fees', (req, res) => {
    const p = platform(req.body?.platform);
    const rules = validateRules(req.body?.rules ?? {});
    const effectiveFrom = req.body?.effectiveFrom ? Number(req.body.effectiveFrom) : engine.now();
    const sched = store.addFeeSchedule(p, rules, String(req.body?.sourceNote ?? ''), Boolean(req.body?.verified), effectiveFrom, engine.now());
    store.logEvent('fees_updated', null, `New ${p} fee schedule v${sched.version}.`, {}, engine.now());
    engine.bus.emit({ type: 'change', scope: 'fees' });
    res.status(201).json(sched);
  });

  api.get('/calc', (req, res) => {
    const rules = store.currentFeeRules(engine.now());
    const subsidy = cents(req.query.subsidyCents, 'subsidyCents', { optional: true }) ?? 0;
    if (req.query.netCents !== undefined) {
      const net = cents(req.query.netCents, 'netCents')!;
      res.json(
        PLATFORMS.map((p) => {
          const gross = grossForNet(net, rules[p], subsidy);
          return { platform: p, ...feeBreakdown(gross, rules[p], subsidy) };
        }),
      );
    } else {
      const gross = cents(req.query.grossCents, 'grossCents')!;
      res.json(PLATFORMS.map((p) => ({ platform: p, ...feeBreakdown(gross, rules[p], subsidy) })));
    }
  });

  // ----- settings -----

  api.get('/settings', (_req, res) => {
    res.json({ settings: store.getSettings(), adapters: engine.adapters.describe(), warnings: deps.warnings() });
  });

  api.put('/settings', (req, res) => {
    const s = validateSettings({ ...store.getSettings(), ...(req.body ?? {}) });
    store.saveSettings(s);
    const warnings = deps.applySettings(s);
    engine.bus.emit({ type: 'change', scope: 'settings' });
    res.json({ settings: s, adapters: engine.adapters.describe(), warnings });
  });

  // ----- simulator controls -----

  api.get('/sim', (_req, res) => {
    res.json({ ...sim.snapshot(), speed: clock.speed, now: engine.now() });
  });

  api.post('/sim/speed', (req, res) => {
    const speed = Number(req.body?.speed);
    if (!(speed >= 1 && speed <= 3600)) throw new UserError('Speed must be between 1 and 3600');
    clock.setSpeed(speed);
    engine.bus.emit({ type: 'change', scope: 'clock' });
    res.json({ speed: clock.speed, now: engine.now() });
  });

  api.post('/sim/auto', (req, res) => {
    sim.setAuto(Boolean(req.body?.enabled));
    engine.bus.emit({ type: 'change', scope: 'sim' });
    res.json({ auto: sim.auto });
  });

  api.post('/sim/config', (req, res) => {
    if (req.body?.latencyMs) {
      const [lo, hi] = (req.body.latencyMs as unknown[]).map(Number);
      if (!(lo! >= 0 && hi! >= lo! && hi! <= 10_000)) throw new UserError('Latency must be 0 to 10000 ms, low then high');
      sim.latencyMs = [lo!, hi!];
    }
    if (req.body?.failureRate !== undefined) {
      const f = Number(req.body.failureRate);
      if (!(f >= 0 && f <= 1)) throw new UserError('Failure rate must be between 0 and 1');
      sim.failureRate = f;
    }
    res.json({ latencyMs: sim.latencyMs, failureRate: sim.failureRate });
  });

  const simListing = (body: Record<string, unknown>) => {
    const p = platform(body.platform);
    simOnly(p);
    const itemId = Number(body.itemId);
    const l = store.listingFor(itemId, p);
    if (!l) throw new UserError(`Item ${itemId} is not listed on ${p}.`);
    return l;
  };

  api.post('/sim/offer', (req, res) => {
    const l = simListing(req.body ?? {});
    const amount = cents(req.body?.amountCents, 'amountCents', { min: 100 })!;
    const o = sim.createOffer(l.platform, l.externalId, amount, req.body?.buyer ? String(req.body.buyer) : undefined);
    res.json({ externalId: o.externalId });
  });

  api.post('/sim/purchase', (req, res) => {
    const l = simListing(req.body ?? {});
    const snap = sim.snapshot().listings.find((x) => x.externalId === l.externalId);
    const amount = cents(req.body?.amountCents, 'amountCents', { optional: true, min: 100 }) ?? snap?.priceCents ?? l.listPriceCents;
    const ok = sim.attemptPurchase(l.platform, l.externalId, amount, req.body?.buyer ? String(req.body.buyer) : `buyer_${Math.floor(Math.random() * 900 + 100)}`, {
      belowList: true,
    });
    if (!ok) throw new UserError(`That listing isn't for sale on the ${l.platform} simulator right now.`);
    res.json({ ok });
  });

  api.post('/sim/likers', (req, res) => {
    const l = simListing(req.body ?? {});
    const n = Number(req.body?.count ?? 1);
    if (!(Number.isInteger(n) && n >= 1 && n <= 100)) throw new UserError('count must be 1 to 100');
    res.json({ likers: sim.addLikers(l.platform, l.externalId, n) });
  });

  api.post('/sim/withdraw', (req, res) => {
    const offer = store.offer(Number(req.body?.offerId));
    if (!offer) throw new UserError('Offer not found', 404);
    simOnly(offer.platform);
    if (!sim.withdrawOffer(offer.externalId)) throw new UserError('That offer is not pending on the simulator.');
    res.json({ ok: true });
  });

  api.post('/sim/reset', async (req, res) => {
    await deps.resetDemo(req.body?.seed !== false);
    res.json({ ok: true });
  });

  api.use((_req, _res) => {
    throw new UserError('Not found', 404);
  });

  app.use('/api', api);

  // Built web app (npm run build), if present.
  const dist = resolve('dist');
  if (deps.serveWeb && existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^(?!\/api|\/ws|\/bridge).*/, (_req, res) => res.sendFile(resolve(dist, 'index.html')));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof UserError) {
      res.status(err.status).json({ error: err.message });
    } else if (err instanceof FloorGuardError) {
      res.status(422).json({ error: `Blocked by the floor guard: ${err.message}` });
    } else if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'Malformed JSON' });
    } else {
      console.error('[http]', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Server error' });
    }
  });

  return app;
}
