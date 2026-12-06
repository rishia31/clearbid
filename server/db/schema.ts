// SQLite schema. Two guardrails from the spec live here, not in application code:
//  1. actions_floor_guard: no outbound price, offer, counter or acceptance can be recorded
//     (and so dispatched) if its net payout is below the item's floor.
//  2. sales_one_completed_per_item: only one completed sale can exist per item. A second
//     purchase is recorded as a 'conflict' (a double-sell) instead.

export const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fee_schedules (
  id INTEGER PRIMARY KEY,
  platform TEXT NOT NULL,
  version INTEGER NOT NULL,
  effective_from INTEGER NOT NULL,
  rules_json TEXT NOT NULL,
  source_note TEXT NOT NULL DEFAULT '',
  verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (platform, version)
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '',
  size TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  photo_url TEXT NOT NULL DEFAULT '',
  cogs_cents INTEGER NOT NULL DEFAULT 0 CHECK (cogs_cents >= 0),
  floor_net_cents INTEGER NOT NULL CHECK (floor_net_cents >= 0),
  target_net_cents INTEGER NOT NULL,
  shipping_subsidy_cents INTEGER NOT NULL DEFAULT 0 CHECK (shipping_subsidy_cents >= 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','active','in_window','pending_payment','sold','archived')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (target_net_cents >= floor_net_cents)
);

CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','paused','delisted','sold','error')),
  list_price_cents INTEGER NOT NULL CHECK (list_price_cents >= 0),
  base_price_cents INTEGER NOT NULL CHECK (base_price_cents >= 0),
  likers INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (item_id, platform)
);
CREATE INDEX IF NOT EXISTS listings_external ON listings(platform, external_id);

CREATE TABLE IF NOT EXISTS windows (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  offer_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','won_better_sale','accepted_other_offer','accepted_original','cancelled','lost')),
  offer_net_cents INTEGER NOT NULL,
  reserve_net_cents INTEGER NOT NULL,
  bump_bps INTEGER NOT NULL,
  outreach TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  closes_at INTEGER NOT NULL,
  closed_at INTEGER,
  outcome_net_cents INTEGER,
  lift_cents INTEGER,
  original_withdrawn INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT ''
);
-- At most one open window per item.
CREATE UNIQUE INDEX IF NOT EXISTS windows_one_open_per_item ON windows(item_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS window_prices (
  window_id INTEGER NOT NULL REFERENCES windows(id) ON DELETE CASCADE,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  gross_cents INTEGER NOT NULL,
  previous_price_cents INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('private','public')),
  sent_count INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  PRIMARY KEY (window_id, listing_id)
);

CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  net_cents INTEGER NOT NULL,
  buyer TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','declined','countered','expired','withdrawn','superseded')),
  received_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  round INTEGER NOT NULL DEFAULT 1,
  counter_cents INTEGER,
  window_id INTEGER REFERENCES windows(id),
  UNIQUE (platform, external_id)
);
CREATE INDEX IF NOT EXISTS offers_status ON offers(status, expires_at);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  external_order_id TEXT NOT NULL,
  gross_cents INTEGER NOT NULL,
  net_cents INTEGER NOT NULL,
  buyer TEXT NOT NULL DEFAULT '',
  sold_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed','conflict')),
  window_id INTEGER REFERENCES windows(id),
  UNIQUE (platform, external_order_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS sales_one_completed_per_item ON sales(item_id) WHERE status = 'completed';

CREATE TABLE IF NOT EXISTS delists (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  completed_at INTEGER,
  latency_ms INTEGER,
  ok INTEGER,
  error TEXT
);

CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  listing_id INTEGER REFERENCES listings(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('publish','update_price','restore_price','private_offer','delist','relist','accept_offer','decline_offer','counter_offer')),
  amount_cents INTEGER,
  net_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ok','failed','blocked')),
  error TEXT,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  window_id INTEGER REFERENCES windows(id),
  offer_id INTEGER REFERENCES offers(id)
);
CREATE INDEX IF NOT EXISTS actions_item ON actions(item_id, created_at);

CREATE TRIGGER IF NOT EXISTS actions_floor_guard_missing
BEFORE INSERT ON actions
WHEN NEW.kind IN ('accept_offer','counter_offer','update_price','private_offer') AND NEW.net_cents IS NULL
BEGIN
  SELECT RAISE(ABORT, 'FLOOR_GUARD: net payout is required for this action');
END;

CREATE TRIGGER IF NOT EXISTS actions_floor_guard
BEFORE INSERT ON actions
WHEN NEW.kind IN ('accept_offer','counter_offer','update_price','private_offer')
  AND NEW.net_cents < (SELECT floor_net_cents FROM items WHERE id = NEW.item_id)
BEGIN
  SELECT RAISE(ABORT, 'FLOOR_GUARD: net payout is below the seller''s floor');
END;

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  actions_json TEXT NOT NULL DEFAULT '[]',
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  resolved_at INTEGER
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  type TEXT NOT NULL,
  item_id INTEGER,
  message TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);

CREATE TABLE IF NOT EXISTS timers (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  fire_at INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  UNIQUE (kind, ref_id)
);
`;
