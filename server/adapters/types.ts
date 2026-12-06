import type { Cents, Item, Platform } from '../domain/types.ts';

export interface AdapterCapabilities {
  /** Backed by a sanctioned public API (no terms-of-service risk). */
  officialApi: boolean;
  privateOffers: boolean;
  counterOffers: boolean;
  /** Offers are binding: accepting one completes the sale immediately. */
  bindingOffers: boolean;
}

export interface PublishResult {
  externalId: string;
  url: string;
}

/** Events a marketplace pushes into ClearBid. */
export interface AdapterSink {
  offerReceived(e: {
    platform: Platform;
    externalOfferId: string;
    externalListingId: string;
    amountCents: Cents;
    buyer: string;
    expiresAt?: number;
    round?: number;
  }): void;
  offerClosed(e: {
    platform: Platform;
    externalOfferId: string;
    reason: 'withdrawn' | 'expired' | 'declined_counter';
  }): void;
  saleCompleted(e: {
    platform: Platform;
    externalListingId: string;
    externalOrderId: string;
    amountCents: Cents;
    buyer: string;
    externalOfferId?: string;
  }): void;
  likesChanged(e: { platform: Platform; externalListingId: string; likers: number }): void;
}

/**
 * One marketplace. Every outbound call goes through ClearBid's action log first (where the
 * database floor guard applies), then through one of these methods.
 */
export interface MarketplaceAdapter {
  readonly platform: Platform;
  readonly kind: 'sim' | 'ebay' | 'extension';
  readonly capabilities: AdapterCapabilities;
  start(sink: AdapterSink): void;
  stop(): void;
  publish(item: Item, priceCents: Cents): Promise<PublishResult>;
  updatePrice(externalListingId: string, priceCents: Cents): Promise<void>;
  /** Take the listing down (paused or ended, depending on the platform). */
  delist(externalListingId: string): Promise<void>;
  relist(externalListingId: string, priceCents: Cents): Promise<void>;
  /** Private offer to likers or watchers. Returns how many buyers received it. */
  sendPrivateOffer(externalListingId: string, priceCents: Cents): Promise<{ sent: number }>;
  acceptOffer(externalOfferId: string): Promise<void>;
  declineOffer(externalOfferId: string): Promise<void>;
  counterOffer(externalOfferId: string, priceCents: Cents): Promise<void>;
}

export class AdapterError extends Error {
  readonly platform: Platform;
  readonly retryable: boolean;
  constructor(message: string, platform: Platform, retryable = false) {
    super(message);
    this.name = 'AdapterError';
    this.platform = platform;
    this.retryable = retryable;
  }
}
