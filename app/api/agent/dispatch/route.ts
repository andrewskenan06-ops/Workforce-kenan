// /app/api/agent/dispatch/route.ts
// Daily Dispatch Briefing — deliveries by truck (dump/flatbed), backorder report, inventory summary
// Queries deliveries_shipped_detail, delivery_tat, truck_data, item_receipts, sales_order_detail

import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

// ============================================================
// HELPERS
// ============================================================
function todayEST(): string {
  const now = new Date();
  // EST offset: UTC-5
  const est = new Date(now.getTime() - 5 * 60 * 60 * 1000);
  return est.toISOString().split('T')[0];
}

function tomorrowEST(): string {
  const now = new Date();
  const est = new Date(now.getTime() - 5 * 60 * 60 * 1000 + 86400000);
  return est.toISOString().split('T')[0];
}

// Classify a truck name as dump, flatbed, or other
function classifyTruck(truckName: string): 'dump' | 'flatbed' | 'other' {
  const t = (truckName || '').toLowerCase();
  if (t.includes('dump') || t.includes('tri') || t.includes('tandem') || t.includes('single')) return 'dump';
  if (t.includes('flat') || t.includes('fb') || t.includes('moffett') || t.includes('boom')) return 'flatbed';
  return 'other';
}

// ============================================================
// DATA QUERIES
// ============================================================

// Today's deliveries grouped by truck, with line items
async function getTodaysDeliveries(targetDate: string) {
  const rows = await sql`
    SELECT
      d.truck,
      d.document_number,
      d.entity_name,
      d.item,
      d.item_class,
      d.quantity,
      d.qty_formula,
      d.common_uom,
      d.shipping_address1,
      d.shipping_city,
      d.shipping_zip,
      d.shipping_state,
      d.assigned_route,
      d.zone_location,
      d.delivery_date
    FROM deliveries_shipped_detail d
    WHERE d.delivery_date IS NOT NULL
      AND d.delivery_date::date = ${targetDate}::date
    ORDER BY d.truck, d.assigned_route, d.document_number, d.item
  `;
  return rows;
}

// Today's truck KPIs
async function getTruckData(targetDate: string) {
  const rows = await sql`
    SELECT
      truck_number,
      delivery_date,
      engine_start_time,
      first_out,
      end_of_day,
      engine_end_time,
      miles_driven,
      engine_hours,
      drive_time,
      time_on_site
    FROM truck_data
    WHERE delivery_date IS NOT NULL
      AND delivery_date::date = ${targetDate}::date
    ORDER BY truck_number
  `;
  return rows;
}

// Delivery TAT for today
async function getDeliveryTAT(targetDate: string) {
  const rows = await sql`
    SELECT
      truck,
      document_number,
      entity_name,
      tat,
      assigned_route,
      zone_location,
      shipping_city,
      shipping_zip,
      product_revenue,
      shipping_rate
    FROM delivery_tat
    WHERE delivery_date IS NOT NULL
      AND delivery_date::date = ${targetDate}::date
    ORDER BY truck, CAST(NULLIF(tat, '') AS INT) ASC NULLS LAST
  `;
  return rows;
}

// Open sales orders that haven't been fully delivered (backorder candidates)
// Compare SO detail lines with delivery detail to find unshipped items
async function getBackorders() {
  const rows = await sql`
    WITH open_so AS (
      SELECT DISTINCT ON (line_unique_key)
        line_unique_key,
        document_number,
        entity_name,
        item,
        CAST(NULLIF(quantity, '') AS DECIMAL) as ordered_qty,
        applying_tran_delivery_date,
        applying_tran_truck,
        order_date,
        item_class
      FROM sales_order_detail
      WHERE status IN ('Pending Fulfillment', 'Pending Billing', 'Partially Fulfilled', 'Pending Billing/Partially Fulfilled')
        AND applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date <= CURRENT_DATE
        AND line_unique_key IS NOT NULL
      ORDER BY line_unique_key, order_date DESC NULLS LAST
    )
    SELECT
      document_number,
      entity_name,
      item,
      item_class,
      ordered_qty,
      applying_tran_delivery_date as expected_delivery,
      applying_tran_truck as truck,
      order_date,
      (CURRENT_DATE - applying_tran_delivery_date::date) as days_overdue
    FROM open_so
    WHERE applying_tran_delivery_date::date < CURRENT_DATE
    ORDER BY days_overdue DESC
    LIMIT 50
  `;
  return rows;
}

