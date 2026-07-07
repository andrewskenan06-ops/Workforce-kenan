# Shipping & Logistics System

Comprehensive documentation for the shipping, delivery, and logistics system. This covers the full data flow from customer ZIP entry through delivery execution.

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Database Schema](#2-database-schema)
3. [API Routes](#3-api-routes)
4. [Library Functions](#4-library-functions)
5. [Business Logic](#5-business-logic)
6. [NetSuite Integration](#6-netsuite-integration)
7. [Delivery Windows](#7-delivery-windows)
8. [Admin Management](#8-admin-management)
9. [Future Features](#9-future-features)
10. [Loader Workflow](#10-loader-workflow)
11. [Driver Workflow](#11-driver-workflow)
12. [Logistics Database Schema](#12-logistics-database-schema)
13. [Related Documentation](#13-related-documentation)
14. [Data Flow: Order to Delivery](#14-data-flow-order-to-delivery)

---

## 1. System Overview

### Purpose

The shipping system handles:
- **Zone/Rate Lookup**: Determine if delivery is available and pricing by ZIP code
- **Delivery Estimation**: Calculate estimated delivery dates based on truck type and zone
- **Shipping Cost Calculation**: Calculate total shipping cost based on cart items and truck requirements
- **Delivery Windows**: Allow customers to specify "no earlier than" / "no later than" date ranges
- **Route Management**: (NetSuite) Assign orders to trucks and optimize delivery routes

### Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                        CUSTOMER FLOW                              │
│  ZIP Entry → Zone Lookup → Delivery Estimate → Cart Shipping     │
└───────────────────────────────┬──────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────┐
│                        NEON DATABASE                              │
│  ┌──────────────────┐    ┌───────────────┐    ┌───────────────┐ │
│  │ shipping_zones   │    │ truck_types   │    │market_regions │ │
│  │ - rates          │    │ - capacities  │    │- multipliers  │ │
│  │ - lead days      │    │ - consolidate │    │               │ │
│  └────────┬─────────┘    └───────┬───────┘    └───────────────┘ │
└───────────┼──────────────────────┼──────────────────────────────┘
            │                      │
            ▼                      ▼
┌──────────────────────────────────────────────────────────────────┐
│                        NETSUITE (ERP)                             │
│  ┌────────────────┐    ┌────────────────┐    ┌────────────────┐ │
│  │ Routes (588)   │    │ Truck Info     │    │ Sales Orders   │ │
│  │ - truck        │    │ (439)          │    │ - custbody125  │ │
│  │ - stops        │    │ - schedule     │    │ - custbody1    │ │
│  │ - load number  │    │ - utilization  │    │ - delivery win │ │
│  └────────────────┘    └────────────────┘    └────────────────┘ │
└──────────────────────────────────────────────────────────────────┘
```

### Data Flow Summary

| Step | Component | Purpose |
|------|-----------|---------|
| 1 | `/api/shipping` | Look up zone by ZIP, return rates and lead days |
| 2 | `deliveryEstimate.ts` | Calculate estimated delivery date from lead days |
| 3 | `/api/shipping/calculate` | Calculate shipping cost for cart items |
| 4 | Checkout | Customer specifies delivery window preferences |
| 5 | `/api/orders` | Save order with delivery window fields |
| 6 | NetSuite RESTlet | Sync order to NetSuite with delivery window |
| 7 | Route Manager | Assign order to truck/route based on date constraints |

---

## 2. Database Schema

### shipping_zones

Primary table for zone-based shipping configuration.

```sql
CREATE TABLE shipping_zones (
  id SERIAL PRIMARY KEY,
  zipcode VARCHAR(5) NOT NULL UNIQUE,
  zone VARCHAR(20),                       -- Zone identifier (A, B, C, etc.)
  zone_area_specific VARCHAR(50),         -- Sub-zone details
  city VARCHAR(100),
  state VARCHAR(2) DEFAULT 'GA',
  county VARCHAR(100),
  is_city BOOLEAN DEFAULT false,          -- Primary ZIP for city
  is_active BOOLEAN DEFAULT true,

  -- Delivery Rates (per truck type)
  single_axle_rate DECIMAL(10,2) DEFAULT 0,
  tandem_axle_rate DECIMAL(10,2) DEFAULT 0,
  flatbed_rate DECIMAL(10,2) DEFAULT 0,
  pickup_rate DECIMAL(10,2) DEFAULT 0,

  -- Constraints
  purchase_minimum DECIMAL(10,2) DEFAULT 0,

  -- Distance/Time from Fulfillment Center
  distance_from_fc DECIMAL(10,2),         -- Miles
  time_from_fc_minutes INTEGER,           -- Drive time

  -- Tax
  tax_rate DECIMAL(5,4) DEFAULT 0.08,
  tax_code_internal_id INTEGER,           -- NetSuite tax code ID

  -- Lead Days (by truck type)
  flatbed_lead_days INTEGER DEFAULT 0,
  single_axle_lead_days INTEGER DEFAULT 0,
  tandem_lead_days INTEGER DEFAULT 0,
  min_lead_days INTEGER DEFAULT 0,        -- Legacy/minimum

  -- Display Settings
  show_est_delivery_time BOOLEAN DEFAULT false,
  est_dump_truck_time INTEGER,            -- Estimated time in minutes
  est_flatbed_time INTEGER,

  -- Fulfillment
  fulfillment_center VARCHAR(50),
  traffic_rule VARCHAR(50),

  -- Market Pricing
  price_multiplier DECIMAL(5,4) DEFAULT 1.0000,
  market_region_id INTEGER REFERENCES market_regions(id)
);

-- Indexes
CREATE INDEX idx_shipping_zones_zipcode ON shipping_zones(zipcode);
CREATE INDEX idx_shipping_zones_city ON shipping_zones(city);
CREATE INDEX idx_shipping_zones_zone ON shipping_zones(zone);
CREATE INDEX idx_shipping_zones_market_region ON shipping_zones(market_region_id);
```

### truck_types

Truck capacity configuration (rarely changes).

```sql
CREATE TABLE truck_types (
  id INTEGER PRIMARY KEY,                 -- Matches NetSuite internal ID
  netsuite_id INTEGER,
  name VARCHAR(50) NOT NULL,
  min_tsv INTEGER NOT NULL DEFAULT 0,     -- Minimum TSV threshold
  max_tsv INTEGER NOT NULL,               -- Maximum capacity (TSV units)
  consolidates BOOLEAN DEFAULT false,     -- Can combine multiple orders?
  created_at TIMESTAMP DEFAULT NOW()
);

-- Seeded Data:
-- 1: Flatbed       (0-45999 TSV, consolidates)
-- 2: Single Axle   (0-144 TSV, no consolidation)
-- 3: Tandem Axle   (145-312 TSV, no consolidation)
-- 4: Pick Up Truck (0-40 TSV, consolidates)
```

### market_regions

Market-based price adjustments.

```sql
CREATE TABLE market_regions (
  id SERIAL PRIMARY KEY,
  netsuite_id INTEGER UNIQUE,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(20) UNIQUE,                -- e.g., 'ATL_METRO', 'NORTH_GA'
  price_multiplier DECIMAL(5,4) DEFAULT 1.0000,
  description TEXT,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Example regions:
-- ATL_METRO: 1.0000 (base pricing)
-- NORTH_GA:  1.0500 (5% markup)
-- SOUTH_GA:  1.0800 (8% markup)
-- RURAL:     1.1000 (10% markup)
```

### orders (shipping-related columns)

```sql
-- Delivery Window Fields (Migration 047)
start_delivery_window DATE,               -- "No Earlier Than" date
end_delivery_window DATE,                 -- "No Later Than" date
delivery_date DATE,                       -- Legacy single date field

-- Shipping Tracking (Migration 045)
shipped_at TIMESTAMP,                     -- When order shipped
shipped_amount DECIMAL(10,2),             -- Shipped subtotal

-- Delivery Details
delivery_cost DECIMAL(10,2),              -- Shipping cost charged
shipping_address VARCHAR(255),
shipping_city VARCHAR(100),
shipping_state VARCHAR(2),
shipping_zip VARCHAR(10),
material_placement VARCHAR(50),           -- Where to place materials
home_description TEXT,                    -- House description for driver
delivery_notes TEXT,                      -- Special instructions
ok_to_leave VARCHAR(10),                  -- Can leave without customer
```

---

## 3. API Routes

### GET /api/shipping

Look up zone information by ZIP code or city.

**Request:**
```
GET /api/shipping?zip=30309
GET /api/shipping?city=Atlanta&state=GA
```

**Response:**
```json
{
  "deliveryAvailable": true,
  "isAutoDetected": false,
  "zipCode": "30309",
  "zone": "Zone A",
  "city": "Atlanta",
  "state": "GA",
  "singleAxleRate": 89.00,
  "tandemAxleRate": 119.00,
  "flatbedRate": 149.00,
  "pickupRate": 49.00,
  "minimumOrder": 100.00,
  "distance": 12.5,
  "timeFromFcMinutes": 25,
  "taxRate": 0.08,
  "minLeadDays": 2,
  "showEstDeliveryTime": true,
  "deliveryEstimate": "2 Business Day Delivery",
  "leadDaysByTruckType": {
    "flatbed_lead_days": 4,
    "single_axle_lead_days": 2,
    "tandem_lead_days": 2
  },
  "priceMultiplier": 1.0000,
  "marketRegionId": 1
}
```

**Source:** `app/api/shipping/route.ts`

---

### POST /api/shipping/calculate

Calculate shipping cost for cart items.

**Request:**
```json
{
  "zipcode": "30309",
  "items": [
    {
      "netsuite_id": 12345,
      "name": "Crusher Run",
      "quantity": 5,
      "price": 35.00,
      "unitType": "Yard"
    },
    {
      "netsuite_id": 67890,
      "name": "Belgard Pavers",
      "quantity": 200,
      "price": 4.99,
      "unitType": "Each"
    }
  ]
}
```

**Response:**
```json
{
  "success": true,
  "deliveryAvailable": true,
  "totalShipping": 238.00,
  "deliveryCount": 2,
  "costs": {
    "dump": 89.00,
    "flatbed": 149.00,
    "pickup": 0
  },
  "deliveries": {
    "dump": 1,
    "flatbed": 1,
    "pickup": 0
  },
  "breakdown": [
    {
      "type": "Dump Truck",
      "itemName": "Crusher Run",
      "deliveries": 1,
      "rate": 89.00,
      "cost": 89.00,
      "truckType": "Single Axle"
    },
    {
      "type": "Flatbed",
      "itemNames": ["Belgard Pavers"],
      "deliveries": 1,
      "rate": 149.00,
      "cost": 149.00,
      "totalTSV": 8000
    }
  ],
  "meetsMinimum": true,
  "minimumRequired": 100.00,
  "cartSubtotal": 1173.00,
  "taxRate": 0.08,
  "taxAmount": 112.88,
  "grandTotal": 1523.88,
  "leadDaysByTruckType": {
    "flatbed_lead_days": 4,
    "single_axle_lead_days": 2,
    "tandem_lead_days": 2
  },
  "itemTruckTypes": [
    {"name": "Crusher Run", "truckTypeId": 2},
    {"name": "Belgard Pavers", "truckTypeId": 1}
  ]
}
```

**Source:** `app/api/shipping/calculate/route.ts`

---

### Admin Shipping APIs

#### GET/PUT /api/admin/shipping/lead-days

Manage lead days by zone.

**GET Response:**
```json
{
  "success": true,
  "zones": [
    {
      "id": 1,
      "zone": "Zone A",
      "zipcode": "30309",
      "city": "Atlanta",
      "flatbed_lead_days": 4,
      "single_axle_lead_days": 2,
      "tandem_lead_days": 2
    }
  ],
  "uniqueZones": ["Zone A", "Zone B", "Zone C"]
}
```

**PUT (Update Single Zone):**
```json
{
  "id": 1,
  "flatbed_lead_days": 5,
  "single_axle_lead_days": 3,
  "tandem_lead_days": 3
}
```

**POST (Bulk Update by Zone Name):**
```json
{
  "action": "bulk_by_zone",
  "zone": "Zone A",
  "flatbed_lead_days": 4,
  "single_axle_lead_days": 2,
  "tandem_lead_days": 2
}
```

**Source:** `app/api/admin/shipping/lead-days/route.ts`

---

## 4. Library Functions

### lib/db/shipping.ts

Database access functions for shipping data.

```typescript
// Get zone info by ZIP code
export async function getShippingByZip(zipCode: string): Promise<ZoneInfo | null>

// Get zone info by city (for IP-based auto-detection)
export async function getShippingByCity(city: string, state?: string): Promise<ZoneInfo | null>

// Get product shipping attributes for cart items
export async function getProductsShippingData(netsuiteIds: number[]): Promise<ProductShippingData[]>

// Check if delivery is available to a ZIP
export async function isDeliveryAvailable(zipCode: string): Promise<boolean>

// Get all truck types
export async function getTruckTypes(): Promise<TruckType[]>

// Get all market regions
export async function getMarketRegions(): Promise<MarketRegion[]>

// Update zone market region
export async function updateZoneMarketRegion(zipcode: string, marketRegionId: number | null): Promise<void>
```

### lib/utils/deliveryEstimate.ts

Delivery date calculation utilities.

```typescript
// Truck type constants
export const TRUCK_TYPES = {
  FLATBED: 1,
  SINGLE_AXLE: 2,
  TANDEM_AXLE: 3,
  PICKUP: 4,
};

// Get lead days for a specific truck type
export function getLeadDaysForTruckType(
  truckTypeId: number,
  leadDays: LeadDaysByTruckType
): number

// Add business days (skip weekends)
export function addBusinessDays(date: Date, days: number): Date

// Format delivery date ("Jan 17")
export function formatDeliveryDate(date: Date, short?: boolean): string

// Calculate delivery estimate for single product
export function calculateDeliveryEstimate(
  truckTypeId: number,
  leadDays: LeadDaysByTruckType
): { date: Date; leadDays: number; message: string } | null

// Calculate delivery estimate for cart (uses MAX lead time)
export function calculateCartDeliveryEstimate(
  items: Array<{ truckTypeId?: number }>,
  leadDays: LeadDaysByTruckType
): { date: Date; leadDays: number; message: string } | null

// Get truck type name
export function getTruckTypeName(truckTypeId: number): string
```

### lib/shipping/calculator.ts

Shipping cost calculation engine.

```typescript
interface CartItem {
  netsuite_id: number;
  name: string;
  quantity: number;
  price: number;
  unitType?: string;
  single_axle_units_per_truck?: number;
  tandem_axle_units_per_truck?: number;
  flatbed_units_per_truck?: number;
  preferred_delivery_type_id?: number;
  dumptruck_max_nest_qty?: number;
  flex_items_flatbed_max_qty?: number;
}

interface ShippingResult {
  totalCost: number;
  totalDeliveries: number;
  dumpCost: number;
  flatbedCost: number;
  pickupCost: number;
  breakdown: BreakdownItem[];
  meetsMinimum: boolean;
  cartSubtotal: number;
}

export function calculateShipping(
  items: CartItem[],
  zone: ZoneInfo,
  truckTypes: TruckType[]
): ShippingResult
```

---

## 5. Business Logic

### Delivery Types

Products have a `preferred_delivery_type_id` that determines how they ship:

| ID | Type | Description | Consolidates? |
|----|------|-------------|---------------|
| 1 | Flatbed | Pavers, boulders, palletized stone | Yes |
| 2 | Dump Out | Sand, gravel, soil (loose materials) | No |
| 3 | Pick Up | Small items, customer pickup | Yes |
| 4 | Flexible | Can ride along on other truck types | Depends |

### Truck Type Selection

```
Product Delivery Type → Truck Assignment
─────────────────────────────────────────
Flatbed (1)       → Flatbed Truck (ID 1)
Dump Out (2)      → Single Axle (ID 2) or Tandem Axle (ID 3)
Pick Up (3)       → Pickup Truck (ID 4)
Flexible (4)      → Rides along with other items
```

### TSV (Truck Selector Value) Calculation

TSV is a standardized capacity unit used to determine how many deliveries are needed.

```typescript
// For flatbed items:
TSV = (quantity / flatbed_units_per_truck) * truck_max_TSV

// For dump items:
// Uses single_axle_units_per_truck or tandem_axle_units_per_truck
// Single axle if TSV <= 144, otherwise tandem
```

### Delivery Type Fallback Logic

When a product doesn't have `preferred_delivery_type_id` set:

1. Check if `flatbed_units_per_truck > 0` → Flatbed
2. Check if `single_axle_units_per_truck > 0` or `tandem_axle_units_per_truck > 0` → Dump
3. Check unit type keywords:
   - "supersack", "pallet", "1 yd bag" → Flatbed
   - "loose", "cubic yard", "yard" → Dump
4. Check item name keywords (same patterns)
5. Default to Dump

### Lead Days by Zone

Each zone has different lead times per truck type:

| Zone Type | Distance | Flatbed | Dump Truck |
|-----------|----------|---------|------------|
| Close (A) | 0-15 mi  | 3 days  | 1 day      |
| Medium (B)| 15-30 mi | 4 days  | 2 days     |
| Far (C)   | 30-50 mi | 5 days  | 3 days     |
| Extended  | 50+ mi   | 7 days  | 4 days     |

**Why flatbed takes longer:**
1. Orders clustered by geography (K-means algorithm)
2. Routes planned and optimized
3. Multiple stops per trip requires planning

**Why dump is faster:**
1. Direct assignment to truck + date
2. One delivery = one trip
3. More flexible scheduling

### Cart Delivery Estimate

When cart has multiple items, use the **maximum** lead time:

```typescript
// If cart has pavers (flatbed, 4 days) and sand (dump, 2 days):
// Cart shows: "Est. delivery by Jan 17" (4 days)
```

---

## 6. NetSuite Integration

### Sales Order Fields

| Web Field | NetSuite Field ID | Description |
|-----------|-------------------|-------------|
| start_delivery_window | custbody_start_delivery_window | No Earlier Than date |
| end_delivery_window | custbody_end_delivery_window | No Later Than date |
| delivery_cost | shippingcost | Shipping amount |
| material_placement | custbody_material_placement | Where to place materials |
| home_description | custbody_home_description | House description |
| delivery_notes | custbody_delivery_notes | Special instructions |
| ok_to_leave | custbody12 | No Contact Delivery flag |

### RESTlet Integration

Orders are synced to NetSuite via the unified RESTlet (`_vercel_sync_api.js`):

```javascript
// In create_order action:
orderRecord.setValue({ fieldId: 'custbody_start_delivery_window', value: data.startDeliveryWindow });
orderRecord.setValue({ fieldId: 'custbody_end_delivery_window', value: data.endDeliveryWindow });
orderRecord.setValue({ fieldId: 'custbody_material_placement', value: data.materialPlacement });
orderRecord.setValue({ fieldId: 'custbody_home_description', value: data.homeDescription });
orderRecord.setValue({ fieldId: 'custbody_delivery_notes', value: data.deliveryNotes });
```

### Route Management (NetSuite)

Orders are assigned to routes in NetSuite using:

| Record | Type ID | Purpose |
|--------|---------|---------|
| Route | 588 | Groups orders for truck/driver/date |
| Truck Information | 439 | Daily truck assignments |
| Pallet Position | 459 | Item positions on flatbed |

See `docs/NETSUITE_LOGISTICS_REFERENCE.md` for complete NetSuite field mappings.

---

## 7. Delivery Windows

### Customer Experience

Customers can specify a delivery window instead of a single date:

```
┌─────────────────────────────────────────────────────────────┐
│  When would you like your delivery?                         │
│                                                             │
│  No Earlier Than: [Jan 20, 2025] (optional)                │
│  No Later Than:   [Jan 25, 2025] (optional)                │
│                                                             │
│  ℹ️ Deliveries are scheduled based on route efficiency.     │
│     We'll deliver within your preferred window when         │
│     we have a truck in your area.                           │
└─────────────────────────────────────────────────────────────┘
```

### Database Storage

```sql
-- Migration 047
start_delivery_window DATE,  -- "No Earlier Than"
end_delivery_window DATE,    -- "No Later Than"
```

### NetSuite Fields

| Purpose | Field ID | Type |
|---------|----------|------|
| Start Window | custbody_start_delivery_window | Date |
| End Window | custbody_end_delivery_window | Date |

### Route Planning Impact

Route manager uses delivery windows to:
1. Filter orders eligible for a given date
2. Respect "No Earlier Than" constraints
3. Prioritize orders approaching "No Later Than" deadline
4. AI parses delivery notes for additional date restrictions

---

## 8. Admin Management

### Lead Days Dashboard

Location: `/admin/shipping`

Features:
- View all zones with lead day configuration
- Filter by zone name
- Search by city, ZIP, or zone
- Bulk update all ZIPs in a zone
- Individual zone updates

### Recommended Lead Day Values

| Zone Type | Flatbed | Single Axle | Tandem |
|-----------|---------|-------------|--------|
| Close     | 3       | 1           | 1      |
| Medium    | 4       | 2           | 2      |
| Far       | 5       | 3           | 3      |
| Extended  | 7       | 4           | 4      |

---

## 9. Future Features

Features mentioned for future implementation:

### Returns Tracking
- Track returned materials
- Link returns to original orders
- Handle refunds and store credits

### Pickup Requests
- Customer requests pickup of unused materials
- Schedule return logistics
- Process credits

### Refunds
- Partial refund processing
- Store credit issuance
- Integration with NetSuite Credit Memos

### Truck Schedule Visibility
- Show customers available delivery dates
- Real-time truck capacity
- Time window selection (morning/afternoon)

### Enhanced Route Management
- Customer-facing delivery tracking
- Driver ETA notifications
- Proof of delivery photos

---

## 10. Loader Workflow

The loader workflow connects route management to the driver delivery flow. This happens at the yard.

### Workflow Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                          LOADER WORKFLOW                                     │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  MANAGER                    LOADER (Yard)                    DRIVER          │
│  ────────                   ────────────                    ──────          │
│                                                                              │
│  1. Release Route           2. See Released Routes                           │
│     for Loading                on Mobile Dashboard                           │
│         │                          │                                         │
│         └─────────────────────────→│                                         │
│                                    │                                         │
│                              3. Start Loading                                │
│                                 (records time)                               │
│                                    │                                         │
│                              4. Pick Items                                   │
│                                 ├─ View item image                           │
│                                 ├─ View quantity                             │
│                                 └─ Mark "Picked"                             │
│                                    │                                         │
│                              5. Stage Items                                  │
│                                 └─ Mark "Staged"                             │
│                                    │                                         │
│                              6. Load on Truck                                │
│                                 └─ Mark "Loaded"                             │
│                                    │                                         │
│                              7. Finish Loading                               │
│                                 (records end time)                           │
│                                    │                                         │
│                                    └───────────────────────→ 8. Driver Sees  │
│                                                                 Ready Stops  │
│                                                                     │        │
│                                                              9. Driver Flow  │
│                                                                 Ready→Go→    │
│                                                                 Arrived→Done │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Database Fields

| Step | Field | Table |
|------|-------|-------|
| Release for Loading | `released_for_loading` | routes / orders |
| Start Loading | `loading_started_at` | routes |
| Product Picked | `product_picked`, `product_picked_at` | route_stops |
| Item Staged | `item_staged`, `item_staged_at` | route_stops |
| Loader Confirmed | `loader_confirmed`, `loader_confirmed_at` | route_stops / orders |
| Finish Loading | `loading_completed_at`, `loaded_by_id` | routes |

### Loading Status Values

```typescript
type LoadingStatus =
  | 'pending'      // Not yet started
  | 'picked'       // Product pulled from inventory
  | 'staged'       // In staging area
  | 'loaded'       // On the truck
  | 'complete';    // Route fully loaded
```

### Loader App Pages Needed

| Page | Purpose |
|------|---------|
| `/loader` | Dashboard showing released routes |
| `/loader/route/[id]` | Items to load for specific route |

---

## 11. Driver Workflow

The driver workflow handles the delivery execution.

### Workflow States

```
Ready to Load → Go (Start Trip) → Arrived → Photos → Complete
```

### Database Fields

| Step | Field | Table |
|------|-------|-------|
| Ready to Load | `ready_to_load_at` | orders / route_stops |
| Start Trip | `trip_started_at` | orders / route_stops |
| Arrived | `arrived_at` | orders / route_stops |
| Completed | `completed_at`, `order_status='completed'` | orders |
| Photos | `delivery_photo_1/2/3` | orders |

### Driver App Pages

| Page | Purpose | Status |
|------|---------|--------|
| `/driver` | Daily schedule, truck assignment | ✅ Built |
| `/driver/complete/[id]` | Photo upload, delivery completion | ✅ Built |

---

## 12. Logistics Database Schema

### New Tables (Migration 051)

#### trucks
Fleet inventory with capacities and settings.

```sql
trucks (
  id, name, truck_type_id,
  tsv_limit, cubic_yard_limit, pallet_limit,
  home_base_name, home_latitude, home_longitude,
  default_start_time, default_end_time,
  avg_load_time_minutes, avg_unload_time_minutes,
  is_active
)
```

#### truck_shifts
Daily driver/truck assignments.

```sql
truck_shifts (
  id, truck_id, driver_id, shift_date,
  start_time, end_time, shift_minutes,
  allocated_minutes, available_minutes,
  status, route_count, stop_count
)
```

#### routes
Load groupings for multi-stop deliveries (primarily flatbeds).

```sql
routes (
  id, truck_id, truck_shift_id, delivery_date, load_number,
  total_tsv, pallet_count, order_count,
  time_window, route_zones,
  released_for_loading, loading_started_at, loading_completed_at,
  is_complete
)
```

#### polygon_zones
Geographic delivery zones for routing optimization.

```sql
polygon_zones (
  id, name, coordinates (GeoJSON),
  zipcodes, fulfillment_center,
  distance_from_fc, traffic_rule
)
```

#### logistics_config
System-wide settings.

```sql
logistics_config (
  key, value, value_type, description
)
```

---

## 13. Related Documentation

| Document | Purpose |
|----------|---------|
| `docs/DELIVERY_ESTIMATES.md` | Customer-facing delivery estimate system details |
| `docs/DELIVERY_ESTIMATES_VISUAL.md` | Visual diagrams of delivery estimate flow |
| `docs/NETSUITE_LOGISTICS_REFERENCE.md` | Complete NetSuite field mappings and SuiteScript reference |
| `docs/STORED_VALUE_NETSUITE_INTEGRATION_PLAN.md` | Gift certificate/store credit integration |

### Key Source Files

| File | Purpose |
|------|---------|
| `lib/db/shipping.ts` | Database queries for shipping data |
| `lib/db/driver.ts` | Driver workflow database functions |
| `lib/utils/deliveryEstimate.ts` | Delivery date calculation utilities |
| `lib/shipping/calculator.ts` | Shipping cost calculation engine |
| `app/api/shipping/route.ts` | Zone lookup API |
| `app/api/shipping/calculate/route.ts` | Cart shipping calculation API |
| `app/api/admin/shipping/lead-days/route.ts` | Admin lead days management |
| `app/api/driver/schedule/route.ts` | Driver schedule API |
| `app/api/driver/action/route.ts` | Driver workflow actions API |
| `app/driver/page.tsx` | Driver mobile app |
| `app/checkout/page.tsx` | Checkout with delivery window UI |
| `netsuite/vercel_sync_restlet.js` | RESTlet reference for NetSuite sync |

### Database Migrations

| Migration | Purpose |
|-----------|---------|
| `003_truck_types.sql` | Truck types with TSV capacities |
| `014_driver_logistics.sql` | Original trucks, routes, route_stops tables |
| `033_market_price_multipliers.sql` | Market regions and price multipliers |
| `045_orders_shipping_columns.sql` | shipped_at and shipped_amount tracking |
| `047_delivery_window_fields.sql` | Delivery window date fields |
| `051_logistics_tables.sql` | Enhanced trucks, truck_shifts, routes, loader workflow |
| `052_seed_trucks.sql` | Seed truck fleet data |

---

## 14. Data Flow: Order to Delivery

Complete flow from order creation to delivery completion:

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                        ORDER TO DELIVERY FLOW                                 │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                               │
│  CHECKOUT                                                                     │
│  ────────                                                                     │
│  1. Customer/Staff creates order                                              │
│  2. Shipping calculated (zone rates, truck type)                              │
│  3. Delivery date estimated (lead days by truck type)                         │
│  4. Order saved to Vercel DB                                                  │
│  5. Order synced to NetSuite (Sales Order)                                    │
│                                                                               │
│  DISPATCH (Manager)                                                           │
│  ──────────────────                                                           │
│  6. View unassigned orders for date                                           │
│  7. Assign order to truck (truck_id, stop_number)                             │
│  8. For flatbeds: Create/assign to Route (load grouping)                      │
│  9. Release route for loading                                                 │
│                                                                               │
│  LOADING (Yard)                                                               │
│  ─────────────                                                                │
│  10. Loader sees released routes                                              │
│  11. Pick items from inventory                                                │
│  12. Stage items in loading area                                              │
│  13. Load items on truck                                                      │
│  14. Confirm loading complete                                                 │
│                                                                               │
│  DELIVERY (Driver)                                                            │
│  ────────────────                                                             │
│  15. Driver logs in, sees truck assignment                                    │
│  16. Views stops for the day                                                  │
│  17. Marks "Ready" when loaded                                                │
│  18. Taps "Go" to start trip (GPS navigation)                                 │
│  19. Arrives at location (GPS auto-detect or manual)                          │
│  20. Takes delivery photos                                                    │
│  21. Marks "Complete"                                                         │
│                                                                               │
│  FULFILLMENT                                                                  │
│  ───────────                                                                  │
│  22. Order status updated to 'completed'                                      │
│  23. Sync to NetSuite: Create Item Fulfillment                                │
│  24. NetSuite deducts inventory                                               │
│  25. NetSuite creates Invoice (if terms customer)                             │
│                                                                               │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

*Document created: January 2025*
*Last updated: January 2025*
