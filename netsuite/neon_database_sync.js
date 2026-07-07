/**
 * @NApiVersion 2.1
 * @NScriptType Restlet
 * @NModuleScope SameAccount
 *
 * Chief Analytics Officer - Data Sync RESTlet
 * Cummin Landscape Supply
 *
 * Provides incremental sync for 20 saved searches to power the CAO dashboard.
 * All actions support optional 'since' parameter for incremental updates.
 *
 * Usage: GET ?action=general_ledger&since=2025-12-30T00:00:00Z
 *
 * v9 - Added Workforce Time sync (upsert by externalid, auto-approved):
 *      POST: create_time_entry, create_time_entries
 *
 * v5 - Added PO Verification actions (N/record, N/runtime):
 *      GET:  search_open_pos, get_po_detail
 *      POST: create_vendor_bill, create_item_receipt, flag_discrepancy
 *
 * v4 - Added line_id, line_unique_key, line_last_modified for line-level tables
 *      Line-level tables: general_ledger, sales_by_item, deliveries_shipped_detail, item_receipts
 */

define(['N/search', 'N/log', 'N/format', 'N/record', 'N/runtime', 'N/file'], function(search, log, format, record, runtime, file) {

    // ============================================================
    // File Cabinet constants for invoice-PDF attachments
    // ============================================================
    var INVOICES_FOLDER_ID = 313761;   // File Cabinet > Invoices folder
    var BILL_DOC_FIELD     = 'custbody126';  // Vendor Bill custom "Attachments" (Document type)

    // Pick a N/file fileType value from a MIME type or filename.
    function pickFileType(contentType, name) {
        var ct = (contentType || '').toLowerCase();
        var n = (name || '').toLowerCase();
        if (ct.indexOf('pdf') >= 0 || n.endsWith('.pdf')) return file.Type.PDF;
        if (ct.indexOf('png') >= 0 || n.endsWith('.png')) return file.Type.PNGIMAGE;
        if (ct.indexOf('jpeg') >= 0 || ct.indexOf('jpg') >= 0 || n.endsWith('.jpg') || n.endsWith('.jpeg')) return file.Type.JPGIMAGE;
        if (ct.indexOf('tiff') >= 0 || n.endsWith('.tif') || n.endsWith('.tiff')) return file.Type.TIFFIMAGE;
        if (ct.indexOf('gif') >= 0 || n.endsWith('.gif')) return file.Type.GIFIMAGE;
        return file.Type.PDF; // default — invoices are almost always PDF
    }

    // Upload a base64-encoded file to the Invoices folder; return the File Cabinet id.
    function uploadInvoiceFile(attachment, prefix) {
        try {
            if (!attachment || !attachment.bytes_base64 || !attachment.name) return null;
            var safeBase = (prefix ? prefix + '_' : '') + attachment.name.replace(/[\\/:*?"<>|]/g, '_');
            var f = file.create({
                name: safeBase,
                fileType: pickFileType(attachment.contentType, attachment.name),
                contents: attachment.bytes_base64,
                folder: INVOICES_FOLDER_ID,
                isOnline: false
            });
            return f.save();
        } catch (e) {
            log.error({ title: 'uploadInvoiceFile failed', details: e.toString() });
            return null;
        }
    }

    // ============================================================
    // SEARCH CONFIGURATION
    // Maps action names to saved search IDs and lastmodified field info
    // ============================================================
    const SEARCH_CONFIG = {
        // CFO Module - Financial
        general_ledger: {
            searchId: 'customsearch_general_ledger_master',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        sales_by_item: {
            searchId: 'customsearch_sales_by_item_trm',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        sales_transactions: {
            searchId: 'customsearch_sales_transactions_tableau',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        sales_orders: {
            searchId: 'customsearch_sales_order_master',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        paycheck: {
            searchId: 'customsearch_paycheck',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        item_receipts: {
            searchId: 'customsearch_item_receipt_tableau',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
         sales_order_detail: {
         searchId: 'customsearch_sales_order_detail_neon',
          lastModifiedField: 'lastmodifieddate',
          lastModifiedJoin: null
         },

        // COO Module - Operations
        delivery_tat: {
            searchId: 'customsearch_deliveries_shipped_tat',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        deliveries_shipped_detail: {
            searchId: 'customsearch_deliveries_shipped_detail',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        truck_data: {
            searchId: 'customsearch_truck_data',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: null
        },
        fuel_bills: {
            searchId: 'customsearch2360',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        production_data: {
            searchId: 'customsearch_production_data_script',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        employee_time: {
            searchId: 'customsearch_employee_time',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: 'timeBill'
        },
          equipment_hours: {
            searchId: 'customsearch_equipment_hours_script',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: null
        },

        // CMO Module - Marketing
        marketing_data: {
            searchId: 'customsearch_marketing_data',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: null
        },
        call_data: {
            searchId: 'customsearch_call_data_contivio',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        cases: {
            searchId: 'customsearch_case_tableau',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        engagement: {
            searchId: 'customsearch_engagement_search_tableau',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: null
        },
        marketing_actions: {
            searchId: 'customsearch_marketing_action_tableau',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: null
        },
        google_search_console: {
            searchId: 'customsearch_google_search_console_data',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: null
        },
        google_search_quarry: {
            searchId: 'customsearch_google_querry',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: null
        },
        shopping_cart: {
            searchId: 'customsearch_shopping_cart_abandoned_1',
            lastModifiedField: 'lastmodified',
            lastModifiedJoin: null
        },

        // Purchasing / Receiving Module
        purchase_orders_open: {
            searchId: 'customsearch_web_sync_open_po',
            lastModifiedField: null,
            lastModifiedJoin: null
        },
        vendor_bills: {
            searchId: 'customsearch_web_sync_bills',
            lastModifiedField: null,
            lastModifiedJoin: null
        },
        item_receipts_web: {
            searchId: 'customsearch_web_sync_item_receipts',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },
        sub_contract: {
            searchId: 'customsearch_web_sync_sub_contract',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },

        // PO Pending Bills (Item Receipts where PO is Pending Billing / Partially Received)
        po_pending_bills: {
            searchId: 'customsearch_web_sync_po_to_bill',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        },

        // Bank & Credit Card Reconciliation
        bank_cc_transactions: {
            searchId: 'customsearch_bank_creditcard_reconcile',
            lastModifiedField: 'lastmodifieddate',
            lastModifiedJoin: null
        }
    };

    // ============================================================
    // HELPER FUNCTIONS
    // ============================================================

    function convertToNetSuiteDate(isoDate) {
        if (!isoDate) return null;
        try {
            var date = new Date(isoDate);
            var month = date.getMonth() + 1;
            var day = date.getDate();
            var year = date.getFullYear();
            return month + '/' + day + '/' + year;
        } catch (e) {
            log.error('Date Conversion Error', { isoDate: isoDate, error: e.message });
            return null;
        }
    }

    // ============================================================
    // FIELD MAPPERS - LINE-LEVEL TABLES
    // These tables have line_id, line_unique_key, line_last_modified
    // ============================================================

    function mapGeneralLedger(result) {
        return {
            internal_id: result.getValue('internalid'),
            line_id: result.getValue('line'),
            line_unique_key: result.getValue('lineuniquekey'),
            line_last_modified: result.getValue('linelastmodifieddate'),
            type: result.getText('type'),
            type_id: result.getValue('type'),
            trandate: result.getValue('trandate'),
            custbody98: result.getValue('custbody98'),
            account: result.getText('account'),
            account_id: result.getValue('account'),
            account_type: result.getValue('accounttype'),
            posting_period: result.getText('postingperiod'),
            posting_period_id: result.getValue('postingperiod'),
            amount: result.getValue('amount'),
            trucks_loaders_segment: result.getText('line.cseg1'),
            trucks_loaders_segment_id: result.getValue('line.cseg1'),
            document_number: result.getValue('tranid'),
            customer_internal_id: result.getValue({name: 'internalid', join: 'customer'}),
            is_individual: result.getValue({name: 'isperson', join: 'customer'}),
            customer_name: result.getValue({name: 'entityid', join: 'customer'}),
            source: result.getValue('source'),
            vendor_name: result.getText({name: 'entityid', join: 'vendor'}),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            item_class: result.getText({name: 'class', join: 'item'}),
            item_class_id: result.getValue({name: 'class', join: 'item'}),
            common_uom: result.getValue({name: 'custitemcommon_uom', join: 'item'}),
            base_unit_to_sale_unit: result.getValue({name: 'custitem_base_units_to_sale_unit_i', join: 'item'}),
            base_unit_conversion_rate: result.getValue({name: 'custitem_base_unit_conversion_rate', join: 'item'}),
            quantity: result.getValue('quantity'),
            quantity_uom: result.getValue('quantityuom'),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            account_grouping: result.getText({name: 'custrecord_account_grouping', join: 'account'}),
            account_grouping_id: result.getValue({name: 'custrecord_account_grouping', join: 'account'}),
            last_modified: result.getValue('lastmodifieddate'),
            user: result.getText('custbody66'),
            user_id: result.getValue('custbody66')
        };
    }

    function mapSalesByItem(result) {
        return {
            internal_id: result.getValue('internalid'),
            line_id: result.getValue('line'),
            line_unique_key: result.getValue('lineuniquekey'),
            line_last_modified: result.getValue('linelastmodifieddate'),
            trandate: result.getValue('trandate'),
            item_class: result.getText({name: 'class', join: 'item'}),
            item_class_id: result.getValue({name: 'class', join: 'item'}),
            transaction_id: result.getValue('internalid'),
            item_internal_id: result.getValue({name: 'internalid', join: 'item'}),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            rate: result.getValue('formulacurrency'),
            quantity_uom: result.getValue('quantityuom'),
            document_number: result.getValue('tranid'),
            cost_estimate_rate: result.getValue('costestimaterate'),
            amount: result.getValue('amount'),
            is_individual: result.getValue({name: 'isperson', join: 'customerMain'}),
            customer_internal_id: result.getValue({name: 'internalid', join: 'customer'}),
            customer_name: result.getValue({name: 'entityid', join: 'customer'}),
            location: result.getText('location'),
            location_id: result.getValue('location'),
            date_created: result.getValue('datecreated'),
            type: result.getText('type'),
            type_id: result.getValue('type'),
            shipping_cost: result.getValue('shippingcost'),
            entity_name: result.getText('entity'),
            entity_id: result.getValue('entity'),
            shipping_method: result.getText('custcol_shipping_method'),
            shipping_rate: result.getValue('custcol_shipping_rate'),
            cost_estimate: result.getValue('costestimate'),
            est_gross_profit: result.getValue('estgrossprofit'),
            source: result.getValue('source'),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            parent_item: result.getText({name: 'custitem50', join: 'item'}),
            parent_item_id: result.getValue({name: 'custitem50', join: 'item'}),
            common_uom: result.getValue({name: 'custitemcommon_uom', join: 'item'}),
            created_by: result.getText('createdby'),
            created_by_id: result.getValue('createdby'),
            how_did_you_find_us: result.getText({name: 'custentity47', join: 'customerMain'}),
            customer_created: result.getValue({name: 'datecreated', join: 'customerMain'}),
            net_amount_no_tax: result.getValue('netamountnotax'),
            first_sale_date: result.getValue({name: 'firstsaledate', join: 'customerMain'}),
            last_sale_date: result.getValue({name: 'lastsaledate', join: 'customerMain'}),
            method_of_placing_order: result.getText({name: 'custbody71', join: 'createdFrom'}),
            ship_city: result.getValue('shipcity'),
            ship_zip: result.getValue('shipzip'),
            tax_total: result.getValue('taxtotal'),
            sales_rep: result.getText({name: 'salesrep', join: 'customerMain'}),
            sales_rep_id: result.getValue({name: 'salesrep', join: 'customerMain'}),
            phone: result.getValue('custbody63'),
            email: result.getValue('email'),
            ship_address1: result.getValue({name: 'shipaddress1', join: 'createdFrom'}),
            ship_city_from: result.getValue({name: 'shipcity', join: 'createdFrom'}),
            ship_zip_from: result.getValue({name: 'shipzip', join: 'createdFrom'}),
            ship_date: result.getValue({name: 'shipdate', join: 'createdFrom'}),
            zone_location: result.getText({name: 'custbody_zone_location', join: 'createdFrom'}),
            user: result.getText('custbody66'),
            user_id: result.getValue('custbody66'),
            payment_method: result.getText('paymentmethod'),
            payment_method_id: result.getValue('paymentmethod')
        };
    }

    function mapDeliveriesShippedDetail(result) {
        return {
            internal_id: result.getValue('internalid'),
            line_id: result.getValue('line'),
            line_unique_key: result.getValue('lineuniquekey'),
            line_last_modified: result.getValue('linelastmodifieddate'),
            document_number: result.getValue('tranid'),
            entity_name: result.getText('entity'),
            entity_id: result.getValue('entity'),
            delivery_date: result.getValue('custbody125'),
            order_date: result.getValue({name: 'datecreated', join: 'createdFrom'}),
            truck: result.getText('custbody1'),
            truck_id: result.getValue('custbody1'),
            item_class: result.getText({name: 'class', join: 'item'}),
            item_class_id: result.getValue({name: 'class', join: 'item'}),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            qty_formula: result.getValue('formulanumeric'),
            quantity: result.getValue('quantity'),
            ship_address: result.getValue('shipaddress'),
            ship_address1: result.getValue('shipaddress1'),
            ship_city: result.getValue('shipcity'),
            ship_zip: result.getValue('shipzip'),
            ship_state: result.getValue('shipstate'),
            assigned_route: result.getText('custbody_assigned_route'),
            assigned_route_id: result.getValue('custbody_assigned_route'),
            type: result.getText('type'),
            type_id: result.getValue('type'),
            created_by: result.getText({name: 'createdby', join: 'createdFrom'}),
            created_by_id: result.getValue({name: 'createdby', join: 'createdFrom'}),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            source: result.getValue('source'),
            is_individual: result.getValue({name: 'isperson', join: 'customer'}),
            common_uom: result.getValue({name: 'custitemcommon_uom', join: 'item'}),
            uom_conversion: result.getValue('custcol_uom_convert_qc'),
            zone_location: result.getText('custbody_zone_location'),
            zone_location_id: result.getValue('custbody_zone_location'),
            distance_from_fulfillment: result.getValue('custbody_distance_from_fulfillment')
        };
    }

    function mapItemReceipts(result) {
        return {
            internal_id: result.getValue('internalid'),
            line_id: result.getValue('line'),
            line_unique_key: result.getValue('lineuniquekey'),
            line_last_modified: result.getValue('linelastmodifieddate'),
            mainline: result.getValue('mainline'),
            receive_date: result.getValue('trandate'),
            po_date: result.getValue({name: 'trandate', join: 'createdFrom'}),
            po_created: result.getValue({name: 'datecreated', join: 'purchaseOrder'}),
            type: result.getText('type'),
            type_id: result.getValue('type'),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            document_number: result.getValue('tranid'),
            trucking_company: result.getText('custbody209'),
            trucking_company_id: result.getValue('custbody209'),
            sub_truck: result.getText('custbody233'),
            sub_truck_id: result.getValue('custbody233'),
            ticket_number: result.getValue('custbody_ticket_number'),
            landed_cost_c: result.getValue('custbody241'),
            shipping_rate_cls: result.getValue('custbody_shipping_rate'),
            shipping_rate: result.getValue('custbody207'),
            freight_rate_po: result.getValue('custbody88'),
            truck: result.getText('custbody1'),
            truck_id: result.getValue('custbody1'),
            quantity: result.getValue('quantity'),
            memo: result.getValue('memo'),
            amount: result.getValue('amount'),
            ordered_by: result.getText('custbody66'),
            ordered_by_id: result.getValue('custbody66'),
            created_by: result.getText('createdby'),
            created_by_id: result.getValue('createdby'),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            vendor_name: result.getText({name: 'entityid', join: 'vendor'}),
            account: result.getText('account'),
            account_id: result.getValue('account'),
            has_freight_cost: result.getValue('custbody49'),
            date_created: result.getValue('datecreated'),
            date_time: result.getValue('custbody50'),
            landed_cost_per_line: result.getValue('landedcostperline'),
            landed_cost_template: result.getText('custcol_scm_costcat_profile'),
            po_date_created: result.getValue({name: 'datecreated', join: 'createdFrom'}),
            billing_address: result.getValue({name: 'address', join: 'billingAddress'}),
            billing_address1: result.getValue({name: 'address1', join: 'billingAddress'}),
            billing_city: result.getValue({name: 'city', join: 'billingAddress'}),
            billing_state: result.getValue({name: 'state', join: 'billingAddress'}),
            billing_zip: result.getValue({name: 'zip', join: 'billingAddress'})
        };
    }

    function mapSalesOrderDetail(result) {
        return {
            internal_id: result.getValue('internalid'),
            line_id: result.getValue('line'),
            line_unique_key: result.getValue('lineuniquekey'),
            line_last_modified: result.getValue('linelastmodifieddate'),
            entity_name: result.getText('entity'),
            entity_id: result.getValue('entity'),
            is_individual: result.getValue({name: 'isperson', join: 'customerMain'}),
            first_order_date: result.getValue({name: 'firstorderdate', join: 'customerMain'}),
            first_sale_date: result.getValue({name: 'firstsaledate', join: 'customerMain'}),
            last_sale_date: result.getValue({name: 'lastsaledate', join: 'customerMain'}),
            last_order_date: result.getValue({name: 'lastorderdate', join: 'customerMain'}),
            item_internal_id_custbody: result.getValue({name: 'internalid', join: 'CUSTBODY197'}),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            amount: result.getValue('amount'),
            quantity: result.getValue('quantity'),
            qty_sale_unit: result.getValue('formulanumeric'),
            conversion_rate: result.getValue({name: 'custitem30', join: 'item'}),
            rate: result.getValue('rate'),
            shipping_cost: result.getValue('shippingcost'),
            shipping_rate: result.getValue('custcol_shipping_rate'),
            item_class: result.getText({name: 'class', join: 'item'}),
            item_class_id: result.getValue({name: 'class', join: 'item'}),
            document_number: result.getValue('tranid'),
            trandate: result.getValue('trandate'),
            common_uom: result.getValue({name: 'custitemcommon_uom', join: 'item'}),
            applying_tran_internal_id: result.getValue({name: 'internalid', join: 'applyingTransaction'}),
            applying_tran_type: result.getText({name: 'type', join: 'applyingTransaction'}),
            applying_tran_type_id: result.getValue({name: 'type', join: 'applyingTransaction'}),
            applying_tran_created_from: result.getText({name: 'createdfrom', join: 'applyingTransaction'}),
            applying_tran_doc_number: result.getValue({name: 'tranid', join: 'applyingTransaction'}),
            applying_tran_truck: result.getText({name: 'custbody1', join: 'applyingTransaction'}),
            applying_tran_truck_id: result.getValue({name: 'custbody1', join: 'applyingTransaction'}),
            applying_tran_delivery_date: result.getValue({name: 'custbody125', join: 'applyingTransaction'}),
            cost_estimate: result.getValue('costestimate'),
            est_gross_profit: result.getValue('estgrossprofit'),
            est_gross_profit_pct: result.getValue('estgrossprofitpct'),
            average_cost: result.getValue({name: 'averagecost', join: 'item'}),
            source: result.getValue('source'),
            method_of_placing_order: result.getText('custbody71'),
            method_of_placing_order_id: result.getValue('custbody71'),
            ship_address1: result.getValue('shipaddress1'),
            ship_city: result.getValue('shipcity'),
            ship_zip: result.getValue('shipzip'),
            zone_location: result.getText('custbody_zone_location'),
            zone_location_id: result.getValue('custbody_zone_location'),
            created_by: result.getText('createdby'),
            created_by_id: result.getValue('createdby'),
            date_created: result.getValue('datecreated'),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            billing_tran_type: result.getText({name: 'type', join: 'billingTransaction'}),
            billing_tran_type_id: result.getValue({name: 'type', join: 'billingTransaction'}),
            billing_tran_created_from: result.getText({name: 'createdfrom', join: 'billingTransaction'}),
            billing_tran_created_by: result.getText({name: 'createdby', join: 'billingTransaction'}),
            billing_tran_billed_date: result.getValue({name: 'billeddate', join: 'billingTransaction'}),
            billing_tran_date_created: result.getValue({name: 'datecreated', join: 'billingTransaction'}),
            billing_tran_amount: result.getValue({name: 'amount', join: 'billingTransaction'}),
            promo_code: result.getText('promocode'),
            promo_code_id: result.getValue('promocode'),
            last_modified: result.getValue('lastmodifieddate')
        };
    }

    // ============================================================
    // FIELD MAPPERS - HEADER-LEVEL TABLES
    // These use internal_id only (no line keys)
    // ============================================================

    function mapSalesTransactions(result) {
        return {
            internal_id: result.getValue('internalid'),
            document_number: result.getValue('tranid'),
            trandate: result.getValue('trandate'),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            type: result.getText('type'),
            type_id: result.getValue('type'),
            shipping_cost: result.getValue('shippingcost'),
            entity_name: result.getText('entity'),
            entity_id: result.getValue('entity'),
            date_created: result.getValue('datecreated'),
            location: result.getText('location'),
            location_id: result.getValue('location'),
            created_by: result.getText('createdby'),
            created_by_id: result.getValue('createdby'),
            truck: result.getText('custbody1'),
            truck_id: result.getValue('custbody1'),
            target_group: result.getText({name: 'custentity70', join: 'customerMain'}),
            how_did_you_find_us: result.getText({name: 'custentity47', join: 'customerMain'}),
            customer_created: result.getValue({name: 'datecreated', join: 'customerMain'}),
            is_individual: result.getValue({name: 'isperson', join: 'customerMain'}),
            group: result.getText({name: 'custentity69', join: 'customerMain'}),
            net_amount_no_tax: result.getValue('netamountnotax'),
            source: result.getValue('source'),
            shipping_address: result.getValue('formulatext'),
            is_inside_delivery: result.getValue('isinsidedelivery'),
            first_sale_date: result.getValue({name: 'firstsaledate', join: 'customerMain'}),
            last_sale_date: result.getValue({name: 'lastsaledate', join: 'customerMain'}),
            method_of_placing_order: result.getText({name: 'custbody71', join: 'createdFrom'}),
            ship_city: result.getValue('shipcity'),
            ship_zip: result.getValue('shipzip'),
            external_id: result.getValue('externalid'),
            tax_total: result.getValue('taxtotal'),
            sales_rep: result.getText({name: 'salesrep', join: 'customerMain'}),
            sales_rep_id: result.getValue({name: 'salesrep', join: 'customerMain'}),
            phone: result.getValue('custbody63'),
            email: result.getValue('email'),
            bill_address: result.getValue('billaddress'),
            order_created: result.getValue({name: 'datecreated', join: 'createdFrom'}),
            customer_internal_id: result.getValue({name: 'internalid', join: 'customer'}),
            web_lead: result.getValue({name: 'weblead', join: 'customer'}),
            zone_location: result.getText('custbody_zone_location'),
            zone_location_id: result.getValue('custbody_zone_location')
        };
    }

    function mapSalesOrders(result) {
        return {
            internal_id: result.getValue('internalid'),
            order_date: result.getValue('trandate'),
            last_sale_date: result.getValue({name: 'lastsaledate', join: 'customer'}),
            document_number: result.getValue('tranid'),
            source: result.getValue('source'),
            date_created: result.getValue('datecreated'),
            entity_name: result.getText('entity'),
            entity_id: result.getValue('entity'),
            ship_zip: result.getValue('shipzip'),
            ship_city: result.getValue('shipcity'),
            method_of_placing_order: result.getText('custbody71'),
            method_of_placing_order_id: result.getValue('custbody71'),
            amount: result.getValue('amount'),
            created_by: result.getText('createdby'),
            created_by_id: result.getValue('createdby'),
            last_modified: result.getValue('lastmodifieddate'),
            net_amount_no_tax: result.getValue('netamountnotax'),
            user: result.getText('custbody66'),
            user_id: result.getValue('custbody66'),
            is_individual: result.getValue({name: 'isperson', join: 'customer'})
        };
    }

    function mapDeliveryTat(result) {
        return {
            internal_id: result.getValue('internalid'),
            document_number: result.getValue('tranid'),
            tat: result.getValue('formulanumeric'),
            entity_name: result.getText('entity'),
            entity_id: result.getValue('entity'),
            shipped_date: result.getValue({name: 'date', join: 'systemNotes'}),
            order_date: result.getValue({name: 'datecreated', join: 'createdFrom'}),
            truck: result.getText('custbody1'),
            truck_id: result.getValue('custbody1'),
            shipping_cost: result.getValue('shippingcost'),
            is_individual: result.getValue({name: 'isperson', join: 'customer'}),
            ship_address1: result.getValue('shipaddress1'),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            delivery_date: result.getValue('custbody125'),
            ship_zip: result.getValue('shipzip'),
            ship_city: result.getValue('shipcity'),
            ship_address: result.getValue('shipaddress'),
            assigned_route: result.getText('custbody_assigned_route'),
            assigned_route_id: result.getValue('custbody_assigned_route'),
            product_revenue: result.getValue('custbody_productrevenue'),
            shipping_rate: result.getValue('custbody_shipping_rate'),
            distance_from_fulfillment: result.getValue('custbody_distance_from_fulfillment'),
            minutes_from_last_stop: result.getValue('custbody_minutes_from_last_stop'),
            time_from_fulfillment: result.getValue('custbody_time_from_fulfillment'),
            zone_location: result.getText('custbody_zone_location'),
            zone_location_id: result.getValue('custbody_zone_location')
        };
    }

    function mapTruckData(result) {
        return {
            internal_id: result.getValue('internalid'),
            truck_number: result.getText('custrecord_truck_number'),
            truck_number_id: result.getValue('custrecord_truck_number'),
            delivery_date: result.getValue('custrecord_delivery_date'),
            engine_start_time: result.getValue('custrecord_engine_start_time'),
            first_out: result.getValue('custrecord_first_out'),
            end_of_day: result.getValue('custrecord_end_of_day'),
            engine_end_time: result.getValue('custrecord_engine_end_time'),
            miles_driven: result.getValue('custrecord_miles_driven_ti'),
            engine_hours: result.getValue('custrecord_engine_hours_ti'),
            drive_time: result.getValue('custrecord_drive_time_ti'),
            time_on_site: result.getValue('custrecord_time_on_site'),
            last_modified: result.getValue('lastmodified')
        };
    }

    function mapFuelBills(result) {
        return {
            internal_id: result.getValue('internalid'),
            entity_name: result.getText('entity'),
            entity_id: result.getValue('entity'),
            trandate: result.getValue('trandate'),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            quantity_billed: result.getValue('quantitybilled'),
            quantity: result.getValue('quantity'),
            document_number: result.getValue('tranid'),
            ref_number: result.getValue('refnumber'),
            load_number: result.getValue('custbody27'),
            gallons_delivered: result.getValue('custbody_gallons_delivered'),
            amount: result.getValue('amount'),
            status: result.getText('statusref'),
            status_id: result.getValue('statusref'),
            invoice_number: result.getValue('custbody61'),
            ticket_number: result.getValue('custbody_ticket_number')
        };
    }

    function mapProductionData(result) {
        return {
            internal_id: result.getValue('internalid'),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            quantity: result.getValue('quantity'),
            created_by: result.getText('createdby'),
            created_by_id: result.getValue('createdby'),
            trandate: result.getValue('trandate'),
            document_number: result.getValue('tranid'),
            item_class: result.getText('class'),
            item_class_id: result.getValue('class')
        };
    }

    // NetSuite's TimeBill.hours field returns "H:MM" via getValue (e.g. "8:02").
    // Parse to decimal so analytics can cast to numeric without blowing up.
    function parseHoursToDecimal(raw) {
        if (raw == null || raw === '') return null;
        var s = String(raw).trim();
        var hhmm = /^([0-9]+):([0-9]{2})$/.exec(s);
        if (hhmm) {
            return Number(hhmm[1]) + Number(hhmm[2]) / 60;
        }
        var n = Number(s);
        return isNaN(n) ? null : n;
    }

    function mapEmployeeTime(result) {
        var rawHours = result.getValue({name: 'hours', join: 'timeBill'});
        return {
            internal_id: result.getValue('internalid'),
            id: result.getValue('id'),
            employee: result.getText('employee'),
            employee_id: result.getValue('employee'),
            work_date: result.getValue({name: 'date', join: 'timeBill'}),
            hours: rawHours,
            hours_decimal: parseHoursToDecimal(rawHours),
            payroll_item: result.getText({name: 'payitem', join: 'timeBill'}),
            payroll_item_id: result.getValue({name: 'payitem', join: 'timeBill'}),
            primary_earning_amount: result.getValue({name: 'primaryearningamount', join: 'employee'}),
            last_modified: result.getValue({name: 'lastmodified', join: 'timeBill'})
        };
    }

    function mapEquipmentHours(result) {
        return {
            internal_id: result.getValue('internalid'),
            date: result.getValue('custrecord942'),
            equipment: result.getText('custrecord943'),
            equipment_id: result.getValue('custrecord943'),
            period_start_hours: result.getValue('custrecord1120'),
            period_end_hours: result.getValue('custrecord944'),
            hours_used: result.getValue('formulanumeric'),
            gallons_per_hour: result.getValue('custrecord1024'),
            fuel_cost_per_gallon: result.getValue('custrecord1025'),
            gallons_used: result.getValue('custrecord1026'),
            total_fuel_cost: result.getValue('custrecord1027'),
            last_modified: result.getValue('lastmodified')
        };
    }

    function mapPaycheck(result) {
        return {
            internal_id: result.getValue('internalid'),
            batch_number: result.getValue('batchnumber'),
            amended_date: result.getValue('amendeddate'),
            check_date: result.getValue('checkdate'),
            employee: result.getText('employee'),
            employee_id: result.getValue('employee'),
            // Fall back to the employee entity id when the joined internalid
            // column comes back empty — otherwise these rows sync with a NULL
            // employee_internal_id and never match the employee pay-stub query.
            employee_internal_id: result.getValue({name: 'internalid', join: 'employee'}) || result.getValue('employee'),
            payroll_item: result.getText('payrollitem'),
            payroll_item_id: result.getValue('payrollitem'),
            payroll_item_type: result.getText('payrollitemtype'),
            payroll_item_type_id: result.getValue('payrollitemtype'),
            account: result.getText('account'),
            account_id: result.getValue('account'),
            hours: result.getValue('hours'),
            amount: result.getValue('amount'),
            subject_wages: result.getValue('subjectwages'),
            taxable_wages: result.getValue('taxablewages'),
            period_start: result.getValue({name: 'periodstart', join: 'payrollBatch'}),
            period_ending: result.getValue({name: 'periodending', join: 'payrollBatch'})
        };
    }

    function mapMarketingData(result) {
        return {
            internal_id: result.getValue('internalid'),
            report_date: result.getValue('custrecord_mktg_date'),
            platform: result.getText('custrecord_platform'),
            platform_id: result.getValue('custrecord_platform'),
            ad_spend: result.getValue('custrecord_mktg_ads_cost'),
            calls_from_ads: result.getValue('custrecord_mktg_ads_phone_calls'),
            ctr: result.getValue('custrecord_mktg_ads_ctr'),
            clicks: result.getValue('custrecord_mktg_ads_clicks'),
            conversion_value: result.getValue('custrecord_mktg_ads_conv_value'),
            cost_per_click: result.getValue('custrecord_mktg_ads_cost_per_click'),
            cost_per_purchase: result.getValue('custrecord_mktg_cost_per_purchase'),
            conversions: result.getValue('custrecord_mktg_ads_conversions'),
            impressions: result.getValue('custrecord_mktg_ads_impressions'),
            reach: result.getValue('custrecord_mktg_reach'),
            new_users: result.getValue('custrecord_newusers'),
            users: result.getValue('custrecord_mktg_ga4_users'),
            transactions_ga4: result.getValue('custrecord_mktg_ga4_transactions'),
            new_customers_ns: result.getValue('custrecord_mktg_ns_new_customers'),
            revenue_ga4: result.getValue('custrecord_mktg_ga4_revenue'),
            sessions: result.getValue('custrecord_mktg_ga4_sessions'),
            page_views: result.getValue('custrecord_page_views'),
            revenue_ns: result.getValue('custrecord_mktg_ns_revenue'),
            orders: result.getValue('custrecord_mktg_ns_orders'),
            email_clicks: result.getValue('custrecord_email_clicks'),
            email_revenue: result.getValue('custrecord_email_revenue'),
            emails_sent: result.getValue('custrecord_emails_sent'),
            active_profiles: result.getValue('custrecord_email_active_profiles'),
            conversion_rate: result.getValue('custrecord_conversion_rate'),
            bounce_rate: result.getValue('custrecord_email_bounce_rate'),
            new_profiles: result.getValue('custrecord_email_new_profiles'),
            opens: result.getValue('custrecord_email_open'),
            unsubscribed: result.getValue('custrecord_email_unsubscribe')
        };
    }

    function mapCallData(result) {
        return {
            internal_id: result.getValue('internalid'),
            date_created: result.getValue('createddate'),
            organizer: result.getText('assigned'),
            organizer_id: result.getValue('assigned'),
            subject: result.getValue('title'),
            call_direction: result.getText('custeventdirection'),
            call_direction_id: result.getValue('custeventdirection'),
            contact_result: result.getText('custeventcontiviocontactresult'),
            contact_result_id: result.getValue('custeventcontiviocontactresult'),
            disposition: result.getText('custeventdisposition'),
            disposition_id: result.getValue('custeventdisposition'),
            duration_minutes: result.getValue('custeventdurationinminutes'),
            duration_seconds: result.getValue('custeventdurationinseconds'),
            call_id: result.getValue('custeventcontiviocallid'),
            queue: result.getText('custeventqueue'),
            queue_id: result.getValue('custeventqueue'),
            call_script: result.getText('custeventcontiviocallscript'),
            contact: result.getText('contact'),
            contact_id: result.getValue('contact'),
            primary_call_id: result.getValue('custeventcontivioprimarycallid'),
            returned_call: result.getValue('custevent74'),
            status: result.getText('status'),
            status_id: result.getValue('status'),
            phone_call_date: result.getValue('startdate'),
            end_date: result.getValue('enddate'),
            start_time: result.getValue('starttime'),
            phone_number: result.getValue('phone'),
            company: result.getText('company'),
            company_id: result.getValue('company'),
            notes: result.getValue('message'),
            employee_name: result.getValue({name: 'entityid', join: 'employee'}),
            owner: result.getText('owner'),
            owner_id: result.getValue('owner'),
            recording: result.getValue('custeventrecording'),
            last_followup_date: result.getValue({name: 'custentity1', join: 'company'}),
            target_group: result.getText({name: 'custentity70', join: 'companyCustomer'})
        };
    }

    function mapCases(result) {
        return {
            internal_id: result.getValue('internalid'),
            case_number: result.getValue('casenumber'),
            incident_date: result.getValue('startdate'),
            subject: result.getValue('title'),
            case_summary: result.getValue('custevent_case_summary'),
            company: result.getText('company'),
            company_id: result.getValue('company'),
            assigned_to: result.getText('assigned'),
            assigned_to_id: result.getValue('assigned'),
            origin: result.getText('origin'),
            origin_id: result.getValue('origin'),
            category: result.getText('category'),
            category_id: result.getValue('category'),
            expected_resolve_date: result.getValue('custevent_expected_resolve_date'),
            stage: result.getText('stage'),
            stage_id: result.getValue('stage'),
            status: result.getText('status'),
            status_id: result.getValue('status'),
            profile: result.getText('profile'),
            profile_id: result.getValue('profile'),
            date_created: result.getValue('createddate'),
            priority: result.getText('priority'),
            priority_id: result.getValue('priority'),
            help_desk: result.getValue('helpdesk'),
            truck_number: result.getText('custevent54'),
            truck_number_id: result.getValue('custevent54'),
            created_from: result.getText({name: 'createdfrom', join: 'transaction'}),
            contact: result.getText('contact'),
            contact_id: result.getValue('contact'),
            is_individual: result.getValue({name: 'isperson', join: 'customer'}),
            issue_attribution: result.getText('custevent_issue_attribution'),
            issue_attribution_id: result.getValue('custevent_issue_attribution')
        };
    }

    function mapEngagement(result) {
        return {
            internal_id: result.getValue('internalid'),
            date_created: result.getValue('created'),
            engagement_date: result.getValue('custrecord_date_engagement'),
            next_followup_date: result.getValue('custrecord_next_followup_date_eng'),
            record_id: result.getValue('custrecord_eng_record_id'),
            record_type: result.getText('custrecord_eng_record_type'),
            record_type_id: result.getValue('custrecord_eng_record_type'),
            engagement_type: result.getText('custrecord_type_engagement'),
            engagement_type_id: result.getValue('custrecord_type_engagement'),
            user: result.getText('custrecord_user_engagement'),
            user_id: result.getValue('custrecord_user_engagement'),
            outcome: result.getText('custrecord_eng_outcome'),
            outcome_id: result.getValue('custrecord_eng_outcome'),
            summary: result.getValue('custrecord_notes_engagement'),
            pursuit_status: result.getText({name: 'custentity_eng_pursuit_status', join: 'CUSTRECORD_CUSTOMER_ENGAGEMENT'}),
            customer: result.getText('custrecord_customer_engagement'),
            customer_id: result.getValue('custrecord_customer_engagement'),
            status: result.getText('custrecord_status_enagement'),
            status_id: result.getValue('custrecord_status_enagement'),
            department: result.getText('custrecord_department_engagement'),
            department_id: result.getValue('custrecord_department_engagement')
        };
    }

    function mapMarketingActions(result) {
        return {
            internal_id: result.getValue('internalid'),
            start_date: result.getValue('custrecord_start_date_action_ops'),
            operation: result.getText('custrecord_ops_action'),
            operation_id: result.getValue('custrecord_ops_action'),
            team_resource: result.getText('custrecord_team_resource'),
            team_resource_id: result.getValue('custrecord_team_resource'),
            action_status: result.getText('custrecord_status_action'),
            action_status_id: result.getValue('custrecord_status_action'),
            marketing_actions: result.getText('custrecord_actions_marketing_ops'),
            marketing_actions_id: result.getValue('custrecord_actions_marketing_ops'),
            action_name: result.getValue('custrecord_action_name'),
            priority_rank: result.getValue('custrecord_priority_rank'),
            estimated_hours: result.getValue('custrecord_hours_est_ops'),
            start_time: result.getValue('custrecord_start_time_action_ops'),
            end_time: result.getValue('custrecord_end_time_action_ops'),
            actual_start_time: result.getValue('custrecord_start_time_sctual_ops'),
            actual_end_time: result.getValue('custrecord_end_time_actual_ops'),
            actual_time: result.getValue('custrecord_time_actual'),
            date_created: result.getValue('created')
        };
    }

    function mapGoogleSearchConsole(result) {
        return {
            internal_id: result.getValue('internalid'),
            report_date: result.getValue('custrecord_gsc_date'),
            ctr: result.getValue('custrecord_gsc_ctr'),
            clicks: result.getValue('custrecord_gsc_clicks'),
            date_created: result.getValue('created'),
            date_time: result.getValue('custrecord_gsc_date_time'),
            device: result.getText('custrecord_gsc_device'),
            device_id: result.getValue('custrecord_gsc_device'),
            impressions: result.getValue('custrecord_gsc_impressions'),
            landing_page: result.getValue('custrecord_gsc_landing_page'),
            position: result.getValue('custrecord_gsc_position'),
            query: result.getValue('custrecord_gsc_query'),
            query_link: result.getValue('custrecord_gsc_query_link'),
            country: result.getText('custrecord_gsc_country'),
            country_id: result.getValue('custrecord_gsc_country')
        };
    }

    function mapGoogleSearchQuarry(result) {
        return {
            internal_id: result.getValue('internalid'),
            date_created: result.getValue('created'),
            query_category: result.getText('custrecord_gscq_category'),
            query_category_id: result.getValue('custrecord_gscq_category'),
            query_text: result.getValue('custrecord_name'),
            product_category: result.getText('custrecord_gscq_product_cat'),
            product_category_id: result.getValue('custrecord_gscq_product_cat')
        };
    }

    function mapShoppingCart(result) {
        return {
            internal_id: result.getValue('internalid'),
            last_cart_sync: result.getValue('custentity_last_cart_sync'),
            customer_name: result.getValue('entityid'),
            email: result.getValue('email'),
            phone: result.getValue('phone'),
            phone_custom: result.getValue('custentity21'),
            is_individual: result.getValue('isperson'),
            last_sale_date: result.getValue('lastsaledate'),
            last_order_date: result.getValue('lastorderdate'),
            item_qty: result.getValue({name: 'itemqty', join: 'shoppingCart'}),
            item: result.getText({name: 'item', join: 'shoppingCart'}),
            item_id: result.getValue({name: 'item', join: 'shoppingCart'}),
            cart_date_created: result.getValue({name: 'datecreated', join: 'shoppingCart'}),
            days_old: result.getValue({name: 'daysold', join: 'shoppingCart'}),
            date_modified: result.getValue({name: 'datemodified', join: 'shoppingCart'}),
            subtotal: result.getValue({name: 'subtotal', join: 'shoppingCart'}),
            ship_city: result.getValue('shipcity'),
            ship_zip: result.getValue('shipzip'),
            item_price: result.getValue({name: 'itemprice', join: 'shoppingCart'}),
            bill_city: result.getValue('billcity'),
            location_zone: result.getText('custentity_location_zone'),
            location_zone_id: result.getValue('custentity_location_zone'),
            cart_id: result.getValue({name: 'cartid', join: 'shoppingCart'}),
            last_abandoned_cart_email: result.getValue('custentity_last_abandonedcart_date')
        };
    }

    // ============================================================
    // FIELD MAPPERS - PURCHASING / RECEIVING
    // ============================================================

    function mapPurchaseOrdersOpen(result) {
        return {
            internal_id: result.getValue('internalid'),
            line_id: result.getValue('line'),
            line_unique_key: result.getValue('lineuniquekey'),
            line_last_modified: result.getValue('linelastmodifieddate'),
            tranid: result.getValue('tranid'),
            trandate: result.getValue('trandate'),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            vendor_name: result.getText('entity'),
            expected_delivery_date: result.getValue('custbody125'),
            last_schedule_review: result.getValue('custbody229'),
            truck: result.getText('custbody1'),
            truck_id: result.getValue('custbody1'),
            quantity: result.getValue('quantity'),
            total_trip_time: result.getValue('custbody_total_trip_time'),
            zone_location: result.getValue('custbody_zone_location'),
            bill_address1: result.getValue('billaddress1'),
            preferred_vendor: result.getText({name: 'vendor', join: 'item'}),
            preferred_vendor_id: result.getValue({name: 'vendor', join: 'item'}),
            preferred_delivery_type: result.getText({name: 'custitem_prefered_delivery_type', join: 'item'}),
            package_type: result.getText({name: 'custitempackage_type', join: 'item'}),
            landed_cost_per_line: result.getValue('landedcostperline'),
            stop_number: result.getValue('custbody180'),
            load_number: result.getValue('custbody27'),
            pickup_number: result.getValue('custbody78'),
            shipping_rate: result.getValue('custbody_shipping_rate'),
            status: result.getText('statusref'),
            status_id: result.getValue('statusref')
        };
    }

    function mapVendorBills(result) {
        return {
            internal_id: result.getValue('internalid'),
            trandate: result.getValue('trandate'),
            due_date: result.getValue('duedate'),
            document_number: result.getValue('tranid'),
            vendor_name: result.getText('entity'),
            vendor_id: result.getValue('entity'),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            memo: result.getValue('memo'),
            amount: result.getValue('amount'),
            quantity: result.getValue('quantity'),
            status: result.getText('statusref'),
            status_id: result.getValue('statusref'),
            ticket_number: result.getValue('custbody_ticket_number'),
            created_from_ticket_number: result.getValue({name: 'custbody_ticket_number', join: 'createdFrom'}),
            created_from_doc_number: result.getValue({name: 'tranid', join: 'createdFrom'}),
            created_from_internal_id: result.getValue({name: 'internalid', join: 'createdFrom'}),
            last_modified: result.getValue('lastmodifieddate')
        };
    }

    function mapItemReceiptsWeb(result) {
        return {
            internal_id: result.getValue('internalid'),
            line_id: result.getValue('line'),
            line_unique_key: result.getValue('lineuniquekey'),
            line_last_modified: result.getValue('linelastmodifieddate'),
            document_number: result.getValue('tranid'),
            receive_date: result.getValue('trandate'),
            po_date: result.getValue({name: 'trandate', join: 'createdFrom'}),
            po_created: result.getValue({name: 'datecreated', join: 'purchaseOrder'}),
            type: result.getText('type'),
            type_id: result.getValue('type'),
            po_number: result.getValue({name: 'tranid', join: 'createdFrom'}),
            created_from: result.getText('createdfrom'),
            created_from_id: result.getValue('createdfrom'),
            trucking_company: result.getText('custbody209'),
            trucking_company_id: result.getValue('custbody209'),
            sub_truck: result.getText('custbody233'),
            sub_truck_id: result.getValue('custbody233'),
            ticket_number: result.getValue('custbody_ticket_number'),
            landed_cost_c: result.getValue('custbody241'),
            shipping_rate_cls: result.getValue('custbody_shipping_rate'),
            shipping_rate: result.getValue('custbody207'),
            freight_rate_po: result.getValue('custbody88'),
            truck: result.getText('custbody1'),
            truck_id: result.getValue('custbody1'),
            quantity: result.getValue('quantity'),
            memo: result.getValue('memo'),
            amount: result.getValue('amount'),
            ordered_by: result.getText('custbody66'),
            ordered_by_id: result.getValue('custbody66'),
            created_by: result.getText('createdby'),
            created_by_id: result.getValue('createdby'),
            item: result.getText('item'),
            item_id: result.getValue('item'),
            vendor_name: result.getText({name: 'entityid', join: 'vendor'}),
            account: result.getText('account'),
            account_id: result.getValue('account'),
            has_freight_cost: result.getValue('custbody49'),
            date_created: result.getValue('datecreated'),
            date_time: result.getValue('custbody50'),
            landed_cost_per_line: result.getValue('landedcostperline'),
            landed_cost_template: result.getText('custcol_scm_costcat_profile'),
            po_date_created: result.getValue({name: 'datecreated', join: 'createdFrom'}),
            billing_address: result.getValue({name: 'address', join: 'billingAddress'}),
            billing_address1: result.getValue({name: 'address1', join: 'billingAddress'}),
            billing_city: result.getValue({name: 'city', join: 'billingAddress'}),
            billing_state: result.getValue({name: 'state', join: 'billingAddress'}),
            billing_zip: result.getValue({name: 'zip', join: 'billingAddress'}),
            last_modified: result.getValue('lastmodifieddate'),
            total_landed_cost: result.getValue('custbody_total_landed_cost')
        };
    }

    function mapSubContract(result) {
        return {
            internal_id: result.getValue('internalid'),
            type: result.getText('type'),
            type_id: result.getValue('type'),
            document_number: result.getValue('tranid'),
            direct_ship: result.getValue('custbody_direct_ship'),
            truck: result.getText('custbody1'),
            truck_id: result.getValue('custbody1'),
            sub_truck: result.getText('custbody233'),
            trucking_company: result.getText('custbody209'),
            trucking_company_id: result.getValue('custbody209'),
            sub_contract_company: result.getText('custbody18'),
            entity_name: result.getText('entity'),
            entity_id: result.getValue('entity'),
            delivery_date: result.getValue('custbody125'),
            approved_sub_rate: result.getValue('custbody_sub_shipping_rate_approved'),
            shipping_rate_cls: result.getValue('custbody_shipping_rate'),
            ship_address: result.getValue('shipaddress'),
            has_sub_bill: result.getValue('custbody82'),
            cls_bill_number: result.getValue('custbody_cls_bill'),
            ticket_sub: result.getValue('custbody_ticket_sub'),
            last_modified: result.getValue('lastmodifieddate')
        };
    }

    // ============================================================
    // FIELD MAPPERS - AP / RECONCILIATION
    // ============================================================

    function mapPoPendingBills(result) {
        return {
            vendor_name: result.getText('entity') || result.getValue({name: 'entityid', join: 'vendor'}) || '',
            created_from_internal_id: result.getValue({name: 'internalid', join: 'createdFrom'}),
            last_modified: result.getValue('lastmodifieddate'),
            internal_id: result.getValue('internalid'),
            document_number: result.getValue('tranid'),
            receive_date: result.getValue('trandate'),
            po_date: result.getValue({name: 'trandate', join: 'createdFrom'}),
            type: result.getText('type'),
            po_number: result.getValue({name: 'tranid', join: 'createdFrom'}),
            created_from: result.getText('createdfrom'),
            trucking_company: result.getText('custbody209'),
            sub_truck: result.getText('custbody233'),
            ticket_number: result.getValue('custbody_ticket_number'),
            shipping_rate_cls: result.getValue('custbody_shipping_rate'),
            truck: result.getText('custbody1'),
            memo: result.getValue('memo'),
            amount: result.getValue('amount'),
            ordered_by: result.getText('custbody66'),
            created_by: result.getText('createdby'),
            date_created: result.getValue('datecreated'),
            date_time: result.getValue('custbody50'),
            total_landed_cost: result.getValue('custbody_total_landed_cost'),
            po_amount: result.getValue({name: 'amount', join: 'createdFrom'}),
            vendor_internal_id: result.getValue({name: 'internalid', join: 'vendor'})
        };
    }

    function mapBankCcTransactions(result) {
        return {
            internal_id: result.getValue('internalid'),
            type: result.getText('type'),
            trandate: result.getValue('trandate'),
            account: result.getText('account'),
            account_internal_id: result.getValue({name: 'internalid', join: 'account'}),
            account_type: result.getValue('accounttype'),
            posting_period: result.getText('postingperiod'),
            amount: result.getValue('amount'),
            document_number: result.getValue('tranid'),
            last_modified: result.getValue('lastmodifieddate'),
            cleared: result.getText('cleared'),
            created_by: result.getText('createdby'),
            reconciled: result.getValue('custbody_reconciled_c'),
            reconcile_batch: result.getValue('custbody_reconcile_batch'),
            reconcile_date: result.getValue('custbody_reconcile_date'),
            reconcile_group: result.getValue('custbody_reconcile_group'),
            matched: result.getValue('custbody_matched'),
            matched_date: result.getValue('custbody_matched_date')
        };
    }

    // ============================================================
    // MAPPER REGISTRY
    // ============================================================
    const MAPPERS = {
        general_ledger: mapGeneralLedger,
        sales_by_item: mapSalesByItem,
        sales_transactions: mapSalesTransactions,
        sales_orders: mapSalesOrders,
        delivery_tat: mapDeliveryTat,
        deliveries_shipped_detail: mapDeliveriesShippedDetail,
        truck_data: mapTruckData,
        fuel_bills: mapFuelBills,
        production_data: mapProductionData,
        employee_time: mapEmployeeTime,
        paycheck: mapPaycheck,
        item_receipts: mapItemReceipts,
        marketing_data: mapMarketingData,
        call_data: mapCallData,
        cases: mapCases,
        engagement: mapEngagement,
        marketing_actions: mapMarketingActions,
        google_search_console: mapGoogleSearchConsole,
        google_search_quarry: mapGoogleSearchQuarry,
        shopping_cart: mapShoppingCart,
        equipment_hours: mapEquipmentHours,
        sales_order_detail: mapSalesOrderDetail,
        purchase_orders_open: mapPurchaseOrdersOpen,
        vendor_bills: mapVendorBills,
        item_receipts_web: mapItemReceiptsWeb,
        sub_contract: mapSubContract,
        po_pending_bills: mapPoPendingBills,
        bank_cc_transactions: mapBankCcTransactions,
    };

    // ============================================================
    // CORE SEARCH EXECUTION
    // ============================================================

    // Tables where incremental-by-lastmodifieddate is a bad fit — small
    // enough to just full-pull every sync, and the `since` filter has
    // been causing rows to drop silently. Reconciliation needs EVERY
    // row, not a delta.
    var FULL_PULL_ACTIONS = { bank_cc_transactions: true };

    function executeSearch(action, since) {
        const config = SEARCH_CONFIG[action];
        if (!config) {
            throw new Error('Unknown action: ' + action);
        }

        const mapper = MAPPERS[action];
        if (!mapper) {
            throw new Error('No mapper defined for action: ' + action);
        }

        const searchObj = search.load({ id: config.searchId });

        // Force full pull for small reconciliation-critical tables.
        if (FULL_PULL_ACTIONS[action]) {
            since = null;
        }

        if (since && config.lastModifiedField) {
            try {
                const filterConfig = {
                    name: config.lastModifiedField,
                    operator: search.Operator.ONORAFTER,
                    values: [convertToNetSuiteDate(since)]
                };

                if (config.lastModifiedJoin) {
                    filterConfig.join = config.lastModifiedJoin;
                }

                searchObj.filters.push(search.createFilter(filterConfig));
                log.debug('Incremental Filter Applied', {
                    action: action,
                    field: config.lastModifiedField,
                    join: config.lastModifiedJoin,
                    since: since
                });
            } catch (filterError) {
                log.error('Filter Error', filterError.message);
            }
        }

        const pagedData = searchObj.runPaged({ pageSize: 1000 });
        const results = [];
        var mappingErrors = 0;
        var pagesProcessed = 0;

        log.audit('Search Execution Start', {
            action: action,
            searchId: config.searchId,
            totalPages: pagedData.pageRanges.length,
            totalResults: pagedData.count
        });

        pagedData.pageRanges.forEach(function(pageRange) {
            try {
                const page = pagedData.fetch({ index: pageRange.index });
                page.data.forEach(function(result) {
                    try {
                        results.push(mapper(result));
                    } catch (mapError) {
                        mappingErrors++;
                        log.error('Mapping Error', {
                            action: action,
                            error: mapError.message
                        });
                    }
                });
                pagesProcessed++;
            } catch (pageErr) {
                log.error('Page Fetch Error', {
                    action: action,
                    pageIndex: pageRange.index,
                    error: pageErr.message
                });
            }
        });

        log.audit('Search Execution Done', {
            action: action,
            ns_total: pagedData.count,
            pages_processed: pagesProcessed,
            total_pages: pagedData.pageRanges.length,
            mapped: results.length,
            mapping_errors: mappingErrors
        });

        return {
            success: true,
            action: action,
            count: results.length,
            // Sanity-test fields so the caller can see whether NS returned
            // what was expected and whether all pages were read.
            ns_total: pagedData.count,
            pages_processed: pagesProcessed,
            total_pages: pagedData.pageRanges.length,
            mapping_errors: mappingErrors,
            timestamp: new Date().toISOString(),
            incremental: !!since,
            since: since || null,
            data: results
        };
    }

    // ============================================================
    // PO VERIFICATION: Search Open POs (v5)
    // Statuses: PurchOrd:B (Pending Receipt), PurchOrd:D (Pending Bill), PurchOrd:E (Partially Received)
    // ============================================================

    function searchOpenPOs(params) {
        try {
            var filters = [
                ['mainline', 'is', 'T'],
                'AND',
                ['status', 'anyof', ['PurchOrd:B', 'PurchOrd:D', 'PurchOrd:E', 'PurchOrd:F']]
            ];

            if (params.vendor_id) {
                filters.push('AND');
                filters.push(['entity', 'anyof', params.vendor_id]);
            }
            if (params.po_number) {
                filters.push('AND');
                filters.push(['tranid', 'contains', params.po_number]);
            }
            if (params.date_from) {
                filters.push('AND');
                filters.push(['trandate', 'onorafter', params.date_from]);
            }
            if (params.date_to) {
                filters.push('AND');
                filters.push(['trandate', 'onorbefore', params.date_to]);
            }

            var poSearch = search.create({
                type: search.Type.PURCHASE_ORDER,
                filters: filters,
                columns: [
                    search.createColumn({ name: 'tranid' }),
                    search.createColumn({ name: 'entity' }),
                    search.createColumn({ name: 'trandate', sort: search.Sort.DESC }),
                    search.createColumn({ name: 'status' }),
                    search.createColumn({ name: 'amount' }),
                    search.createColumn({ name: 'custbody_ticket_number' })
                ]
            });

            var results = [];
            var searchResults = poSearch.run().getRange({ start: 0, end: 100 });

            for (var i = 0; i < searchResults.length; i++) {
                var r = searchResults[i];
                results.push({
                    id: r.id,
                    tranid: r.getValue('tranid'),
                    vendor_name: r.getText('entity'),
                    vendor_id: r.getValue('entity'),
                    trandate: r.getValue('trandate'),
                    status: r.getText('status'),
                    total: parseFloat(r.getValue('amount')) || 0,
                    ticket_number: r.getValue('custbody_ticket_number') || null
                });
            }

            return { success: true, purchase_orders: results, count: results.length };

        } catch (e) {
            log.error({ title: 'searchOpenPOs Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // PO VERIFICATION: Get PO Detail with Lines, Receipts, Bills (v5)
    // ============================================================

    function getPODetail(params) {
        try {
            if (!params.po_id) {
                return { success: false, error: 'po_id is required' };
            }

            var poRec = record.load({ type: record.Type.PURCHASE_ORDER, id: params.po_id });

            var header = {
                id: params.po_id,
                tranid: poRec.getValue('tranid'),
                vendor_name: poRec.getText('entity'),
                vendor_id: poRec.getValue('entity'),
                trandate: poRec.getValue('trandate') ? poRec.getValue('trandate').toString() : '',
                status: poRec.getText('status'),
                total: parseFloat(poRec.getValue('total')) || 0,
                memo: poRec.getValue('memo') || '',
                shipping_rate: parseFloat(poRec.getValue('custbody_shipping_rate')) || 0,
                ticket_number: poRec.getValue('custbody_ticket_number') || null
            };

            // PO Lines with received/billed quantities
            var lines = [];
            var lineCount = poRec.getLineCount({ sublistId: 'item' });
            for (var i = 0; i < lineCount; i++) {
                lines.push({
                    line: i,
                    item_id: poRec.getSublistValue({ sublistId: 'item', fieldId: 'item', line: i }),
                    item_name: poRec.getSublistText({ sublistId: 'item', fieldId: 'item', line: i }),
                    quantity: parseFloat(poRec.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: i })) || 0,
                    quantity_received: parseFloat(poRec.getSublistValue({ sublistId: 'item', fieldId: 'quantityreceived', line: i })) || 0,
                    quantity_billed: parseFloat(poRec.getSublistValue({ sublistId: 'item', fieldId: 'quantitybilled', line: i })) || 0,
                    unit: poRec.getSublistText({ sublistId: 'item', fieldId: 'units', line: i }) || '',
                    rate: parseFloat(poRec.getSublistValue({ sublistId: 'item', fieldId: 'rate', line: i })) || 0,
                    amount: parseFloat(poRec.getSublistValue({ sublistId: 'item', fieldId: 'amount', line: i })) || 0
                });
            }

            // Item Receipts linked to this PO
            var itemReceipts = [];
            try {
                var irSearch = search.create({
                    type: search.Type.ITEM_RECEIPT,
                    filters: [
                        ['createdfrom', 'anyof', params.po_id],
                        'AND', ['mainline', 'is', 'F'],
                        'AND', ['item.type', 'noneof', 'Description']
                    ],
                    columns: ['tranid', 'trandate', 'status', 'item', 'quantity']
                });

                var receiptMap = {};
                irSearch.run().each(function(r) {
                    var irId = r.id;
                    if (!receiptMap[irId]) {
                        receiptMap[irId] = {
                            id: irId,
                            tranid: r.getValue('tranid'),
                            trandate: r.getValue('trandate'),
                            status: r.getText('status'),
                            lines: []
                        };
                    }
                    receiptMap[irId].lines.push({
                        item_id: r.getValue('item'),
                        item_name: r.getText('item'),
                        quantity: parseFloat(r.getValue('quantity')) || 0
                    });
                    return true;
                });
                for (var irKey in receiptMap) { itemReceipts.push(receiptMap[irKey]); }
            } catch (irErr) {
                log.debug('No item receipts found', irErr.toString());
            }

            // Vendor Bills linked to this PO
            var vendorBills = [];
            try {
                var billSearch = search.create({
                    type: search.Type.VENDOR_BILL,
                    filters: [
                        ['createdfrom', 'anyof', params.po_id],
                        'AND', ['mainline', 'is', 'F'],
                        'AND', ['item.type', 'noneof', 'Description']
                    ],
                    columns: ['tranid', 'trandate', 'amount', 'status', 'item', 'quantity', 'rate']
                });

                var billMap = {};
                billSearch.run().each(function(r) {
                    var billId = r.id;
                    if (!billMap[billId]) {
                        billMap[billId] = {
                            id: billId,
                            tranid: r.getValue('tranid'),
                            trandate: r.getValue('trandate'),
                            status: r.getText('status'),
                            total: 0,
                            lines: []
                        };
                    }
                    var lineAmt = parseFloat(r.getValue('amount')) || 0;
                    billMap[billId].total += lineAmt;
                    billMap[billId].lines.push({
                        item_id: r.getValue('item'),
                        item_name: r.getText('item'),
                        quantity: parseFloat(r.getValue('quantity')) || 0,
                        rate: parseFloat(r.getValue('rate')) || 0,
                        amount: lineAmt
                    });
                    return true;
                });
                for (var bKey in billMap) { vendorBills.push(billMap[bKey]); }
            } catch (billErr) {
                log.debug('No vendor bills found', billErr.toString());
            }

            return {
                success: true,
                id: header.id,
                tranid: header.tranid,
                vendor_name: header.vendor_name,
                vendor_id: header.vendor_id,
                trandate: header.trandate,
                status: header.status,
                total: header.total,
                memo: header.memo,
                shipping_rate: header.shipping_rate,
                ticket_number: header.ticket_number,
                lines: lines,
                item_receipts: itemReceipts,
                vendor_bills: vendorBills
            };

        } catch (e) {
            log.error({ title: 'getPODetail Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // PO VERIFICATION: Create Vendor Bill from PO (v5)
    // Uses record.transform(PO -> Vendor Bill)
    // ============================================================

    function createVendorBillFromPO(data) {
        try {
            if (!data.po_id) {
                return { success: false, error: 'po_id is required' };
            }

            log.audit({ title: 'Creating Vendor Bill', details: 'PO: ' + data.po_id + ', Invoice: ' + (data.invoice_number || 'N/A') });

            var bill = record.transform({
                fromType: record.Type.PURCHASE_ORDER,
                fromId: data.po_id,
                toType: record.Type.VENDOR_BILL,
                isDynamic: true
            });

            if (data.invoice_number) {
                bill.setValue({ fieldId: 'tranid', value: data.invoice_number });
            }
            if (data.invoice_date) {
                bill.setValue({ fieldId: 'trandate', value: new Date(data.invoice_date) });
            }
            if (data.due_date) {
                bill.setValue({ fieldId: 'duedate', value: new Date(data.due_date) });
            }
            bill.setValue({ fieldId: 'memo', value: data.memo || 'Created via CAO PO Verification' });

            // Attach the source invoice PDF (if provided) to the Invoices folder and set custbody126.
            if (data.attachment && data.attachment.bytes_base64) {
                var invoiceFileId = uploadInvoiceFile(data.attachment, data.invoice_number || '');
                if (invoiceFileId) {
                    try {
                        bill.setValue({ fieldId: BILL_DOC_FIELD, value: invoiceFileId });
                    } catch (fieldErr) {
                        log.error({ title: 'Failed to set ' + BILL_DOC_FIELD, details: fieldErr.toString() });
                    }
                }
            }

            // Adjust line items to match verified quantities/rates
            if (data.lines && data.lines.length > 0) {
                var lineCount = bill.getLineCount({ sublistId: 'item' });
                for (var i = 0; i < lineCount; i++) {
                    bill.selectLine({ sublistId: 'item', line: i });
                    var billItemId = bill.getCurrentSublistValue({ sublistId: 'item', fieldId: 'item' });

                    var verified = null;
                    for (var j = 0; j < data.lines.length; j++) {
                        if (data.lines[j].item_id == billItemId) {
                            verified = data.lines[j];
                            break;
                        }
                    }

                    if (verified) {
                        if (verified.quantity !== undefined) {
                            bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: verified.quantity });
                        }
                        if (verified.rate !== undefined) {
                            bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'rate', value: verified.rate });
                        }
                    }
                    bill.commitLine({ sublistId: 'item' });
                }
            }

            // Add freight line if provided
            if (data.freight && data.freight > 0) {
                var freightItemId = runtime.getCurrentScript().getParameter({ name: 'custscript_freight_item_id' });
                if (freightItemId) {
                    bill.selectNewLine({ sublistId: 'item' });
                    bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'item', value: freightItemId });
                    bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: 1 });
                    bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'rate', value: data.freight });
                    bill.commitLine({ sublistId: 'item' });
                }
            }

            var billId = bill.save({ enableSourcing: true, ignoreMandatoryFields: true });

            var billNumber = search.lookupFields({
                type: record.Type.VENDOR_BILL, id: billId, columns: ['tranid']
            }).tranid;

            // Update PO with ticket numbers
            if (data.ticket_numbers && data.ticket_numbers.length > 0) {
                try {
                    var existingTickets = search.lookupFields({
                        type: record.Type.PURCHASE_ORDER, id: data.po_id, columns: ['custbody_ticket_number']
                    }).custbody_ticket_number || '';

                    var allTickets = existingTickets
                        ? existingTickets + ', ' + data.ticket_numbers.join(', ')
                        : data.ticket_numbers.join(', ');

                    record.submitFields({
                        type: record.Type.PURCHASE_ORDER, id: data.po_id,
                        values: { 'custbody_ticket_number': allTickets }
                    });
                } catch (ticketErr) {
                    log.debug('Ticket number update failed', ticketErr.toString());
                }
            }

            log.audit({ title: 'Vendor Bill Created', details: 'Bill ID: ' + billId + ', Number: ' + billNumber });
            return { success: true, bill_id: billId, bill_number: billNumber };

        } catch (e) {
            log.error({ title: 'createVendorBill Error', details: e.toString() + '\n' + e.stack });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // PO VERIFICATION: Create Item Receipt from PO (v5)
    // Uses record.transform(PO -> Item Receipt)
    // ============================================================

    function createItemReceiptFromPO(data) {
        try {
            if (!data.po_id) {
                return { success: false, error: 'po_id is required' };
            }

            log.audit({ title: 'Creating Item Receipt', details: 'PO: ' + data.po_id + ', Ticket: ' + (data.ticket_number || 'N/A') });

            var receipt = record.transform({
                fromType: record.Type.PURCHASE_ORDER,
                fromId: data.po_id,
                toType: record.Type.ITEM_RECEIPT,
                isDynamic: true
            });

            if (data.receipt_date) {
                receipt.setValue({ fieldId: 'trandate', value: new Date(data.receipt_date) });
            }
            receipt.setValue({ fieldId: 'memo', value: data.memo || 'Created via CAO PO Verification' });

            // Adjust line quantities to match document data
            if (data.lines && data.lines.length > 0) {
                var lineCount = receipt.getLineCount({ sublistId: 'item' });
                for (var i = lineCount - 1; i >= 0; i--) {
                    receipt.selectLine({ sublistId: 'item', line: i });
                    var receiptItemId = receipt.getCurrentSublistValue({ sublistId: 'item', fieldId: 'item' });

                    var verified = null;
                    for (var j = 0; j < data.lines.length; j++) {
                        if (data.lines[j].item_id == receiptItemId) {
                            verified = data.lines[j];
                            break;
                        }
                    }

                    if (verified && verified.quantity > 0) {
                        receipt.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: verified.quantity });
                        receipt.setCurrentSublistValue({ sublistId: 'item', fieldId: 'itemreceive', value: true });
                    } else {
                        // Don't receive items not on the document
                        receipt.setCurrentSublistValue({ sublistId: 'item', fieldId: 'itemreceive', value: false });
                    }
                    receipt.commitLine({ sublistId: 'item' });
                }
            }

            var receiptId = receipt.save({ enableSourcing: true, ignoreMandatoryFields: true });

            var receiptNumber = search.lookupFields({
                type: record.Type.ITEM_RECEIPT, id: receiptId, columns: ['tranid']
            }).tranid;

            // Update PO ticket number
            if (data.ticket_number) {
                try {
                    var existingTickets = search.lookupFields({
                        type: record.Type.PURCHASE_ORDER, id: data.po_id, columns: ['custbody_ticket_number']
                    }).custbody_ticket_number || '';

                    var allTickets = existingTickets
                        ? existingTickets + ', ' + data.ticket_number
                        : data.ticket_number;

                    record.submitFields({
                        type: record.Type.PURCHASE_ORDER, id: data.po_id,
                        values: { 'custbody_ticket_number': allTickets }
                    });
                } catch (ticketErr) {
                    log.debug('Ticket number update failed', ticketErr.toString());
                }
            }

            log.audit({ title: 'Item Receipt Created', details: 'Receipt ID: ' + receiptId + ', Number: ' + receiptNumber });
            return { success: true, receipt_id: receiptId, receipt_number: receiptNumber };

        } catch (e) {
            log.error({ title: 'createItemReceipt Error', details: e.toString() + '\n' + e.stack });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // PO VERIFICATION: Flag Discrepancy on PO (v5)
    // Appends discrepancy notes to PO memo field
    // ============================================================

    function flagPODiscrepancy(data) {
        try {
            if (!data.po_id) {
                return { success: false, error: 'po_id is required' };
            }

            var notes = [];
            if (data.discrepancies && data.discrepancies.length > 0) {
                for (var i = 0; i < data.discrepancies.length; i++) {
                    var d = data.discrepancies[i];
                    notes.push(d.item_name + ': ' + d.field + ' - PO: ' + d.po_value + ', Doc: ' + d.doc_value);
                }
            }

            var dateStr = new Date().toLocaleDateString('en-US');
            var discrepancyNote = '--- DISCREPANCY FLAGGED ' + dateStr + ' ---\n'
                + 'Document: ' + (data.document_number || 'N/A') + '\n'
                + 'Vendor: ' + (data.vendor_name || 'N/A') + '\n'
                + (data.flagged_by ? 'Flagged by: ' + data.flagged_by + '\n' : '')
                + notes.join('\n')
                + (data.notes ? '\nNotes: ' + data.notes : '');

            var existing = search.lookupFields({
                type: record.Type.PURCHASE_ORDER,
                id: data.po_id,
                columns: ['memo']
            }).memo || '';

            var updatedMemo = existing
                ? existing + '\n\n' + discrepancyNote
                : discrepancyNote;

            record.submitFields({
                type: record.Type.PURCHASE_ORDER,
                id: data.po_id,
                values: { 'memo': updatedMemo }
            });

            log.audit({ title: 'PO Discrepancy Flagged', details: 'PO: ' + data.po_id + ', Issues: ' + notes.length });
            return { success: true, discrepancy_count: notes.length };

        } catch (e) {
            log.error({ title: 'flagPODiscrepancy Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // PO VERIFICATION: Create Consolidated Bill from Multiple POs (v5)
    // Transforms first PO into bill, then adds lines from remaining POs
    // ============================================================

    function createConsolidatedBill(data) {
        try {
            if (!data.po_ids || data.po_ids.length === 0) {
                return { success: false, error: 'po_ids array is required' };
            }

            log.audit({ title: 'Creating Consolidated Bill', details: 'POs: ' + data.po_ids.length + ', Invoice: ' + (data.invoice_number || 'N/A') });

            // Transform from first PO to create the bill
            var bill = record.transform({
                fromType: record.Type.PURCHASE_ORDER,
                fromId: data.po_ids[0],
                toType: record.Type.VENDOR_BILL,
                isDynamic: true
            });

            if (data.invoice_number) bill.setValue({ fieldId: 'tranid', value: data.invoice_number });
            if (data.invoice_date) bill.setValue({ fieldId: 'trandate', value: new Date(data.invoice_date) });
            if (data.due_date) bill.setValue({ fieldId: 'duedate', value: new Date(data.due_date) });
            bill.setValue({ fieldId: 'memo', value: data.memo || 'Consolidated bill via CAO' });

            // Get first PO info for description
            var firstPO = record.load({ type: record.Type.PURCHASE_ORDER, id: data.po_ids[0] });
            var firstPONum = firstPO.getValue('tranid');
            var firstPOTicket = firstPO.getValue('custbody_ticket_number') || '';
            var firstPODate = firstPO.getValue('trandate') ? firstPO.getValue('trandate').toString().split(' ')[0] : '';

            // Set description on existing lines from first PO
            var lineCount = bill.getLineCount({ sublistId: 'item' });
            for (var i = 0; i < lineCount; i++) {
                bill.selectLine({ sublistId: 'item', line: i });
                bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'description', value: 'PO ' + firstPONum + ' | Tkt ' + firstPOTicket + ' | ' + firstPODate });
                bill.commitLine({ sublistId: 'item' });
            }

            // For remaining POs, load each and add their lines
            for (var p = 1; p < data.po_ids.length; p++) {
                try {
                    var po = record.load({ type: record.Type.PURCHASE_ORDER, id: data.po_ids[p] });
                    var poNum = po.getValue('tranid');
                    var poTicket = po.getValue('custbody_ticket_number') || '';
                    var poDate = po.getValue('trandate') ? po.getValue('trandate').toString().split(' ')[0] : '';
                    var poLineCount = po.getLineCount({ sublistId: 'item' });
                    var lineDesc = 'PO ' + poNum + ' | Tkt ' + poTicket + ' | ' + poDate;

                    for (var j = 0; j < poLineCount; j++) {
                        var itemId = po.getSublistValue({ sublistId: 'item', fieldId: 'item', line: j });
                        var qty = parseFloat(po.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: j })) || 0;
                        var rate = parseFloat(po.getSublistValue({ sublistId: 'item', fieldId: 'rate', line: j })) || 0;
                        var qtyReceived = parseFloat(po.getSublistValue({ sublistId: 'item', fieldId: 'quantityreceived', line: j })) || 0;
                        var qtyBilled = parseFloat(po.getSublistValue({ sublistId: 'item', fieldId: 'quantitybilled', line: j })) || 0;
                        var billableQty = qtyReceived - qtyBilled;
                        if (billableQty <= 0) billableQty = qty - qtyBilled;
                        if (billableQty <= 0) continue;

                        bill.selectNewLine({ sublistId: 'item' });
                        bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'item', value: itemId });
                        bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: billableQty });
                        bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'rate', value: rate });
                        bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'description', value: lineDesc });
                        // Link back to the source PO
                        try {
                            bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'orderdoc', value: data.po_ids[p] });
                            bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'orderline', value: j + 1 });
                        } catch (linkErr) {
                            log.debug('Could not link line to PO', linkErr.toString());
                        }
                        bill.commitLine({ sublistId: 'item' });
                    }
                } catch (poErr) {
                    log.error({ title: 'Error adding PO lines', details: 'PO ID: ' + data.po_ids[p] + ' - ' + poErr.toString() });
                }
            }

            var billId = bill.save({ enableSourcing: true, ignoreMandatoryFields: true });
            var billNumber = search.lookupFields({ type: record.Type.VENDOR_BILL, id: billId, columns: ['tranid'] }).tranid;

            log.audit({ title: 'Consolidated Bill Created', details: 'Bill ID: ' + billId + ', Number: ' + billNumber + ', POs: ' + data.po_ids.length });
            return { success: true, bill_id: billId, bill_number: billNumber, po_count: data.po_ids.length };

        } catch (e) {
            log.error({ title: 'createConsolidatedBill Error', details: e.toString() + '\n' + e.stack });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // ACH EXPORT: Get bills ready for ACH payment with South State payee info
    // Statuses: VendBill:A (Approved), VendBill:C (Open/Pending Payment)
    // ============================================================

    function getBillsForACH(params) {
        try {
            // Default: Approved + Open bills; optionally filter by status
            var statusFilter = ['VendBill:A'];
            if (params.include_open === 'true') {
                statusFilter.push('VendBill:C');
            }

            var filters = [
                ['mainline', 'is', 'T'],
                'AND',
                ['status', 'anyof', statusFilter],
                'AND',
                ['custentity_southstate_payee_id', 'isnotempty', '']  // join filter added via columns
            ];

            if (params.vendor_id) {
                filters.push('AND');
                filters.push(['entity', 'anyof', params.vendor_id]);
            }
            if (params.date_from) {
                filters.push('AND');
                filters.push(['trandate', 'onorafter', params.date_from]);
            }
            if (params.date_to) {
                filters.push('AND');
                filters.push(['trandate', 'onorbefore', params.date_to]);
            }

            var billSearch = search.create({
                type: search.Type.VENDOR_BILL,
                filters: [
                    ['mainline', 'is', 'T'],
                    'AND',
                    ['status', 'anyof', statusFilter]
                ],
                columns: [
                    search.createColumn({ name: 'tranid' }),
                    search.createColumn({ name: 'entity' }),
                    search.createColumn({ name: 'trandate', sort: search.Sort.DESC }),
                    search.createColumn({ name: 'duedate' }),
                    search.createColumn({ name: 'status' }),
                    search.createColumn({ name: 'amount' }),
                    search.createColumn({ name: 'memo' }),
                    // South State payee fields from vendor record
                    search.createColumn({ name: 'custentity_southstate_payee_id', join: 'vendor' }),
                    search.createColumn({ name: 'custentity_payee_account_number', join: 'vendor' }),
                    search.createColumn({ name: 'custentity_payee_type', join: 'vendor' }),
                    search.createColumn({ name: 'custentity_enabled_pay_types', join: 'vendor' })
                ]
            });

            // Apply optional filters
            if (params.vendor_id) {
                billSearch.filters.push(search.createFilter({ name: 'entity', operator: search.Operator.ANYOF, values: [params.vendor_id] }));
            }
            if (params.date_from) {
                billSearch.filters.push(search.createFilter({ name: 'trandate', operator: search.Operator.ONORAFTER, values: [params.date_from] }));
            }
            if (params.date_to) {
                billSearch.filters.push(search.createFilter({ name: 'trandate', operator: search.Operator.ONORBEFORE, values: [params.date_to] }));
            }

            var results = [];
            var searchResults = billSearch.run().getRange({ start: 0, end: 1000 });

            for (var i = 0; i < searchResults.length; i++) {
                var r = searchResults[i];
                var payeeId = r.getValue({ name: 'custentity_southstate_payee_id', join: 'vendor' });

                results.push({
                    bill_id: r.id,
                    bill_number: r.getValue('tranid'),
                    vendor_name: r.getText('entity'),
                    vendor_id: r.getValue('entity'),
                    trandate: r.getValue('trandate'),
                    due_date: r.getValue('duedate'),
                    status: r.getText('status'),
                    amount: parseFloat(r.getValue('amount')) || 0,
                    memo: r.getValue('memo') || '',
                    // South State fields
                    payee_id: payeeId || '',
                    payee_account_number: r.getValue({ name: 'custentity_payee_account_number', join: 'vendor' }) || '',
                    payee_type: r.getText({ name: 'custentity_payee_type', join: 'vendor' }) || '',
                    enabled_pay_types: r.getText({ name: 'custentity_enabled_pay_types', join: 'vendor' }) || '',
                    has_payee: !!payeeId
                });
            }

            // Separate bills with and without payee mapping
            var mapped = results.filter(function(b) { return b.has_payee; });
            var unmapped = results.filter(function(b) { return !b.has_payee; });

            return {
                success: true,
                bills: mapped,
                unmapped_vendors: unmapped,
                total_count: results.length,
                mapped_count: mapped.length,
                unmapped_count: unmapped.length,
                total_amount: mapped.reduce(function(sum, b) { return sum + b.amount; }, 0)
            };

        } catch (e) {
            log.error({ title: 'getBillsForACH Error', details: e.toString() + '\n' + e.stack });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // REST HANDLERS
    // ============================================================

    function doGet(requestParams) {
        const startTime = Date.now();

        try {
            const action = requestParams.action;

            if (!action) {
                return {
                    success: false,
                    error: 'Missing required parameter: action',
                    availableActions: Object.keys(SEARCH_CONFIG).concat(['search_open_pos', 'get_po_detail', 'get_bills_for_ach', 'search_chart_of_accounts', 'search_vendors'])
                };
            }

            if (action === 'list') {
                return {
                    success: true,
                    availableActions: Object.keys(SEARCH_CONFIG).concat(['search_open_pos', 'get_po_detail', 'get_bills_for_ach', 'search_chart_of_accounts', 'search_vendors']),
                    config: SEARCH_CONFIG
                };
            }

            // PO Verification GET actions (v5)
            if (action === 'search_open_pos') {
                var poResult = searchOpenPOs(requestParams);
                poResult.executionTimeMs = Date.now() - startTime;
                return poResult;
            }

            if (action === 'get_po_detail') {
                var detailResult = getPODetail(requestParams);
                detailResult.executionTimeMs = Date.now() - startTime;
                return detailResult;
            }

            // ACH Export (v6)
            if (action === 'get_bills_for_ach') {
                var achResult = getBillsForACH(requestParams);
                achResult.executionTimeMs = Date.now() - startTime;
                return achResult;
            }

            // Chart of Accounts search (v7)
            if (action === 'search_chart_of_accounts') {
                var coaResult = searchChartOfAccounts(requestParams);
                coaResult.executionTimeMs = Date.now() - startTime;
                return coaResult;
            }

            // Vendor search (v7)
            if (action === 'search_vendors') {
                var vendorResult = searchVendors(requestParams);
                vendorResult.executionTimeMs = Date.now() - startTime;
                return vendorResult;
            }

            // Custom segment value lookup (cseg1, cseg5, etc.) — used
            // by the bank-rec Create modal to populate Trucks & Loaders
            // and Finance Accounts dropdowns at line entry time.
            if (action === 'search_custom_segment') {
                var segResult = searchCustomSegmentValues(requestParams);
                segResult.executionTimeMs = Date.now() - startTime;
                return segResult;
            }

            // Bank reconciliation write-back support (v8)
            if (action === 'get_bank_cc_live') {
                var liveResult = getBankCcLive(requestParams);
                liveResult.executionTimeMs = Date.now() - startTime;
                return liveResult;
            }

            if (action === 'get_open_bills') {
                var openBillsResult = getOpenBills(requestParams);
                openBillsResult.executionTimeMs = Date.now() - startTime;
                return openBillsResult;
            }

            // Inline-edit support: read an existing NS txn's expense
            // lines so the Edit modal can pre-fill before update.
            if (action === 'get_transaction_lines') {
                var glResult = getTransactionLines(requestParams);
                glResult.executionTimeMs = Date.now() - startTime;
                return glResult;
            }

            if (!SEARCH_CONFIG[action]) {
                return {
                    success: false,
                    error: 'Unknown action: ' + action,
                    availableActions: Object.keys(SEARCH_CONFIG).concat(['search_open_pos', 'get_po_detail', 'get_bills_for_ach', 'search_chart_of_accounts', 'search_vendors'])
                };
            }

            const result = executeSearch(action, requestParams.since);
            result.executionTimeMs = Date.now() - startTime;

            log.audit('Search Completed', {
                action: action,
                count: result.count,
                timeMs: result.executionTimeMs,
                incremental: result.incremental
            });

            return result;

        } catch (e) {
            log.error('RESTlet Error', {
                error: e.message,
                stack: e.stack
            });

            return {
                success: false,
                error: e.message,
                executionTimeMs: Date.now() - startTime
            };
        }
    }

    // All landed cost body fields used for total calculation
    var LC_FIELDS = [
        'landedcostamount5', 'landedcostamount7', 'landedcostamount10',
        'landedcostamount11', 'landedcostamount13', 'landedcostamount18',
        'landedcostamount19', 'landedcostamount20', 'landedcostamount21',
        'landedcostamount22'
    ];

    function updateLandedCost(data) {
        var receiptId = data.receipt_id;
        var landedCostField = data.landed_cost_field;
        var amount = data.amount;

        if (!receiptId || amount === undefined) {
            return {
                success: false,
                error: 'receipt_id and amount are required'
            };
        }

        // If no field specified, try to determine from truck mapping
        if (!landedCostField) {
            try {
                var truckText = search.lookupFields({
                    type: search.Type.TRANSACTION,
                    id: parseInt(receiptId),
                    columns: ['custbody1']
                });
                var truckName = (truckText.custbody1 && truckText.custbody1[0]) ? truckText.custbody1[0].text : '';
                landedCostField = mapTruckToField(truckName);
                log.debug('Auto-mapped truck to field', { truck: truckName, field: landedCostField });
            } catch (e) {
                log.error('Truck lookup failed', e.message);
            }
        }

        if (!landedCostField) {
            return {
                success: false,
                error: 'landed_cost_field is required (could not auto-detect from truck)'
            };
        }

        log.audit('Updating Landed Cost', {
            receiptId: receiptId,
            field: landedCostField,
            amount: amount
        });

        // Landed cost fields are BODY-LEVEL fields, not sublist fields
        // Set the field value and recalculate total, same as the UserEventScript
        var receipt = record.load({
            type: record.Type.ITEM_RECEIPT,
            id: receiptId,
            isDynamic: false
        });

        // Set custbody_shipping_rate so the UserEventScript (beforeSubmit)
        // uses this amount when it maps truck → landed cost field
        receipt.setValue({ fieldId: 'custbody_shipping_rate', value: amount });

        // Set the specific landed cost field directly
        receipt.setValue({ fieldId: landedCostField, value: amount });

        // Recalculate total landed cost (sum of all LC fields)
        var totalLandedCost = 0;
        for (var i = 0; i < LC_FIELDS.length; i++) {
            totalLandedCost += parseFloat(receipt.getValue({ fieldId: LC_FIELDS[i] }) || 0);
        }

        // Set the total into the custom body field
        receipt.setValue({ fieldId: 'custbody_total_landed_cost', value: totalLandedCost });

        var savedId = receipt.save({ enableSourcing: true, ignoreMandatoryFields: true });

        log.audit('Landed Cost Updated', {
            receiptId: receiptId,
            field: landedCostField,
            amount: amount,
            totalLandedCost: totalLandedCost,
            savedId: savedId
        });

        return {
            success: true,
            receipt_id: String(savedId),
            field: landedCostField,
            amount: amount,
            total_landed_cost: totalLandedCost
        };
    }

    // ============================================================
    // PO VERIFICATION: Update PO Line (rate/quantity)
    // Used when approving invoice values that differ from PO
    // ============================================================
    function updatePOLine(data) {
        var poId = data.po_id;
        var lineIndex = data.line_index !== undefined ? data.line_index : 0;
        var newRate = data.rate;
        var newQuantity = data.quantity;

        if (!poId) {
            return { success: false, error: 'po_id is required' };
        }
        if (newRate === undefined && newQuantity === undefined) {
            return { success: false, error: 'At least one of rate or quantity is required' };
        }

        log.audit('Updating PO Line', {
            poId: poId,
            lineIndex: lineIndex,
            newRate: newRate,
            newQuantity: newQuantity
        });

        var poRec = record.load({
            type: record.Type.PURCHASE_ORDER,
            id: poId,
            isDynamic: false
        });

        var oldRate = parseFloat(poRec.getSublistValue({ sublistId: 'item', fieldId: 'rate', line: lineIndex })) || 0;
        var oldQty = parseFloat(poRec.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: lineIndex })) || 0;

        if (newRate !== undefined) {
            poRec.setSublistValue({ sublistId: 'item', fieldId: 'rate', line: lineIndex, value: newRate });
        }
        if (newQuantity !== undefined) {
            poRec.setSublistValue({ sublistId: 'item', fieldId: 'quantity', line: lineIndex, value: newQuantity });
        }

        // Recalculate amount
        var finalRate = newRate !== undefined ? newRate : oldRate;
        var finalQty = newQuantity !== undefined ? newQuantity : oldQty;
        poRec.setSublistValue({ sublistId: 'item', fieldId: 'amount', line: lineIndex, value: finalRate * finalQty });

        var savedId = poRec.save({ enableSourcing: true, ignoreMandatoryFields: true });

        log.audit('PO Line Updated', {
            poId: savedId,
            lineIndex: lineIndex,
            oldRate: oldRate,
            newRate: finalRate,
            oldQty: oldQty,
            newQty: finalQty
        });

        return {
            success: true,
            po_id: String(savedId),
            line_index: lineIndex,
            old_rate: oldRate,
            new_rate: finalRate,
            old_quantity: oldQty,
            new_quantity: finalQty,
            new_amount: finalRate * finalQty
        };
    }

    // ============================================================
    // PO VERIFICATION: Update Item Receipt line quantity
    // Used when approving invoice qty that differs from PO —
    // after updating PO qty, the receipt must also match
    // ============================================================
    function updateItemReceiptQty(data) {
        var receiptId = data.receipt_id;
        var lineIndex = data.line_index !== undefined ? data.line_index : 0;
        var newQuantity = data.quantity;

        if (!receiptId) {
            return { success: false, error: 'receipt_id is required' };
        }
        if (newQuantity === undefined) {
            return { success: false, error: 'quantity is required' };
        }

        log.audit('Updating Item Receipt Qty', {
            receiptId: receiptId,
            lineIndex: lineIndex,
            newQuantity: newQuantity
        });

        var receipt = record.load({
            type: record.Type.ITEM_RECEIPT,
            id: receiptId,
            isDynamic: false
        });

        var oldQty = parseFloat(receipt.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: lineIndex })) || 0;

        receipt.setSublistValue({ sublistId: 'item', fieldId: 'quantity', line: lineIndex, value: newQuantity });

        var savedId = receipt.save({ enableSourcing: true, ignoreMandatoryFields: true });

        log.audit('Item Receipt Qty Updated', {
            receiptId: savedId,
            lineIndex: lineIndex,
            oldQty: oldQty,
            newQty: newQuantity
        });

        return {
            success: true,
            receipt_id: String(savedId),
            line_index: lineIndex,
            old_quantity: oldQty,
            new_quantity: newQuantity
        };
    }

    // Truck name → landed cost field mapping (matches UserEventScript)
    function mapTruckToField(truckName) {
        var map = {
            'Sub_Flatbed_#1': 'landedcostamount5',
            'Sub Dump Truck #1': 'landedcostamount5',
            'Sub Dump Truck #2': 'landedcostamount5',
            'Sub Contract': 'landedcostamount5',
            'Item Vendor': 'landedcostamount7',
            'FB#8': 'landedcostamount10',
            'SA#9': 'landedcostamount11',
            'SA#7': 'landedcostamount13',
            'TA#12': 'landedcostamount18',
            'TA#13': 'landedcostamount19',
            'FB#14': 'landedcostamount20',
            'Rental (Flatbed1)': 'landedcostamount21',
            'FB#15': 'landedcostamount22'
        };
        return map[truckName] || null;
    }

    // ============================================================
    // SUBCONTRACTOR BILLING: Create Sub Bill + Mark Source Records
    // ADR = weekly consolidated, TQL = per-load
    // ============================================================

    // Account mapping for sub bills:
    // Delivery Stop -> 2017 (6989 -dc, Sub-Contract Delivery Cost)
    // Purchase Order (pickup) -> 2170 (6901-zs -dc, Landed Cost-Sub Contract)
    var SUB_BILL_ACCOUNTS = {
        delivery: 2017,   // 6989 -dc Sub-Contract Delivery Cost
        pickup: 2170      // 6901-zs -dc Landed Cost-Sub Contract
    };

    function createSubBill(data) {
        try {
            if (!data.vendor_id) {
                return { success: false, error: 'vendor_id is required (ADR Contracting or TQL)' };
            }
            if (!data.transaction_ids || data.transaction_ids.length === 0) {
                return { success: false, error: 'transaction_ids array is required' };
            }

            log.audit({ title: 'Creating Sub Bill', details: 'Vendor: ' + data.vendor_id + ', Transactions: ' + data.transaction_ids.length });

            // Check for already-billed transactions before creating the bill
            var alreadyBilled = [];
            for (var c = 0; c < data.transaction_ids.length; c++) {
                var checkId = data.transaction_ids[c].id;
                if (!checkId) continue;
                try {
                    var existing = search.lookupFields({
                        type: search.Type.TRANSACTION,
                        id: parseInt(checkId),
                        columns: ['custbody_cls_bill']
                    });
                    if (existing.custbody_cls_bill && existing.custbody_cls_bill !== '') {
                        alreadyBilled.push({ id: checkId, bill: existing.custbody_cls_bill });
                    }
                } catch (checkErr) {
                    // skip check errors
                }
            }
            if (alreadyBilled.length > 0) {
                return {
                    success: false,
                    error: alreadyBilled.length + ' transaction(s) already billed: ' + alreadyBilled.map(function(b) { return b.id + ' (' + b.bill + ')'; }).join(', ')
                };
            }

            var bill = record.create({
                type: record.Type.VENDOR_BILL,
                isDynamic: true
            });

            bill.setValue({ fieldId: 'entity', value: parseInt(data.vendor_id) });
            if (data.bill_date) {
                bill.setValue({ fieldId: 'trandate', value: new Date(data.bill_date) });
            }
            bill.setValue({ fieldId: 'memo', value: data.memo || 'Sub trucking bill via CAO' });

            // Set bill number/reference if provided
            if (data.bill_number) {
                bill.setValue({ fieldId: 'tranid', value: data.bill_number });
            }

            // Add expense lines (not item lines) with correct accounts
            if (data.lines && data.lines.length > 0) {
                for (var i = 0; i < data.lines.length; i++) {
                    var line = data.lines[i];
                    // Determine account: delivery stops vs purchase orders (pickups)
                    var accountId = SUB_BILL_ACCOUNTS.delivery; // default
                    if (line.type_id === 'PurchOrd') {
                        accountId = SUB_BILL_ACCOUNTS.pickup;
                    }
                    // Allow explicit account override
                    if (line.account_id) {
                        accountId = parseInt(line.account_id);
                    }

                    bill.selectNewLine({ sublistId: 'expense' });
                    bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'account', value: accountId });
                    bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'amount', value: parseFloat(line.rate) || 0 });
                    if (line.description) {
                        bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'memo', value: line.description });
                    }
                    bill.commitLine({ sublistId: 'expense' });
                }
            }

            var billId = bill.save({ enableSourcing: true, ignoreMandatoryFields: true });
            var billNumber = search.lookupFields({ type: record.Type.VENDOR_BILL, id: billId, columns: ['tranid'] }).tranid;

            log.audit({ title: 'Sub Bill Created', details: 'Bill ID: ' + billId + ', Number: ' + billNumber });

            // Now mark each source transaction: custbody_cls_bill = billNumber, custbody82 = Yes
            var markedCount = 0;
            var markErrors = [];
            log.audit({ title: 'Marking Transactions', details: 'Bill: ' + billNumber + ', Count: ' + data.transaction_ids.length + ', IDs: ' + JSON.stringify(data.transaction_ids.slice(0, 5)) });

            for (var t = 0; t < data.transaction_ids.length; t++) {
                try {
                    var txnId = data.transaction_ids[t].id;
                    var txnType = data.transaction_ids[t].type_id;

                    if (!txnId || txnId === 'null' || txnId === 'undefined') {
                        markErrors.push({ id: txnId, type: txnType, error: 'Missing transaction ID' });
                        continue;
                    }

                    // Determine record type from type_id
                    var nsType = null;
                    if (txnType === 'ItemShip') {
                        nsType = record.Type.ITEM_FULFILLMENT;
                    } else if (txnType === 'PurchOrd') {
                        nsType = record.Type.PURCHASE_ORDER;
                    } else if (txnType === 'ItemRcpt') {
                        nsType = record.Type.ITEM_RECEIPT;
                    }

                    if (nsType) {
                        // Set bill number and mark as billed
                        record.submitFields({
                            type: nsType,
                            id: parseInt(txnId),
                            values: {
                                'custbody_cls_bill': String(billNumber || billId),
                                'custbody82': 1
                            },
                            options: { enableSourcing: false, ignoreMandatoryFields: true }
                        });
                        log.debug({ title: 'Marked Transaction', details: 'ID: ' + txnId + ' Type: ' + txnType + ' Bill: ' + billNumber });
                        markedCount++;
                    } else {
                        markErrors.push({ id: txnId, type: txnType, error: 'Unknown type_id: ' + txnType });
                    }
                } catch (markErr) {
                    markErrors.push({ id: txnId, type: txnType, error: markErr.message });
                    log.error({ title: 'Mark Sub Bill Error', details: 'Txn: ' + txnId + ' Type: ' + txnType + ' - ' + markErr.toString() });
                }
            }

            log.audit({ title: 'Marking Complete', details: 'Marked: ' + markedCount + ', Errors: ' + markErrors.length });

            return {
                success: true,
                bill_id: billId,
                bill_number: billNumber,
                transactions_marked: markedCount,
                mark_errors: markErrors
            };

        } catch (e) {
            log.error({ title: 'createSubBill Error', details: e.toString() + '\n' + e.stack });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // BANK RECONCILIATION: Mark transactions as matched/reconciled
    // Updates custom fields on transactions for reconciliation tracking
    // ============================================================

    // Map NetSuite type text/ID to record.Type constant for submitFields
    // submitFields requires specific record type, not generic 'transaction'
    function resolveRecordType(typeText) {
        var typeMap = {
            'Deposit': record.Type.DEPOSIT,
            'Check': record.Type.CHECK,
            'Bill Payment': record.Type.VENDOR_PAYMENT,
            'Bill Pymt': record.Type.VENDOR_PAYMENT,
            'VendPymt': record.Type.VENDOR_PAYMENT,
            'Vendor Bill': record.Type.VENDOR_BILL,
            'VendBill': record.Type.VENDOR_BILL,
            'Journal': record.Type.JOURNAL_ENTRY,
            'Journal Entry': record.Type.JOURNAL_ENTRY,
            'Transfer': 'transfer',
            'TrnfrOrd': 'transferorder',
            'Credit Card': record.Type.CREDIT_CARD_CHARGE,
            'CardChrg': record.Type.CREDIT_CARD_CHARGE,
            'Credit Card Refund': record.Type.CREDIT_CARD_REFUND,
            'CardRfnd': record.Type.CREDIT_CARD_REFUND,
            'Sales Tax Payment': record.Type.SALES_TAX_PAYMENT,
            'TaxPymt': record.Type.SALES_TAX_PAYMENT,
            'Paycheck': record.Type.PAYCHECK,
            'Paycheck Journal': record.Type.PAYCHECK_JOURNAL,
            'Payroll Liability Check': record.Type.PAYROLL_LIABILITY_CHECK,
            'Customer Payment': record.Type.CUSTOMER_PAYMENT,
            'CustPymt': record.Type.CUSTOMER_PAYMENT,
            'Invoice': record.Type.INVOICE,
            'CustInvc': record.Type.INVOICE,
            'Expense Report': record.Type.EXPENSE_REPORT,
            'ExpRept': record.Type.EXPENSE_REPORT,
            'Refund': record.Type.CUSTOMER_REFUND,
            'CustRfnd': record.Type.CUSTOMER_REFUND,
            'Vendor Credit': record.Type.VENDOR_CREDIT,
            'VendCred': record.Type.VENDOR_CREDIT,
            'Credit Memo': record.Type.CREDIT_MEMO,
            'CustCred': record.Type.CREDIT_MEMO
        };
        return typeMap[typeText] || null;
    }

    function markReconciled(data) {
        try {
            if (!data.transaction_ids || data.transaction_ids.length === 0) {
                return { success: false, error: 'transaction_ids array is required' };
            }

            var batchName = data.batch_name || 'CAO-' + new Date().toISOString().split('T')[0];
            var reconcileDate = data.reconcile_date || new Date().toLocaleDateString('en-US');
            var groupName = data.group_name || '';
            var markType = data.mark_type || 'matched';

            log.audit({
                title: 'Mark Reconciled',
                details: 'Type: ' + markType + ', Batch: ' + batchName + ', Count: ' + data.transaction_ids.length
            });

            var updated = 0;
            var errors = [];

            for (var i = 0; i < data.transaction_ids.length; i++) {
                var txnId = data.transaction_ids[i];
                if (!txnId) continue;

                try {
                    // Build field values based on mark type
                    var values = {};

                    if (markType === 'matched') {
                        values['custbody_matched'] = true;
                        values['custbody_matched_date'] = reconcileDate;
                    } else if (markType === 'reconciled') {
                        values['custbody_reconciled_c'] = true;
                        values['custbody_reconcile_date'] = reconcileDate;
                        values['custbody_reconcile_batch'] = batchName;
                        if (groupName) values['custbody_reconcile_group'] = groupName;
                        values['custbody_matched'] = true;
                        if (!data.skip_matched_date) {
                            values['custbody_matched_date'] = reconcileDate;
                        }
                    } else if (markType === 'unmatch') {
                        values['custbody_matched'] = false;
                        values['custbody_matched_date'] = '';
                    } else if (markType === 'unreconcile') {
                        values['custbody_reconciled_c'] = false;
                        values['custbody_reconcile_date'] = '';
                        values['custbody_reconcile_batch'] = '';
                        values['custbody_reconcile_group'] = '';
                    }

                    // Look up the transaction type so we can use the correct record type
                    // submitFields needs specific type, not generic 'transaction'
                    var txnLookup = search.lookupFields({
                        type: search.Type.TRANSACTION,
                        id: parseInt(txnId),
                        columns: ['type']
                    });
                    var txnTypeText = txnLookup.type ? (txnLookup.type[0] ? txnLookup.type[0].text : txnLookup.type) : '';
                    var txnTypeValue = txnLookup.type ? (txnLookup.type[0] ? txnLookup.type[0].value : '') : '';

                    var nsRecordType = resolveRecordType(txnTypeText) || resolveRecordType(txnTypeValue);

                    if (!nsRecordType) {
                        errors.push({
                            id: txnId,
                            error: 'Unsupported transaction type: ' + txnTypeText + ' (' + txnTypeValue + '). Add to resolveRecordType map.'
                        });
                        log.error({ title: 'Unknown Record Type', details: 'ID: ' + txnId + ', Type: ' + txnTypeText + ' / ' + txnTypeValue });
                        continue;
                    }

                    record.submitFields({
                        type: nsRecordType,
                        id: parseInt(txnId),
                        values: values,
                        options: { enableSourcing: false, ignoreMandatoryFields: true }
                    });
                    updated++;

                } catch (err) {
                    errors.push({ id: txnId, error: err.message });
                    log.error({ title: 'Mark Reconciled Error', details: 'ID: ' + txnId + ' - ' + err.message });
                }
            }

            log.audit({
                title: 'Mark Reconciled Complete',
                details: 'Updated: ' + updated + ', Errors: ' + errors.length
            });

            return {
                success: true,
                updated: updated,
                errors: errors,
                batch_name: batchName,
                mark_type: markType
            };

        } catch (e) {
            log.error({ title: 'markReconciled Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // STANDALONE BILL: Create Vendor Bill without PO (non-PO expenses)
    // Uses record.create (not transform) with expense lines coded to GL accounts
    // ============================================================

    function createStandaloneBill(data) {
        try {
            if (!data.vendor_id) {
                return { success: false, error: 'vendor_id is required' };
            }

            log.audit({ title: 'Creating Standalone Bill', details: 'Vendor: ' + data.vendor_id + ', Invoice: ' + (data.invoice_number || 'N/A') });

            var bill = record.create({
                type: record.Type.VENDOR_BILL,
                isDynamic: true
            });

            bill.setValue({ fieldId: 'entity', value: parseInt(data.vendor_id) });

            if (data.invoice_number) {
                bill.setValue({ fieldId: 'tranid', value: data.invoice_number });
            }
            if (data.invoice_date) {
                bill.setValue({ fieldId: 'trandate', value: new Date(data.invoice_date) });
            }
            if (data.due_date) {
                bill.setValue({ fieldId: 'duedate', value: new Date(data.due_date) });
            }
            bill.setValue({ fieldId: 'memo', value: data.memo || 'Created via CAO — Non-PO Bill' });

            // Attach the source invoice PDF (if provided) to the Invoices folder and set custbody126.
            if (data.attachment && data.attachment.bytes_base64) {
                var invoiceFileId = uploadInvoiceFile(data.attachment, data.invoice_number || '');
                if (invoiceFileId) {
                    try {
                        bill.setValue({ fieldId: BILL_DOC_FIELD, value: invoiceFileId });
                    } catch (fieldErr) {
                        log.error({ title: 'Failed to set ' + BILL_DOC_FIELD + ' on standalone bill', details: fieldErr.toString() });
                    }
                }
            }

            // Add expense lines with GL account coding
            if (data.expense_lines && data.expense_lines.length > 0) {
                for (var i = 0; i < data.expense_lines.length; i++) {
                    var line = data.expense_lines[i];
                    if (!line.account_id || !line.amount) continue;

                    bill.selectNewLine({ sublistId: 'expense' });
                    bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'account', value: parseInt(line.account_id) });
                    bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'amount', value: parseFloat(line.amount) });
                    if (line.memo) {
                        bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'memo', value: line.memo });
                    }
                    bill.commitLine({ sublistId: 'expense' });
                }
            }

            // Add item lines if provided (for inventory items without PO)
            if (data.item_lines && data.item_lines.length > 0) {
                for (var j = 0; j < data.item_lines.length; j++) {
                    var itemLine = data.item_lines[j];
                    if (!itemLine.item_id) continue;

                    bill.selectNewLine({ sublistId: 'item' });
                    bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'item', value: parseInt(itemLine.item_id) });
                    if (itemLine.quantity) {
                        bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: parseFloat(itemLine.quantity) });
                    }
                    if (itemLine.rate) {
                        bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'rate', value: parseFloat(itemLine.rate) });
                    }
                    if (itemLine.memo) {
                        bill.setCurrentSublistValue({ sublistId: 'item', fieldId: 'description', value: itemLine.memo });
                    }
                    bill.commitLine({ sublistId: 'item' });
                }
            }

            var billId = bill.save({ enableSourcing: true, ignoreMandatoryFields: true });
            var billNumber = search.lookupFields({ type: record.Type.VENDOR_BILL, id: billId, columns: ['tranid'] }).tranid;

            log.audit({ title: 'Standalone Bill Created', details: 'Bill ID: ' + billId + ', Number: ' + billNumber });
            return { success: true, bill_id: billId, bill_number: billNumber };

        } catch (e) {
            log.error({ title: 'createStandaloneBill Error', details: e.toString() + '\n' + e.stack });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // SEARCH: Chart of Accounts for GL coding
    // ============================================================

    function searchChartOfAccounts(params) {
        try {
            var filters = [['isinactive', 'is', 'F']];

            if (params.account_type) {
                filters.push('AND');
                filters.push(['type', 'is', params.account_type]);
            }
            if (params.search_text) {
                filters.push('AND');
                filters.push(['name', 'contains', params.search_text]);
            }

            var coaSearch = search.create({
                type: search.Type.ACCOUNT,
                filters: filters,
                columns: [
                    search.createColumn({ name: 'internalid' }),
                    search.createColumn({ name: 'number', sort: search.Sort.ASC }),
                    search.createColumn({ name: 'name' }),
                    search.createColumn({ name: 'type' }),
                    search.createColumn({ name: 'description' })
                ]
            });

            var results = [];
            coaSearch.run().each(function(r) {
                results.push({
                    id: r.getValue('internalid'),
                    number: r.getValue('number'),
                    name: r.getValue('name'),
                    display_name: r.getText('name') || r.getValue('name'),
                    type: r.getText('type'),
                    type_id: r.getValue('type'),
                    description: r.getValue('description') || ''
                });
                return results.length < 500;
            });

            return { success: true, accounts: results, count: results.length };
        } catch (e) {
            log.error({ title: 'searchChartOfAccounts Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // SEARCH: Vendors for bill creation
    // ============================================================

    function searchVendors(params) {
        try {
            var filters = [['isinactive', 'is', 'F']];

            if (params.search_text) {
                // NS rejects `companyname` as a filter field for VENDOR
                // searches (works as a column but not a filter). Stick
                // to entityid — the NS Vendor ID, which usually IS the
                // company name in CLS's setup. Vendors whose entityid
                // is a pure code are caught via the local cache + UI
                // free-form fallback.
                filters.push('AND');
                filters.push(['entityid', 'contains', params.search_text]);
            }

            var vendorSearch = search.create({
                type: search.Type.VENDOR,
                filters: filters,
                columns: [
                    search.createColumn({ name: 'internalid' }),
                    search.createColumn({ name: 'entityid', sort: search.Sort.ASC }),
                    search.createColumn({ name: 'companyname' }),
                    search.createColumn({ name: 'email' })
                ]
            });

            var results = [];
            vendorSearch.run().each(function(r) {
                results.push({
                    id: r.getValue('internalid'),
                    name: r.getValue('entityid'),
                    company_name: r.getValue('companyname') || '',
                    email: r.getValue('email') || ''
                });
                return results.length < 200;
            });

            return { success: true, vendors: results, count: results.length };
        } catch (e) {
            log.error({ title: 'searchVendors Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // Custom segment value lookup. Used by the bank-rec Create modal so
    // the user can tag expense lines with segments like Trucks & Loaders
    // (customrecord_cseg1) or Finance Accounts (customrecord_cseg5)
    // when posting Check / CC Charge / Deposit records.
    //
    // params: { record_type: 'customrecord_cseg1' | 'customrecord_cseg5' | ... }
    function searchCustomSegmentValues(params) {
        try {
            var rt = params.record_type;
            if (!rt) return { success: false, error: 'record_type required' };
            var seg = search.create({
                type: rt,
                filters: [['isinactive', 'is', 'F']],
                columns: [
                    search.createColumn({ name: 'internalid' }),
                    search.createColumn({ name: 'name', sort: search.Sort.ASC })
                ]
            });
            var results = [];
            seg.run().each(function(r) {
                results.push({
                    id: r.getValue('internalid'),
                    name: r.getValue('name')
                });
                return results.length < 1000;
            });
            return { success: true, values: results, count: results.length };
        } catch (e) {
            log.error({ title: 'searchCustomSegmentValues Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // Get an existing NS transaction's expense lines so the Edit modal
    // can pre-fill before letting the user change account / segments /
    // amount. Supports the record types we create via this RESTlet:
    // Check, Credit Card Charge, Deposit, Vendor Bill.
    // Vendor Payment lines are bill applications, not editable here.
    // ============================================================
    function getTransactionLines(params) {
        try {
            if (!params.ns_id || !params.ns_type) {
                return { success: false, error: 'ns_id and ns_type required' };
            }
            var typeMap = {
                check: record.Type.CHECK,
                credit_card_charge: record.Type.CREDIT_CARD_CHARGE,
                deposit: record.Type.DEPOSIT,
                vendor_bill: record.Type.VENDOR_BILL,
            };
            var nsType = typeMap[params.ns_type];
            if (!nsType) return { success: false, error: 'Unsupported ns_type: ' + params.ns_type };

            var rec = record.load({ type: nsType, id: parseInt(params.ns_id, 10) });
            var sublist = (params.ns_type === 'deposit') ? 'other' : 'expense';
            var n = rec.getLineCount({ sublistId: sublist });
            var lines = [];
            for (var i = 0; i < n; i++) {
                lines.push({
                    line_index: i,
                    account_id: rec.getSublistValue({ sublistId: sublist, fieldId: 'account', line: i }),
                    account_name: rec.getSublistText({ sublistId: sublist, fieldId: 'account', line: i }),
                    amount: parseFloat(rec.getSublistValue({ sublistId: sublist, fieldId: 'amount', line: i })) || 0,
                    memo: rec.getSublistValue({ sublistId: sublist, fieldId: 'memo', line: i }) || '',
                    cseg1_id: rec.getSublistValue({ sublistId: sublist, fieldId: 'cseg1', line: i }) || '',
                    cseg1_name: rec.getSublistText({ sublistId: sublist, fieldId: 'cseg1', line: i }) || '',
                    cseg5_id: rec.getSublistValue({ sublistId: sublist, fieldId: 'cseg5', line: i }) || '',
                    cseg5_name: rec.getSublistText({ sublistId: sublist, fieldId: 'cseg5', line: i }) || '',
                });
            }
            return {
                success: true,
                ns_id: String(params.ns_id),
                ns_type: params.ns_type,
                trandate: rec.getValue('trandate') ? rec.getValue('trandate').toString() : '',
                bank_account_id: rec.getValue('account'),
                memo_header: rec.getValue('memo') || '',
                lines: lines,
            };
        } catch (e) {
            log.error({ title: 'getTransactionLines Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // Update one expense-line on an existing NS transaction.
    // Per-field updates: only fields present in `line_updates` are
    // applied, so the modal can send just {account_id, cseg1_id, cseg5_id}
    // and leave amount/memo alone.
    function updateTransactionLine(data) {
        try {
            if (!data.ns_id || !data.ns_type) {
                return { success: false, error: 'ns_id and ns_type required' };
            }
            if (data.line_index === undefined || data.line_index === null) {
                return { success: false, error: 'line_index required' };
            }
            var typeMap = {
                check: record.Type.CHECK,
                credit_card_charge: record.Type.CREDIT_CARD_CHARGE,
                deposit: record.Type.DEPOSIT,
                vendor_bill: record.Type.VENDOR_BILL,
            };
            var nsType = typeMap[data.ns_type];
            if (!nsType) return { success: false, error: 'Unsupported ns_type: ' + data.ns_type };
            var sublist = (data.ns_type === 'deposit') ? 'other' : 'expense';

            var rec = record.load({ type: nsType, id: parseInt(data.ns_id, 10), isDynamic: false });
            var li = parseInt(data.line_index, 10);

            var u = data.line_updates || {};
            if (u.account_id !== undefined && u.account_id !== null && u.account_id !== '') {
                rec.setSublistValue({ sublistId: sublist, fieldId: 'account', line: li, value: parseInt(u.account_id, 10) });
            }
            if (u.amount !== undefined && u.amount !== null && u.amount !== '') {
                rec.setSublistValue({ sublistId: sublist, fieldId: 'amount', line: li, value: Number(u.amount) });
            }
            if (u.memo !== undefined && u.memo !== null) {
                rec.setSublistValue({ sublistId: sublist, fieldId: 'memo', line: li, value: String(u.memo) });
            }
            // Segments — null/empty clears, an id sets. Stored as
            // sublist fields cseg1 / cseg5 just like at create time.
            if (Object.prototype.hasOwnProperty.call(u, 'cseg1_id')) {
                rec.setSublistValue({ sublistId: sublist, fieldId: 'cseg1', line: li, value: u.cseg1_id ? parseInt(u.cseg1_id, 10) : '' });
            }
            if (Object.prototype.hasOwnProperty.call(u, 'cseg5_id')) {
                rec.setSublistValue({ sublistId: sublist, fieldId: 'cseg5', line: li, value: u.cseg5_id ? parseInt(u.cseg5_id, 10) : '' });
            }

            var savedId = rec.save({ enableSourcing: true, ignoreMandatoryFields: true });
            log.audit('update_transaction_line ok', {
                ns_id: savedId, ns_type: data.ns_type, line_index: li, updates: Object.keys(u)
            });
            return { success: true, ns_id: String(savedId), ns_type: data.ns_type, line_index: li };
        } catch (e) {
            log.error({ title: 'updateTransactionLine Error', details: e.toString() + '\n' + (e.stack || '') });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // Bank Reconciliation Write-back (v8)
    //
    // After a bank statement diff, create the missing NS record so it
    // pulls into the next customsearch_bank_creditcard_reconcile run.
    //   - createCheck           : bank-only debits (ACH drafts, fees)
    //   - createVendorBillPayment: bank-only payments of existing Bills
    //                              (uses record.transform VENDOR_BILL→VENDOR_PAYMENT
    //                               per the autobillpay.js pattern, extended for
    //                               multi-bill application)
    //   - createDeposit          : bank-only credits (interest, misc income)
    //   - getOpenBills           : open bills for a vendor (BillPayment picker)
    // ============================================================

    function parseIsoDate(iso) {
        if (!iso) return new Date();
        if (iso instanceof Date) return iso;
        var parts = String(iso).split('-');
        if (parts.length === 3) {
            return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        }
        return new Date(iso);
    }

    function buildReconMemo(memo, payeeName, bankTxnRef) {
        var bits = [];
        if (memo) bits.push(memo);
        if (payeeName) bits.push(payeeName);
        if (bankTxnRef) bits.push('[bank-ref:' + bankTxnRef + ']');
        return bits.join(' \u2014 ');
    }

    function createCheck(body) {
        try {
            if (!body.bank_account_id) return { success: false, error: 'bank_account_id required' };
            if (!body.check_date) return { success: false, error: 'check_date required' };
            var lines = body.expense_lines || [];
            if (!lines.length) return { success: false, error: 'expense_lines required' };

            var check = record.create({ type: record.Type.CHECK, isDynamic: true });
            check.setValue({ fieldId: 'account', value: body.bank_account_id });
            check.setValue({ fieldId: 'trandate', value: parseIsoDate(body.check_date) });
            if (body.payee_id) check.setValue({ fieldId: 'entity', value: body.payee_id });
            if (body.check_number) check.setValue({ fieldId: 'tranid', value: String(body.check_number) });
            check.setValue({
                fieldId: 'memo',
                value: buildReconMemo(body.memo, body.payee_name, body.bank_txn_ref)
            });

            for (var i = 0; i < lines.length; i++) {
                var l = lines[i];
                check.selectNewLine({ sublistId: 'expense' });
                check.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'account', value: l.account_id });
                check.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'amount', value: Number(l.amount) });
                if (l.memo) check.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'memo', value: l.memo });
                if (l.class_id) check.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'class', value: l.class_id });
                if (l.department_id) check.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'department', value: l.department_id });
                if (l.location_id) check.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'location', value: l.location_id });
                if (l.cseg1_id) check.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'cseg1', value: l.cseg1_id });
                if (l.cseg5_id) check.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'cseg5', value: l.cseg5_id });
                check.commitLine({ sublistId: 'expense' });
            }

            var checkId = check.save({ enableSourcing: true, ignoreMandatoryFields: true });
            var tranid = search.lookupFields({ type: record.Type.CHECK, id: checkId, columns: ['tranid'] }).tranid;

            log.audit('create_check ok', { check_id: checkId, tranid: tranid });
            return { success: true, check_id: String(checkId), tranid: tranid };
        } catch (e) {
            log.error({ title: 'createCheck Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    function createCreditCardCharge(body) {
        try {
            if (!body.cc_account_id) return { success: false, error: 'cc_account_id required' };
            if (!body.trandate)      return { success: false, error: 'trandate required' };
            var lines = body.expense_lines || [];
            if (!lines.length)       return { success: false, error: 'expense_lines required' };

            var charge = record.create({ type: record.Type.CREDIT_CARD_CHARGE, isDynamic: true });
            // `account` on a CC Charge record is the credit card account
            // itself — NS requires accttype=CreditCard here, which is
            // why Check records fail on CC accounts.
            charge.setValue({ fieldId: 'account', value: body.cc_account_id });
            charge.setValue({ fieldId: 'trandate', value: parseIsoDate(body.trandate) });
            if (body.payee_id) charge.setValue({ fieldId: 'entity', value: body.payee_id });
            if (body.tranid)   charge.setValue({ fieldId: 'tranid', value: String(body.tranid) });
            charge.setValue({
                fieldId: 'memo',
                value: buildReconMemo(body.memo, body.payee_name, body.bank_txn_ref)
            });

            for (var i = 0; i < lines.length; i++) {
                var l = lines[i];
                charge.selectNewLine({ sublistId: 'expense' });
                charge.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'account', value: l.account_id });
                charge.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'amount', value: Number(l.amount) });
                if (l.memo) charge.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'memo', value: l.memo });
                if (l.class_id) charge.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'class', value: l.class_id });
                if (l.department_id) charge.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'department', value: l.department_id });
                if (l.location_id) charge.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'location', value: l.location_id });
                if (l.cseg1_id) charge.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'cseg1', value: l.cseg1_id });
                if (l.cseg5_id) charge.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'cseg5', value: l.cseg5_id });
                charge.commitLine({ sublistId: 'expense' });
            }

            var chargeId = charge.save({ enableSourcing: true, ignoreMandatoryFields: true });
            var tranid = search.lookupFields({ type: record.Type.CREDIT_CARD_CHARGE, id: chargeId, columns: ['tranid'] }).tranid;

            log.audit('create_credit_card_charge ok', { charge_id: chargeId, tranid: tranid });
            return { success: true, charge_id: String(chargeId), tranid: tranid };
        } catch (e) {
            log.error({ title: 'createCreditCardCharge Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    function createVendorBillPayment(body) {
        try {
            if (!body.vendor_id) return { success: false, error: 'vendor_id required' };
            if (!body.bank_account_id) return { success: false, error: 'bank_account_id required' };
            if (!body.payment_date) return { success: false, error: 'payment_date required' };
            var apps = body.applications || [];
            if (!apps.length) return { success: false, error: 'applications required' };

            var firstBillId = apps[0].bill_id;
            var payment = record.transform({
                fromType: record.Type.VENDOR_BILL,
                fromId: firstBillId,
                toType: record.Type.VENDOR_PAYMENT,
                isDynamic: true
            });

            payment.setValue({ fieldId: 'account', value: body.bank_account_id });
            payment.setValue({ fieldId: 'trandate', value: parseIsoDate(body.payment_date) });
            payment.setValue({ fieldId: 'tranid', value: body.check_number ? String(body.check_number) : '' });
            if (body.memo || body.bank_txn_ref) {
                payment.setValue({ fieldId: 'memo', value: buildReconMemo(body.memo, null, body.bank_txn_ref) });
            }

            var billToAmount = {};
            for (var a = 0; a < apps.length; a++) {
                billToAmount[String(apps[a].bill_id)] = Number(apps[a].amount_applied);
            }

            var lineCount = payment.getLineCount({ sublistId: 'apply' });
            var appliedCount = 0;
            var totalApplied = 0;
            for (var i = 0; i < lineCount; i++) {
                payment.selectLine({ sublistId: 'apply', line: i });
                var doc = String(payment.getCurrentSublistValue({ sublistId: 'apply', fieldId: 'doc' }));
                if (Object.prototype.hasOwnProperty.call(billToAmount, doc)) {
                    var amt = billToAmount[doc];
                    payment.setCurrentSublistValue({ sublistId: 'apply', fieldId: 'apply', value: true });
                    payment.setCurrentSublistValue({ sublistId: 'apply', fieldId: 'amount', value: amt });
                    payment.commitLine({ sublistId: 'apply' });
                    appliedCount++;
                    totalApplied += amt;
                    delete billToAmount[doc];
                }
            }

            var missing = [];
            for (var k in billToAmount) { if (Object.prototype.hasOwnProperty.call(billToAmount, k)) missing.push(k); }
            if (missing.length > 0) {
                return {
                    success: false,
                    error: 'Bills not applicable to payment: ' + missing.join(',') +
                        ' (wrong vendor, already paid, or voided)'
                };
            }

            var paymentId = payment.save({ enableSourcing: true, ignoreMandatoryFields: true });
            var tranid = search.lookupFields({ type: record.Type.VENDOR_PAYMENT, id: paymentId, columns: ['tranid'] }).tranid;

            log.audit('create_bill_payment ok', {
                payment_id: paymentId, tranid: tranid,
                bills: appliedCount, total: totalApplied
            });
            return {
                success: true,
                payment_id: String(paymentId),
                tranid: tranid,
                total_amount: totalApplied,
                bills_applied: appliedCount
            };
        } catch (e) {
            log.error({ title: 'createVendorBillPayment Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    function createTransfer(body) {
        try {
            if (!body.from_account_id) return { success: false, error: 'from_account_id required' };
            if (!body.to_account_id)   return { success: false, error: 'to_account_id required' };
            if (!body.amount)          return { success: false, error: 'amount required (always positive)' };
            if (!body.trandate)        return { success: false, error: 'trandate required' };
            if (body.from_account_id === body.to_account_id) {
                return { success: false, error: 'from_account_id and to_account_id must differ' };
            }

            var xfer = record.create({ type: record.Type.TRANSFER, isDynamic: true });
            xfer.setValue({ fieldId: 'account',   value: body.from_account_id });
            xfer.setValue({ fieldId: 'toaccount', value: body.to_account_id });
            xfer.setValue({ fieldId: 'amount',    value: Math.abs(Number(body.amount)) });
            xfer.setValue({ fieldId: 'trandate',  value: parseIsoDate(body.trandate) });
            if (body.memo || body.bank_txn_ref) {
                xfer.setValue({ fieldId: 'memo', value: buildReconMemo(body.memo, null, body.bank_txn_ref) });
            }

            var transferId = xfer.save({ enableSourcing: true, ignoreMandatoryFields: true });
            var tranid = search.lookupFields({ type: record.Type.TRANSFER, id: transferId, columns: ['tranid'] }).tranid;

            log.audit('create_transfer ok', { transfer_id: transferId, tranid: tranid });
            return { success: true, transfer_id: String(transferId), tranid: tranid };
        } catch (e) {
            log.error({ title: 'createTransfer Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    function createDeposit(body) {
        try {
            if (!body.bank_account_id) return { success: false, error: 'bank_account_id required' };
            if (!body.deposit_date) return { success: false, error: 'deposit_date required' };
            var lines = body.other_lines || [];
            if (!lines.length) return { success: false, error: 'other_lines required' };

            var deposit = record.create({ type: record.Type.DEPOSIT, isDynamic: true });
            deposit.setValue({ fieldId: 'account', value: body.bank_account_id });
            deposit.setValue({ fieldId: 'trandate', value: parseIsoDate(body.deposit_date) });
            if (body.memo || body.bank_txn_ref) {
                deposit.setValue({ fieldId: 'memo', value: buildReconMemo(body.memo, null, body.bank_txn_ref) });
            }

            for (var i = 0; i < lines.length; i++) {
                var l = lines[i];
                deposit.selectNewLine({ sublistId: 'other' });
                deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'account', value: l.account_id });
                deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'amount', value: Number(l.amount) });
                if (l.entity_id) deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'entity', value: l.entity_id });
                if (l.memo) deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'memo', value: l.memo });
                if (l.class_id) deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'class', value: l.class_id });
                if (l.department_id) deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'department', value: l.department_id });
                if (l.location_id) deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'location', value: l.location_id });
                if (l.cseg1_id) deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'cseg1', value: l.cseg1_id });
                if (l.cseg5_id) deposit.setCurrentSublistValue({ sublistId: 'other', fieldId: 'cseg5', value: l.cseg5_id });
                deposit.commitLine({ sublistId: 'other' });
            }

            var depositId = deposit.save({ enableSourcing: true, ignoreMandatoryFields: true });
            var tranid = search.lookupFields({ type: record.Type.DEPOSIT, id: depositId, columns: ['tranid'] }).tranid;

            log.audit('create_deposit ok', { deposit_id: depositId, tranid: tranid });
            return { success: true, deposit_id: String(depositId), tranid: tranid };
        } catch (e) {
            log.error({ title: 'createDeposit Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // getBankCcLive — direct saved-search pull for reconciliation.
    //
    // Bypasses the bank_cc_transactions mirror entirely. Runs
    // customsearch_bank_creditcard_reconcile with an on-the-fly
    // trandate range (and optional account filter) and returns
    // results to the caller in one shot. This is the reliable path
    // for the matcher — no sync lag, no composite-key collisions,
    // no stale rows.
    // ============================================================
    function getBankCcLive(params) {
        try {
            // Reuse executeSearch — it already runs the saved search
            // reliably (826-row syncs prove it). No fresh search.create,
            // no filter mutation. The Next.js match route narrows the
            // date window client-side; the saved search's built-in
            // trandate >= 1/1/2026 limits it to the current year.
            var raw = executeSearch('bank_cc_transactions', null);
            if (!raw || !raw.success) {
                return { success: false, error: (raw && raw.error) || 'executeSearch failed' };
            }

            var dateFrom = params.date_from || null;
            var dateTo = params.date_to || null;

            var transactions = [];
            for (var i = 0; i < raw.data.length; i++) {
                var r = raw.data[i];
                var trandate = r.trandate || '';

                // Client-side date filter. NS trandate is "M/D/YYYY";
                // dateFrom/dateTo arrive as ISO "YYYY-MM-DD" — compare
                // via Date objects to sidestep format mismatch.
                if (dateFrom || dateTo) {
                    var rowDate = parseLooseDate(trandate);
                    if (rowDate) {
                        if (dateFrom) {
                            var fromD = parseLooseDate(dateFrom);
                            if (fromD && rowDate < fromD) continue;
                        }
                        if (dateTo) {
                            var toD = parseLooseDate(dateTo);
                            if (toD && rowDate > toD) continue;
                        }
                    }
                }

                transactions.push({
                    netsuite_internal_id: String(r.internal_id || ''),
                    transaction_type: r.type || '',
                    trandate: trandate,
                    account: r.account || '',
                    account_internal_id: String(r.account_internal_id || ''),
                    account_type: r.account_type || '',
                    amount: parseFloat(r.amount) || 0,
                    document_number: r.document_number || '',
                    cleared: r.cleared || '',
                    created_by: r.created_by || '',
                    reconciled: r.reconciled,
                    matched: r.matched
                });
            }

            return { success: true, transactions: transactions, count: transactions.length };
        } catch (e) {
            log.error({ title: 'getBankCcLive Error', details: e.toString() + '\n' + (e.stack || '') });
            return { success: false, error: e.message };
        }
    }

    /** Parse "M/D/YYYY" (NS getValue) or "YYYY-MM-DD" (ISO) into a Date. */
    function parseLooseDate(s) {
        if (!s) return null;
        if (s instanceof Date) return s;
        var str = String(s);
        // ISO YYYY-MM-DD
        var iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (iso) {
            return new Date(parseInt(iso[1], 10), parseInt(iso[2], 10) - 1, parseInt(iso[3], 10));
        }
        // US M/D/YYYY
        var us = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (us) {
            return new Date(parseInt(us[3], 10), parseInt(us[1], 10) - 1, parseInt(us[2], 10));
        }
        var d = new Date(str);
        return isNaN(d.getTime()) ? null : d;
    }

    function getOpenBills(params) {
        try {
            if (!params.vendor_id) return { success: false, error: 'vendor_id required' };

            var billSearch = search.create({
                type: search.Type.VENDOR_BILL,
                filters: [
                    ['type', 'anyof', 'VendBill'],
                    'AND',
                    ['mainline', 'is', 'T'],
                    'AND',
                    ['entity', 'anyof', params.vendor_id],
                    'AND',
                    ['status', 'anyof', 'VendBill:A', 'VendBill:B']
                ],
                columns: [
                    'internalid',
                    'tranid',
                    search.createColumn({ name: 'trandate', sort: search.Sort.ASC }),
                    'duedate',
                    'amount',
                    'amountremaining',
                    'memo'
                ]
            });

            var results = [];
            billSearch.run().each(function (r) {
                results.push({
                    bill_id: String(r.getValue('internalid')),
                    bill_number: r.getValue('tranid'),
                    trandate: r.getValue('trandate'),
                    due_date: r.getValue('duedate'),
                    amount: parseFloat(r.getValue('amount')) || 0,
                    balance: parseFloat(r.getValue('amountremaining')) || 0,
                    memo: r.getValue('memo') || ''
                });
                return results.length < 200;
            });

            return { success: true, bills: results, count: results.length };
        } catch (e) {
            log.error({ title: 'getOpenBills Error', details: e.toString() });
            return { success: false, error: e.message };
        }
    }

    // ============================================================
    // TIME ENTRY ACTIONS (workforce → NetSuite Time Bills)
    // Upsert by externalid so retries / re-pushes after edits update
    // the same NS record instead of duplicating.
    // ============================================================

    /** Convert "HH:MM" string or numeric value to decimal hours. */
    function parseHoursToDecimal(input) {
        if (input === null || input === undefined || input === '') return null;
        if (typeof input === 'number') return input;
        var s = String(input).trim();
        if (s.indexOf(':') !== -1) {
            var parts = s.split(':');
            var h = parseInt(parts[0], 10);
            var m = parseInt(parts[1], 10);
            if (isNaN(h) || isNaN(m)) return null;
            return h + (m / 60);
        }
        var n = parseFloat(s);
        return isNaN(n) ? null : n;
    }

    /** Find an existing Time Bill by externalid. Returns NS internal id or null. */
    function findTimeBillByExternalId(externalId) {
        try {
            var results = search.create({
                type: 'timebill',
                filters: [['externalid', 'anyof', externalId]],
                columns: ['internalid']
            }).run().getRange({ start: 0, end: 1 });
            return results.length > 0 ? results[0].id : null;
        } catch (e) {
            // If externalid filter fails (older accounts), fall through to create.
            log.debug({ title: 'findTimeBillByExternalId lookup failed', details: e.toString() });
            return null;
        }
    }

    /** Validate + write a single entry. Returns { success, operation, ns_time_id, external_id } or { success:false, error, external_id }. */
    function upsertTimeEntry(entry) {
        var externalId = entry.external_id;
        try {
            if (!externalId) return { success: false, error: 'external_id is required' };
            if (!entry.employee_id) return { success: false, error: 'employee_id is required', external_id: externalId };
            if (!entry.trandate) return { success: false, error: 'trandate is required', external_id: externalId };
            if (!entry.location_id) return { success: false, error: 'location_id is required', external_id: externalId };
            var hours = parseHoursToDecimal(entry.hours);
            if (hours === null || hours <= 0) {
                return { success: false, error: 'hours must parse to a positive decimal or HH:MM', external_id: externalId };
            }

            var existingId = findTimeBillByExternalId(externalId);
            var timebill;
            var operation;
            if (existingId) {
                timebill = record.load({ type: 'timebill', id: existingId, isDynamic: false });
                operation = 'updated';
            } else {
                timebill = record.create({ type: 'timebill', isDynamic: false });
                timebill.setValue({ fieldId: 'externalid', value: externalId });
                operation = 'created';
            }

            timebill.setValue({ fieldId: 'employee', value: parseInt(entry.employee_id) });
            timebill.setValue({ fieldId: 'trandate', value: new Date(entry.trandate + 'T12:00:00') });
            timebill.setValue({ fieldId: 'hours', value: hours });
            timebill.setValue({ fieldId: 'location', value: parseInt(entry.location_id) });

            if (entry.payroll_item_id) timebill.setValue({ fieldId: 'payrollitem', value: parseInt(entry.payroll_item_id) });
            if (entry.memo)            timebill.setValue({ fieldId: 'memo',        value: String(entry.memo) });
            if (entry.customer_id)     timebill.setValue({ fieldId: 'customer',    value: parseInt(entry.customer_id) });
            if (entry.item_id)         timebill.setValue({ fieldId: 'item',        value: parseInt(entry.item_id) });
            if (entry.department_id)   timebill.setValue({ fieldId: 'department',  value: parseInt(entry.department_id) });
            if (entry.class_id)        timebill.setValue({ fieldId: 'class',       value: parseInt(entry.class_id) });
            if (entry.cseg1_id)        timebill.setValue({ fieldId: 'cseg1',       value: parseInt(entry.cseg1_id) });

            // Hardcode Approved. NS Time Bill approvalstatus list:
            //   1 = Approved, 2 = Pending Approval, 3 = Rejected
            try {
                timebill.setValue({ fieldId: 'approvalstatus', value: 1 });
            } catch (apprErr) {
                log.debug({ title: 'approvalstatus set failed', details: apprErr.toString() });
            }

            var nsId = timebill.save({ enableSourcing: true, ignoreMandatoryFields: true });
            return {
                success: true,
                operation: operation,
                ns_time_id: String(nsId),
                external_id: externalId
            };
        } catch (e) {
            log.error({ title: 'upsertTimeEntry error', details: e.toString() + '\n' + (e.stack || '') });
            return { success: false, error: e.message, external_id: externalId };
        }
    }

    function createTimeEntry(data) {
        var res = upsertTimeEntry(data);
        return res;
    }

    function createTimeEntries(data) {
        var entries = (data && data.entries) || [];
        if (!entries.length) {
            return { success: false, error: 'entries array is required' };
        }
        if (entries.length > 300) {
            return { success: false, error: 'max 300 entries per call' };
        }
        var results = [];
        var ok = 0;
        var fail = 0;
        for (var i = 0; i < entries.length; i++) {
            var r = upsertTimeEntry(entries[i]);
            r.index = i;
            results.push(r);
            if (r.success) ok++; else fail++;
        }
        return {
            success: fail === 0,
            total: entries.length,
            ok_count: ok,
            fail_count: fail,
            results: results
        };
    }

    function doPost(requestBody) {
        var startTime = Date.now();

        try {
            var action = requestBody.action;

            if (!action) {
                return {
                    success: false,
                    error: 'Missing required field: action. Valid POST actions: create_vendor_bill, create_item_receipt, flag_discrepancy'
                };
            }

            var result;

            switch (action) {
                case 'create_vendor_bill':
                    result = createVendorBillFromPO(requestBody);
                    break;
                case 'create_item_receipt':
                    result = createItemReceiptFromPO(requestBody);
                    break;
                case 'flag_discrepancy':
                    result = flagPODiscrepancy(requestBody);
                    break;
                case 'create_consolidated_bill':
                    result = createConsolidatedBill(requestBody);
                    break;
                case 'update_landed_cost':
                    result = updateLandedCost(requestBody);
                    break;
                case 'create_sub_bill':
                    result = createSubBill(requestBody);
                    break;
                case 'mark_reconciled':
                    result = markReconciled(requestBody);
                    break;
                case 'create_standalone_bill':
                    result = createStandaloneBill(requestBody);
                    break;
                case 'update_po_line':
                    result = updatePOLine(requestBody);
                    break;
                case 'update_item_receipt_qty':
                    result = updateItemReceiptQty(requestBody);
                    break;
                case 'create_check':
                    result = createCheck(requestBody);
                    break;
                case 'create_bill_payment':
                    result = createVendorBillPayment(requestBody);
                    break;
                case 'create_deposit':
                    result = createDeposit(requestBody);
                    break;
                case 'create_transfer':
                    result = createTransfer(requestBody);
                    break;
                case 'create_credit_card_charge':
                    result = createCreditCardCharge(requestBody);
                    break;
                case 'update_transaction_line':
                    result = updateTransactionLine(requestBody);
                    break;
                case 'create_time_entry':
                    result = createTimeEntry(requestBody);
                    break;
                case 'create_time_entries':
                    result = createTimeEntries(requestBody);
                    break;
                default:
                    return {
                        success: false,
                        error: 'Unknown POST action: ' + action + '. Valid: create_vendor_bill, create_item_receipt, flag_discrepancy, update_landed_cost, create_sub_bill, mark_reconciled, create_standalone_bill, update_po_line, update_item_receipt_qty, create_check, create_bill_payment, create_deposit, create_transfer, create_credit_card_charge'
                    };
            }

            result.executionTimeMs = Date.now() - startTime;
            return result;

        } catch (e) {
            log.error('RESTlet POST Error', {
                error: e.message,
                stack: e.stack
            });

            return {
                success: false,
                error: e.message,
                executionTimeMs: Date.now() - startTime
            };
        }
    }

    return {
        get: doGet,
        post: doPost
    };
});
