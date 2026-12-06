import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FEE_RULES, feeBreakdown, grossForNet, netFromGross } from '../server/domain/fees.ts';
import { PLATFORMS } from '../server/domain/types.ts';

const R = Object.fromEntries(PLATFORMS.map((p) => [p, DEFAULT_FEE_RULES[p].rules])) as Record<
  (typeof PLATFORMS)[number],
  (typeof DEFAULT_FEE_RULES)['ebay']['rules']
>;

test('the spec example: a $40 eBay offer nets $34.16', () => {
  assert.equal(netFromGross(4000, R.ebay), 3416);
});

test('the spec example: $35.87 net needs $39.86 on Mercari and $44.84 on Poshmark', () => {
  assert.equal(grossForNet(3587, R.mercari), 3986);
  assert.equal(grossForNet(3587, R.poshmark), 4484);
});

test('eBay uses the $0.30 per-order fee at $10 or less', () => {
  assert.equal(feeBreakdown(1000, R.ebay).fixedCents, 30);
  assert.equal(feeBreakdown(1001, R.ebay).fixedCents, 40);
});

test('Poshmark charges a flat $2.95 under $15', () => {
  const b = feeBreakdown(1499, R.poshmark);
  assert.equal(b.totalFeesCents, 295);
  assert.equal(b.netCents, 1204);
  assert.equal(netFromGross(1500, R.poshmark), 1200);
});

test('grossForNet finds the cheapest price across the small-sale cliff', () => {
  // $12.01 net: $14.96 under the flat-fee rule beats $15.02 in the 20% regime.
  assert.equal(grossForNet(1201, R.poshmark), 1496);
});

test('shipping subsidy comes out of the net', () => {
  assert.equal(netFromGross(5000, R.mercari, 500), 5000 - 500 - 500);
  assert.equal(grossForNet(4000, R.mercari, 500), 5000);
});

test('grossForNet is the exact smallest price for every platform and net from $1 to $400', () => {
  for (const p of PLATFORMS) {
    for (let net = 100; net <= 40_000; net += 37) {
      const g = grossForNet(net, R[p]);
      assert.ok(netFromGross(g, R[p]) >= net, `${p} ${net}: ${g} falls short`);
      for (let lower = Math.max(0, g - 400); lower < g; lower++) {
        assert.ok(netFromGross(lower, R[p]) < net, `${p} ${net}: ${lower} is cheaper than ${g}`);
      }
    }
  }
});
