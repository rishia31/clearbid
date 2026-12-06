// Shapes the API returns, built from the server's domain types.
import type {
  ActivityEvent,
  BidWindow,
  Delist,
  FeeSchedule,
  Item,
  Listing,
  Metrics,
  Offer,
  OutboundAction,
  Platform,
  Sale,
  Settings,
  WindowPlan,
  WindowPrice,
} from '../../../server/domain/types.ts';

export type * from '../../../server/domain/types.ts';

export interface Breakdown {
  grossCents: number;
  commissionCents: number;
  fixedCents: number;
  processingCents: number;
  shippingSubsidyCents: number;
  totalFeesCents: number;
  netCents: number;
}

export type WindowWithDetail = BidWindow & { item?: Item; offer?: Offer; prices: WindowPrice[] };

export interface DashboardData {
  now: number;
  metrics: Metrics;
  counts: Record<string, number>;
  pendingOffers: number;
  openWindows: WindowWithDetail[];
  recentSales: Array<Sale & { item?: Item }>;
  events: ActivityEvent[];
}

export type InboxOffer = Offer & { item: Item; plan: WindowPlan };

export interface OfferDetail {
  offer: Offer;
  item: Item;
  breakdown: Breakdown;
  window: (BidWindow & { prices: WindowPrice[] }) | null;
  history: Offer[];
}

export type ItemRow = Item & { listings: Listing[]; pendingOffers: number; openWindow: BidWindow | null };

export interface ItemDetailData {
  item: Item;
  listings: Array<Listing & Breakdown>;
  offers: Offer[];
  windows: Array<BidWindow & { prices: WindowPrice[] }>;
  sales: Array<Sale & { delists: Delist[] }>;
  quotes: Array<{ platform: Platform; enabled: boolean; targetPriceCents: number; floorPriceCents: number }>;
  actions: OutboundAction[];
  events: ActivityEvent[];
}

export interface AdapterInfo {
  platform: Platform;
  kind: string;
  officialApi: boolean;
  connected: boolean;
}

export interface SettingsData {
  settings: Settings;
  adapters: AdapterInfo[];
  warnings: string[];
}

export interface FeesData {
  current: FeeSchedule[];
  history: FeeSchedule[];
}

export interface SimData {
  auto: boolean;
  latencyMs: [number, number];
  failureRate: number;
  speed: number;
  now: number;
  listings: Array<{
    platform: Platform;
    externalId: string;
    sku: string;
    title: string;
    priceCents: number;
    status: 'active' | 'paused' | 'sold';
    valueCents: number;
    likers: number;
  }>;
  offers: Array<{
    externalId: string;
    platform: Platform;
    listingId: string;
    amountCents: number;
    buyer: string;
    status: string;
    expiresAt: number;
    round: number;
  }>;
}
