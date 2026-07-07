-- Logistics foundation — port of the core fulfillment tables from the
-- legacy WEBSITE_DATABASE_URL schema (trips, trucks, truck_types,
-- truck_shifts, routes, route_stops, shipping_zones) into clean,
-- tenant-scoped tables in the new ERP.
--
-- This is Phase 1 of the "new ERP owns the whole order lifecycle"
-- initiative. The goal of THIS migration is the schema only — a
-- bridge layer in lib/logistics/bridge.ts will pull existing legacy
-- rows into these tables.
--
-- Design choices vs. the legacy schema:
--
-- 1. CLEAN COLUMNS. Legacy `trips` has 110 columns; half are NetSuite
--    sync artifacts. The new `delivery_stops` captures the meaningful
--    state in ~50 columns.
--
-- 2. ONE ENTITY PER PHYSICAL DELIVERY. Legacy has both `trips` and
--    `route_stops` (a join table). Here `delivery_stops` IS the
--    entity — route_id + sequence live on it directly.
--
-- 3. STATUS MACHINE. Single `status` column replaces legacy's mix of
--    `status`, `loading_status`, `released_for_loading`,
--    `loader_confirmed`, `driver_confirmed` booleans. Explicit
--    timestamps per transition.
--
-- 4. TENANT-SCOPED. Every table has tenant_id and unique constraints
--    are (tenant_id, business_key).
--
-- 5. LEGACY_ID MAPPING. Each table carries legacy_id for the bridge
--    to do idempotent upserts: INSERT ... ON CONFLICT (tenant_id,
--    legacy_id) DO UPDATE.
--
-- No data backfill here — that's the bridge's job.

-- ============================================================================
-- 1. truck_types
-- ============================================================================

