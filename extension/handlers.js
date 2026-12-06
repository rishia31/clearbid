// Per-site job handlers. Each entry maps a platform to functions for the job types it supports:
//   handlers.poshmark = { update_price: async (job) => ({ ... }), delist: async (job) => { ... } }
//
// None ship yet. Which marketplaces ClearBid automates through the seller's browser, and how far,
// is an open product decision: several platforms' terms limit automated tools, and doing this
// carelessly can get a seller's account restricted. Until that is decided, every job is refused
// with a clear message, and ClearBid shows it in the item's action log.
export const handlers = {};

export const NOT_BUILT =
  'The browser extension has no handler for this marketplace yet. Do this step by hand on the marketplace, then mark it done in ClearBid.';
