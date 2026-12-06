import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, MINUTE } from '../server/domain/clock.ts';
import { DEFAULT_FEE_RULES } from '../server/domain/fees.ts';
import { bumpBps, counterSuggestion, DEFAULT_SETTINGS, reserveNet, windowLength } from '../server/domain/rules.ts';

const S = DEFAULT_SETTINGS;
const now = Date.UTC(2026, 11, 6, 12);

test('window: a fresh 48 h eBay offer gets the 6 h cap', () => {
  const w = windowLength(now, now + 48 * HOUR, S);
  assert.equal(w.ok, true);
  assert.equal(w.minutes, 360);
});

test('window: 20 h left gives 25% = 5 h', () => {
  assert.equal(windowLength(now, now + 20 * HOUR, S).minutes, 300);
});

test('window: always ends at least 1 h before the offer expires', () => {
  const w = windowLength(now, now + 2 * HOUR, S, 600);
  assert.equal(w.minutes, 60);
  assert.equal(w.maxMinutes, 60);
});

test('window: too close to expiry is not eligible', () => {
  const w = windowLength(now, now + 65 * MINUTE, S);
  assert.equal(w.ok, false);
  assert.match(w.reason ?? '', /expires too soon/);
});

test('window: seller override is clamped to the allowed range', () => {
  assert.equal(windowLength(now, now + 48 * HOUR, S, 1).minutes, S.windowMinMinutes);
  assert.equal(windowLength(now, now + 48 * HOUR, S, 180).minutes, 180);
});

test('bump: at least 5%, plus 2% for every 5 likers', () => {
  assert.equal(bumpBps(3416, 4500, 3, S), 500);
  assert.equal(bumpBps(3416, 4500, 5, S), 700);
  assert.equal(bumpBps(3416, 4500, 12, S), 900);
});

test('bump: capped at the target, but never under 5%', () => {
  // 50 likers would mean +25%, but $34.16 + 25% overshoots the $40 target.
  assert.equal(bumpBps(3416, 4000, 50, S), 1709);
  assert.equal(bumpBps(3416, 3500, 50, S), 500);
});

test('bump: seller override can be higher but not below 5%', () => {
  assert.equal(bumpBps(3416, 4500, 0, S, 1500), 1500);
  assert.equal(bumpBps(3416, 4500, 0, S, 200), 500);
});

test('reserve: the spec example is $35.87', () => {
  assert.equal(reserveNet(3416, 500), 3587);
});

test('counter: lowballs anchor at the target, then step down to the floor', () => {
  const item = { floorNetCents: 3200, targetNetCents: 4500, shippingSubsidyCents: 0 };
  const r = DEFAULT_FEE_RULES.poshmark.rules;
  assert.equal(counterSuggestion(1600, 2000, item, 1, r), 5625); // 45 / 0.8
  assert.equal(counterSuggestion(1600, 2000, item, 2, r), 4812); // (45 + 32) / 2 = 38.50 net; $48.12 already nets it
  assert.equal(counterSuggestion(1600, 2000, item, 3, r), 4000); // 32 / 0.8
});

test('counter: between floor and target, split 60/40 then 50/50', () => {
  const item = { floorNetCents: 3200, targetNetCents: 4500, shippingSubsidyCents: 0 };
  const r = DEFAULT_FEE_RULES.mercari.rules;
  // offer $40 on Mercari nets $36; gap to target is $9.
  assert.equal(counterSuggestion(3600, 4000, item, 1, r), 4600); // 36 + 5.40 = 41.40 / 0.9
  assert.equal(counterSuggestion(3600, 4000, item, 2, r), 4500); // 36 + 4.50 = 40.50 / 0.9
  assert.equal(counterSuggestion(4500, 5000, item, 1, r), null); // already at target
});
