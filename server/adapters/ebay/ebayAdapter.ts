// eBay through its official APIs. Not exercised against live eBay in this MVP: it needs a
// developer account, a user refresh token and business policy IDs (see README). Endpoints:
//   Inventory API    - create inventory item, create/publish/withdraw offer, bulk price update
//   Negotiation API  - send_offer_to_interested_buyers (private offers to watchers)
//   Trading API      - GetBestOffers / RespondToBestOffer (incoming Best Offers)
//   Fulfillment API  - getOrders (sales)

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Cents, Item } from '../../domain/types.ts';
import { PLATFORM_CAPABILITIES } from '../capabilities.ts';
import { AdapterError } from '../types.ts';
import type { AdapterSink, MarketplaceAdapter, PublishResult } from '../types.ts';

export interface EbayConfig {
  env: 'sandbox' | 'production';
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  marketplaceId: string;
  fulfillmentPolicyId: string;
  paymentPolicyId: string;
  returnPolicyId: string;
  merchantLocationKey: string;
  defaultCategoryId: string;
  pollSeconds: number;
  mapFile: string;
}

const SCOPES = [
  'https://api.ebay.com/oauth/api_scope/sell.inventory',
  'https://api.ebay.com/oauth/api_scope/sell.fulfillment',
  'https://api.ebay.com/oauth/api_scope/sell.account',
].join(' ');

interface ListingRef {
  sku: string;
  offerId: string;
}

const usd = (cents: Cents) => ({ value: (cents / 100).toFixed(2), currency: 'USD' });

export function ebayConfigFromEnv(env: NodeJS.ProcessEnv, dataDir: string): EbayConfig | null {
  if (!env.EBAY_CLIENT_ID || !env.EBAY_CLIENT_SECRET || !env.EBAY_REFRESH_TOKEN) return null;
  return {
    env: env.EBAY_ENV === 'production' ? 'production' : 'sandbox',
    clientId: env.EBAY_CLIENT_ID,
    clientSecret: env.EBAY_CLIENT_SECRET,
    refreshToken: env.EBAY_REFRESH_TOKEN,
    marketplaceId: env.EBAY_MARKETPLACE_ID ?? 'EBAY_US',
    fulfillmentPolicyId: env.EBAY_FULFILLMENT_POLICY_ID ?? '',
    paymentPolicyId: env.EBAY_PAYMENT_POLICY_ID ?? '',
    returnPolicyId: env.EBAY_RETURN_POLICY_ID ?? '',
    merchantLocationKey: env.EBAY_MERCHANT_LOCATION_KEY ?? '',
    defaultCategoryId: env.EBAY_CATEGORY_ID ?? '11450', // Clothing, Shoes & Accessories (verify)
    pollSeconds: Number(env.EBAY_POLL_SECONDS ?? 60),
    mapFile: `${dataDir}/ebay-listings.json`,
  };
}

export class EbayAdapter implements MarketplaceAdapter {
  readonly kind = 'ebay' as const;
  readonly platform = 'ebay' as const;
  readonly capabilities = PLATFORM_CAPABILITIES.ebay;
  private cfg: EbayConfig;
  private token: { value: string; expiresAt: number } | null = null;
  private sink: AdapterSink | null = null;
  private poller: ReturnType<typeof setInterval> | null = null;
  private refs: Record<string, ListingRef> = {};
  /** Best Offer ID -> listing (item) ID, learned while polling. */
  private offerItems = new Map<string, string>();
  private seenOffers = new Set<string>();
  private seenOrders = new Set<string>();
  private lastOrderPoll = new Date(Date.now() - 60 * 60_000).toISOString();

  constructor(cfg: EbayConfig) {
    this.cfg = cfg;
    try {
      this.refs = JSON.parse(readFileSync(cfg.mapFile, 'utf8')) as Record<string, ListingRef>;
    } catch {
      this.refs = {};
    }
  }

  private get apiBase(): string {
    return this.cfg.env === 'production' ? 'https://api.ebay.com' : 'https://api.sandbox.ebay.com';
  }

  private saveRefs(): void {
    mkdirSync(dirname(this.cfg.mapFile), { recursive: true });
    writeFileSync(this.cfg.mapFile, JSON.stringify(this.refs, null, 2));
  }

  private ref(listingId: string): ListingRef {
    const r = this.refs[listingId];
    if (!r) throw new AdapterError(`eBay listing ${listingId} was not published through ClearBid`, 'ebay');
    return r;
  }