CREATE TABLE IF NOT EXISTS truck_types (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code                     VARCHAR(20) NOT NULL,     -- SA, TA, FB, DT, PU
  name                     VARCHAR(100) NOT NULL,    -- 'Single Axle', 'Flatbed'
  min_tsv                  NUMERIC(10,2),
  max_tsv                  NUMERIC(10,2),
  -- A flatbed consolidates multiple stops into a single route;
  -- single/tandem axles are single-stop per load.
  consolidates             BOOLEAN NOT NULL DEFAULT false,
  daily_revenue_target     NUMERIC(10,2),
  sort_order               INTEGER NOT NULL DEFAULT 0,
  is_active                BOOLEAN NOT NULL DEFAULT true,
  legacy_id                INTEGER,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_truck_types_tenant_active ON truck_types(tenant_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_truck_types_legacy
  ON truck_types(tenant_id, legacy_id) WHERE legacy_id IS NOT NULL;

-- ============================================================================
-- 2. trucks
-- ============================================================================

CREATE TABLE IF NOT EXISTS trucks (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  truck_number             VARCHAR(40) NOT NULL,     -- 'T-101', 'FB-1'
  name                     VARCHAR(100) NOT NULL,    -- human-friendly label

  truck_type_id            INTEGER REFERENCES truck_types(id),

  -- Capacity limits
  tsv_limit                NUMERIC(10,2),
  pallet_limit             NUMERIC(10,2),
  cubic_yard_limit         NUMERIC(10,2),

  home_location_id         INTEGER REFERENCES locations(id),

  daily_revenue_target     NUMERIC(10,2),
  is_active                BOOLEAN NOT NULL DEFAULT true,
  notes                    TEXT,
  legacy_id                INTEGER,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, truck_number)
);

CREATE INDEX IF NOT EXISTS idx_trucks_tenant_active ON trucks(tenant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_trucks_tenant_type   ON trucks(tenant_id, truck_type_id);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_trucks_legacy
  ON trucks(tenant_id, legacy_id) WHERE legacy_id IS NOT NULL;

-- ============================================================================
-- 3. shipping_zones — ZIP → zone + rates + lead times
-- ============================================================================

CREATE TABLE IF NOT EXISTS shipping_zones (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  zipcode                  VARCHAR(10) NOT NULL,

  zone                     VARCHAR(50),
  zone_area_specific       VARCHAR(100),
  city                     VARCHAR(100),
  state                    VARCHAR(20),
  county                   VARCHAR(100),
  metro_area               VARCHAR(100),

  distance_from_fc         NUMERIC(10,2),
  time_from_fc_minutes     INTEGER,
  fulfillment_center       VARCHAR(100),

  -- Rates per truck type
  single_axle_rate         NUMERIC(10,2),
  tandem_axle_rate         NUMERIC(10,2),
  flatbed_rate             NUMERIC(10,2),
  pickup_rate              NUMERIC(10,2),
  plant_rate               NUMERIC(10,2),

  -- Lead days (min / max) per truck type
  min_lead_days            INTEGER,
  single_axle_lead_days    INTEGER,
  single_axle_max_lead_days INTEGER,
  tandem_lead_days         INTEGER,
  tandem_max_lead_days     INTEGER,
  flatbed_lead_days        INTEGER,
  flatbed_max_lead_days    INTEGER,
  plant_lead_days          INTEGER,
  plant_max_lead_days      INTEGER,

  -- Tax
  tax_rate                 NUMERIC(8,4),
  tax_code                 VARCHAR(40),

  traffic_rule             VARCHAR(40),
  purchase_minimum         NUMERIC(10,2),
  price_multiplier         NUMERIC(6,4),
  market_region_id         INTEGER,

  is_active                BOOLEAN NOT NULL DEFAULT true,
  legacy_id                INTEGER,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, zipcode)
);

CREATE INDEX IF NOT EXISTS idx_shipping_zones_tenant_zone ON shipping_zones(tenant_id, zone);
CREATE INDEX IF NOT EXISTS idx_shipping_zones_tenant_city ON shipping_zones(tenant_id, city);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_shipping_zones_legacy
  ON shipping_zones(tenant_id, legacy_id) WHERE legacy_id IS NOT NULL;

-- ============================================================================
-- 4. truck_shifts — daily truck+driver assignment
-- ============================================================================

CREATE TABLE IF NOT EXISTS truck_shifts (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  truck_id                 INTEGER NOT NULL REFERENCES trucks(id),
  shift_date               DATE NOT NULL,

  -- Driver (user or free-text snap for legacy rows)
  driver_user_id           INTEGER,
  driver_name_snap         VARCHAR(255),

  start_time               TIME,
  end_time                 TIME,
  allocated_minutes        INTEGER,
  total_trip_minutes       INTEGER DEFAULT 0,
  vendor_pickup_minutes    INTEGER DEFAULT 0,
  pickup_count             INTEGER DEFAULT 0,
  delivery_count           INTEGER DEFAULT 0,
  stop_count               INTEGER DEFAULT 0,
  total_mileage            INTEGER DEFAULT 0,

  -- 'scheduled' | 'active' | 'complete' | 'cancelled' | 'inactive'
  status                   VARCHAR(20) NOT NULL DEFAULT 'scheduled',
  is_active                BOOLEAN NOT NULL DEFAULT true,
  daily_target_revenue     NUMERIC(10,2),
  notes                    TEXT,

  assigned_by              VARCHAR(255),
  assigned_at              TIMESTAMPTZ,

  legacy_id                INTEGER,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, truck_id, shift_date)
);

