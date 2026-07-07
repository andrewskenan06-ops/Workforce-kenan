/**
 * Chief Analytics Officer - Complete Saved Search Schema
 * =====================================================
 * 
 * Generated: December 30, 2025
 * Purpose: Master reference for all 20 NetSuite saved searches
 * 
 * VISION: AI-Powered CFO/CAO/COO
 * - Real-time financial visibility (CFO)
 * - Operational efficiency metrics (COO)
 * - Marketing ROI intelligence (CMO)
 * - Natural language queries against live data
 * - Proactive alerts and recommendations
 * 
 * TARGET: $650K-$1M EBITDA | 10-15% Net Income Margin
 */

// ============================================================
// INCREMENTAL SYNC STATUS - CRITICAL
// ============================================================

const SYNC_STATUS = {
  // ✅ READY - Has lastmodifieddate column
  READY: [
    'general_ledger',      // lastmodifieddate ✅
    'sales_orders',        // lastmodifieddate ✅
    'truck_data'           // lastmodified ✅
  ],
  
  // ⚠️ NEEDS UPDATE - Add lastmodifieddate to saved search
  NEEDS_LASTMODIFIED: [
    'sales_by_item',               // has datecreated only
    'sales_transactions',          // has datecreated only
    'delivery_tat',                // has datecreated on join only
    'deliveries_shipped_detail',   // has datecreated on join only
    'paycheck',                    // has checkdate only (may not support lastmodified)
    'employee_time',               // has datecreated only
    'fuel_bills',                  // has trandate only
    'production_data',             // has trandate only
    'call_data',                   // has createddate only
    'item_receipts',               // has datecreated only
    'cases',                       // has createddate only
    'shopping_cart'                // has datecreated on join only
  ],
  
  // 🔶 CUSTOM RECORDS - May use 'created' or 'lastmodified' if available
  CUSTOM_RECORDS: [
    'marketing_data',        // customrecord - check if lastmodified exists
    'engagement',            // customrecord - has 'created'
    'marketing_actions',     // customrecord - has 'created'
    'google_search_console', // customrecord - has 'created'
    'google_search_quarry'   // customrecord - has 'created'
  ]
};

// ============================================================
// SYNC FREQUENCY CONFIGURATION
// ============================================================

const SYNC_FREQUENCY = {
  // Every 15 minutes - Critical for real-time visibility
  FREQUENT: {
    interval: '15min',
    tables: [
      'general_ledger',
      'sales_by_item',
      'sales_transactions',
      'sales_orders',
      'delivery_tat',
      'deliveries_shipped_detail'
    ]
  },
  
  // Hourly - Important but less volatile
  HOURLY: {
    interval: '1hour',
    tables: [
      'truck_data',
      'production_data',
      'call_data'
    ]
  },
  
  // Daily at 6 AM - Reference/historical data
  DAILY: {
    interval: '6am',
    tables: [
      'paycheck',
      'employee_time',
      'fuel_bills',
      'item_receipts',
      'marketing_data',
      'shopping_cart',
      'cases',
      'engagement',
      'marketing_actions',
      'google_search_console',
      'google_search_quarry'
    ]
  }
};

// ============================================================
// ALL 20 SAVED SEARCHES - COMPLETE SCHEMA
// ============================================================

