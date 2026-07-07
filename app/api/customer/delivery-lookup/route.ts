// /api/customer/delivery-lookup — Search deliveries across both databases
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

// Two database connections
const caoPool = new Pool({ connectionString: process.env.DATABASE_URL });
const websitePool = new Pool({ connectionString: process.env.WEBSITE_DATABASE_URL });

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const customer = searchParams.get('customer') || '';
  const phone = searchParams.get('phone') || '';
  const orderNumber = searchParams.get('order') || '';
  const zip = searchParams.get('zip') || '';
  const status = searchParams.get('status') || 'all';

  if (!customer && !phone && !orderNumber && !zip) {
    return NextResponse.json({
      success: false,
      error: 'Provide at least one search parameter: customer, phone, order, or zip'
    }, { status: 400 });
  }

  try {
    const results: any[] = [];
    const websiteClient = await websitePool.connect();

    try {
      // 1. Search DELIVERIES table (53k rows, fulfillment headers)
      {
        const conditions: string[] = [];
        const params: string[] = [];
        let idx = 1;

        if (customer) {
          conditions.push(`(ship_addressee ILIKE $${idx})`);
          params.push(`%${customer}%`);
          idx++;
        }
        if (orderNumber) {
          conditions.push(`(tran_id ILIKE $${idx} OR created_from_text ILIKE $${idx})`);
          params.push(`%${orderNumber}%`);
          idx++;
        }

        if (conditions.length > 0) {
          const { rows } = await websiteClient.query(`
            SELECT internal_id, tran_id, status_text, customer_id,
                   truck_name, stop_number, delivery_date,
                   assigned_route, ship_addressee, ship_address1,
                   ship_city, created_from_text, shipping_rate, last_modified
            FROM deliveries
            WHERE ${conditions.join(' AND ')}
            ORDER BY delivery_date DESC NULLS LAST
            LIMIT 30
          `, params);

          for (const r of rows) {
            results.push({
              source: 'delivery',
              order_number: r.created_from_text || r.tran_id,
              fulfillment_number: r.tran_id,
              customer: r.ship_addressee,
              item: null,
              quantity: null,
              delivery_date: r.delivery_date,
              truck: r.truck_name,
              stop: r.stop_number,
              route: r.assigned_route,
              address: [r.ship_address1, r.ship_city].filter(Boolean).join(', '),
              status: r.status_text || 'Unknown',
              phone: null,
              last_updated: r.last_modified,
            });
          }
        }
      }

      // 2. Search PENDING_SALES_ORDERS (56 rows, orders waiting to ship)
      if (status !== 'shipped') {
        const conditions: string[] = [];
        const params: string[] = [];
        let idx = 1;

        if (customer) {
          conditions.push(`entity_name ILIKE $${idx}`);
          params.push(`%${customer}%`);
          idx++;
        }
        if (phone) {
          conditions.push(`phone_number ILIKE $${idx}`);
          params.push(`%${phone}%`);
          idx++;
        }
        if (orderNumber) {
          conditions.push(`tran_id ILIKE $${idx}`);
          params.push(`%${orderNumber}%`);
          idx++;
        }
        if (zip) {
          conditions.push(`ship_zip = $${idx}`);
          params.push(zip);
          idx++;
        }

        if (conditions.length > 0) {
          const { rows } = await websiteClient.query(`
            SELECT internal_id, tran_id, entity_name, item_name, quantity,
                   ship_zip, date_created, start_delivery_window, end_delivery_window,
                   phone_number, source, balance_due, amount, truck_name,
                   delivery_notes, item_class, qty_cls
            FROM pending_sales_orders
            WHERE ${conditions.join(' AND ')}
            ORDER BY date_created DESC
            LIMIT 30
          `, params);

          for (const r of rows) {
            results.push({
              source: 'pending_order',
              order_number: r.tran_id,
              fulfillment_number: null,
              customer: r.entity_name,
              item: r.item_name,
              quantity: r.qty_cls || r.quantity,
              delivery_date: r.start_delivery_window || null,
              delivery_window: r.end_delivery_window ? `${r.start_delivery_window} - ${r.end_delivery_window}` : r.start_delivery_window,
              truck: r.truck_name || null,
              stop: null,
              route: null,
              address: r.ship_zip ? `Zip: ${r.ship_zip}` : '',
              status: 'Pending Fulfillment',
              phone: r.phone_number,
              balance_due: r.balance_due,
              amount: r.amount,
              notes: r.delivery_notes,
              last_updated: r.date_created,
            });
          }
        }
      }

      // 3. Search DELIVERY_LINES (498 rows, active scheduled deliveries with full detail)
      {
        const conditions: string[] = [];
        const params: string[] = [];
        let idx = 1;

        if (customer) {
          conditions.push(`(entity_name ILIKE $${idx} OR ship_addressee ILIKE $${idx})`);
          params.push(`%${customer}%`);
          idx++;
        }
        if (phone) {
          conditions.push(`(phone_number ILIKE $${idx} OR alternate_phone ILIKE $${idx})`);
          params.push(`%${phone}%`);
          idx++;
        }
        if (orderNumber) {
          conditions.push(`(tran_id ILIKE $${idx} OR created_from_text ILIKE $${idx})`);
          params.push(`%${orderNumber}%`);
          idx++;
        }
        if (zip) {
          conditions.push(`ship_zip = $${idx}`);
          params.push(zip);
          idx++;
        }

        if (conditions.length > 0) {
          const { rows } = await websiteClient.query(`
            SELECT internal_id, tran_id, entity_name, item_name, quantity,
                   delivery_date, truck_name, stop_number, ship_addressee,
                   ship_address1, ship_city, ship_zip, ship_state,
                   status_text, phone_number, alternate_phone,
                   created_from_text, assigned_route, zone_location,
                   last_modified, delivery_notes, material_placement,
                   start_delivery_window, end_delivery_window
            FROM delivery_lines
            WHERE ${conditions.join(' AND ')}
            ORDER BY delivery_date DESC NULLS LAST
            LIMIT 30
          `, params);

          // Deduplicate against existing results
          const existingKeys = new Set(results.map(r => `${r.order_number}-${r.item}`));
          for (const r of rows) {
            const key = `${r.created_from_text || r.tran_id}-${r.item_name}`;
            if (!existingKeys.has(key)) {
              results.push({
                source: 'scheduled',
                order_number: r.created_from_text || r.tran_id,
                fulfillment_number: r.tran_id,
                customer: r.entity_name || r.ship_addressee,
                item: r.item_name,
                quantity: r.quantity,
                delivery_date: r.delivery_date,
                delivery_window: r.end_delivery_window ? `${r.start_delivery_window} - ${r.end_delivery_window}` : r.start_delivery_window,
                truck: r.truck_name,
                stop: r.stop_number,
                route: r.assigned_route,
                address: [r.ship_address1, r.ship_city, r.ship_state, r.ship_zip].filter(Boolean).join(', '),
                status: r.status_text || 'Scheduled',
                phone: r.phone_number || r.alternate_phone,
                zone: r.zone_location,
                notes: r.delivery_notes,
                placement: r.material_placement,
                last_updated: r.last_modified,
              });
            }
          }
        }
      }

      // 4. Search SHIPPED_DELIVERIES (1,062 rows, recently shipped)
      if (status !== 'pending') {
        const conditions: string[] = [];
        const params: string[] = [];
        let idx = 1;

        if (customer) {
          conditions.push(`customer_name ILIKE $${idx}`);
          params.push(`%${customer}%`);
          idx++;
        }
        if (orderNumber) {
          conditions.push(`(tran_id ILIKE $${idx} OR created_from_text ILIKE $${idx})`);
          params.push(`%${orderNumber}%`);
          idx++;
        }
        if (zip) {
          conditions.push(`ship_zip = $${idx}`);
          params.push(zip);
          idx++;
        }

        if (conditions.length > 0) {
          const { rows } = await websiteClient.query(`
            SELECT internal_id, tran_id, customer_name, shipped_date,
                   delivery_date, truck_name, ship_address1, ship_city,
                   ship_zip, created_from_text, assigned_route,
                   shipping_rate, product_revenue
            FROM shipped_deliveries
            WHERE ${conditions.join(' AND ')}
            ORDER BY delivery_date DESC
            LIMIT 20
          `, params);

          const existingIds = new Set(results.map(r => r.fulfillment_number));
          for (const r of rows) {
            if (!existingIds.has(r.tran_id)) {
              results.push({
                source: 'shipped',
                order_number: r.created_from_text || r.tran_id,
                fulfillment_number: r.tran_id,
                customer: r.customer_name,
                item: null,
                quantity: null,
                delivery_date: r.delivery_date || r.shipped_date,
                truck: r.truck_name,
                stop: null,
                route: r.assigned_route,
                address: [r.ship_address1, r.ship_city, r.ship_zip].filter(Boolean).join(', '),
                status: 'Shipped',
                phone: null,
                last_updated: r.shipped_date,
              });
            }
          }
        }
      }
    } finally {
      websiteClient.release();
    }

    // Sort: pending first, then scheduled, then shipped
    const statusOrder: Record<string, number> = { 'Pending Fulfillment': 0, 'Scheduled': 1, 'Picked': 2, 'Shipped': 3 };
    results.sort((a, b) => {
      const aOrder = statusOrder[a.status] ?? 1;
      const bOrder = statusOrder[b.status] ?? 1;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return 0;
    });

    // Filter by status
    let filtered = results;
    if (status === 'pending') {
      filtered = results.filter(r => r.source === 'pending_order' || !r.status?.includes('Shipped'));
    } else if (status === 'shipped') {
      filtered = results.filter(r => r.source === 'shipped' || r.status?.includes('Shipped'));
    }

    return NextResponse.json({ success: true, count: filtered.length, results: filtered });

  } catch (err: any) {
    console.error('[Delivery Lookup Error]', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