// Inventory activity — recent item receipts (last 7 days) and top items received
async function getInventoryActivity() {
  const rows = await sql`
    WITH recent_receipts AS (
      SELECT DISTINCT ON (line_unique_key)
        line_unique_key,
        item,
        CAST(NULLIF(quantity, '') AS DECIMAL) as quantity,
        vendor_name,
        receive_date,
        document_number,
        ticket_number,
        landed_cost,
        trucking_company
      FROM netsuite_item_receipts
      WHERE receive_date IS NOT NULL
        AND receive_date != ''
        AND receive_date::date >= (CURRENT_DATE - INTERVAL '7 days')
        AND line_unique_key IS NOT NULL
      ORDER BY line_unique_key, receive_date DESC
    )
    SELECT
      item,
      SUM(quantity) as total_qty,
      COUNT(*) as receipt_count,
      MAX(receive_date) as last_received,
      STRING_AGG(DISTINCT vendor_name, ', ') as vendors,
      SUM(CAST(NULLIF(landed_cost, '') AS DECIMAL)) as total_landed_cost
    FROM recent_receipts
    WHERE quantity > 0
    GROUP BY item
    ORDER BY total_qty DESC
    LIMIT 30
  `;
  return rows;
}

// Summary stats for inventory receipts
async function getInventorySummary() {
  const rows = await sql`
    SELECT
      COUNT(DISTINCT document_number) as total_pos_7d,
      COUNT(DISTINCT item) as unique_items_7d,
      COUNT(*) as total_lines_7d,
      SUM(CAST(NULLIF(quantity, '') AS DECIMAL)) as total_qty_7d,
      SUM(CAST(NULLIF(landed_cost, '') AS DECIMAL)) as total_cost_7d,
      COUNT(DISTINCT vendor_name) as vendor_count_7d
    FROM netsuite_item_receipts
    WHERE receive_date IS NOT NULL
      AND receive_date != ''
      AND receive_date::date >= (CURRENT_DATE - INTERVAL '7 days')
  `;
  return rows[0] || {};
}

