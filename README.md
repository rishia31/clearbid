# ClearBid MVP

ClearBid lists one item on several resale marketplaces and keeps every number in **net payout**: what you take home after fees and shipping. When an offer arrives, one tap opens a **bidding window**. For a set time, the item's other listings are repriced so that any sale there nets at least a few percent more than the offer. If another platform beats the offer, that sale wins and everything else comes down. If not, you take the original offer.

The spec this builds is in the ClearBid Claude Doc. This MVP runs end to end against a **marketplace simulator**. It also includes an eBay adapter (written against eBay's official APIs, not yet run against live eBay) and a browser-extension bridge (the protocol only; no per-site actions).

## Run it

Needs Node 24 or newer (it uses built-in TypeScript support and `node:sqlite`).

```powershell
npm install
npm run dev
```

Open http://localhost:5173. The API runs on port 8790 (set `CLEARBID_PORT` to change it). On start, the server loads 8 demo items and 3 offers, including the spec's example: a $40 eBay offer on a Patagonia fleece.

A quick tour:

1. **Offers**: open the $40 eBay offer. It nets $34.16. Under "Shop it around", Mercari goes to $39.86 and Poshmark to $44.84, so either one nets $35.87 (+5%). Tap **Shop it**.
2. **Simulator**: buy the fleece on Mercari, or wait for a liker to take the private offer. The window closes as "won better sale", the other listings are delisted, and a notification shows the lift.
3. **Home**: the window metrics update (beat rate, lift, delist speed, double-sells).

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | 41 tests: fee math, window rules, the window state machine, races and guardrails, CSV import, timer recovery |
| `npm run typecheck` | Server and web TypeScript checks |
| `npm run build` then `npm start` | Production build; the API serves the web app at http://localhost:8790 |

## What is built

- **Cross-listing**: create an item once with a floor and target in net; ClearBid suggests a price per platform. Edit prices, list on more platforms, end, relist. CSV import (Inventory → Import).
- **Net-payout engine**: integer-cent fee math per platform, including small-sale rules. Fee tables are versioned in the database, and Settings has a calculator.
- **Offer inbox**: sorted by net, with a verdict on each offer (can shop around, below floor, and so on). Accept, decline or counter; the counter suggestion steps down toward the floor.
- **Bidding window**: length is a share of the offer's remaining time (25% by default, capped at 6 h, closing at least 1 h before the offer expires; you can override it). The bump is at least 5%, plus 2% for every 5 likers, capped at your target. Outreach is private offers to likers, a public price drop, or both. Public drops are limited per week.
- **Outcomes**: a better sale wins; a second offer that beats the reserve can be accepted; no winner means the original offer is accepted at close. If the original buyer withdraws and nobody beats it, the window is lost and prices are restored. You can cancel any time.
- **Soft lock**: when a non-binding offer (eBay, Depop) is accepted, the other listings pause until the buyer pays. If they never pay, the listings come back after the payment window.
- **Double-sell protection**: each item has a lock, sales are claimed atomically, and the database allows one completed sale per item. Delists run in parallel; a second sale that slips through raises a double-sell alert.
- **Floor guard in the database**: a trigger refuses any accept, counter, price change or private offer that nets below the floor, whatever the code path.
- **Notifications** with action buttons (Accept now, Cancel window, Shop it); browser notifications when the tab is hidden. Live updates over WebSocket.
- **Activity**: a timeline plus a log of every marketplace call with its result.
- **Restart safety**: window, offer and payment timers live in the database and are re-armed at start.

## Layout

```
server/
  domain/     types, fee math, window rules, clock (scaled for the simulator)
  db/         SQLite schema with triggers and unique indexes; Store
  engine/     Engine (offers, windows, sales, delists, timers), CSV import
  adapters/   simulator/, ebay/, extension/ (bridge), registry, capabilities
  http/       Express API
web/          React + Vite app (hash routes, PWA manifest)
extension/    Chrome MV3 extension shell for the bridge
tests/        node:test suites
```

Every marketplace sits behind one `MarketplaceAdapter` interface. Settings → Marketplace connections picks the adapter for each platform: simulator, eBay API, browser extension, or off.

## Simulator

Simulated buyers each have a hidden value for the item. They like listings, make offers, buy at list price, take private offers and price drops when the price is under their value, and sometimes withdraw offers or never pay. Time runs at 60× by default (`SIM_SPEED`), so a 6 h window takes 6 real minutes. You can change the speed live on the Simulator page, along with API latency and failure rate (to test failed delists). `SIM_SEED` makes runs repeatable.

While every platform is on the simulator, the database is wiped and reseeded at each start, because simulated listings live in memory. Set `SEED_DEMO=0` to start empty.

## eBay (untested against live eBay)

`server/adapters/ebay/ebayAdapter.ts` uses the Inventory API to list, the Negotiation API for offers to interested buyers, the Trading API for Best Offers, and the Fulfillment API to poll orders. Set these in the environment before `npm run dev`, then pick "eBay API" in Settings:

```
EBAY_ENV=sandbox            # or production
EBAY_CLIENT_ID=...
EBAY_CLIENT_SECRET=...
EBAY_REFRESH_TOKEN=...      # user token with sell.inventory, sell.fulfillment and sell.account scopes
EBAY_FULFILLMENT_POLICY_ID=...
EBAY_PAYMENT_POLICY_ID=...
EBAY_RETURN_POLICY_ID=...
EBAY_MERCHANT_LOCATION_KEY=...
EBAY_CATEGORY_ID=11450      # check the right leaf category for each item
```

Keep these out of git (`.env` is ignored). Run it against the sandbox first.

## Browser extension (shell only)

Poshmark, Mercari, Depop and Grailed have no public seller APIs, so the plan is a browser extension that acts in your own logged-in session. `extension/` is a Chrome MV3 extension that connects to `ws://localhost:8790/bridge` with the token the server prints at start, and answers jobs. **No per-site actions are built**: every job is refused with a message, and the refusal appears in the item's action log. Which platforms to automate, and how far, is an open product decision, because several platforms' terms limit automated tools.

To load it, open `chrome://extensions`, turn on Developer mode, choose Load unpacked, and pick the `extension` folder. Paste the token in its popup, then set a platform to "Browser extension" in Settings.

## Known limits

- **Fees are approximate and unverified.** Check each platform's current fee page and publish a new version in Settings → Fee tables (it records the source and whether you checked it).
- Offer expiry and payment windows per platform are defaults, also unverified; they can be edited in Settings.
- One seller, no accounts or auth. The API listens on 127.0.0.1 only (`CLEARBID_HOST` changes that; don't expose it without adding auth).
- The eBay adapter has not been run against eBay. The extension does nothing on marketplaces yet.
- Shipping is one flat "shipping you cover" amount per item, not label-based.
