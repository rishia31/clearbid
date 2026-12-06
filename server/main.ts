import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { loadConfig } from './config.ts';
import { ScaledClock } from './domain/clock.ts';
import { Store } from './db/store.ts';
import { AdapterRegistry } from './adapters/registry.ts';
import { SimMarket } from './adapters/simulator/simMarket.ts';
import { BridgeHub } from './adapters/extension/bridge.ts';
import { ebayConfigFromEnv } from './adapters/ebay/ebayAdapter.ts';
import { Engine } from './engine/engine.ts';
import { Bus } from './engine/support.ts';
import { createApp } from './http/app.ts';
import { seedDemo } from './seed.ts';
import type { Settings } from './domain/types.ts';

const cfg = loadConfig();
const clock = new ScaledClock(cfg.simSpeed);
const store = new Store(cfg.dbPath);
store.ensureDefaults(clock.now());

const settings0 = store.getSettings();
const sim = new SimMarket({ clock, seed: cfg.simSeed, offerTtlHours: settings0.offerTtlHours });
const hub = new BridgeHub();
const adapters = new AdapterRegistry({ sim, hub, ebay: ebayConfigFromEnv(process.env, cfg.dataDir) });
const bus = new Bus();
const engine = new Engine({ store, clock, adapters, bus });

let warnings: string[] = [];
const applySettings = (s: Settings): string[] => {
  sim.offerTtlHours = s.offerTtlHours;
  warnings = adapters.configure(s, engine.sink());
  for (const w of warnings) console.warn('[adapters]', w);
  return warnings;
};
applySettings(settings0);

// The simulator keeps its state in memory, so simulated listings from a previous run are
// gone after a restart. Start fresh in that case rather than point at missing listings.
const allSim = Object.values(settings0.adapters).every((a) => a === 'sim' || a === 'off');
if (allSim && store.items().length > 0) {
  console.log('[clearbid] Simulator mode: clearing the previous run (simulated marketplaces live in memory).');
  store.wipe();
}

const resetDemo = async (seed: boolean) => {
  engine.stopTimers();
  sim.setAuto(false);
  sim.reset();
  store.wipe();
  if (seed) await seedDemo(engine, sim);
  bus.emit({ type: 'change', scope: 'all' });
};

const app = createApp({ engine, sim, clock, hub, serveWeb: cfg.serveWeb, applySettings, resetDemo, warnings: () => warnings });
const server = createServer(app);

// WebSockets: /ws pushes live changes to the web app; /bridge is for the browser extension.
const uiSockets = new WebSocketServer({ noServer: true });
const bridgeSockets = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/ws') {
    uiSockets.handleUpgrade(req, socket, head, (ws) => uiSockets.emit('connection', ws));
  } else if (url.pathname === '/bridge' && url.searchParams.get('token') === cfg.bridgeToken) {
    bridgeSockets.handleUpgrade(req, socket, head, (ws) => hub.attach(ws));
  } else {
    socket.destroy();
  }
});
bus.on((e) => {
  const msg = JSON.stringify(e);
  for (const ws of uiSockets.clients) if (ws.readyState === ws.OPEN) ws.send(msg);
});

async function boot() {
  const recovered = engine.recoverTimers();
  if (recovered) console.log(`[clearbid] Re-armed ${recovered} timer(s).`);
  if (cfg.seedDemo && store.items().length === 0 && allSim) {
    await seedDemo(engine, sim);
    console.log('[clearbid] Seeded demo inventory.');
  }
  server.listen(cfg.port, cfg.host, () => {
    console.log(`[clearbid] API on http://localhost:${cfg.port}  (sim speed ${clock.speed}x)`);
    console.log(`[clearbid] Extension bridge token: ${cfg.bridgeToken}`);
  });
}

const shutdown = () => {
  engine.stopTimers();
  sim.setAuto(false);
  adapters.stopAll();
  server.close();
  store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

boot().catch((err) => {
  console.error(err);
  process.exit(1);
});