const SAVED_SEARCHES = {
  
  // =====================================================
  // 1. GENERAL LEDGER - Core Financial Data
  // =====================================================
  general_ledger: {
    searchId: 'customsearch_general_ledger_master',
    recordType: 'transaction',
    rows: 2308801,
    hasLastModified: true,  // ✅ READY
    syncField: 'lastmodifieddate',
    frequency: '15min',
    module: 'CFO',
    columns: {
      type: { field: 'type', getValue: "result.getValue('type')", getText: "result.getText('type')" },
      trandate: { field: 'trandate', getValue: "result.getValue('trandate')" },
      custbody98: { field: 'custbody98', label: 'Date', getValue: "result.getValue('custbody98')" },
      account: { field: 'account', getValue: "result.getValue('account')", getText: "result.getText('account')" },
      accounttype: { field: 'accounttype', getValue: "result.getValue('accounttype')" },
      postingperiod: { field: 'postingperiod', getValue: "result.getValue('postingperiod')", getText: "result.getText('postingperiod')" },
      amount: { field: 'amount', getValue: "result.getValue('amount')" },
      trucks_segment: { field: 'line.cseg1', label: 'Trucks & Loaders Segment', getValue: "result.getValue('line.cseg1')", getText: "result.getText('line.cseg1')" },
      tranid: { field: 'tranid', label: 'Document Number', getValue: "result.getValue('tranid')" },
      customer_id: { field: 'internalid', join: 'customer', getValue: "result.getValue({name:'internalid',join:'customer'})" },
      is_individual: { field: 'isperson', join: 'customer', getValue: "result.getValue({name:'isperson',join:'customer'})" },
      customer_name: { field: 'entityid', join: 'customer', getValue: "result.getValue({name:'entityid',join:'customer'})" },
      source: { field: 'source', getValue: "result.getValue('source')" },
      vendor_name: { field: 'entityid', join: 'vendor', getValue: "result.getValue({name:'entityid',join:'vendor'})" },
      item: { field: 'item', getValue: "result.getValue('item')", getText: "result.getText('item')" },
      item_class: { field: 'class', join: 'item', getValue: "result.getValue({name:'class',join:'item'})", getText: "result.getText({name:'class',join:'item'})" },
      common_uom: { field: 'custitemcommon_uom', join: 'item', getValue: "result.getValue({name:'custitemcommon_uom',join:'item'})" },
      base_to_sale_unit: { field: 'custitem_base_units_to_sale_unit_i', join: 'item', getValue: "result.getValue({name:'custitem_base_units_to_sale_unit_i',join:'item'})" },
      base_conversion_rate: { field: 'custitem_base_unit_conversion_rate', join: 'item', getValue: "result.getValue({name:'custitem_base_unit_conversion_rate',join:'item'})" },
      quantity: { field: 'quantity', getValue: "result.getValue('quantity')" },
      quantityuom: { field: 'quantityuom', getValue: "result.getValue('quantityuom')" },
      createdfrom: { field: 'createdfrom', getValue: "result.getValue('createdfrom')", getText: "result.getText('createdfrom')" },
      account_grouping: { field: 'custrecord_account_grouping', join: 'account', getValue: "result.getValue({name:'custrecord_account_grouping',join:'account'})", getText: "result.getText({name:'custrecord_account_grouping',join:'account'})" },
      lastmodifieddate: { field: 'lastmodifieddate', getValue: "result.getValue('lastmodifieddate')" },
      user: { field: 'custbody66', getValue: "result.getValue('custbody66')", getText: "result.getText('custbody66')" }
    }
  },

  // =====================================================
  // 2. SALES BY ITEM - Line Item Detail
  // =====================================================
  sales_by_item: {
    searchId: 'customsearch_sales_by_item_trm',
    recordType: 'transaction',
    rows: 337839,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'datecreated',
    neededSyncField: 'lastmodifieddate',
    frequency: '15min',
    module: 'CFO',
    columns: {
      trandate: { field: 'trandate', label: 'Date' },
      item_class: { field: 'class', join: 'item', label: 'Class' },
      internalid: { field: 'internalid', label: 'Transaction' },
      item_internal_id: { field: 'internalid', join: 'item', label: 'Item Internal ID' },
      item: { field: 'item', label: 'Item' },
      rate: { field: 'formulacurrency', formula: '{fxrate}*{item.custitem_base_units_to_sale_unit_i}', label: 'Rate' },
      quantityuom: { field: 'quantityuom', label: 'Quantity in Transaction Units' },
      tranid: { field: 'tranid', label: 'Document Number' },
      costestimaterate: { field: 'costestimaterate', label: 'Est. Unit Cost' },
      amount: { field: 'amount', label: 'Amount' },
      is_individual: { field: 'isperson', join: 'customerMain', label: 'Is Individual' },
      customer_id: { field: 'internalid', join: 'customer', label: 'Customer Internal ID' },
      customer_name: { field: 'entityid', join: 'customer', label: 'Name' },
      location: { field: 'location', label: 'Location' },
      datecreated: { field: 'datecreated', label: 'Date Created' },
      type: { field: 'type', label: 'Type' },
      shippingcost: { field: 'shippingcost', label: 'Shipping Cost' },
      entity: { field: 'entity', label: 'Name' },
      shipping_method: { field: 'custcol_shipping_method', label: 'Shipping Method' },
      shipping_rate: { field: 'custcol_shipping_rate', label: 'Shipping Rate' },
      costestimate: { field: 'costestimate', label: 'Est. Extended Cost (Line)' },
      estgrossprofit: { field: 'estgrossprofit', label: 'Est. Gross Profit (Line)' },
      source: { field: 'source', label: 'Source' },
      createdfrom: { field: 'createdfrom', label: 'Created From' },
      parent_item: { field: 'custitem50', join: 'item', label: 'Parent Item' },
      common_uom: { field: 'custitemcommon_uom', join: 'item', label: 'Common Unit of Measure' },
      createdby: { field: 'createdby', label: 'Created By' },
      how_found_us: { field: 'custentity47', join: 'customerMain', label: 'How did you find us' },
      customer_created: { field: 'datecreated', join: 'customerMain', label: 'Customer Created' },
      netamountnotax: { field: 'netamountnotax', label: 'Amount (Net of Tax)' },
      firstsaledate: { field: 'firstsaledate', join: 'customerMain', label: 'Date of First Sale' },
      lastsaledate: { field: 'lastsaledate', join: 'customerMain', label: 'Date of Last Sale' },
      order_method: { field: 'custbody71', join: 'createdFrom', label: 'Method of placing order' },
      shipcity: { field: 'shipcity', label: 'Shipping City' },
      shipzip: { field: 'shipzip', label: 'Shipping Zip' },
      taxtotal: { field: 'taxtotal', label: 'Amount (Transaction Tax Total)' },
      salesrep: { field: 'salesrep', join: 'customerMain', label: 'Sales Rep' },
      phone: { field: 'custbody63', label: 'Phone #' },
      email: { field: 'email', label: 'Email' },
      ship_address: { field: 'shipaddress1', join: 'createdFrom', label: 'Shipping Address 1' },
      ship_date: { field: 'shipdate', join: 'createdFrom', label: 'Ship Date' },
      zone_location: { field: 'custbody_zone_location', join: 'createdFrom', label: 'Zone location' },
      user: { field: 'custbody66', label: 'User' },
      paymentmethod: { field: 'paymentmethod', label: 'Payment Method' }
    },
    columnCount: 49
  },

  // =====================================================
  // 3. SALES TRANSACTIONS - Transaction Headers
  // =====================================================
  sales_transactions: {
    searchId: 'customsearch_sales_transactions_tableau',
    recordType: 'transaction',
    rows: 177754,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'datecreated',
    neededSyncField: 'lastmodifieddate',
    frequency: '15min',
    module: 'CFO',
    columns: {
      tranid: { field: 'tranid', label: 'Document Number' },
      trandate: { field: 'trandate', label: 'Date' },
      createdfrom: { field: 'createdfrom', label: 'Created From' },
      type: { field: 'type', label: 'Type' },
      shippingcost: { field: 'shippingcost', label: 'Shipping Cost' },
      entity: { field: 'entity', label: 'Name' },
      datecreated: { field: 'datecreated', label: 'Date Created' },
      location: { field: 'location', label: 'Location' },
      createdby: { field: 'createdby', label: 'Created By' },
      truck: { field: 'custbody1', label: 'Truck*' },
      target_group: { field: 'custentity70', join: 'customerMain', label: 'Target Group' },
      how_found_us: { field: 'custentity47', join: 'customerMain', label: 'How did you find us' },
      customer_created: { field: 'datecreated', join: 'customerMain', label: 'Customer Created' },
      is_individual: { field: 'isperson', join: 'customerMain', label: 'Is Individual' },
      group: { field: 'custentity69', join: 'customerMain', label: 'Group' },
      netamountnotax: { field: 'netamountnotax', label: 'Amount (Net of Tax)' },
      source: { field: 'source', label: 'Source' },
      shipping_address: { field: 'formulatext', formula: '{shipaddress1}...', label: 'Shipping Address' },
      isinsidedelivery: { field: 'isinsidedelivery', label: 'Is Inside Delivery' },
      firstsaledate: { field: 'firstsaledate', join: 'customerMain', label: 'Date of First Sale' },
      lastsaledate: { field: 'lastsaledate', join: 'customerMain', label: 'Date of Last Sale' },
      order_method: { field: 'custbody71', join: 'createdFrom', label: 'Method of placing order' },
      shipcity: { field: 'shipcity', label: 'Shipping City' },
      shipzip: { field: 'shipzip', label: 'Shipping Zip' },
      externalid: { field: 'externalid', label: 'External ID' },
      taxtotal: { field: 'taxtotal', label: 'Amount (Transaction Tax Total)' },
      salesrep: { field: 'salesrep', join: 'customerMain', label: 'Sales Rep' },
      phone: { field: 'custbody63', label: 'Phone #' },
      email: { field: 'email', label: 'Email' },
      billaddress: { field: 'billaddress', label: 'Billing Address' },
      order_datecreated: { field: 'datecreated', join: 'createdFrom', label: 'Order Date Created' },
      customer_id: { field: 'internalid', join: 'customer', label: 'Internal ID' },
      weblead: { field: 'weblead', join: 'customer', label: 'Web Lead' },
      zone_location: { field: 'custbody_zone_location', label: 'Zone location' }
    },
    columnCount: 37
  },

  // =====================================================
  // 4. SALES ORDERS - Order Headers
  // =====================================================
  sales_orders: {
    searchId: 'customsearch_sales_order_master',
    recordType: 'salesorder',
    rows: null, // Not in original data load
    hasLastModified: true,  // ✅ READY
    syncField: 'lastmodifieddate',
    frequency: '15min',
    module: 'CFO',
    columns: {
      trandate: { field: 'trandate', label: 'Order Date' },
      lastsaledate: { field: 'lastsaledate', join: 'customer', label: 'Date of Last Sale' },
      tranid: { field: 'tranid', label: 'Document Number' },
      source: { field: 'source', label: 'Source' },
      datecreated: { field: 'datecreated', label: 'Date Created' },
      entity: { field: 'entity', label: 'Name' },
      shipzip: { field: 'shipzip', label: 'Shipping Zip' },
      shipcity: { field: 'shipcity', label: 'Shipping City' },
      order_method: { field: 'custbody71', label: 'Method of placing order' },
      amount: { field: 'amount', label: 'Sales Order Amount' },
      createdby: { field: 'createdby', label: 'Created By' },
      lastmodifieddate: { field: 'lastmodifieddate', label: 'Last Modified' },
      netamountnotax: { field: 'netamountnotax', label: 'Amount (Net of Tax)' },
      user: { field: 'custbody66', label: 'User' },
      is_individual: { field: 'isperson', join: 'customer', label: 'Is Individual' }
    },
    columnCount: 15
  },

  // =====================================================
  // 5. DELIVERY TAT - Turnaround Times
  // =====================================================
  delivery_tat: {
    searchId: 'customsearch_deliveries_shipped_tat',
    recordType: 'itemfulfillment',
    rows: 44377,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'custbody125', // Delivery Date-CLS
    neededSyncField: 'lastmodifieddate',
    frequency: '15min',
    module: 'COO',
    columns: {
      tranid: { field: 'tranid', label: 'Document Number' },
      tat: { field: 'formulanumeric', formula: 'ROUND(({systemnotes.date} - {createdfrom.datecreated}), 2)', label: 'TAT' },
      entity: { field: 'entity', label: 'Name' },
      shipped_date: { field: 'date', join: 'systemNotes', label: 'Shipped Date' },
      order_date: { field: 'datecreated', join: 'createdFrom', label: 'Order Date' },
      truck: { field: 'custbody1', label: 'Truck*' },
      shippingcost: { field: 'shippingcost', label: 'Shipping Cost' },
      is_individual: { field: 'isperson', join: 'customer', label: 'Is Individual' },
      shipaddress1: { field: 'shipaddress1', label: 'Shipping Address 1' },
      createdfrom: { field: 'createdfrom', label: 'Created From' },
      delivery_date: { field: 'custbody125', label: 'Delivery Date-CLS' },
      shipzip: { field: 'shipzip', label: 'Shipping Zip' },
      shipcity: { field: 'shipcity', label: 'Shipping City' },
      shipaddress: { field: 'shipaddress', label: 'Shipping Address' },
      assigned_route: { field: 'custbody_assigned_route', label: 'Assigned Route' },
      product_revenue: { field: 'custbody_productrevenue', label: 'Product Revenue' },
      shipping_rate: { field: 'custbody_shipping_rate', label: 'Shipping Rate-cls' },
      distance: { field: 'custbody_distance_from_fulfillment', label: 'Distance from Fulfilment(Miles)' },
      minutes_from_last: { field: 'custbody_minutes_from_last_stop', label: 'Estimated minutes travel from previous stop' },
      time_from_fc: { field: 'custbody_time_from_fulfillment', label: 'Time From Fulfillment Location' },
      zone_location: { field: 'custbody_zone_location', label: 'Zone location' }
    },
    columnCount: 21
  },

  // =====================================================
  // 6. DELIVERIES SHIPPED DETAIL - Line Items
  // =====================================================
  deliveries_shipped_detail: {
    searchId: 'customsearch_deliveries_shipped_detail',
    recordType: 'itemfulfillment',
    rows: 61783,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'custbody125',
    neededSyncField: 'lastmodifieddate',
    frequency: '15min',
    module: 'COO',
    columns: {
      tranid: { field: 'tranid', label: 'Document Number' },
      entity: { field: 'entity', label: 'Name' },
      delivery_date: { field: 'custbody125', label: 'Delivery Date-CLS' },
      order_date: { field: 'datecreated', join: 'createdFrom', label: 'Order Date' },
      truck: { field: 'custbody1', label: 'Truck*' },
      item_class: { field: 'class', join: 'item', label: 'Class' },
      item: { field: 'item', label: 'Item' },
      qty: { field: 'formulanumeric', formula: '{quantityuom}/{item.custitem30}', label: 'QTY' },
      quantity: { field: 'quantity', label: 'Quantity' },
      shipaddress: { field: 'shipaddress', label: 'Shipping Address' },
      shipaddress1: { field: 'shipaddress1', label: 'Shipping Address 1' },
      shipcity: { field: 'shipcity', label: 'Shipping City' },
      shipzip: { field: 'shipzip', label: 'Shipping Zip' },
      shipstate: { field: 'shipstate', label: 'Shipping State/Province' },
      assigned_route: { field: 'custbody_assigned_route', label: 'Assigned Route' },
      type: { field: 'type', label: 'Type' },
      createdby: { field: 'createdby', join: 'createdFrom', label: 'Created By' },
      createdfrom: { field: 'createdfrom', label: 'Created From' },
      source: { field: 'source', label: 'Source' },
      is_individual: { field: 'isperson', join: 'customer', label: 'Is Individual' },
      common_uom: { field: 'custitemcommon_uom', join: 'item', label: 'Common Unit of Measure' },
      uom_conversion: { field: 'custcol_uom_convert_qc', label: 'UOM Conversion' },
      zone_location: { field: 'custbody_zone_location', label: 'Zone location' },
      distance: { field: 'custbody_distance_from_fulfillment', label: 'Distance from Fulfilment(Miles)' }
    },
    columnCount: 24
  },

  // =====================================================
  // 7. TRUCK DATA - Daily Truck Metrics
  // =====================================================
  truck_data: {
    searchId: 'customsearch_truck_data',
    recordType: 'customrecord_truck_information',
    rows: 1199,
    hasLastModified: true,  // ✅ READY
    syncField: 'lastmodified',
    frequency: '1hour',
    module: 'COO',
    columns: {
      internalid: { field: 'internalid', label: 'Internal ID' },
      truck_number: { field: 'custrecord_truck_number', label: 'Truck Number' },
      delivery_date: { field: 'custrecord_delivery_date', label: 'Delivery Date TI' },
      engine_start: { field: 'custrecord_engine_start_time', label: 'Engine Start Time' },
      first_out: { field: 'custrecord_first_out', label: 'First Out' },
      end_of_day: { field: 'custrecord_end_of_day', label: 'End of Day' },
      engine_end: { field: 'custrecord_engine_end_time', label: 'Engine End Time' },
      miles_driven: { field: 'custrecord_miles_driven_ti', label: 'Miles Driven' },
      engine_hours: { field: 'custrecord_engine_hours_ti', label: 'Engine_hours' },
      drive_time: { field: 'custrecord_drive_time_ti', label: 'Drive Time' },
      time_on_site: { field: 'custrecord_time_on_site', label: 'Time On Site' },
      lastmodified: { field: 'lastmodified', label: 'Last Modified' }
    },
    columnCount: 12
  },

  // =====================================================
  // 8. PAYCHECK - Payroll Data
  // =====================================================
  paycheck: {
    searchId: 'customsearch_paycheck',
    recordType: 'paycheck',
    rows: 144021,
    hasLastModified: false,  // ⚠️ Note: Paycheck may not support lastmodifieddate
    currentSyncField: 'checkdate',
    neededSyncField: 'checkdate', // May need to use checkdate if lastmodified not available
    frequency: 'daily',
    module: 'CFO',
    columns: {
      batchnumber: { field: 'batchnumber', label: 'Batch Number' },
      amendeddate: { field: 'amendeddate', label: 'Amended Date' },
      checkdate: { field: 'checkdate', label: 'Check Date' },
      employee: { field: 'employee', label: 'Employee' },
      employee_id: { field: 'internalid', join: 'employee', label: 'Internal ID' },
      payrollitem: { field: 'payrollitem', label: 'Payroll Item' },
      payrollitemtype: { field: 'payrollitemtype', label: 'Payroll Item Type' },
      account: { field: 'account', label: 'Account' },
      hours: { field: 'hours', label: 'Hours' },
      amount: { field: 'amount', label: 'Amount' },
      subjectwages: { field: 'subjectwages', label: 'Subject Wages' },
      taxablewages: { field: 'taxablewages', label: 'Taxable Wages' },
      periodstart: { field: 'periodstart', join: 'payrollBatch', label: 'Period Start Date' },
      periodending: { field: 'periodending', join: 'payrollBatch', label: 'Period Ending Date' }
    },
    columnCount: 14
  },

  // =====================================================
  // 9. EMPLOYEE TIME - Time Tracking
  // =====================================================
  employee_time: {
    searchId: 'customsearch_employee_time',
    recordType: 'timesheet',
    rows: 39375,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'datecreated',
    neededSyncField: 'lastmodifieddate',
    frequency: 'daily',
    module: 'CFO',
    columns: {
      id: { field: 'id', label: 'ID' },
      employee: { field: 'employee', label: 'Employee' },
      date: { field: 'date', join: 'timeBill', label: 'Date' },
      hours: { field: 'hours', join: 'timeBill', label: 'Duration' },
      payitem: { field: 'payitem', join: 'timeBill', label: 'Payroll Item' },
      primaryearningamount: { field: 'primaryearningamount', join: 'employee', label: 'Primary Earning Amount' }
    },
    columnCount: 6
  },

  // =====================================================
  // 10. FUEL BILLS - Fuel Purchases
  // =====================================================
  fuel_bills: {
    searchId: 'customsearch2360',
    recordType: 'vendorbill',
    rows: 1241,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'trandate',
    neededSyncField: 'lastmodifieddate',
    frequency: 'daily',
    module: 'COO',
    columns: {
      entity: { field: 'entity', label: 'Name' },
      trandate: { field: 'trandate', label: 'Date' },
      item: { field: 'item', label: 'Item' },
      quantitybilled: { field: 'quantitybilled', label: 'Quantity Billed' },
      quantity: { field: 'quantity', label: 'Quantity' },
      tranid: { field: 'tranid', label: 'Document Number' },
      refnumber: { field: 'refnumber', label: 'Reference Number' },
      load_number: { field: 'custbody27', label: 'Load #' },
      gallons_delivered: { field: 'custbody_gallons_delivered', label: 'Gallons Delivered' },
      amount: { field: 'amount', label: 'Amount' },
      status: { field: 'statusref', label: 'Status' },
      invoice_number: { field: 'custbody61', label: 'Invoice #' },
      ticket_number: { field: 'custbody_ticket_number', label: 'Ticket #' }
    },
    columnCount: 13
  },

  // =====================================================
  // 11. PRODUCTION DATA - Dirt Division
  // =====================================================
  production_data: {
    searchId: 'customsearch_production_data_script',
    recordType: 'transaction',
    rows: 6357,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'trandate',
    neededSyncField: 'lastmodifieddate',
    frequency: '1hour',
    module: 'COO',
    columns: {
      item: { field: 'item', label: 'Item' },
      quantity: { field: 'quantity', label: 'Quantity' },
      createdby: { field: 'createdby', label: 'Created By' },
      trandate: { field: 'trandate', label: 'Date' },
      tranid: { field: 'tranid', label: 'Document Number' },
      class: { field: 'class', label: 'Class' }
    },
    columnCount: 6
  },

  // =====================================================
  // 12. ITEM RECEIPTS - Receiving
  // =====================================================
  item_receipts: {
    searchId: 'customsearch_item_receipt_tableau',
    recordType: 'itemreceipt',
    rows: null,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'datecreated',
    neededSyncField: 'lastmodifieddate',
    frequency: 'daily',
    module: 'COO',
    columns: {
      mainline: { field: 'mainline', label: '*' },
      receive_date: { field: 'trandate', label: 'receive date' },
      po_date: { field: 'trandate', join: 'createdFrom', label: 'po date' },
      po_created: { field: 'datecreated', join: 'purchaseOrder', label: 'Date Created' },
      type: { field: 'type', label: 'Type' },
      createdfrom: { field: 'createdfrom', label: 'Created From' },
      tranid: { field: 'tranid', label: 'Document Number' },
      trucking_company: { field: 'custbody209', label: 'Trucking Company' },
      sub_truck: { field: 'custbody233', label: 'Sub Truck #' },
      ticket_number: { field: 'custbody_ticket_number', label: 'Ticket #' },
      landed_cost: { field: 'custbody241', label: 'Landed Cost (C)' },
      shipping_rate_cls: { field: 'custbody_shipping_rate', label: 'Shipping Rate-cls' },
      shipping_rate: { field: 'custbody207', label: 'Shipping Rate*' },
      freight_rate: { field: 'custbody88', label: 'Freight Rate (PO)' },
      truck: { field: 'custbody1', label: 'Truck*' },
      quantity: { field: 'quantity', label: 'Quantity' },
      memo: { field: 'memo', label: 'Memo' },
      amount: { field: 'amount', label: 'Amount' },
      ordered_by: { field: 'custbody66', label: 'Ordered By' },
      createdby: { field: 'createdby', label: 'Created By' },
      item: { field: 'item', label: 'Item' },
      vendor_name: { field: 'entityid', join: 'vendor', label: 'Name' },
      account: { field: 'account', label: 'Account' },
      has_freight: { field: 'custbody49', label: 'Has Cost of Freight been entered?' },
      datecreated: { field: 'datecreated', label: 'Date Created' },
      datetime: { field: 'custbody50', label: 'Date/Time' },
      landedcostperline: { field: 'landedcostperline', label: 'Landed Cost per Line' },
      landed_cost_template: { field: 'custcol_scm_costcat_profile', label: 'Landed Cost Template' },
      from_created: { field: 'datecreated', join: 'createdFrom', label: 'Date Created' },
      billing_address: { field: 'address', join: 'billingAddress', label: 'Address' },
      billing_address1: { field: 'address1', join: 'billingAddress', label: 'Address 1' },
      billing_city: { field: 'city', join: 'billingAddress', label: 'City' },
      billing_state: { field: 'state', join: 'billingAddress', label: 'State' },
      billing_zip: { field: 'zip', join: 'billingAddress', label: 'Zip' }
    },
    columnCount: 34
  },

  // =====================================================
  // 13. CALL DATA - Phone Records
  // =====================================================
  call_data: {
    searchId: 'customsearch_call_data_contivio',
    recordType: 'phonecall',
    rows: 91773,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate or use createddate
    currentSyncField: 'createddate',
    neededSyncField: 'lastmodifieddate',
    frequency: '1hour',
    module: 'CMO',
    columns: {
      createddate: { field: 'createddate', label: 'Date Created' },
      assigned: { field: 'assigned', label: 'Organizer' },
      title: { field: 'title', label: 'Subject' },
      direction: { field: 'custeventdirection', label: 'Contivio Call Direction' },
      contact_result: { field: 'custeventcontiviocontactresult', label: 'Contivio Contact Result' },
      disposition: { field: 'custeventdisposition', label: 'Contivio Disposition' },
      duration_minutes: { field: 'custeventdurationinminutes', label: 'Contivio Call Duration in Minutes' },
      duration_seconds: { field: 'custeventdurationinseconds', label: 'Contivio Call Duration in Seconds' },
      call_id: { field: 'custeventcontiviocallid', label: 'ContivioCallID' },
      queue: { field: 'custeventqueue', label: 'Contivio Queue' },
      call_script: { field: 'custeventcontiviocallscript', label: 'Contivio Call Script' },
      contact: { field: 'contact', label: 'Contact' },
      primary_call: { field: 'custeventcontivioprimarycallid', label: 'Contivio Primary Phone Call' },
      returned_call: { field: 'custevent74', label: 'Returned Called' },
      status: { field: 'status', label: 'Status' },
      startdate: { field: 'startdate', label: 'Phone Call Date' },
      enddate: { field: 'enddate', label: 'End Date' },
      starttime: { field: 'starttime', label: 'Start Time' },
      phone: { field: 'phone', label: 'Phone Number' },
      company: { field: 'company', label: 'Company' },
      message: { field: 'message', label: 'Notes' },
      employee_name: { field: 'entityid', join: 'employee', label: 'Name' },
      owner: { field: 'owner', label: 'Created By' },
      internalid: { field: 'internalid', label: 'Internal ID' },
      recording: { field: 'custeventrecording', label: 'Contivio Recording' },
      last_followup: { field: 'custentity1', join: 'company', label: 'Last follow up Date' },
      target_group: { field: 'custentity70', join: 'companyCustomer', label: 'Target Group' }
    },
    columnCount: 37
  },

  // =====================================================
  // 14. MARKETING DATA - Ad Performance
  // =====================================================
  marketing_data: {
    searchId: 'customsearch_marketing_data',
    recordType: 'customrecord_marketing_data',
    rows: 9554,
    hasLastModified: false,  // 🔶 Custom record - check if lastmodified available
    currentSyncField: null,  // No date filter defined
    neededSyncField: 'lastmodified',
    frequency: 'daily',
    module: 'CMO',
    columns: {
      date: { field: 'custrecord_mktg_date', label: 'Date' },
      platform: { field: 'custrecord_platform', label: 'Platform' },
      ad_spend: { field: 'custrecord_mktg_ads_cost', label: 'Ad Spend' },
      calls_from_ads: { field: 'custrecord_mktg_ads_phone_calls', label: 'Calls From Ads' },
      ctr: { field: 'custrecord_mktg_ads_ctr', label: 'Click Thru Rate' },
      clicks: { field: 'custrecord_mktg_ads_clicks', label: 'Clicks' },
      conversion_value: { field: 'custrecord_mktg_ads_conv_value', label: 'Conversion Value' },
      cost_per_click: { field: 'custrecord_mktg_ads_cost_per_click', label: 'Cost Per Click' },
      cost_per_purchase: { field: 'custrecord_mktg_cost_per_purchase', label: 'Cost Per Purchase' },
      conversions: { field: 'custrecord_mktg_ads_conversions', label: 'Conversions' },
      impressions: { field: 'custrecord_mktg_ads_impressions', label: 'Impressions' },
      reach: { field: 'custrecord_mktg_reach', label: 'Reach' },
      new_users: { field: 'custrecord_newusers', label: 'New Users' },
      users: { field: 'custrecord_mktg_ga4_users', label: 'Users' },
      transactions_ga4: { field: 'custrecord_mktg_ga4_transactions', label: 'Transactions GA4' },
      new_customers_ns: { field: 'custrecord_mktg_ns_new_customers', label: 'New Customers NS' },
      revenue_ga4: { field: 'custrecord_mktg_ga4_revenue', label: 'Revenue GA4' },
      sessions: { field: 'custrecord_mktg_ga4_sessions', label: 'Sessions' },
      page_views: { field: 'custrecord_page_views', label: 'Page Views' },
      revenue_ns: { field: 'custrecord_mktg_ns_revenue', label: 'Revenue NS' },
      orders: { field: 'custrecord_mktg_ns_orders', label: 'Orders' },
      email_clicks: { field: 'custrecord_email_clicks', label: 'Email Clicks' },
      email_revenue: { field: 'custrecord_email_revenue', label: 'Email Revenue' },
      emails_sent: { field: 'custrecord_emails_sent', label: 'Emails Sent' },
      active_profiles: { field: 'custrecord_email_active_profiles', label: 'Active Profiles' },
      conversion_rate: { field: 'custrecord_conversion_rate', label: 'Conversion Rate' },
      bounce_rate: { field: 'custrecord_email_bounce_rate', label: 'Bounce Rate' },
      new_profiles: { field: 'custrecord_email_new_profiles', label: 'New Profiles' },
      opens: { field: 'custrecord_email_open', label: 'Opens' },
      unsubscribed: { field: 'custrecord_email_unsubscribe', label: 'Unsubscribed' }
    },
    columnCount: 31
  },

  // =====================================================
  // 15. SHOPPING CART - Abandoned Carts
  // =====================================================
  shopping_cart: {
    searchId: 'customsearch_shopping_cart_abandoned_1',
    recordType: 'customer',
    rows: 3839,
    hasLastModified: false,  // ⚠️ Uses customer record with cart join
    currentSyncField: 'datecreated',
    neededSyncField: 'custentity_last_cart_sync', // Or use datemodified on cart
    frequency: 'daily',
    module: 'CMO',
    columns: {
      last_cart_sync: { field: 'custentity_last_cart_sync', label: 'Last Cart Sync' },
      internalid: { field: 'internalid', label: 'Internal ID' },
      entityid: { field: 'entityid', label: 'Name' },
      email: { field: 'email', label: 'Email' },
      phone: { field: 'phone', label: 'Phone' },
      phone2: { field: 'custentity21', label: 'Phone #' },
      is_individual: { field: 'isperson', label: 'Is Individual' },
      lastsaledate: { field: 'lastsaledate', label: 'Date of Last Sale' },
      lastorderdate: { field: 'lastorderdate', label: 'Date of Last Order' },
      item_qty: { field: 'itemqty', join: 'shoppingCart', label: 'Item Quantity' },
      item: { field: 'item', join: 'shoppingCart', label: 'Items in Cart' },
      cart_created: { field: 'datecreated', join: 'shoppingCart', label: 'Shopping Cart Date' },
      days_old: { field: 'daysold', join: 'shoppingCart', label: 'Days old' },
      date_modified: { field: 'datemodified', join: 'shoppingCart', label: 'Date Last Item Added' },
      subtotal: { field: 'subtotal', join: 'shoppingCart', label: 'Sub-Total Amount' },
      shipcity: { field: 'shipcity', label: 'Shipping City' },
      shipzip: { field: 'shipzip', label: 'Shipping Zip' },
      item_price: { field: 'itemprice', join: 'shoppingCart', label: 'Item Price' },
      billcity: { field: 'billcity', label: 'Billing City' },
      location_zone: { field: 'custentity_location_zone', label: 'Location Zone' },
      cart_id: { field: 'cartid', join: 'shoppingCart', label: 'Cart ID' },
      last_abandoned_email: { field: 'custentity_last_abandonedcart_date', label: 'Last Abandoned Cart Email Date' }
    },
    columnCount: 22
  },

  // =====================================================
  // 16. CASES - Support Cases
  // =====================================================
  cases: {
    searchId: 'customsearch_case_tableau',
    recordType: 'supportcase',
    rows: null,
    hasLastModified: false,  // ⚠️ NEEDS: Add lastmodifieddate column
    currentSyncField: 'createddate',
    neededSyncField: 'lastmodifieddate',
    frequency: 'daily',
    module: 'COO',
    columns: {
      casenumber: { field: 'casenumber', label: 'Number' },
      startdate: { field: 'startdate', label: 'Incident Date' },
      title: { field: 'title', label: 'Subject' },
      case_summary: { field: 'custevent_case_summary', label: 'Case Summary' },
      company: { field: 'company', label: 'Company' },
      assigned: { field: 'assigned', label: 'Assigned To' },
      origin: { field: 'origin', label: 'Origin' },
      category: { field: 'category', label: 'Type' },
      expected_resolve: { field: 'custevent_expected_resolve_date', label: 'Expected Resolve Date' },
      stage: { field: 'stage', label: 'Stage' },
      status: { field: 'status', label: 'Status' },
      profile: { field: 'profile', label: 'Profile' },
      createddate: { field: 'createddate', label: 'Date Created' },
      priority: { field: 'priority', label: 'Priority' },
      helpdesk: { field: 'helpdesk', label: 'Help Desk' },
      truck: { field: 'custevent54', label: 'Truck #' },
      createdfrom: { field: 'createdfrom', join: 'transaction', label: 'Created From' },
      contact: { field: 'contact', label: 'Contact' },
      is_individual: { field: 'isperson', join: 'customer', label: 'Is Individual' },
      issue_attribution: { field: 'custevent_issue_attribution', label: 'Issue Attribution' }
    },
    columnCount: 21
  },

  // =====================================================
  // 17. ENGAGEMENT - Customer Engagements
  // =====================================================
  engagement: {
    searchId: 'customsearch_engagement_search_tableau',
    recordType: 'customrecord_engagement',
    rows: null,
    hasLastModified: false,  // 🔶 Custom record - has 'created'
    currentSyncField: 'created',
    neededSyncField: 'lastmodified',
    frequency: 'daily',
    module: 'CMO',
    columns: {
      created: { field: 'created', label: 'Date Created' },
      date: { field: 'custrecord_date_engagement', label: 'Date' },
      next_followup: { field: 'custrecord_next_followup_date_eng', label: 'Next Follow Up Date' },
      record_id: { field: 'custrecord_eng_record_id', label: 'Record ID' },
      record_type: { field: 'custrecord_eng_record_type', label: 'Record Type' },
      type: { field: 'custrecord_type_engagement', label: 'Type' },
      user: { field: 'custrecord_user_engagement', label: 'User' },
      outcome: { field: 'custrecord_eng_outcome', label: 'Outcome' },
      summary: { field: 'custrecord_notes_engagement', label: 'Engagement Summary' },
      pursuit_status: { field: 'custentity_eng_pursuit_status', join: 'CUSTRECORD_CUSTOMER_ENGAGEMENT', label: 'Engagement Pursuit Status' },
      customer: { field: 'custrecord_customer_engagement', label: 'Customer/Lead' },
      status: { field: 'custrecord_status_enagement', label: 'Status' },
      department: { field: 'custrecord_department_engagement', label: 'Department' }
    },
    columnCount: 13
  },

  // =====================================================
  // 18. MARKETING ACTIONS - Marketing Tasks
  // =====================================================
  marketing_actions: {
    searchId: 'customsearch_marketing_action_tableau',
    recordType: 'customrecord_actions_ops',
    rows: null,
    hasLastModified: false,  // 🔶 Custom record - has 'created'
    currentSyncField: 'custrecord_start_date_action_ops',
    neededSyncField: 'lastmodified',
    frequency: 'daily',
    module: 'CMO',
    columns: {
      start_date: { field: 'custrecord_start_date_action_ops', label: 'Action Start Date' },
      operation: { field: 'custrecord_ops_action', label: 'Operation' },
      team_resource: { field: 'custrecord_team_resource', label: 'Team_resource' },
      status: { field: 'custrecord_status_action', label: 'Action Status' },
      marketing_actions: { field: 'custrecord_actions_marketing_ops', label: 'Marketing Actions' },
      action_name: { field: 'custrecord_action_name', label: 'Action' },
      priority: { field: 'custrecord_priority_rank', label: 'Priority Rank' },
      estimated_hours: { field: 'custrecord_hours_est_ops', label: 'Estimated Hours' },
      start_time: { field: 'custrecord_start_time_action_ops', label: 'Start Time Action' },
      end_time: { field: 'custrecord_end_time_action_ops', label: 'End Time Action' },
      actual_start: { field: 'custrecord_start_time_sctual_ops', label: 'Actual Start Time' },
      actual_end: { field: 'custrecord_end_time_actual_ops', label: 'Actual End Time' },
      actual_time: { field: 'custrecord_time_actual', label: 'Actual Time' },
      created: { field: 'created', label: 'Date Created' }
    },
    columnCount: 14
  },

  // =====================================================
  // 19. GOOGLE SEARCH CONSOLE - SEO Data
  // =====================================================
  google_search_console: {
    searchId: 'customsearch_google_search_console_data',
    recordType: 'customrecord_google_search_console_data',
    rows: 183,
    hasLastModified: false,  // 🔶 Custom record - has 'created'
    currentSyncField: null,  // No filter
    neededSyncField: 'lastmodified',
    frequency: 'daily',
    module: 'CMO',
    columns: {
      date: { field: 'custrecord_gsc_date', label: 'Date' },
      ctr: { field: 'custrecord_gsc_ctr', label: 'CTR' },
      clicks: { field: 'custrecord_gsc_clicks', label: 'Clicks' },
      created: { field: 'created', label: 'Date Created' },
      datetime: { field: 'custrecord_gsc_date_time', label: 'Date Time' },
      device: { field: 'custrecord_gsc_device', label: 'Device' },
      impressions: { field: 'custrecord_gsc_impressions', label: 'Impressions' },
      landing_page: { field: 'custrecord_gsc_landing_page', label: 'Landing Page' },
      position: { field: 'custrecord_gsc_position', label: 'Position' },
      query: { field: 'custrecord_gsc_query', label: 'Query' },
      query_link: { field: 'custrecord_gsc_query_link', label: 'Query Links' },
      country: { field: 'custrecord_gsc_country', label: 'Country' }
    },
    columnCount: 12
  },

  // =====================================================
  // 20. GOOGLE SEARCH QUERY - Query Categorization
  // =====================================================
  google_search_quarry: {
    searchId: 'customsearch_google_querry',
    recordType: 'customrecord_gscq',
    rows: null,
    hasLastModified: false,  // 🔶 Custom record - has 'created'
    currentSyncField: null,
    neededSyncField: 'lastmodified',
    frequency: 'daily',
    module: 'CMO',
    columns: {
      created: { field: 'created', label: 'Date Created' },
      category: { field: 'custrecord_gscq_category', label: 'Query Category' },
      query_text: { field: 'custrecord_name', label: 'Query Text' },
      product_category: { field: 'custrecord_gscq_product_cat', label: 'Product Category' }
    },
    columnCount: 4
  }
};

