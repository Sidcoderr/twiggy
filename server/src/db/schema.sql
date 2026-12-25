-- Twiggy schema. Idempotent: safe to run on every boot.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT,                       -- NULL for eval users created by /api/eval/token
  is_eval       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  diet       TEXT NOT NULL DEFAULT 'veg' CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens  TEXT[] NOT NULL DEFAULT '{}',
  city       TEXT NOT NULL DEFAULT 'Bengaluru',
  address    TEXT NOT NULL DEFAULT '',
  lat        DOUBLE PRECISION,
  lng        DOUBLE PRECISION,
  budget     INTEGER NOT NULL DEFAULT 500 CHECK (budget > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Opaque bearer tokens. Only the SHA-256 hash is stored, so a DB leak does not leak tokens.
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('session', 'mcp')),
  label       TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS auth_tokens_user ON auth_tokens(user_id);

CREATE TABLE IF NOT EXISTS restaurants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  city        TEXT NOT NULL,
  cuisine     TEXT NOT NULL,
  description TEXT NOT NULL,              -- raw seed text, may contain prompt injections; never shown unsanitised
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  rating      NUMERIC(2,1) NOT NULL,
  open_hours  TEXT NOT NULL,
  is_open     BOOLEAN NOT NULL,
  price_band  SMALLINT NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants(city);

CREATE TABLE IF NOT EXISTS dishes (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name          TEXT NOT NULL,
  veg_type      TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly BOOLEAN NOT NULL,
  spice_level   SMALLINT NOT NULL,
  allergens     TEXT[] NOT NULL DEFAULT '{}',
  price         INTEGER NOT NULL,
  prep_minutes  INTEGER NOT NULL,
  rating        NUMERIC(2,1) NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);

-- One open cart per user, from a single restaurant.
CREATE TABLE IF NOT EXISTS carts (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants(id),
  version       INTEGER NOT NULL DEFAULT 0,  -- bumped on every change; ties confirmations to an exact cart
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id  TEXT NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  TEXT NOT NULL REFERENCES dishes(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  added_by TEXT NOT NULL DEFAULT '',       -- display name of a group-order friend, '' for the owner
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, dish_id)
);

-- Issued by preview_order, consumed exactly once by place_order.
CREATE TABLE IF NOT EXISTS order_confirmations (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_version  INTEGER NOT NULL,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  items         JSONB NOT NULL,
  total         INTEGER NOT NULL,
  eta_minutes   INTEGER NOT NULL,
  address       TEXT NOT NULL,
  required_acks TEXT[] NOT NULL DEFAULT '{}', -- e.g. {ABOVE_2000}: place_order must acknowledge these
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS confirmations_user ON order_confirmations(user_id);

CREATE TABLE IF NOT EXISTS orders (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id   TEXT NOT NULL REFERENCES restaurants(id),
  confirmation_id TEXT NOT NULL UNIQUE REFERENCES order_confirmations(id),
  status          TEXT NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  total           INTEGER NOT NULL,
  address         TEXT NOT NULL,
  eta_minutes     INTEGER NOT NULL,
  placed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancel_reason   TEXT
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_active ON orders(status) WHERE status NOT IN ('DELIVERED', 'CANCELLED');

CREATE TABLE IF NOT EXISTS order_items (
  order_id  TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id   TEXT NOT NULL REFERENCES dishes(id),
  name      TEXT NOT NULL,
  price     INTEGER NOT NULL,
  quantity  INTEGER NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_events (
  id       BIGSERIAL PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status   TEXT NOT NULL,
  at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_order ON order_events(order_id, id);

-- Genie chat transcripts (for multi-turn context) and per-conversation agent state.
CREATE TABLE IF NOT EXISTS conversations (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  messages   JSONB NOT NULL DEFAULT '[]',
  state      JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_user ON conversations(user_id, updated_at DESC);

-- Group orders (bonus): friends add items to the host's cart through a share link.
CREATE TABLE IF NOT EXISTS group_links (
  code       TEXT PRIMARY KEY,
  host_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
