// Bridge to the ClearBid browser extension, for marketplaces with no public seller API.
// The server sends jobs ("update this price", "delist this listing") over a WebSocket; the
// extension carries them out in the seller's own logged-in browser session and replies.
// The extension can also report events it sees (a new offer, a sale).
//
// Which platforms run through the extension, and how much automation is acceptable on each,
// is an open product decision (see the spec's Guardrails and risks). Until that decision is
// made the extension ships with no per-site action handlers, and every job fails with a
// clear message. The protocol below is complete.

import type { WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import type { Cents, Item, Platform } from '../../domain/types.ts';
import { PLATFORM_CAPABILITIES } from '../capabilities.ts';
import { AdapterError } from '../types.ts';
import type { AdapterSink, MarketplaceAdapter, PublishResult } from '../types.ts';

export type BridgeJob =
  | { type: 'publish'; item: Pick<Item, 'sku' | 'title' | 'description' | 'brand' | 'size' | 'condition' | 'photoUrl'>; priceCents: Cents }
  | { type: 'update_price'; listingId: string; priceCents: Cents }
  | { type: 'delist'; listingId: string }
  | { type: 'relist'; listingId: string; priceCents: Cents }
  | { type: 'private_offer'; listingId: string; priceCents: Cents }
  | { type: 'accept_offer'; offerId: string }
  | { type: 'decline_offer'; offerId: string }
  | { type: 'counter_offer'; offerId: string; priceCents: Cents };

/** Server -> extension */
export interface BridgeJobMessage {
  kind: 'job';
  id: string;
  platform: Platform;
  job: BridgeJob;
}

/** Extension -> server */
export type BridgeInbound =
  | { kind: 'hello'; platforms: Platform[]; version: string }
  | { kind: 'result'; id: string; ok: boolean; data?: unknown; error?: string }
  | { kind: 'event'; platform: Platform; event: 'offerReceived' | 'offerClosed' | 'saleCompleted' | 'likesChanged'; payload: Record<string, unknown> };

const JOB_TIMEOUT_MS = 90_000;

export class BridgeHub {
  private sockets = new Set<{ ws: WebSocket; platforms: Set<Platform> }>();
  private pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>; platform: Platform }>();
  private sinks = new Map<Platform, AdapterSink>();

  attach(ws: WebSocket): void {
    const conn = { ws, platforms: new Set<Platform>() };
    this.sockets.add(conn);
    ws.on('message', (raw) => {
      let msg: BridgeInbound;
      try {
        msg = JSON.parse(String(raw)) as BridgeInbound;
      } catch {
        return;
      }
      if (msg.kind === 'hello') {
        conn.platforms = new Set(msg.platforms);
      } else if (msg.kind === 'result') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new AdapterError(msg.error ?? 'Extension job failed', p.platform));
      } else if (msg.kind === 'event') {
        const sink = this.sinks.get(msg.platform);
        if (!sink) return;
        const fn = sink[msg.event] as (e: unknown) => void;
        fn.call(sink, { ...msg.payload, platform: msg.platform });
      }
    });
    ws.on('close', () => this.sockets.delete(conn));
  }

  connected(platform?: Platform): boolean {
    for (const c of this.sockets) if (!platform || c.platforms.has(platform)) return true;
    return false;
  }

  status(): Array<{ platforms: Platform[] }> {
    return [...this.sockets].map((c) => ({ platforms: [...c.platforms] }));
  }

  setSink(platform: Platform, sink: AdapterSink | null): void {
    if (sink) this.sinks.set(platform, sink);
    else this.sinks.delete(platform);
  }

  send<T>(platform: Platform, job: BridgeJob): Promise<T> {
    const conn = [...this.sockets].find((c) => c.platforms.has(platform));
    if (!conn) {
      return Promise.reject(
        new AdapterError(`The ClearBid extension is not connected for ${platform}. Open Chrome with the extension signed in.`, platform, true),
      );
    }
    const id = randomUUID();
    const msg: BridgeJobMessage = { kind: 'job', id, platform, job };
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AdapterError(`Extension did not answer within ${JOB_TIMEOUT_MS / 1000}s`, platform, true));
      }, JOB_TIMEOUT_MS);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer, platform });
      conn.ws.send(JSON.stringify(msg));
    });
  }
}

export class ExtensionAdapter implements MarketplaceAdapter {
  readonly kind = 'extension' as const;
  readonly platform: Platform;
  readonly capabilities;
  private hub: BridgeHub;

  constructor(platform: Platform, hub: BridgeHub) {
    this.platform = platform;
    this.hub = hub;
    this.capabilities = PLATFORM_CAPABILITIES[platform];
  }

  start(sink: AdapterSink): void {
    this.hub.setSink(this.platform, sink);
  }
  stop(): void {
    this.hub.setSink(this.platform, null);
  }
  publish(item: Item, priceCents: Cents): Promise<PublishResult> {
    const { sku, title, description, brand, size, condition, photoUrl } = item;
    return this.hub.send<PublishResult>(this.platform, {
      type: 'publish',
      item: { sku, title, description, brand, size, condition, photoUrl },
      priceCents,
    });
  }
  async updatePrice(listingId: string, priceCents: Cents): Promise<void> {
    await this.hub.send(this.platform, { type: 'update_price', listingId, priceCents });
  }
  async delist(listingId: string): Promise<void> {
    await this.hub.send(this.platform, { type: 'delist', listingId });
  }
  async relist(listingId: string, priceCents: Cents): Promise<void> {
    await this.hub.send(this.platform, { type: 'relist', listingId, priceCents });
  }
  sendPrivateOffer(listingId: string, priceCents: Cents): Promise<{ sent: number }> {
    return this.hub.send<{ sent: number }>(this.platform, { type: 'private_offer', listingId, priceCents });
  }
  async acceptOffer(offerId: string): Promise<void> {
    await this.hub.send(this.platform, { type: 'accept_offer', offerId });
  }
  async declineOffer(offerId: string): Promise<void> {
    await this.hub.send(this.platform, { type: 'decline_offer', offerId });
  }
  async counterOffer(offerId: string, priceCents: Cents): Promise<void> {
    await this.hub.send(this.platform, { type: 'counter_offer', offerId, priceCents });
  }
}
