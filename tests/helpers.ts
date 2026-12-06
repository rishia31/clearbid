import { ManualClock } from '../server/domain/clock.ts';
import { Store } from '../server/db/store.ts';
import { SimMarket } from '../server/adapters/simulator/simMarket.ts';
import type { SimOptions } from '../server/adapters/simulator/simMarket.ts';
import { BridgeHub } from '../server/adapters/extension/bridge.ts';
import { AdapterRegistry } from '../server/adapters/registry.ts';
import { Engine } from '../server/engine/engine.ts';
import { Bus } from '../server/engine/support.ts';
import type { AppNotification, Platform } from '../server/domain/types.ts';

export function setup(simOpts: Partial<SimOptions> = {}) {
  const clock = new ManualClock();
  const store = new Store(':memory:');
  store.ensureDefaults(clock.now());
  const sim = new SimMarket({ clock, seed: 7, latencyMs: [0, 0], ...simOpts });
  const hub = new BridgeHub();
  const adapters = new AdapterRegistry({ sim, hub, ebay: null });
  const bus = new Bus();
  const engine = new Engine({ store, clock, adapters, bus });
  adapters.configure(store.getSettings(), engine.sink());
  const notifications: AppNotification[] = [];
  bus.on((e) => {
    if (e.type === 'notification') notifications.push(e.notification);
  });
  return { clock, store, sim, hub, adapters, bus, engine, notifications };
}

export type Env = ReturnType<typeof setup>;

/** The spec's worked example: floor $32, target $45, listed on eBay, Poshmark and Mercari. */
export async function fleece(env: Env, platforms: Platform[] = ['ebay', 'poshmark', 'mercari']) {
  const item = env.engine.createItem({
    sku: `PAT-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Patagonia Better Sweater',
    cogsCents: 1500,
    floorNetCents: 3200,
    targetNetCents: 4500,
  });
  await env.engine.publish(item.id, platforms);
  return env.store.item(item.id)!;
}

export function listing(env: Env, itemId: number, p: Platform) {
  return env.store.listingFor(itemId, p)!;
}

/** Push an offer through the simulator and wait for the engine to record it. */
export async function offer(env: Env, itemId: number, p: Platform, amountCents: number, buyer = 'buyer_one') {
  const l = listing(env, itemId, p);
  const sim = env.sim.createOffer(p, l.externalId, amountCents, buyer);
  await env.clock.advance(0);
  const o = env.store.offerByExternal(p, sim.externalId);
  if (!o) throw new Error('offer not recorded');
  return o;
}
