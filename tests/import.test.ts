import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importCsv, parseCsv } from '../server/engine/importCsv.ts';
import { setup } from './helpers.ts';
import { HOUR } from '../server/domain/clock.ts';

test('parseCsv handles quotes, commas and CRLF', () => {
  const rows = parseCsv('a,b,c\r\n"x, y","say ""hi""",3\r\n\r\n');
  assert.deepEqual(rows, [
    ['a', 'b', 'c'],
    ['x, y', 'say "hi"', '3'],
  ]);
});

test('import creates items, publishes them and skips duplicates', async () => {
  const env = setup();
  const csv = [
    'SKU,Title,Floor,Target,COGS,Platforms,Poshmark_Price',
    'A1,"Sweater, wool",$28,$40,6,ebay|poshmark,55',
    'A2,Boots,70,95,30,mercari',
    'A1,Duplicate,10,20,0,',
    'A3,Bad,50,40,0,',
  ].join('\n');
  const report = await importCsv(env.engine, csv);
  assert.equal(report.created, 2);
  assert.equal(report.published, 3);
  assert.equal(report.skipped.length, 1);
  assert.equal(report.errors.length, 1);
  assert.match(report.errors[0]!.reason, /at least the floor/);
  const a1 = env.store.itemBySku('A1')!;
  assert.equal(a1.title, 'Sweater, wool');
  assert.equal(env.store.listingFor(a1.id, 'poshmark')!.listPriceCents, 5500);
});

test('timers survive a restart: a new engine re-arms the window close', async () => {
  const env = setup();
  const item = env.engine.createItem({ sku: 'T1', title: 'Tee', floorNetCents: 1000, targetNetCents: 2000 });
  await env.engine.publish(item.id, ['ebay', 'mercari']);
  const l = env.store.listingFor(item.id, 'ebay')!;
  env.sim.createOffer('ebay', l.externalId, 1800, 'b');
  await env.clock.advance(0);
  const o = env.store.offers({ itemId: item.id })[0]!;
  const w = await env.engine.openWindow(o.id);
  // Simulate a crash: drop all in-memory timers, then recover from the database.
  env.engine.stopTimers();
  assert.ok(env.store.pendingTimers().some((t) => t.kind === 'window_close' && t.refId === w.id));
  assert.equal(env.engine.recoverTimers() >= 1, true);
  await env.clock.advance(7 * HOUR);
  assert.notEqual(env.store.window(w.id)!.status, 'open');
});