  // ----- auth -----

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const basic = Buffer.from(`${this.cfg.clientId}:${this.cfg.clientSecret}`).toString('base64');
    const res = await fetch(`${this.apiBase}/identity/v1/oauth2/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: this.cfg.refreshToken, scope: SCOPES }),
    });
    if (!res.ok) throw new AdapterError(`eBay token refresh failed: ${res.status} ${await res.text()}`, 'ebay');
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
    return this.token.value;
  }

  private async rest<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.apiBase}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        'Content-Type': 'application/json',
        'Content-Language': 'en-US',
        'X-EBAY-C-MARKETPLACE-ID': this.cfg.marketplaceId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new AdapterError(`eBay ${method} ${path} failed: ${res.status} ${text.slice(0, 500)}`, 'ebay', res.status >= 500 || res.status === 429);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  private async trading(call: string, innerXml: string): Promise<string> {
    const url = this.cfg.env === 'production' ? 'https://api.ebay.com/ws/api.dll' : 'https://api.sandbox.ebay.com/ws/api.dll';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'X-EBAY-API-CALL-NAME': call,
        'X-EBAY-API-SITEID': '0',
        'X-EBAY-API-COMPATIBILITY-LEVEL': '1193',
        'X-EBAY-API-IAF-TOKEN': await this.accessToken(),
        'Content-Type': 'text/xml',
      },
      body: `<?xml version="1.0" encoding="utf-8"?><${call}Request xmlns="urn:ebay:apis:eBLBaseComponents">${innerXml}</${call}Request>`,
    });
    const xml = await res.text();
    const ack = tag(xml, 'Ack');
    if (!res.ok || ack === 'Failure') {
      throw new AdapterError(`eBay ${call} failed: ${tag(xml, 'LongMessage') || res.status}`, 'ebay');
    }
    return xml;
  }

  // ----- lifecycle -----

  start(sink: AdapterSink): void {
    this.sink = sink;
    const poll = () => {
      this.pollBestOffers().catch((e) => console.error('[ebay] best offer poll', e.message));
      this.pollOrders().catch((e) => console.error('[ebay] order poll', e.message));
    };
    poll();
    this.poller = setInterval(poll, Math.max(15, this.cfg.pollSeconds) * 1000);
  }

  stop(): void {
    if (this.poller) clearInterval(this.poller);
    this.poller = null;
    this.sink = null;
  }

  private async pollBestOffers(): Promise<void> {
    const xml = await this.trading('GetBestOffers', '<BestOfferStatus>Active</BestOfferStatus><DetailLevel>ReturnAll</DetailLevel>');
    for (const group of blocks(xml, 'ItemBestOffers')) {
      const itemId = tag(group, 'ItemID');
      for (const bo of blocks(group, 'BestOffer')) {
        const id = tag(bo, 'BestOfferID');
        if (!id || this.seenOffers.has(id)) continue;
        this.seenOffers.add(id);
        this.offerItems.set(id, itemId);
        const price = Number(tag(bo, 'Price'));
        const exp = Date.parse(tag(bo, 'ExpirationTime'));
        this.sink?.offerReceived({
          platform: 'ebay',
          externalOfferId: id,
          externalListingId: itemId,
          amountCents: Math.round(price * 100),
          buyer: tag(bo, 'UserID') || 'ebay buyer',
          expiresAt: Number.isFinite(exp) ? exp : undefined,
        });
      }
    }
  }

  private async pollOrders(): Promise<void> {
    const since = this.lastOrderPoll;
    this.lastOrderPoll = new Date().toISOString();
    const res = await this.rest<{
      orders?: Array<{
        orderId: string;
        buyer?: { username?: string };
        lineItems?: Array<{ legacyItemId?: string; lineItemCost?: { value: string } }>;
      }>;
    }>('GET', `/sell/fulfillment/v1/order?filter=${encodeURIComponent(`creationdate:[${since}..]`)}&limit=50`);
    for (const o of res.orders ?? []) {
      if (this.seenOrders.has(o.orderId)) continue;
      this.seenOrders.add(o.orderId);
      for (const li of o.lineItems ?? []) {
        if (!li.legacyItemId || !this.refs[li.legacyItemId]) continue;
        this.sink?.saleCompleted({
          platform: 'ebay',
          externalListingId: li.legacyItemId,
          externalOrderId: o.orderId,
          amountCents: Math.round(Number(li.lineItemCost?.value ?? 0) * 100),
          buyer: o.buyer?.username ?? 'ebay buyer',
        });
      }
    }
  }

  // ----- listings -----

  async publish(item: Item, priceCents: Cents): Promise<PublishResult> {
    const sku = item.sku;
    await this.rest('PUT', `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, {
      availability: { shipToLocationAvailability: { quantity: 1 } },
      condition: 'USED_EXCELLENT',
      product: {
        title: item.title.slice(0, 80),
        description: item.description || item.title,
        aspects: {
          ...(item.brand ? { Brand: [item.brand] } : {}),
          ...(item.size ? { Size: [item.size] } : {}),
        },
        imageUrls: item.photoUrl ? [item.photoUrl] : [],
      },
    });
    const offer = await this.rest<{ offerId: string }>('POST', '/sell/inventory/v1/offer', {
      sku,
      marketplaceId: this.cfg.marketplaceId,
      format: 'FIXED_PRICE',
      availableQuantity: 1,
      categoryId: this.cfg.defaultCategoryId,
      listingDescription: item.description || item.title,
      merchantLocationKey: this.cfg.merchantLocationKey,
      listingPolicies: {
        fulfillmentPolicyId: this.cfg.fulfillmentPolicyId,
        paymentPolicyId: this.cfg.paymentPolicyId,
        returnPolicyId: this.cfg.returnPolicyId,
        bestOfferTerms: { bestOfferEnabled: true },
      },
      pricingSummary: { price: usd(priceCents) },
    });
    const pub = await this.rest<{ listingId: string }>('POST', `/sell/inventory/v1/offer/${offer.offerId}/publish`);
    this.refs[pub.listingId] = { sku, offerId: offer.offerId };
    this.saveRefs();
    const host = this.cfg.env === 'production' ? 'www.ebay.com' : 'sandbox.ebay.com';
    return { externalId: pub.listingId, url: `https://${host}/itm/${pub.listingId}` };
  }

  async updatePrice(listingId: string, priceCents: Cents): Promise<void> {
    const { sku, offerId } = this.ref(listingId);
    const res = await this.rest<{ responses?: Array<{ statusCode: number; errors?: unknown[] }> }>(
      'POST',
      '/sell/inventory/v1/bulk_update_price_quantity',
      { requests: [{ sku, offers: [{ offerId, availableQuantity: 1, price: usd(priceCents) }] }] },
    );
    const bad = res.responses?.find((r) => r.statusCode >= 300);
    if (bad) throw new AdapterError(`eBay price update failed: ${JSON.stringify(bad.errors)}`, 'ebay');
  }

  async delist(listingId: string): Promise<void> {
    await this.rest('POST', `/sell/inventory/v1/offer/${this.ref(listingId).offerId}/withdraw`);
  }

  async relist(listingId: string, priceCents: Cents): Promise<void> {
    const r = this.ref(listingId);
    await this.updatePrice(listingId, priceCents);
    const pub = await this.rest<{ listingId: string }>('POST', `/sell/inventory/v1/offer/${r.offerId}/publish`);
    if (pub.listingId !== listingId) {
      // eBay can issue a new listing ID on republish. Keep both pointing at the same offer.
      this.refs[pub.listingId] = r;
      this.saveRefs();
    }
  }

  async sendPrivateOffer(listingId: string, priceCents: Cents): Promise<{ sent: number }> {
    const res = await this.rest<{ offers?: unknown[] }>('POST', '/sell/negotiation/v1/send_offer_to_interested_buyers', {
      allowCounterOffer: false,
      message: 'Price drop for interested buyers.',
      offerDuration: { unit: 'DAY', value: 2 },
      offeredItems: [{ listingId, price: usd(priceCents), quantity: 1 }],
    });
    return { sent: res.offers?.length ?? 0 };
  }

  // ----- Best Offers -----

  private async respond(offerId: string, action: 'Accept' | 'Decline' | 'Counter', counterCents?: Cents): Promise<void> {
    const itemId = this.offerItems.get(offerId);
    if (!itemId) throw new AdapterError(`Unknown eBay Best Offer ${offerId}`, 'ebay');
    const counter =
      action === 'Counter' && counterCents !== undefined
        ? `<CounterOfferPrice currencyID="USD">${(counterCents / 100).toFixed(2)}</CounterOfferPrice><CounterOfferQuantity>1</CounterOfferQuantity>`
        : '';
    await this.trading(
      'RespondToBestOffer',
      `<Action>${action}</Action><BestOfferID>${escapeXml(offerId)}</BestOfferID><ItemID>${escapeXml(itemId)}</ItemID>${counter}`,
    );
  }

  acceptOffer(offerId: string): Promise<void> {
    return this.respond(offerId, 'Accept');
  }
  declineOffer(offerId: string): Promise<void> {
    return this.respond(offerId, 'Decline');
  }
  counterOffer(offerId: string, priceCents: Cents): Promise<void> {
    return this.respond(offerId, 'Counter', priceCents);
  }
}

// Minimal XML helpers for the few Trading API fields we read.
function tag(xml: string, name: string): string {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? m[1]!.trim() : '';
}
function blocks(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => m[1]!);
}
function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
}
