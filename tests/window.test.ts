import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, MINUTE } from '../server/domain/clock.ts';
import { fleece, listing, offer, setup } from './helpers.ts';

test('plan: the spec example ($40 eBay offer, 3 likers elsewhere)', async () => {
  const env = setup();
  const item = await fleece(env);
  env.sim.addLikers('poshmark', listing(env, item.id, 'poshmark').externalId, 2);
  env.sim.addLikers('mercari', listing(env, item.id, 'mercari').externalId, 1);
  await env.clock.advance(0);
  const o = await offer(env, item.id, 'ebay', 4000);
  const plan = env.engine.plan(o.id);
  assert.equal(plan.eligible, true);
  assert.equal(plan.offerNetCents, 3416);
  assert.equal(plan.bumpBps, 500);
  assert.equal(plan.reserveNetCents, 3587);
  assert.equal(plan.windowMinutes, 360);
  const byPlatform = Object.fromEntries(plan.prices.map((p) => [p.platform, p]));
  assert.equal(byPlatform.mercari!.grossCents, 3986);
  assert.equal(byPlatform.poshmark!.grossCents, 4484);
  assert.equal(byPlatform.mercari!.action, 'private_offer');
  // The seller got a "Shop it" notification.
  const n = env.notifications.find((x) => x.kind === 'offer_shop');
  assert.ok(n);
  assert.match(n.title, /\$40\.00 offer on eBay → nets you \$34\.16/);
  assert.match(n.body, /\$35\.87/);
});

test('window opens: private offers go out and the item is in a window', async () => {
  const env = setup();
  const item = await fleece(env);
  const o = await offer(env, item.id, 'ebay', 4000);
  const w = await env.engine.openWindow(o.id);
  assert.equal(w.status, 'open');
  assert.equal(env.store.item(item.id)!.status, 'in_window');
  const prices = env.store.windowPrices(w.id);
  assert.equal(prices.length, 2);
  assert.ok(prices.every((p) => p.mode === 'private' && p.ok));
  const sent = env.store.actions({ itemId: item.id }).filter((a) => a.kind === 'private_offer');
  assert.equal(sent.length, 2);
  // A second window on the same item is refused.
  const o2 = await offer(env, item.id, 'mercari', 4200, 'other_buyer');
  await assert.rejects(env.engine.openWindow(o2.id), /already open/);
});

test('better sale during the window wins, delists everywhere and declines the original', async () => {
  const env = setup();
  const item = await fleece(env);
  const o = await offer(env, item.id, 'ebay', 4000);
  const w = await env.engine.openWindow(o.id);
  // A Mercari liker takes the private offer at $39.86.
  const merc = listing(env, item.id, 'mercari');
  assert.ok(env.sim.attemptPurchase('mercari', merc.externalId, 3986, 'merc_buyer', { belowList: true }));
  await env.clock.advance(0);

  const win = env.store.window(w.id)!;
  assert.equal(win.status, 'won_better_sale');
  assert.equal(win.outcomeNetCents, 3587);
  assert.equal(win.liftCents, 171);
  assert.equal(env.store.item(item.id)!.status, 'sold');
  assert.equal(env.store.offer(o.id)!.status, 'superseded');
  const statuses = env.store.listingsForItem(item.id).map((l) => `${l.platform}:${l.status}`).sort();
  assert.deepEqual(statuses, ['ebay:delisted', 'mercari:sold', 'poshmark:delisted']);
  const sale = env.store.sales({ itemId: item.id })[0]!;
  assert.equal(env.store.delistsForSale(sale.id).filter((d) => d.ok).length, 2);
  assert.ok(env.notifications.some((n) => n.kind === 'sold' && /\+\$1\.71 net/.test(n.title)));
  const m = env.engine.metrics();
  assert.equal(m.beatRate, 1);
  assert.equal(m.avgLiftCents, 171);
});

test('no better buyer: the original is accepted at the close, others pause until payment', async () => {
  const env = setup({ payProbability: 1 });
  const item = await fleece(env);
  const o = await offer(env, item.id, 'ebay', 4000);
  const w = await env.engine.openWindow(o.id);
  await env.clock.advance(6 * HOUR + MINUTE);

  assert.equal(env.store.window(w.id)!.status, 'accepted_original');
  assert.equal(env.store.window(w.id)!.liftCents, 0);
  assert.equal(env.store.offer(o.id)!.status, 'accepted');
  // eBay offers aren't binding, so the item waits for payment with other listings paused.
  assert.equal(env.store.item(item.id)!.status, 'pending_payment');
  assert.deepEqual(
    env.store.listingsForItem(item.id).filter((l) => l.platform !== 'ebay').map((l) => l.status),
    ['paused', 'paused'],
  );
  // The buyer pays within 40 simulated minutes.
  await env.clock.advance(45 * MINUTE);
  assert.equal(env.store.item(item.id)!.status, 'sold');
  assert.equal(env.store.sales({ itemId: item.id })[0]!.platform, 'ebay');
  assert.deepEqual(
    env.store.listingsForItem(item.id).filter((l) => l.platform !== 'ebay').map((l) => l.status),
    ['delisted', 'delisted'],
  );
});