// ============================================================
// ACTION ITEMS - SAVED SEARCHES TO UPDATE IN NETSUITE
// ============================================================

const ACTION_ITEMS = {
  // High Priority - Add lastmodifieddate column to these searches
  HIGH_PRIORITY: [
    {
      search: 'customsearch_sales_by_item_trm',
      table: 'sales_by_item',
      action: 'Add lastmodifieddate column',
      reason: 'Critical for 15-min sync, currently only has datecreated'
    },
    {
      search: 'customsearch_sales_transactions_tableau',
      table: 'sales_transactions',
      action: 'Add lastmodifieddate column',
      reason: 'Critical for 15-min sync'
    },
    {
      search: 'customsearch_deliveries_shipped_tat',
      table: 'delivery_tat',
      action: 'Add lastmodifieddate column',
      reason: 'Critical for 15-min sync'
    },
    {
      search: 'customsearch_deliveries_shipped_detail',
      table: 'deliveries_shipped_detail',
      action: 'Add lastmodifieddate column',
      reason: 'Critical for 15-min sync'
    }
  ],
  
  // Medium Priority - Daily sync tables
  MEDIUM_PRIORITY: [
    {
      search: 'customsearch_employee_time',
      table: 'employee_time',
      action: 'Add lastmodifieddate column',
      reason: 'Labor cost tracking'
    },
    {
      search: 'customsearch2360',
      table: 'fuel_bills',
      action: 'Add lastmodifieddate column',
      reason: 'Fuel cost tracking'
    },
    {
      search: 'customsearch_production_data_script',
      table: 'production_data',
      action: 'Add lastmodifieddate column',
      reason: 'Production metrics'
    },
    {
      search: 'customsearch_item_receipt_tableau',
      table: 'item_receipts',
      action: 'Add lastmodifieddate column',
      reason: 'Receiving/inventory'
    },
    {
      search: 'customsearch_call_data_contivio',
      table: 'call_data',
      action: 'Add lastmodifieddate column or verify createddate works',
      reason: 'Call center metrics'
    },
    {
      search: 'customsearch_case_tableau',
      table: 'cases',
      action: 'Add lastmodifieddate column',
      reason: 'Support case tracking'
    }
  ],
  
  // Low Priority - Custom records (may not support lastmodified)
  LOW_PRIORITY: [
    {
      search: 'customsearch_marketing_data',
      table: 'marketing_data',
      action: 'Check if lastmodified field exists on custom record',
      reason: 'Marketing ROI'
    },
    {
      search: 'customsearch_engagement_search_tableau',
      table: 'engagement',
      action: 'Check if lastmodified field exists',
      reason: 'Customer engagement tracking'
    }
  ],
  
  // Special Cases
  SPECIAL: [
    {
      search: 'customsearch_paycheck',
      table: 'paycheck',
      action: 'Verify if paycheck record supports lastmodifieddate',
      reason: 'Payroll records may be immutable'
    }
  ]
};

// ============================================================
// SUMMARY STATISTICS
// ============================================================

const SUMMARY = {
  totalSearches: 20,
  totalColumns: 449,
  readyForIncremental: 3,  // general_ledger, sales_orders, truck_data
  needsLastModified: 12,   // Standard transaction records
  customRecords: 5,        // May need different approach
  
  byModule: {
    CFO: ['general_ledger', 'sales_by_item', 'sales_transactions', 'sales_orders', 'paycheck', 'employee_time'],
    COO: ['delivery_tat', 'deliveries_shipped_detail', 'truck_data', 'fuel_bills', 'production_data', 'item_receipts', 'cases'],
    CMO: ['call_data', 'marketing_data', 'shopping_cart', 'engagement', 'marketing_actions', 'google_search_console', 'google_search_quarry']
  },
  
  totalRows: 3309801
};

// Export for use
module.exports = {
  SYNC_STATUS,
  SYNC_FREQUENCY,
  SAVED_SEARCHES,
  ACTION_ITEMS,
  SUMMARY
};