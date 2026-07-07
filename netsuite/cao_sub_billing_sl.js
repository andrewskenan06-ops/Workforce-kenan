/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 *
 * CAO - Subcontractor Billing Suitelet
 * Cummin Landscape Supply
 *
 * Searches for unbilled subcontractor deliveries (ItemShip / PurchOrd with
 * a trucking company set), lets the user select rows, and generates a
 * consolidated Vendor Bill with the correct expense accounts.
 *
 * Accounts:
 *   2017  6989-dc  Sub-Contract Delivery Cost  (ItemShip / delivery)
 *   2170  6901-zs-dc  Landed Cost-Sub Contract  (PurchOrd / pickup)
 */

define([
    'N/ui/serverWidget',
    'N/search',
    'N/record',
    'N/log',
    'N/redirect',
    'N/runtime'
], function (serverWidget, search, record, log, redirect, runtime) {

    // ── constants ──────────────────────────────────────────────────────
    var SUB_BILL_ACCOUNTS = {
        delivery: 2017,   // 6989-dc  Sub-Contract Delivery Cost
        pickup:   2170    // 6901-zs-dc  Landed Cost-Sub Contract
    };

    // Map NetSuite transaction type internal-ids to record.Type constants
    var TYPE_MAP = {
        ItemShip:  record.Type.ITEM_FULFILLMENT,
        PurchOrd:  record.Type.PURCHASE_ORDER,
        ItemRcpt:  record.Type.ITEM_RECEIPT
    };

    // ── helpers ────────────────────────────────────────────────────────

    /**
     * Pad a number to two digits.
     */
    function pad2(n) {
        return n < 10 ? '0' + n : '' + n;
    }

    /**
     * Format a JS Date as MM/DD/YYYY.
     */
    function fmtDate(d) {
        return pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + '/' + d.getFullYear();
    }

    /**
     * Build the bill prefix from the trucking company name.
     * "TQL-" for Total Quality Logistics variants, otherwise "ADR-".
     */
    function billPrefix(companyName) {
        if (!companyName) return 'ADR-';
        var lower = companyName.toLowerCase();
        if (lower.indexOf('tql') !== -1 || lower.indexOf('total quality') !== -1) {
            return 'TQL-';
        }
        return 'ADR-';
    }

    // ── GET handler ────────────────────────────────────────────────────

    function onGet(context) {
        var form = serverWidget.createForm({ title: 'CAO - Subcontractor Billing' });
        form.clientScriptModulePath = ''; // no client script needed

        // ── Top-level fields ───────────────────────────────────────────
        var fldCompanyFilter = form.addField({
            id:    'custpage_company_filter',
            type:  serverWidget.FieldType.SELECT,
            label: 'Trucking Company Filter'
        });
        fldCompanyFilter.addSelectOption({ value: '', text: '- All -' });

        var fldBillDate = form.addField({
            id:    'custpage_bill_date',
            type:  serverWidget.FieldType.DATE,
            label: 'Bill Date'
        });
        fldBillDate.defaultValue = new Date();

        // Summary fields (populated after search)
        var fldSummary = form.addField({
            id:    'custpage_summary',
            type:  serverWidget.FieldType.INLINEHTML,
            label: 'Summary'
        });

        // ── Submit button ──────────────────────────────────────────────
        form.addSubmitButton({ label: 'Generate Bill' });

        // ── Build saved-search ─────────────────────────────────────────
        var filters = [
            ['custbody209', 'isnotempty', ''],
            'AND',
            ['type', 'anyof', ['ItemShip', 'PurchOrd']],
            'AND',
            ['custbody_cls_bill', 'isempty', ''],
            'AND',
            ['custbody125', 'within', 'lastsixtyday'] // NOTE: token may vary; adjust if needed
        ];

        var columns = [
            search.createColumn({ name: 'internalid' }),
            search.createColumn({ name: 'type' }),
            search.createColumn({ name: 'tranid' }),
            search.createColumn({ name: 'custbody1' }),        // truck
            search.createColumn({ name: 'custbody233' }),       // sub truck
            search.createColumn({ name: 'custbody209' }),       // trucking company
            search.createColumn({ name: 'entity' }),
            search.createColumn({ name: 'custbody125', sort: search.Sort.DESC }), // delivery date
            search.createColumn({ name: 'custbody_sub_shipping_rate_approved' }),  // approved rate
            search.createColumn({ name: 'custbody_shipping_rate' }),               // CLS rate
            search.createColumn({ name: 'custbody_cls_bill' }),
            search.createColumn({ name: 'custbody82' }),
            search.createColumn({ name: 'custbody_ticket_sub' })
        ];

        var txnSearch = search.create({
            type: search.Type.TRANSACTION,
            filters: filters,
            columns: columns
        });

        // ── Sublist ────────────────────────────────────────────────────
        var sublist = form.addSublist({
            id:    'custpage_results',
            type:  serverWidget.SublistType.INLINEEDITOR,
            label: 'Unbilled Subcontractor Transactions'
        });

        // Try to add mark/unmark-all buttons (may not be available on all
        // sublist types but safe to attempt).
        try { sublist.addMarkAllButtons(); } catch (ignore) {}

        sublist.addField({ id: 'custpage_mark',      type: serverWidget.FieldType.CHECKBOX, label: 'Mark' });
        sublist.addField({ id: 'custpage_del_date',   type: serverWidget.FieldType.TEXT,     label: 'Delivery Date' });
        sublist.addField({ id: 'custpage_type_text',   type: serverWidget.FieldType.TEXT,     label: 'Type' });
        sublist.addField({ id: 'custpage_doc_num',     type: serverWidget.FieldType.TEXT,     label: 'Doc #' });
        sublist.addField({ id: 'custpage_truck',       type: serverWidget.FieldType.TEXT,     label: 'Truck' });
        sublist.addField({ id: 'custpage_company',     type: serverWidget.FieldType.TEXT,     label: 'Trucking Company' });
        sublist.addField({ id: 'custpage_entity',      type: serverWidget.FieldType.TEXT,     label: 'Vendor/Customer' });
        sublist.addField({ id: 'custpage_ticket',      type: serverWidget.FieldType.TEXT,     label: 'Ticket' });

        var fldApprRate = sublist.addField({ id: 'custpage_appr_rate', type: serverWidget.FieldType.CURRENCY, label: 'Approved Rate' });
        // Approved Rate is editable by default on INLINEEDITOR sublists.

        var fldClsRate = sublist.addField({ id: 'custpage_cls_rate', type: serverWidget.FieldType.CURRENCY, label: 'CLS Rate' });
        fldClsRate.updateDisplayType({ displayType: serverWidget.FieldDisplayType.DISABLED });

        sublist.addField({ id: 'custpage_status',     type: serverWidget.FieldType.TEXT,     label: 'Status' });

        var fldIntId = sublist.addField({ id: 'custpage_internal_id', type: serverWidget.FieldType.TEXT, label: 'Internal ID' });
        fldIntId.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });

        var fldTypeId = sublist.addField({ id: 'custpage_type_id', type: serverWidget.FieldType.TEXT, label: 'Type ID' });
        fldTypeId.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });

        // ── Populate sublist & collect company options ──────────────────
        var companySet = {};  // { text: value }
        var lineIdx = 0;
        var totalApproved = 0;
        var unbilledCount = 0;

        var pagedRun = txnSearch.runPaged({ pageSize: 1000 });
        pagedRun.pageRanges.forEach(function (pageRange) {
            var page = pagedRun.fetch({ index: pageRange.index });
            page.data.forEach(function (result) {
                var companyText  = result.getText({ name: 'custbody209' }) || '';
                var companyValue = result.getValue({ name: 'custbody209' }) || '';
                var typeValue    = result.getValue({ name: 'type' }) || '';
                var typeText     = result.getText({ name: 'type' }) || typeValue;
                var clsBill      = result.getValue({ name: 'custbody_cls_bill' }) || '';
                var approvedRate = parseFloat(result.getValue({ name: 'custbody_sub_shipping_rate_approved' })) || 0;
                var clsRate      = parseFloat(result.getValue({ name: 'custbody_shipping_rate' })) || 0;

                // Track companies for filter dropdown
                if (companyText && !companySet[companyText]) {
                    companySet[companyText] = companyValue;
                }

                // Set sublist values
                sublist.setSublistValue({ id: 'custpage_del_date',    line: lineIdx, value: result.getValue({ name: 'custbody125' }) || '' });
                sublist.setSublistValue({ id: 'custpage_type_text',   line: lineIdx, value: typeText });
                sublist.setSublistValue({ id: 'custpage_doc_num',     line: lineIdx, value: result.getValue({ name: 'tranid' }) || '' });
                sublist.setSublistValue({ id: 'custpage_truck',       line: lineIdx, value: result.getText({ name: 'custbody1' }) || '' });
                sublist.setSublistValue({ id: 'custpage_company',     line: lineIdx, value: companyText });
                sublist.setSublistValue({ id: 'custpage_entity',      line: lineIdx, value: result.getText({ name: 'entity' }) || '' });
                sublist.setSublistValue({ id: 'custpage_ticket',      line: lineIdx, value: result.getValue({ name: 'custbody_ticket_sub' }) || '' });
                sublist.setSublistValue({ id: 'custpage_appr_rate',   line: lineIdx, value: approvedRate.toFixed(2) });
                sublist.setSublistValue({ id: 'custpage_cls_rate',    line: lineIdx, value: clsRate.toFixed(2) });
                sublist.setSublistValue({ id: 'custpage_status',      line: lineIdx, value: clsBill ? 'Billed' : 'Unbilled' });
                sublist.setSublistValue({ id: 'custpage_internal_id', line: lineIdx, value: result.getValue({ name: 'internalid' }) || '' });
                sublist.setSublistValue({ id: 'custpage_type_id',     line: lineIdx, value: typeValue });

                totalApproved += approvedRate;
                unbilledCount++;
                lineIdx++;
            });
        });

        // Populate company filter dropdown
        var sortedCompanies = Object.keys(companySet).sort();
        sortedCompanies.forEach(function (name) {
            fldCompanyFilter.addSelectOption({ value: companySet[name], text: name });
        });

        // Summary HTML
        fldSummary.defaultValue =
            '<div style="margin:10px 0;font-size:14px;">' +
            '<b>Unbilled Transactions:</b> ' + unbilledCount +
            ' &nbsp;&nbsp;|&nbsp;&nbsp; ' +
            '<b>Total Approved Rate:</b> $' + totalApproved.toFixed(2) +
            '</div>';

        context.response.writePage(form);
    }

    // ── POST handler ───────────────────────────────────────────────────

    function onPost(context) {
        var request = context.request;

        try {
            var billDateRaw = request.parameters.custpage_bill_date || '';
            var lineCount   = request.getLineCount({ group: 'custpage_results' });

            // ── Collect selected rows ──────────────────────────────────
            var selectedRows = [];
            for (var i = 0; i < lineCount; i++) {
                var marked = request.getSublistValue({ group: 'custpage_results', name: 'custpage_mark', line: i });
                if (marked === 'T') {
                    selectedRows.push({
                        internalId:   request.getSublistValue({ group: 'custpage_results', name: 'custpage_internal_id', line: i }),
                        typeId:       request.getSublistValue({ group: 'custpage_results', name: 'custpage_type_id', line: i }),
                        docNum:       request.getSublistValue({ group: 'custpage_results', name: 'custpage_doc_num', line: i }),
                        entity:       request.getSublistValue({ group: 'custpage_results', name: 'custpage_entity', line: i }),
                        deliveryDate: request.getSublistValue({ group: 'custpage_results', name: 'custpage_del_date', line: i }),
                        ticket:       request.getSublistValue({ group: 'custpage_results', name: 'custpage_ticket', line: i }),
                        approvedRate: parseFloat(request.getSublistValue({ group: 'custpage_results', name: 'custpage_appr_rate', line: i })) || 0,
                        companyText:  request.getSublistValue({ group: 'custpage_results', name: 'custpage_company', line: i })
                    });
                }
            }

            if (!selectedRows.length) {
                showMessage(context, 'No rows selected. Please go back and mark at least one row.');
                return;
            }

            // ── Determine trucking company vendor ──────────────────────
            // Look up the vendor internal-id from the first selected transaction's
            // custbody209.  We re-lookup because the sublist only carries text.
            var firstRec = search.lookupFields({
                type:    search.Type.TRANSACTION,
                id:      selectedRows[0].internalId,
                columns: ['custbody209']
            });
            var vendorId = (firstRec.custbody209 && firstRec.custbody209[0]) ? firstRec.custbody209[0].value : '';
            if (!vendorId) {
                showMessage(context, 'Could not determine trucking company vendor from the selected rows.');
                return;
            }

            // ── Bill number ────────────────────────────────────────────
            var billDate = billDateRaw ? new Date(billDateRaw) : new Date();
            var prefix   = billPrefix(selectedRows[0].companyText);
            var billNumber = prefix + fmtDate(billDate);

            // ── Create Vendor Bill ─────────────────────────────────────
            var bill = record.create({
                type:      record.Type.VENDOR_BILL,
                isDynamic: true
            });

            bill.setValue({ fieldId: 'entity',  value: vendorId });
            bill.setValue({ fieldId: 'tranid',  value: billNumber });
            bill.setValue({ fieldId: 'trandate', value: billDate });
            bill.setValue({ fieldId: 'memo',    value: 'Subcontractor billing - ' + billNumber });

            // ── Add expense lines ──────────────────────────────────────
            var totalAmount = 0;
            selectedRows.forEach(function (row) {
                bill.selectNewLine({ sublistId: 'expense' });

                // Determine account based on transaction type
                var account = (row.typeId === 'ItemShip')
                    ? SUB_BILL_ACCOUNTS.delivery   // 2017
                    : SUB_BILL_ACCOUNTS.pickup;     // 2170

                bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'account', value: account });
                bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'amount',  value: row.approvedRate });

                var memo = row.docNum + ' | ' + row.entity + ' | ' + (row.deliveryDate || '') + ' | Ticket: ' + (row.ticket || '');
                bill.setCurrentSublistValue({ sublistId: 'expense', fieldId: 'memo', value: memo });

                bill.commitLine({ sublistId: 'expense' });
                totalAmount += row.approvedRate;
            });

            var billId = bill.save({
                enableSourcing:        false,
                ignoreMandatoryFields: true
            });

            log.audit({
                title:   'Subcontractor Bill Created',
                details: 'Bill ID: ' + billId + ', Number: ' + billNumber + ', Amount: ' + totalAmount.toFixed(2)
            });

            // ── Mark source transactions ───────────────────────────────
            var markedCount = 0;
            selectedRows.forEach(function (row) {
                try {
                    var recType = TYPE_MAP[row.typeId];
                    if (!recType) {
                        log.error({ title: 'Unknown type for marking', details: 'typeId=' + row.typeId + ', internalId=' + row.internalId });
                        return; // skip
                    }

                    record.submitFields({
                        type: recType,
                        id:   row.internalId,
                        values: {
                            custbody_cls_bill: billNumber,
                            custbody82:        1   // Yes from custom Yes/No list
                        },
                        options: {
                            enableSourcing:        false,
                            ignoreMandatoryFields: true
                        }
                    });
                    markedCount++;
                } catch (markErr) {
                    log.error({
                        title:   'Error marking transaction ' + row.internalId,
                        details: markErr.message || JSON.stringify(markErr)
                    });
                }
            });

            // ── Confirmation & redirect ────────────────────────────────
            log.audit({
                title:   'Sub Billing Complete',
                details: 'Bill: ' + billNumber + ', Total: $' + totalAmount.toFixed(2) + ', Marked: ' + markedCount + '/' + selectedRows.length
            });

            // Redirect back to the GET page with a success message parameter
            redirect.toSuitelet({
                scriptId:    runtime.getCurrentScript().id,
                deploymentId: runtime.getCurrentScript().deploymentId,
                parameters: {
                    custpage_msg: 'Bill ' + billNumber + ' created successfully. Amount: $' + totalAmount.toFixed(2) + '. Marked ' + markedCount + ' transaction(s).'
                }
            });

        } catch (e) {
            log.error({ title: 'Subcontractor Billing Error', details: e.message || JSON.stringify(e) });
            showMessage(context, 'Error: ' + (e.message || JSON.stringify(e)));
        }
    }

    // ── Utility: render a simple HTML message page ─────────────────────

    function showMessage(context, msg) {
        var form = serverWidget.createForm({ title: 'CAO - Subcontractor Billing' });
        form.addField({
            id:    'custpage_message',
            type:  serverWidget.FieldType.INLINEHTML,
            label: 'Message'
        }).defaultValue = '<div style="padding:20px;font-size:14px;">' + msg + '</div>';
        context.response.writePage(form);
    }

    // ── Entry point ────────────────────────────────────────────────────

    function onRequest(context) {
        if (context.request.method === 'GET') {

            // Show success banner if redirected after bill creation
            if (context.request.parameters.custpage_msg) {
                log.audit({ title: 'Sub Billing Message', details: context.request.parameters.custpage_msg });
            }

            onGet(context);
        } else {
            onPost(context);
        }
    }

    return {
        onRequest: onRequest
    };
});
