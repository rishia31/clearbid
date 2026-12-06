import { PLATFORMS } from '../domain/types.ts';
import type { Platform, Settings } from '../domain/types.ts';
import type { EbayConfig } from './ebay/ebayAdapter.ts';
import { EbayAdapter } from './ebay/ebayAdapter.ts';
import type { BridgeHub } from './extension/bridge.ts';
import { ExtensionAdapter } from './extension/bridge.ts';
import type { SimMarket } from './simulator/simMarket.ts';
import type { AdapterSink, MarketplaceAdapter } from './types.ts';

/** Picks the adapter behind each platform from Settings.adapters. */
export class AdapterRegistry {
  private adapters = new Map<Platform, MarketplaceAdapter>();
  private sim: SimMarket;
  private hub: BridgeHub;
  private ebay: EbayConfig | null;
  private sink: AdapterSink | null = null;

  constructor(deps: { sim: SimMarket; hub: BridgeHub; ebay: EbayConfig | null }) {
    this.sim = deps.sim;
    this.hub = deps.hub;
    this.ebay = deps.ebay;
  }

  configure(settings: Settings, sink: AdapterSink): string[] {
    this.sink = sink;
    const warnings: string[] = [];
    for (const a of this.adapters.values()) a.stop();
    this.adapters.clear();
    for (const p of PLATFORMS) {
      const want = settings.adapters[p];
      let adapter: MarketplaceAdapter | null = null;
      if (want === 'off') continue;
      if (want === 'ebay') {
        if (p !== 'ebay') warnings.push(`The eBay adapter only works for eBay, not ${p}. Using the simulator.`);
        else if (!this.ebay) warnings.push('eBay credentials are not configured. Using the simulator for eBay.');
        else adapter = new EbayAdapter(this.ebay);
      } else if (want === 'extension') {
        adapter = new ExtensionAdapter(p, this.hub);
      }
      adapter ??= this.sim.adapter(p);
      adapter.start(sink);
      this.adapters.set(p, adapter);
    }
    return warnings;
  }

  get(platform: Platform): MarketplaceAdapter {
    const a = this.adapters.get(platform);
    if (!a) throw new Error(`${platform} is turned off in Settings`);
    return a;
  }

  has(platform: Platform): boolean {
    return this.adapters.has(platform);
  }

  enabled(): Platform[] {
    return [...this.adapters.keys()];
  }

  describe(): Array<{ platform: Platform; kind: string; officialApi: boolean; connected: boolean }> {
    return [...this.adapters.values()].map((a) => ({
      platform: a.platform,
      kind: a.kind,
      officialApi: a.capabilities.officialApi,
      connected: a.kind !== 'extension' || this.hub.connected(a.platform),
    }));
  }

  stopAll(): void {
    for (const a of this.adapters.values()) a.stop();
    this.adapters.clear();
    void this.sink;
  }
}