// ============================================================
// MAIN API HANDLER
// ============================================================
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'briefing';
  const date = searchParams.get('date') || todayEST();

  try {
    switch (action) {
      case 'briefing': {
        // Full dispatch briefing: deliveries, trucks, backorders, inventory
        const [deliveries, truckKPIs, tatData, backorders, inventoryItems, inventorySummary] = await Promise.all([
          getTodaysDeliveries(date),
          getTruckData(date),
          getDeliveryTAT(date),
          getBackorders(),
          getInventoryActivity(),
          getInventorySummary(),
        ]);

        // Group deliveries by truck
        const truckMap: Record<string, {
          truck: string;
          type: 'dump' | 'flatbed' | 'other';
          stops: Record<string, {
            docNumber: string;
            customer: string;
            address: string;
            city: string;
            zip: string;
            route: string;
            zone: string;
            items: Array<{ item: string; qty: number; uom: string; itemClass: string }>;
          }>;
        }> = {};

        for (const d of deliveries) {
          const truck = d.truck || 'Unassigned';
          if (!truckMap[truck]) {
            truckMap[truck] = {
              truck,
              type: classifyTruck(truck),
              stops: {},
            };
          }
          const docKey = d.document_number || 'unknown';
          if (!truckMap[truck].stops[docKey]) {
            truckMap[truck].stops[docKey] = {
              docNumber: d.document_number,
              customer: d.entity_name || '',
              address: d.shipping_address1 || '',
              city: d.shipping_city || '',
              zip: d.shipping_zip || '',
              route: d.assigned_route || '',
              zone: d.zone_location || '',
              items: [],
            };
          }
          truckMap[truck].stops[docKey].items.push({
            item: d.item || '',
            qty: Number(d.quantity) || Number(d.qty_formula) || 0,
            uom: d.common_uom || '',
            itemClass: d.item_class || '',
          });
        }

        // Convert to arrays and classify
        const trucks = Object.values(truckMap).map(t => ({
          truck: t.truck,
          type: t.type,
          totalStops: Object.keys(t.stops).length,
          stops: Object.values(t.stops),
        }));

        const dumpTrucks = trucks.filter(t => t.type === 'dump');
        const flatbedTrucks = trucks.filter(t => t.type === 'flatbed');
        const otherTrucks = trucks.filter(t => t.type === 'other');

        // Truck KPI map
        const truckKPIMap: Record<string, any> = {};
        for (const tk of truckKPIs) {
          truckKPIMap[tk.truck_number] = {
            engineStart: tk.engine_start_time,
            firstOut: tk.first_out,
            endOfDay: tk.end_of_day,
            milesDriven: Number(tk.miles_driven) || 0,
            engineHours: Number(tk.engine_hours) || 0,
            driveTime: tk.drive_time,
            timeOnSite: tk.time_on_site,
          };
        }

        // TAT summary
        const tatSummary = tatData.map((t: any) => ({
          truck: t.truck,
          docNumber: t.document_number,
          customer: t.entity_name,
          tat: Number(t.tat) || null,
          route: t.assigned_route,
          zone: t.zone_location,
          city: t.shipping_city,
          revenue: Number(t.product_revenue) || 0,
          shipping: Number(t.shipping_rate) || 0,
        }));

        return NextResponse.json({
          success: true,
          action: 'briefing',
          date,
          summary: {
            totalTrucks: trucks.length,
            totalStops: trucks.reduce((s, t) => s + t.totalStops, 0),
            dumpTrucks: dumpTrucks.length,
            flatbedTrucks: flatbedTrucks.length,
            otherTrucks: otherTrucks.length,
            backorderCount: backorders.length,
            inventoryPOs7d: Number(inventorySummary.total_pos_7d) || 0,
            inventoryItems7d: Number(inventorySummary.unique_items_7d) || 0,
            inventoryQty7d: Number(inventorySummary.total_qty_7d) || 0,
            inventoryCost7d: Number(inventorySummary.total_cost_7d) || 0,
            vendorCount7d: Number(inventorySummary.vendor_count_7d) || 0,
          },
          dumpTrucks,
          flatbedTrucks,
          otherTrucks,
          truckKPIs: truckKPIMap,
          tatSummary: tatSummary.slice(0, 50),
          backorders: backorders.map((b: any) => ({
            docNumber: b.document_number,
            customer: b.entity_name,
            item: b.item,
            itemClass: b.item_class,
            orderedQty: Number(b.ordered_qty) || 0,
            expectedDelivery: b.expected_delivery,
            truck: b.truck,
            orderDate: b.order_date,
            daysOverdue: Number(b.days_overdue) || 0,
          })),
          inventory: {
            summary: {
              totalPOs: Number(inventorySummary.total_pos_7d) || 0,
              uniqueItems: Number(inventorySummary.unique_items_7d) || 0,
              totalQty: Number(inventorySummary.total_qty_7d) || 0,
              totalCost: Number(inventorySummary.total_cost_7d) || 0,
              vendorCount: Number(inventorySummary.vendor_count_7d) || 0,
            },
            recentItems: inventoryItems.map((i: any) => ({
              item: i.item,
              totalQty: Number(i.total_qty) || 0,
              receiptCount: Number(i.receipt_count) || 0,
              lastReceived: i.last_received,
              vendors: i.vendors,
              totalLandedCost: Number(i.total_landed_cost) || 0,
            })),
          },
          duration: `${Date.now() - startTime}ms`,
        });
      }

      case 'tomorrow': {
        const tmrw = searchParams.get('date') || tomorrowEST();
        const deliveries = await getTodaysDeliveries(tmrw);

        const truckMap: Record<string, { truck: string; type: string; stops: number; items: number }> = {};
        for (const d of deliveries) {
          const truck = d.truck || 'Unassigned';
          if (!truckMap[truck]) {
            truckMap[truck] = { truck, type: classifyTruck(truck), stops: 0, items: 0 };
          }
          truckMap[truck].items++;
        }
        // Count unique doc numbers per truck
        const docsByTruck: Record<string, Set<string>> = {};
        for (const d of deliveries) {
          const truck = d.truck || 'Unassigned';
          if (!docsByTruck[truck]) docsByTruck[truck] = new Set();
          docsByTruck[truck].add(d.document_number);
        }
        for (const truck of Object.keys(truckMap)) {
          truckMap[truck].stops = docsByTruck[truck]?.size || 0;
        }

        return NextResponse.json({
          success: true,
          action: 'tomorrow',
          date: tmrw,
          trucks: Object.values(truckMap),
          totalStops: Object.values(truckMap).reduce((s, t) => s + t.stops, 0),
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}. Valid: briefing, tomorrow` }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Dispatch briefing error:', error);
    return NextResponse.json({
      error: 'Dispatch briefing failed',
      message: error.message,
      duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}
