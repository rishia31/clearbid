import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FloorGuardError } from '../server/db/store.ts';
import { fleece, listing, offer, setup } from './helpers.ts';

test('race: two purchases at the same moment, exactly one sale completes', async () => {
  const env = setup();
  const item = await fleece(env);
  const merc = listing(env, item.id, 'mercari');
  const posh = listing(env, item.id, 'poshmark');
  // Both buyers check out before ClearBid can delist anything.
  env.sim.attemptPurchase('mercari', merc.externalId, merc.listPriceCents, 'buyer_a');
  env.sim.attemptPurchase('poshmark', posh.externalId, posh.listPriceCents, 'buyer_b');
  await env.clock.advance(0);
  const sales = env.store.sales({ itemId: item.id });
  assert.equal(sales.filter((s) => s.status === 'completed').length, 1);
  assert.equal(sales.filter((s) => s.status === 'conflict').length, 1);
  assert.equal(sales.find((s) => s.status === 'completed')!.platform, 'mercari');
  assert.ok(env.notifications.some((n) => n.kind === 'double_sell'));
  assert.equal(env.engine.metrics().doubleSells, 1);
});

test('race: purchases after the first sale are blocked by the delist', async () => {
  const env = setup();
  const item = await fleece(env);
  const merc = listing(env, item.id, 'mercari');
  const posh = listing(env, item.id, 'poshmark');
  env.sim.attemptPurchase('mercari', merc.externalId, merc.listPriceCents, 'buyer_a');
  await env.clock.advance(0);
  assert.equal(env.sim.attemptPurchase('poshmark', posh.externalId, posh.listPriceCents, 'buyer_b'), false);
  assert.equal(env.store.sales({ itemId: item.id }).length, 1);
});

test('database: a second completed sale for an item is impossible even bypassing the engine', async () => {
  const env = setup();
  const item = await fleece(env);
  const l = listing(env, item.id, 'ebay');
  env.store.db
    .prepare("INSERT INTO sales (item_id, listing_id, platform, external_order_id, gross_cents, net_cents, sold_at, status) VALUES (?, ?, 'ebay', 'x1', 1, 1, 0, 'completed')")
    .run(item.id, l.id);
  assert.throws(() =>
    env.store.db
      .prepare("INSERT INTO sales (item_id, listing_id, platform, external_order_id, gross_cents, net_cents, sold_at, status) VALUES (?, ?, 'ebay', 'x2', 1, 1, 0, 'completed')")
      .run(item.id, l.id),
  );
});

test('floor guard: the database refuses an action below the floor', async () => {
  const env = setup();
  const item = await fleece(env);
  assert.throws(
    () =>
      env.store.insertAction({ itemId: item.id, listingId: null, platform: 'ebay', kind: 'accept_offer', amountCents: 3000, netCents: 3199, now: 0 }),
    FloorGuardError,
  );
  assert.throws(
    () => env.store.insertAction({ itemId: item.id, listingId: null, platform: 'ebay', kind: 'counter_offer', amountCents: 3000, netCents: null, now: 0 }),
    FloorGuardError,
  );
  // At the floor is fine.
  env.store.insertAction({ itemId: item.id, listingId: null, platform: 'ebay', kind: 'accept_offer', amountCents: 3000, netCents: 3200, now: 0 });
});

test('floor guard: a manual counter below the floor never reaches the marketplace', async () => {
  const env = setup();
  const item = await fleece(env);
  const o = await offer(env, item.id, 'poshmark', 2500);
  await assert.rejects(env.engine.counterOffer(o.id, 3000), /below your \$32\.00 floor/); // $30 nets $24
  assert.equal(env.store.offer(o.id)!.status, 'pending');
  const simOffer = env.sim.snapshot().offers.find((x) => x.externalId === o.externalId)!;
  assert.equal(simOffer.status, 'pending');
});

test('floor guard: accepting below the floor is blocked', async () => {
  const env = setup();
  const item = await fleece(env);
  const o = await offer(env, item.id, 'poshmark', 3000); // nets $24
  await assert.rejects(env.engine.acceptOffer(o.id), /below your \$32\.00 floor/);
  assert.equal(env.store.item(item.id)!.status, 'active');
  assert.ok(env.store.listingsForItem(item.id).every((l) => l.status === 'active'));
});

test('floor guard: a price change below the floor is blocked', async () => {
  const env = setup();
  const item = await fleece(env);
  const posh = listing(env, item.id, 'poshmark');
  await assert.rejects(env.engine.setPrice(posh.id, 3500), /below your \$32\.00 floor/); // nets $28
  assert.equal(env.store.listing(posh.id)!.listPriceCents, posh.listPriceCents);
  const ok = await env.engine.setPrice(posh.id, 4000); // nets exactly $32
  assert.equal(ok.listPriceCents, 4000);
});

test('publishing defaults to the target price rounded up, per platform', async () => {
  const env = setup();
  const item = await fleece(env, ['ebay', 'poshmark', 'mercari', 'depop', 'grailed']);
  const prices = Object.fromEntries(env.store.listingsForItem(item.id).map((l) => [l.platform, l.listPriceCents]));
  assert.deepEqual(prices, { depop: 4700, ebay: 5300, grailed: 5200, mercari: 5000, poshmark: 5700 });
});

test('a failed delist after a sale is reported, not swallowed', async () => {
  const env = setup();
  const item = await fleece(env);
  const merc = listing(env, item.id, 'mercari');
  env.sim.failureRate = 1;
  env.sim.attemptPurchase('mercari', merc.externalId, merc.listPriceCents, 'buyer_a');
  await env.clock.advance(0);
  assert.equal(env.store.item(item.id)!.status, 'sold');
  assert.ok(env.notifications.filter((n) => n.kind === 'delist_failed').length >= 1);
  assert.ok(env.store.listingsForItem(item.id).some((l) => l.status === 'error'));
});