CREATE INDEX IF NOT EXISTS idx_truck_shifts_tenant_date   ON truck_shifts(tenant_id, shift_date);
CREATE INDEX IF NOT EXISTS idx_truck_shifts_tenant_truck  ON truck_shifts(tenant_id, truck_id);
CREATE INDEX IF NOT EXISTS idx_truck_shifts_tenant_driver ON truck_shifts(tenant_id, driver_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_truck_shifts_legacy
  ON truck_shifts(tenant_id, legacy_id) WHERE legacy_id IS NOT NULL;

-- ============================================================================
-- 5. routes — ordered set of stops on one truck shift (flatbed consolidation)
-- ============================================================================

CREATE TABLE IF NOT EXISTS routes (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  route_number             VARCHAR(40) NOT NULL,
  name                     VARCHAR(200),

  truck_shift_id           INTEGER REFERENCES truck_shifts(id),
  truck_id                 INTEGER REFERENCES trucks(id),
  truck_type_id            INTEGER REFERENCES truck_types(id),
  delivery_date            DATE NOT NULL,
  load_number              INTEGER,

  -- Rollup (maintained by app code)
  stop_count               INTEGER NOT NULL DEFAULT 0,
  total_tsv                NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_pallets            NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_minutes            INTEGER,
  total_travel_hours       NUMERIC(6,2),
  load_time_minutes        INTEGER,
  unload_time_minutes      INTEGER,
  traffic_buffer_percent   NUMERIC(6,2),

  -- 'planned' | 'released' | 'loading' | 'loaded' | 'in_transit' | 'complete' | 'cancelled'
  status                   VARCHAR(20) NOT NULL DEFAULT 'planned',
  released_for_loading     BOOLEAN NOT NULL DEFAULT false,
  released_at              TIMESTAMPTZ,
  loading_started_at       TIMESTAMPTZ,
  loading_completed_at     TIMESTAMPTZ,
  loaded_by_id             INTEGER,
  departed_at              TIMESTAMPTZ,
  completed_at             TIMESTAMPTZ,

  route_zones              TEXT,
  centroid_lat             NUMERIC(10,6),
  centroid_lng             NUMERIC(10,6),

  source                   VARCHAR(20) NOT NULL DEFAULT 'native',  -- 'native' | 'legacy_bridge'
  legacy_id                INTEGER,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, route_number)
);

CREATE INDEX IF NOT EXISTS idx_routes_tenant_date  ON routes(tenant_id, delivery_date);
CREATE INDEX IF NOT EXISTS idx_routes_tenant_truck ON routes(tenant_id, truck_id);
CREATE INDEX IF NOT EXISTS idx_routes_tenant_shift ON routes(tenant_id, truck_shift_id);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_routes_legacy
  ON routes(tenant_id, legacy_id) WHERE legacy_id IS NOT NULL;

-- ============================================================================
-- 6. delivery_stops — one row per physical delivery to a customer
-- ============================================================================

