import type { Platform } from '../domain/types.ts';
import type { AdapterCapabilities } from './types.ts';

/**
 * What each real marketplace supports, as best known. Verify each before relying on it:
 * platforms change these features. The simulator models the same behaviour.
 *
 * - eBay: sanctioned APIs for listings, Best Offer responses and offers to watchers.
 *   Accepting a Best Offer is not the same as payment, so the sale lands later.
 * - Poshmark: offers are binding (accepting completes the sale). Offers to likers exist.
 * - Mercari, Depop, Grailed: offers to likers or watchers exist. Depop offers are not
 *   binding until checkout. No public seller APIs.
 */
export const PLATFORM_CAPABILITIES: Record<Platform, AdapterCapabilities> = {
  ebay: { officialApi: true, privateOffers: true, counterOffers: true, bindingOffers: false },
  poshmark: { officialApi: false, privateOffers: true, counterOffers: true, bindingOffers: true },
  mercari: { officialApi: false, privateOffers: true, counterOffers: true, bindingOffers: true },
  depop: { officialApi: false, privateOffers: true, counterOffers: true, bindingOffers: false },
  grailed: { officialApi: false, privateOffers: true, counterOffers: true, bindingOffers: true },
};
