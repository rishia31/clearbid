// Shared domain types. The web app imports these as types only.

export const PLATFORMS = ['ebay', 'poshmark', 'mercari', 'depop', 'grailed'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platform, string> = {
  ebay: 'eBay',
  poshmark: 'Poshmark',
  mercari: 'Mercari',
  depop: 'Depop',
  grailed: 'Grailed',
};

/** Money is always integer cents. */
export type Cents = number;

export type ItemStatus = 'draft' | 'active' | 'in_window' | 'pending_payment' | 'sold' | 'archived';
export type ListingStatus = 'active' | 'paused' | 'delisted' | 'sold' | 'error';
export type OfferStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'countered'
  | 'expired'
  | 'withdrawn'
  | 'superseded';
export type WindowStatus =
  | 'open'
  | 'won_better_sale'
  | 'accepted_other_offer'
  | 'accepted_original'
  | 'cancelled'
  | 'lost';
export type OutreachMode = 'private' | 'public' | 'both';
export type SaleStatus = 'completed' | 'conflict';

export interface Item {
  id: number;
  sku: string;
  title: string;
  description: string;
  brand: string;
  size: string;
  condition: string;
  category: string;
  photoUrl: string;
  cogsCents: Cents;
  floorNetCents: Cents;
  targetNetCents: Cents;
  shippingSubsidyCents: Cents;
  status: ItemStatus;
  createdAt: number;
  updatedAt: number;
}

export interface Listing {
  id: number;
  itemId: number;
  platform: Platform;
  externalId: string;
  url: string;
  status: ListingStatus;
  listPriceCents: Cents;
  /** The price to restore after a bidding window closes without a sale. */
  basePriceCents: Cents;
  likers: number;
  createdAt: number;
  updatedAt: number;
}

export interface Offer {
  id: number;
  itemId: number;
  listingId: number;
  platform: Platform;
  externalId: string;
  amountCents: Cents;
  netCents: Cents;
  buyer: string;
  status: OfferStatus;
  receivedAt: number;
  expiresAt: number;
  round: number;
  counterCents: Cents | null;
  windowId: number | null;
}

export interface WindowPrice {
  windowId: number;
  listingId: number;
  platform: Platform;
  grossCents: Cents;
  previousPriceCents: Cents;
  mode: 'private' | 'public';
  sentCount: number;
  ok: boolean;
  error: string | null;
}

export interface BidWindow {
  id: number;
  itemId: number;
  offerId: number;
  status: WindowStatus;
  offerNetCents: Cents;
  reserveNetCents: Cents;
  bumpBps: number;
  outreach: OutreachMode;
  openedAt: number;
  closesAt: number;
  closedAt: number | null;
  outcomeNetCents: Cents | null;
  liftCents: Cents | null;
  originalWithdrawn: boolean;
  note: string;
}

export interface Sale {
  id: number;
  itemId: number;
  listingId: number;
  platform: Platform;
  externalOrderId: string;
  grossCents: Cents;
  netCents: Cents;
  buyer: string;
  soldAt: number;
  status: SaleStatus;
  windowId: number | null;
}

export interface Delist {
  id: number;
  saleId: number;
  listingId: number;
  platform: Platform;
  requestedAt: number;
  completedAt: number | null;
  latencyMs: number | null;
  ok: boolean | null;
  error: string | null;
}

export type ActionKind =
  | 'publish'
  | 'update_price'
  | 'restore_price'
  | 'private_offer'
  | 'delist'
  | 'relist'
  | 'accept_offer'
  | 'decline_offer'
  | 'counter_offer';

export interface OutboundAction {
  id: number;
  itemId: number;
  listingId: number | null;
  platform: Platform;
  kind: ActionKind;
  amountCents: Cents | null;
  netCents: Cents | null;
  status: 'pending' | 'ok' | 'failed' | 'blocked';
  error: string | null;
  createdAt: number;
  completedAt: number | null;
  windowId: number | null;
  offerId: number | null;
}

export interface NotificationAction {
  id: string;
  label: string;
  primary?: boolean;
}

export interface AppNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  actions: NotificationAction[];
  data: Record<string, unknown>;
  createdAt: number;
  readAt: number | null;
  resolvedAt: number | null;
}

export interface ActivityEvent {
  id: number;
  ts: number;
  type: string;
  itemId: number | null;
  message: string;
  data: Record<string, unknown>;
}

export interface FeeRules {
  /** Marketplace commission in basis points of the sale price (1360 = 13.6%). */
  percentBps: number;
  /** Fixed per-order marketplace fee. */
  fixedCents: Cents;
  /** Payment processing in basis points, if the platform charges it separately. */
  processingBps: number;
  processingFixedCents: Cents;
  /** Optional small-sale rule: below thresholdCents the fixed fee changes or a flat fee replaces everything. */
  smallSale?: {
    thresholdCents: Cents;
    /** Replaces the whole fee with a flat amount (Poshmark style). */
    flatFeeCents?: Cents;
    /** Replaces only fixedCents (eBay style). */
    fixedCents?: Cents;
  };
}

export interface FeeSchedule {
  id: number;
  platform: Platform;
  version: number;
  effectiveFrom: number;
  rules: FeeRules;
  sourceNote: string;
  verified: boolean;
  createdAt: number;
}

export interface Settings {
  windowShareBps: number;
  windowCapMinutes: number;
  windowExpiryBufferMinutes: number;
  windowMinMinutes: number;
  minBumpBps: number;
  likersPerStep: number;
  bumpPerStepBps: number;
  defaultOutreach: OutreachMode;
  maxPublicDropsPerWeek: number;
  /** Offer lifetime per platform, in hours. Verify against each platform's current rules. */
  offerTtlHours: Record<Platform, number>;
  /** After accepting an offer, how long the buyer has to pay before paused listings come back. */
  paymentWindowHours: Record<Platform, number>;
  /** Which adapter powers each platform. */
  adapters: Record<Platform, 'sim' | 'ebay' | 'extension' | 'off'>;
}

/** Everything the seller needs to decide on one offer. */
export interface WindowPlan {
  eligible: boolean;
  reason: string | null;
  offerNetCents: Cents;
  floorNetCents: Cents;
  targetNetCents: Cents;
  bumpBps: number;
  reserveNetCents: Cents;
  windowMinutes: number;
  maxWindowMinutes: number;
  closesAt: number;
  outreach: OutreachMode;
  prices: Array<{
    listingId: number;
    platform: Platform;
    currentCents: Cents;
    grossCents: Cents;
    netCents: Cents;
    likers: number;
    supportsPrivateOffers: boolean;
    /** What the window does on this listing. */
    action: 'private_offer' | 'price_drop' | 'price_raise' | 'none';
    note: string;
  }>;
  counterSuggestionCents: Cents | null;
}

export interface Metrics {
  windowsClosed: number;
  windowsOpen: number;
  beatRate: number | null;
  avgLiftCents: number | null;
  totalLiftCents: number;
  lostOfferRate: number | null;
  tapRate: number | null;
  doubleSells: number;
  avgDelistLatencyMs: number | null;
  salesCount: number;
  grossCents: number;
  netCents: number;
  profitCents: number;
}