CREATE TABLE IF NOT EXISTS delivery_stops (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  stop_number              VARCHAR(40) NOT NULL,

  -- Source document
  sales_order_id           INTEGER REFERENCES erp_sales_orders(id),
  source_type              VARCHAR(30) NOT NULL DEFAULT 'sales_order',
  trip_type                VARCHAR(30) NOT NULL DEFAULT 'delivery',  -- delivery | pickup | transfer

  -- Assignment
  route_id                 INTEGER REFERENCES routes(id),
  truck_shift_id           INTEGER REFERENCES truck_shifts(id),
  truck_id                 INTEGER REFERENCES trucks(id),
  sequence                 INTEGER,  -- position within route
  load_number              INTEGER,

  -- Customer (FK + snapshot)
  customer_id              INTEGER REFERENCES customers(id),
  customer_name_snap       VARCHAR(255),
  customer_phone_snap      VARCHAR(40),
  alternate_phone          VARCHAR(40),
  ok_to_deliver_without_answer BOOLEAN DEFAULT false,

  -- Ship-to
  ship_address             TEXT,
  ship_city                VARCHAR(100),
  ship_state               VARCHAR(20),
  ship_zip                 VARCHAR(20),
  latitude                 NUMERIC(10,6),
  longitude                NUMERIC(10,6),
  zone_id                  INTEGER REFERENCES shipping_zones(id),
  zone_location            VARCHAR(100),
  distance_from_fc         NUMERIC(10,2),

  -- Schedule
  delivery_date            DATE NOT NULL,
  delivery_window          VARCHAR(50),
  start_delivery_window    DATE,
  end_delivery_window      DATE,
  scheduled_time           TIME,
  time_window              VARCHAR(50),

  -- Sizing
  total_tsv                NUMERIC(12,2),
  pallet_count             NUMERIC(12,2),
  cubic_yards              NUMERIC(12,2),
  items                    JSONB,  -- line snapshot

  -- Time estimates
  drive_to_minutes         INTEGER,
  load_time_minutes        INTEGER,
  unload_time_minutes      INTEGER,
  total_trip_minutes       INTEGER,

  -- State machine — single authoritative status column.
  -- unscheduled -> scheduled -> released -> loading -> loaded
  --              -> in_transit -> arrived -> delivered
  -- OR            -> skipped / cancelled
  status                   VARCHAR(20) NOT NULL DEFAULT 'unscheduled',

  -- Transition timestamps (all nullable until transition happens)
  ready_to_load            BOOLEAN NOT NULL DEFAULT false,
  ready_to_load_at         TIMESTAMPTZ,
  released_at              TIMESTAMPTZ,
  loading_started_at       TIMESTAMPTZ,
  loaded_at                TIMESTAMPTZ,
  loader_confirmed         BOOLEAN NOT NULL DEFAULT false,
  loader_confirmed_at      TIMESTAMPTZ,
  loader_user_id           INTEGER,
  driver_confirmed         BOOLEAN NOT NULL DEFAULT false,
  driver_confirmed_at      TIMESTAMPTZ,
  driver_user_id           INTEGER,
  trip_started_at          TIMESTAMPTZ,
  arrived_at               TIMESTAMPTZ,
  delivered_at             TIMESTAMPTZ,
  is_skipped               BOOLEAN NOT NULL DEFAULT false,
  skipped_at               TIMESTAMPTZ,
  skip_reason              TEXT,

  -- Proof of delivery
  photo_urls               TEXT[],
  signature_url            TEXT,

  -- Notes
  delivery_notes           TEXT,
  internal_notes           TEXT,
  dispatch_notes           TEXT,
  delivery_instructions    TEXT,
  material_placement       TEXT,
  home_description         TEXT,

  -- Customer comms
  on_my_way_sent_at        TIMESTAMPTZ,
  customer_called_at       TIMESTAMPTZ,
  customer_call_notes      TEXT,

  -- Billing
  shipping_fee             NUMERIC(12,2),
  invoice_id               INTEGER REFERENCES ar_invoices(id),
  is_direct_ship           BOOLEAN DEFAULT false,

  -- Cross-links (for returns / transfers / vendor pickups)
  linked_stop_id           INTEGER REFERENCES delivery_stops(id),
  from_location_id         INTEGER REFERENCES locations(id),
  to_location_id           INTEGER REFERENCES locations(id),
  purchase_order_id        INTEGER,
  service_request_id       INTEGER,

  -- Origin
  source                   VARCHAR(20) NOT NULL DEFAULT 'native',  -- 'native' | 'legacy_bridge'
  legacy_trip_id           INTEGER,

  created_by               VARCHAR(255),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, stop_number)
);

CREATE INDEX IF NOT EXISTS idx_delivery_stops_tenant_date       ON delivery_stops(tenant_id, delivery_date);
CREATE INDEX IF NOT EXISTS idx_delivery_stops_tenant_status     ON delivery_stops(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_delivery_stops_tenant_route      ON delivery_stops(tenant_id, route_id);
CREATE INDEX IF NOT EXISTS idx_delivery_stops_tenant_shift      ON delivery_stops(tenant_id, truck_shift_id);
CREATE INDEX IF NOT EXISTS idx_delivery_stops_tenant_truck_date ON delivery_stops(tenant_id, truck_id, delivery_date);
CREATE INDEX IF NOT EXISTS idx_delivery_stops_tenant_so         ON delivery_stops(tenant_id, sales_order_id);
CREATE INDEX IF NOT EXISTS idx_delivery_stops_tenant_customer   ON delivery_stops(tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_delivery_stops_tenant_zip        ON delivery_stops(tenant_id, ship_zip);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_delivery_stops_legacy
  ON delivery_stops(tenant_id, legacy_trip_id) WHERE legacy_trip_id IS NOT NULL;

-- ============================================================================
-- 7. Roadmap updates — flip the logistics modules to in_progress
-- ============================================================================

UPDATE roadmap_modules
SET status       = 'in_progress',
    started_at   = COALESCE(started_at, NOW()),
    updated_at   = NOW()
WHERE slug IN (
    'truck-types',
    'zones',
    'routes',
    'truck-shifts',
    'dispatch-dashboard',
    'delivery-stops'
  )
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status = 'planned';