test('buyer never pays: paused listings come back after the payment window', async () => {
  const env = setup({ payProbability: 0 });
  const item = await fleece(env);
  const o = await offer(env, item.id, 'ebay', 4000);
  await env.engine.acceptOffer(o.id);
  assert.equal(env.store.item(item.id)!.status, 'pending_payment');
  await env.clock.advance(96 * HOUR + MINUTE);
  assert.equal(env.store.item(item.id)!.status, 'active');
  assert.equal(env.store.offer(o.id)!.status, 'expired');
  assert.ok(env.store.listingsForItem(item.id).filter((l) => l.platform !== 'ebay').every((l) => l.status === 'active'));
  assert.ok(env.notifications.some((n) => n.kind === 'payment_timeout'));
});

test('binding platform: accepting a Poshmark offer completes the sale at once', async () => {
  const env = setup();
  const item = await fleece(env);
  const o = await offer(env, item.id, 'poshmark', 5000);
  await env.engine.acceptOffer(o.id);
  await env.clock.advance(0);
  assert.equal(env.store.item(item.id)!.status, 'sold');
  assert.equal(env.store.sales({ itemId: item.id, status: 'completed' }).length, 1);
});

test('original buyer withdraws and nobody beats it: window is lost and public prices are restored', async () => {
  const env = setup();
  const item = await fleece(env);
  const merc = listing(env, item.id, 'mercari');
  const before = merc.listPriceCents;
  const o = await offer(env, item.id, 'ebay', 4000);
  const w = await env.engine.openWindow(o.id, { outreach: 'public' });
  assert.equal(env.store.listing(merc.id)!.listPriceCents, 3986);
  env.sim.withdrawOffer(o.externalId);
  await env.clock.advance(0);
  assert.equal(env.store.window(w.id)!.originalWithdrawn, true);
  assert.ok(env.notifications.some((n) => n.kind === 'window_original_gone'));
  await env.clock.advance(6 * HOUR + MINUTE);
  assert.equal(env.store.window(w.id)!.status, 'lost');
  assert.equal(env.store.item(item.id)!.status, 'active');
  assert.equal(env.store.listing(merc.id)!.listPriceCents, before);
  assert.equal(env.engine.metrics().lostOfferRate, 1);
});

test('a second offer that beats the reserve can be accepted and ends the window', async () => {
  const env = setup();
  const item = await fleece(env);
  const o = await offer(env, item.id, 'ebay', 4000);
  const w = await env.engine.openWindow(o.id);
  const better = await offer(env, item.id, 'mercari', 4300, 'merc_fan'); // nets $38.70 > $35.87
  assert.ok(env.notifications.some((n) => n.kind === 'offer_beats_reserve'));
  await env.engine.acceptOffer(better.id);
  await env.clock.advance(0);
  const win = env.store.window(w.id)!;
  assert.equal(win.status, 'accepted_other_offer');
  assert.equal(win.liftCents, 3870 - 3416);
  assert.equal(env.store.offer(o.id)!.status, 'superseded');
  assert.equal(env.store.item(item.id)!.status, 'sold'); // Mercari offers are binding
});

test('cancel window restores prices and leaves the original offer pending', async () => {
  const env = setup();
  const item = await fleece(env);
  const posh = listing(env, item.id, 'poshmark');
  const o = await offer(env, item.id, 'ebay', 4000);
  const w = await env.engine.openWindow(o.id, { outreach: 'public' });
  await env.engine.cancelWindow(w.id, false);
  assert.equal(env.store.window(w.id)!.status, 'cancelled');
  assert.equal(env.store.item(item.id)!.status, 'active');
  assert.equal(env.store.listing(posh.id)!.listPriceCents, posh.basePriceCents);
  assert.equal(env.store.offer(o.id)!.status, 'pending');
});

test('below the floor: no window, a counter is suggested instead', async () => {
  const env = setup();
  const item = await fleece(env);
  const o = await offer(env, item.id, 'poshmark', 2500); // nets $20
  const plan = env.engine.plan(o.id);
  assert.equal(plan.eligible, false);
  assert.match(plan.reason ?? '', /below your floor/);
  assert.equal(plan.counterSuggestionCents, 5625);
  await assert.rejects(env.engine.openWindow(o.id), /below your floor/);
  const c = await env.engine.counterOffer(o.id);
  assert.equal(c.counterCents, 5625);
  assert.equal(env.store.offer(o.id)!.status, 'countered');
});

test('public drops are limited per week', async () => {
  const env = setup();
  env.store.saveSettings({ ...env.store.getSettings(), maxPublicDropsPerWeek: 1 });
  const item = await fleece(env);
  const o1 = await offer(env, item.id, 'ebay', 4000, 'a');
  const w1 = await env.engine.openWindow(o1.id, { outreach: 'public' });
  await env.engine.cancelWindow(w1.id, false);
  const o2 = await offer(env, item.id, 'ebay', 4100, 'b');
  const plan = env.engine.plan(o2.id, { outreach: 'public' });
  assert.ok(plan.prices.every((p) => p.action === 'none'));
  assert.match(plan.prices[0]!.note, /limit reached/);
});
