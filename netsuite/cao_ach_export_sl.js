/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 *
 * CAO - Accounts Payable / ACH Export (South State)
 * Cummin Landscape Supply
 *
 * Full bill-pay workflow:
 *   1. Shows all unpaid vendor bills with aging (Current / 30 / 60 / 90+)
 *   2. Vendor summary at top showing total owed per vendor
 *   3. User marks bills to pay, selects bank account
 *   4. POST creates Bill Payments in NetSuite + exports South State CSV
 *
 * Vendor custom fields (for South State payee mapping):
 *   custentity_southstate_payee_id    - South State Payee ID
 *   custentity_payee_type             - BUSINESS / INDIVIDUAL
 *   custentity_enabled_pay_types      - ACH Credit / Wires
 *
 * South State "With Payees" CSV: Payee ID, Amount, Addenda
 */

define([
    'N/ui/serverWidget',
    'N/search',
    'N/record',
    'N/log',
    'N/runtime',
    'N/redirect'
], function (serverWidget, search, record, log, runtime, redirect) {

    // ── helpers ────────────────────────────────────────────────────────

    function pad2(n) { return n < 10 ? '0' + n : '' + n; }

    function fmtDate(d) {
        return pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + '/' + d.getFullYear();
    }

    function fmtCurrency(val) {
        var num = parseFloat(val) || 0;
        return '$' + num.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    /**
     * Safe string for setSublistValue — NetSuite throws if value is null/undefined.
     */
    function safe(val) {
        if (val === null || val === undefined || val === '') return ' ';
        return String(val);
    }

    /**
     * Wrapper around setSublistValue that guarantees value is never null/undefined.
     * NetSuite throws SSS_MISSING_REQD_ARGUMENT if value is missing for ANY field type.
     */
    function safeSetSublistValue(sublist, id, line, value) {
        var safeVal = (value === null || value === undefined || value === '') ? ' ' : String(value);
        sublist.setSublistValue({ id: id, line: line, value: safeVal });
    }

    /**
     * Calculate days between two dates.
     */
    function daysBetween(d1, d2) {
        var ms = d2.getTime() - d1.getTime();
        return Math.floor(ms / 86400000);
    }

    /**
     * Parse a NetSuite date string (M/D/YYYY) into a JS Date.
     */
    function parseNSDate(str) {
        if (!str) return null;
        var parts = str.split('/');
        if (parts.length !== 3) return null;
        return new Date(parseInt(parts[2]), parseInt(parts[0]) - 1, parseInt(parts[1]));
    }

    /**
     * Get aging bucket label from days old.
     */
    function agingBucket(daysOld) {
        if (daysOld <= 30) return 'Current';
        if (daysOld <= 60) return '31-60';
        if (daysOld <= 90) return '61-90';
        return '90+';
    }

    // ── GET handler ────────────────────────────────────────────────────

    function onGet(context) {
        var params = context.request.parameters;
        var today = new Date();
        var form = serverWidget.createForm({ title: 'Accounts Payable — ACH Export' });

        // ── Success/error message banner ──────────────────────────────
        var msgHtml = '';
        if (params.custpage_msg) {
            msgHtml = '<div style="background:#d4edda;border:1px solid #c3e6cb;color:#155724;' +
                'padding:12px 16px;border-radius:6px;margin:8px 0 16px;font-size:13px;">' +
                params.custpage_msg + '</div>';
        }
        if (params.custpage_err) {
            msgHtml = '<div style="background:#f8d7da;border:1px solid #f5c6cb;color:#721c24;' +
                'padding:12px 16px;border-radius:6px;margin:8px 0 16px;font-size:13px;">' +
                params.custpage_err + '</div>';
        }

        // ── Bank Account selector ─────────────────────────────────────
        var fldAccount = form.addField({
            id:    'custpage_bank_account',
            type:  serverWidget.FieldType.SELECT,
            label: 'Pay From Account'
        });
        fldAccount.addSelectOption({ value: '', text: '- Select Bank Account -' });
        fldAccount.isMandatory = true;

        // Search for bank accounts
        var acctSearch = search.create({
            type: search.Type.ACCOUNT,
            filters: [['type', 'anyof', 'Bank']],
            columns: [
                search.createColumn({ name: 'name', sort: search.Sort.ASC }),
                search.createColumn({ name: 'balance' })
            ]
        });
        var acctResults = acctSearch.run().getRange({ start: 0, end: 50 });
        var accountBalances = {};
        for (var a = 0; a < acctResults.length; a++) {
            var acctId = acctResults[a].id;
            var acctName = acctResults[a].getValue('name') || '';
            var acctBal = parseFloat(acctResults[a].getValue('balance')) || 0;
            accountBalances[acctId] = acctBal;
            fldAccount.addSelectOption({
                value: acctId,
                text: acctName + '  [Bal: ' + fmtCurrency(acctBal) + ']'
            });
        }

        // ── Payment Date ──────────────────────────────────────────────
        var fldPayDate = form.addField({
            id:    'custpage_pay_date',
            type:  serverWidget.FieldType.DATE,
            label: 'Payment Date'
        });
        fldPayDate.defaultValue = today;

        // ── Action selector ───────────────────────────────────────────
        var fldAction = form.addField({
            id:    'custpage_action',
            type:  serverWidget.FieldType.SELECT,
            label: 'Action'
        });
        fldAction.addSelectOption({ value: 'export_only', text: 'Export CSV Only (no payment created)' });
        fldAction.addSelectOption({ value: 'pay_and_export', text: 'Pay Bills in NetSuite + Export CSV' });

        // ── Vendor filter ─────────────────────────────────────────────
        var fldVendorFilter = form.addField({
            id:    'custpage_vendor_filter',
            type:  serverWidget.FieldType.SELECT,
            label: 'Vendor Filter'
        });
        fldVendorFilter.addSelectOption({ value: '', text: '- All Vendors -' });

        // ── Aging Summary (inline HTML) ───────────────────────────────
        var fldAgingSummary = form.addField({
            id:    'custpage_aging',
            type:  serverWidget.FieldType.INLINEHTML,
            label: ' '
        });

        // ── Submit button ─────────────────────────────────────────────
        form.addSubmitButton({ label: 'Process Selected Bills' });

        // ── Search ALL unpaid vendor bills ─────────────────────────────
        var billSearch = search.create({
            type: search.Type.VENDOR_BILL,
            filters: [
                ['mainline', 'is', 'T'],
                'AND',
                ['status', 'anyof', ['VendBill:A', 'VendBill:B']]  // Approved + Open
            ],
            columns: [
                search.createColumn({ name: 'tranid' }),
                search.createColumn({ name: 'entity' }),
                search.createColumn({ name: 'trandate' }),
                search.createColumn({ name: 'duedate', sort: search.Sort.ASC }),  // oldest due first
                search.createColumn({ name: 'status' }),
                search.createColumn({ name: 'amount' }),
                search.createColumn({ name: 'amountremaining' }),
                search.createColumn({ name: 'memo' }),
                search.createColumn({ name: 'custentity_southstate_payee_id', join: 'vendor' }),
                search.createColumn({ name: 'custentity_payee_type', join: 'vendor' }),
                search.createColumn({ name: 'custentity_enabled_pay_types', join: 'vendor' })
            ]
        });

        // ── Build sublist ─────────────────────────────────────────────
        var sublist = form.addSublist({
            id:    'custpage_bills',
            type:  serverWidget.SublistType.LIST,
            label: 'Unpaid Vendor Bills (oldest due date first)'
        });

        sublist.addMarkAllButtons();

        sublist.addField({ id: 'custpage_mark',        type: serverWidget.FieldType.CHECKBOX, label: 'Pay' });
        sublist.addField({ id: 'custpage_vendor_name',  type: serverWidget.FieldType.TEXT,     label: 'Vendor' });
        sublist.addField({ id: 'custpage_bill_num',     type: serverWidget.FieldType.TEXT,     label: 'Bill #' });
        sublist.addField({ id: 'custpage_payee_id',     type: serverWidget.FieldType.TEXT,     label: 'SS Payee ID' });
        sublist.addField({ id: 'custpage_bill_date',    type: serverWidget.FieldType.TEXT,     label: 'Bill Date' });
        sublist.addField({ id: 'custpage_due_date_col', type: serverWidget.FieldType.TEXT,     label: 'Due Date' });
        sublist.addField({ id: 'custpage_aging',        type: serverWidget.FieldType.TEXT,     label: 'Aging' });
        sublist.addField({ id: 'custpage_days_old',     type: serverWidget.FieldType.INTEGER,  label: 'Days' });
        sublist.addField({ id: 'custpage_status_text',  type: serverWidget.FieldType.TEXT,     label: 'Status' });
        sublist.addField({ id: 'custpage_amt_remaining',type: serverWidget.FieldType.CURRENCY, label: 'Amount Due' });
        sublist.addField({ id: 'custpage_amt_original', type: serverWidget.FieldType.CURRENCY, label: 'Original Amt' });
        sublist.addField({ id: 'custpage_memo_col',     type: serverWidget.FieldType.TEXT,     label: 'Memo' });

        // Hidden fields for POST
        var hiddenFields = ['custpage_bill_id', 'custpage_vendor_id', 'custpage_payee_h', 'custpage_amt_h', 'custpage_bill_num_h', 'custpage_payee_type_h'];
        hiddenFields.forEach(function (fid) {
            var fld = sublist.addField({ id: fid, type: serverWidget.FieldType.TEXT, label: fid });
            fld.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });
        });

        // ── Populate sublist & build aging data ───────────────────────
        var vendorSet = {};       // { vendorName: vendorId }
        var vendorTotals = {};    // { vendorName: { current, d30, d60, d90, total, count, payeeId } }
        var agingTotals = { current: 0, d30: 0, d60: 0, d90: 0 };
        var lineIdx = 0;
        var totalBills = 0;
        var totalOwed = 0;
        var mappedCount = 0;
        var unmappedCount = 0;

        var pagedRun = billSearch.runPaged({ pageSize: 1000 });
        pagedRun.pageRanges.forEach(function (pageRange) {
            var page = pagedRun.fetch({ index: pageRange.index });
            page.data.forEach(function (result) {
                var vendorText    = safe(result.getText('entity'));
                var vendorValue   = safe(result.getValue('entity'));
                var payeeId       = safe(result.getValue({ name: 'custentity_southstate_payee_id', join: 'vendor' }));
                var amountRemaining = parseFloat(result.getValue('amountremaining')) || 0;
                var amountOriginal  = parseFloat(result.getValue('amount')) || 0;
                var billNum       = safe(result.getValue('tranid'));
                var memo          = safe(result.getValue('memo'));
                var trandate      = safe(result.getValue('trandate'));
                var duedate       = safe(result.getValue('duedate'));
                var statusText    = safe(result.getText('status'));

                // Skip zero-balance bills
                if (amountRemaining <= 0) return;

                // Calculate aging from due date (or bill date if no due date)
                var ageFromDate = parseNSDate(duedate) || parseNSDate(trandate) || today;
                var daysOld = daysBetween(ageFromDate, today);
                if (daysOld < 0) daysOld = 0;
                var bucket = agingBucket(daysOld);

                // Track vendor filter
                if (vendorText && !vendorSet[vendorText]) {
                    vendorSet[vendorText] = vendorValue;
                }

                // Track vendor totals
                if (!vendorTotals[vendorText]) {
                    vendorTotals[vendorText] = { current: 0, d30: 0, d60: 0, d90: 0, total: 0, count: 0, payeeId: payeeId };
                }
                vendorTotals[vendorText].total += amountRemaining;
                vendorTotals[vendorText].count++;
                if (bucket === 'Current') { vendorTotals[vendorText].current += amountRemaining; agingTotals.current += amountRemaining; }
                else if (bucket === '31-60') { vendorTotals[vendorText].d30 += amountRemaining; agingTotals.d30 += amountRemaining; }
                else if (bucket === '61-90') { vendorTotals[vendorText].d60 += amountRemaining; agingTotals.d60 += amountRemaining; }
                else { vendorTotals[vendorText].d90 += amountRemaining; agingTotals.d90 += amountRemaining; }

                totalBills++;
                totalOwed += amountRemaining;
                if (payeeId) { mappedCount++; } else { unmappedCount++; }

                // Populate sublist row via safeSetSublistValue to avoid SSS_MISSING_REQD_ARGUMENT
                safeSetSublistValue(sublist, 'custpage_mark',         lineIdx, payeeId ? 'T' : 'F');
                safeSetSublistValue(sublist, 'custpage_vendor_name',  lineIdx, vendorText);
                safeSetSublistValue(sublist, 'custpage_bill_num',     lineIdx, billNum);
                safeSetSublistValue(sublist, 'custpage_payee_id',     lineIdx, payeeId || '-- MISSING --');
                safeSetSublistValue(sublist, 'custpage_bill_date',    lineIdx, trandate);
                safeSetSublistValue(sublist, 'custpage_due_date_col', lineIdx, duedate || 'N/A');
                safeSetSublistValue(sublist, 'custpage_aging',        lineIdx, bucket);
                safeSetSublistValue(sublist, 'custpage_days_old',     lineIdx, String(daysOld));
                safeSetSublistValue(sublist, 'custpage_status_text',  lineIdx, statusText);
                safeSetSublistValue(sublist, 'custpage_amt_remaining',lineIdx, amountRemaining.toFixed(2));
                safeSetSublistValue(sublist, 'custpage_amt_original', lineIdx, amountOriginal.toFixed(2));
                safeSetSublistValue(sublist, 'custpage_memo_col',     lineIdx, memo.length > 295 ? memo.substring(0, 295) + '...' : memo);

                // Hidden
                safeSetSublistValue(sublist, 'custpage_bill_id',      lineIdx, result.id);
                safeSetSublistValue(sublist, 'custpage_vendor_id',    lineIdx, vendorValue);
                safeSetSublistValue(sublist, 'custpage_payee_h',      lineIdx, payeeId);
                safeSetSublistValue(sublist, 'custpage_amt_h',        lineIdx, amountRemaining.toFixed(2));
                safeSetSublistValue(sublist, 'custpage_bill_num_h',   lineIdx, billNum);
                safeSetSublistValue(sublist, 'custpage_payee_type_h', lineIdx, safe(result.getText({ name: 'custentity_payee_type', join: 'vendor' })));

                lineIdx++;
            });
        });

        // Populate vendor filter dropdown
        var sortedVendors = Object.keys(vendorSet).sort();
        sortedVendors.forEach(function (name) {
            fldVendorFilter.addSelectOption({ value: vendorSet[name], text: name });
        });

        // ── Build aging summary HTML ──────────────────────────────────
        var grandTotal = agingTotals.current + agingTotals.d30 + agingTotals.d60 + agingTotals.d90;

        var html = msgHtml;

        // Top-level aging summary cards
        html += '<div style="display:flex;gap:16px;margin:12px 0 20px;">';
        html += agingCard('Total Owed', grandTotal, totalBills + ' bills', '#333');
        html += agingCard('Current (0-30)', agingTotals.current, '', '#28a745');
        html += agingCard('31-60 Days', agingTotals.d30, '', '#ffc107');
        html += agingCard('61-90 Days', agingTotals.d60, '', '#fd7e14');
        html += agingCard('90+ Days', agingTotals.d90, '', '#dc3545');
        html += agingCard('ACH Ready', null, mappedCount + ' of ' + totalBills + ' bills', '#007bff');
        html += '</div>';

        // Vendor aging table
        html += '<div style="margin-bottom:16px;">';
        html += '<table style="width:100%;border-collapse:collapse;font-size:12px;">';
        html += '<tr style="background:#f0f0f0;font-weight:bold;">';
        html += '<td style="padding:6px 10px;border:1px solid #ddd;">Vendor</td>';
        html += '<td style="padding:6px 10px;border:1px solid #ddd;">Payee ID</td>';
        html += '<td style="padding:6px 10px;border:1px solid #ddd;text-align:right;">Bills</td>';
        html += '<td style="padding:6px 10px;border:1px solid #ddd;text-align:right;">Current</td>';
        html += '<td style="padding:6px 10px;border:1px solid #ddd;text-align:right;">31-60</td>';
        html += '<td style="padding:6px 10px;border:1px solid #ddd;text-align:right;">61-90</td>';
        html += '<td style="padding:6px 10px;border:1px solid #ddd;text-align:right;color:#dc3545;">90+</td>';
        html += '<td style="padding:6px 10px;border:1px solid #ddd;text-align:right;font-weight:bold;">Total</td>';
        html += '</tr>';

        // Sort vendors by total descending
        var vendorNames = Object.keys(vendorTotals);
        vendorNames.sort(function (a, b) { return vendorTotals[b].total - vendorTotals[a].total; });

        vendorNames.forEach(function (vname) {
            var v = vendorTotals[vname];
            var rowBg = v.payeeId ? '' : 'background:#fff3cd;';
            var payeeDisplay = v.payeeId || '<span style="color:#dc3545;">NOT SET</span>';
            html += '<tr style="' + rowBg + '">';
            html += '<td style="padding:4px 10px;border:1px solid #ddd;">' + vname + '</td>';
            html += '<td style="padding:4px 10px;border:1px solid #ddd;">' + payeeDisplay + '</td>';
            html += '<td style="padding:4px 10px;border:1px solid #ddd;text-align:right;">' + v.count + '</td>';
            html += '<td style="padding:4px 10px;border:1px solid #ddd;text-align:right;">' + (v.current ? fmtCurrency(v.current) : '-') + '</td>';
            html += '<td style="padding:4px 10px;border:1px solid #ddd;text-align:right;">' + (v.d30 ? fmtCurrency(v.d30) : '-') + '</td>';
            html += '<td style="padding:4px 10px;border:1px solid #ddd;text-align:right;">' + (v.d60 ? fmtCurrency(v.d60) : '-') + '</td>';
            html += '<td style="padding:4px 10px;border:1px solid #ddd;text-align:right;color:#dc3545;">' + (v.d90 ? fmtCurrency(v.d90) : '-') + '</td>';
            html += '<td style="padding:4px 10px;border:1px solid #ddd;text-align:right;font-weight:bold;">' + fmtCurrency(v.total) + '</td>';
            html += '</tr>';
        });

        html += '</table></div>';

        fldAgingSummary.defaultValue = html;

        context.response.writePage(form);
    }

    /**
     * Build an aging summary card (inline HTML).
     */
    function agingCard(label, amount, subtitle, color) {
        var val = amount !== null ? fmtCurrency(amount) : '';
        return '<div style="flex:1;background:#fff;border:1px solid #ddd;border-top:3px solid ' + color + ';' +
            'border-radius:4px;padding:12px 16px;text-align:center;">' +
            '<div style="font-size:11px;color:#666;text-transform:uppercase;letter-spacing:0.5px;">' + label + '</div>' +
            (val ? '<div style="font-size:20px;font-weight:bold;color:' + color + ';margin:4px 0;">' + val + '</div>' : '') +
            (subtitle ? '<div style="font-size:11px;color:#999;">' + subtitle + '</div>' : '') +
            '</div>';
    }

    // ── POST handler — Pay bills + export CSV ─────────────────────────

    function onPost(context) {
        var request = context.request;

        try {
            var actionType   = request.parameters.custpage_action || 'export_only';
            var bankAccountId = request.parameters.custpage_bank_account || '';
            var payDateRaw   = request.parameters.custpage_pay_date || '';
            var payDate      = payDateRaw ? new Date(payDateRaw) : new Date();
            var lineCount    = request.getLineCount({ group: 'custpage_bills' });

            // ── Collect marked bills ──────────────────────────────────
            var selectedBills = [];
            for (var i = 0; i < lineCount; i++) {
                var marked = request.getSublistValue({ group: 'custpage_bills', name: 'custpage_mark', line: i });
                if (marked !== 'T') continue;

                selectedBills.push({
                    billId:     request.getSublistValue({ group: 'custpage_bills', name: 'custpage_bill_id', line: i }),
                    vendorId:   request.getSublistValue({ group: 'custpage_bills', name: 'custpage_vendor_id', line: i }),
                    payeeId:    request.getSublistValue({ group: 'custpage_bills', name: 'custpage_payee_h', line: i }),
                    amount:     parseFloat(request.getSublistValue({ group: 'custpage_bills', name: 'custpage_amt_h', line: i })) || 0,
                    billNum:    request.getSublistValue({ group: 'custpage_bills', name: 'custpage_bill_num_h', line: i }),
                    payeeType:  request.getSublistValue({ group: 'custpage_bills', name: 'custpage_payee_type_h', line: i }) || 'BUSINESS',
                    memo:       request.getSublistValue({ group: 'custpage_bills', name: 'custpage_memo_col', line: i }) || ''
                });
            }

            if (!selectedBills.length) {
                redirectWithMsg(context, null, 'No bills selected. Please go back and mark at least one bill.');
                return;
            }

            // ── Create bill payments in NetSuite (if requested) ───────
            var paymentsCreated = [];
            var paymentErrors = [];

            if (actionType === 'pay_and_export') {
                if (!bankAccountId) {
                    redirectWithMsg(context, null, 'Please select a bank account before paying bills.');
                    return;
                }

                // Group bills by vendor (one payment per vendor)
                var byVendor = {};
                selectedBills.forEach(function (bill) {
                    if (!byVendor[bill.vendorId]) {
                        byVendor[bill.vendorId] = [];
                    }
                    byVendor[bill.vendorId].push(bill);
                });

                var vendorIds = Object.keys(byVendor);
                for (var v = 0; v < vendorIds.length; v++) {
                    var vendorId = vendorIds[v];
                    var vendorBills = byVendor[vendorId];

                    try {
                        var payment = record.transform({
                            fromType: record.Type.VENDOR_BILL,
                            fromId:   parseInt(vendorBills[0].billId),
                            toType:   record.Type.VENDOR_PAYMENT,
                            isDynamic: true
                        });

                        payment.setValue({ fieldId: 'account', value: parseInt(bankAccountId) });
                        payment.setValue({ fieldId: 'trandate', value: payDate });

                        var billRefs = vendorBills.map(function (b) { return b.billNum; }).join(', ');
                        payment.setValue({ fieldId: 'memo', value: 'ACH - ' + billRefs });

                        // Check/uncheck the correct bills in the apply sublist
                        var applyCount = payment.getLineCount({ sublistId: 'apply' });
                        for (var ai = 0; ai < applyCount; ai++) {
                            payment.selectLine({ sublistId: 'apply', line: ai });
                            var applyBillId = payment.getCurrentSublistValue({ sublistId: 'apply', fieldId: 'internalid' });

                            // Check if this bill is in our selected list
                            var shouldApply = vendorBills.some(function (b) { return b.billId === String(applyBillId); });

                            payment.setCurrentSublistValue({ sublistId: 'apply', fieldId: 'apply', value: shouldApply });
                            payment.commitLine({ sublistId: 'apply' });
                        }

                        var paymentId = payment.save({
                            enableSourcing: true,
                            ignoreMandatoryFields: false
                        });

                        var paymentTotal = vendorBills.reduce(function (s, b) { return s + b.amount; }, 0);
                        paymentsCreated.push({
                            paymentId: paymentId,
                            vendorId: vendorId,
                            bills: vendorBills.length,
                            total: paymentTotal
                        });

                        log.audit({
                            title: 'Bill Payment Created',
                            details: 'Payment ID: ' + paymentId + ', Vendor: ' + vendorId +
                                ', Bills: ' + vendorBills.length + ', Total: $' + paymentTotal.toFixed(2)
                        });

                    } catch (payErr) {
                        log.error({
                            title: 'Bill Payment Error - Vendor ' + vendorId,
                            details: payErr.message || JSON.stringify(payErr)
                        });
                        paymentErrors.push({
                            vendorId: vendorId,
                            bills: vendorBills.map(function (b) { return b.billNum; }).join(', '),
                            error: payErr.message || 'Unknown error'
                        });
                    }
                }
            }

            // ── Generate South State ACH Batch CSV ────────────────────
            // Required fields: Template Name, ACH Company, Type, Payee ID, Amount
            // Group by Payee ID — one row per vendor with total amount
            var templateName = 'AP-' + fmtDate(payDate).replace(/\//g, '');
            var achCompany = 'CUMMIN LANDSCAPE SUPPLY INC';

            var csvLines = ['Template Name,ACH Company,Type,Payee ID,Amount,Addenda'];
            var csvTotal = 0;
            var csvCount = 0;
            var skippedNoPayee = [];

            // Group bills by payee
            var byPayee = {};
            selectedBills.forEach(function (bill) {
                if (!bill.payeeId) {
                    skippedNoPayee.push(bill.billNum);
                    return;
                }
                if (!byPayee[bill.payeeId]) {
                    byPayee[bill.payeeId] = {
                        payeeId: bill.payeeId,
                        payeeType: bill.payeeType,
                        total: 0,
                        billNums: []
                    };
                }
                byPayee[bill.payeeId].total += bill.amount;
                byPayee[bill.payeeId].billNums.push(bill.billNum);
            });

            // Write one row per payee
            var payeeIds = Object.keys(byPayee);
            for (var p = 0; p < payeeIds.length; p++) {
                var payee = byPayee[payeeIds[p]];
                var txnType = payee.payeeType === 'INDIVIDUAL' ? 'PPD' : 'CCD';
                var addenda = payee.billNums.join(' ').replace(/,/g, ' ').replace(/"/g, "'");
                csvLines.push(templateName + ',' + achCompany + ',' + txnType + ',' + payee.payeeId + ',' + payee.total.toFixed(2) + ',' + addenda);
                csvTotal += payee.total;
                csvCount++;
            }

            // ── If export only or CSV has data, download it ───────────
            if (csvCount > 0) {
                var today = new Date();
                var dateStr = today.getFullYear() + '-' + pad2(today.getMonth() + 1) + '-' + pad2(today.getDate());
                var fileName = 'ACH_SouthState_' + dateStr + '.csv';

                context.response.setHeader({ name: 'Content-Type', value: 'text/csv' });
                context.response.setHeader({ name: 'Content-Disposition', value: 'attachment; filename="' + fileName + '"' });
                context.response.write(csvLines.join('\n'));

                log.audit({
                    title: 'ACH Export Complete',
                    details: 'CSV: ' + csvCount + ' bills, ' + fmtCurrency(csvTotal) +
                        (paymentsCreated.length ? ' | Payments: ' + paymentsCreated.length : '') +
                        (paymentErrors.length ? ' | Errors: ' + paymentErrors.length : '') +
                        (skippedNoPayee.length ? ' | Skipped (no payee): ' + skippedNoPayee.join(', ') : '')
                });

            } else {
                // No CSV rows — just redirect with summary
                var msg = 'No bills with South State Payee IDs found in selection.';
                if (paymentsCreated.length) {
                    msg = paymentsCreated.length + ' payment(s) created in NetSuite but no ACH CSV generated (vendors missing Payee IDs).';
                }
                redirectWithMsg(context, msg, skippedNoPayee.length ? 'Skipped bills without Payee ID: ' + skippedNoPayee.join(', ') : null);
            }

        } catch (e) {
            log.error({ title: 'ACH Export POST Error', details: e.message + '\n' + (e.stack || '') });
            redirectWithMsg(context, null, 'Error: ' + (e.message || JSON.stringify(e)));
        }
    }

    /**
     * Redirect back to GET with success/error messages.
     */
    function redirectWithMsg(context, successMsg, errorMsg) {
        var params = {};
        if (successMsg) params.custpage_msg = successMsg;
        if (errorMsg)   params.custpage_err = errorMsg;

        redirect.toSuitelet({
            scriptId:     runtime.getCurrentScript().id,
            deploymentId: runtime.getCurrentScript().deploymentId,
            parameters:   params
        });
    }

    // ── Entry point ────────────────────────────────────────────────────

    function onRequest(context) {
        if (context.request.method === 'GET') {
            onGet(context);
        } else {
            onPost(context);
        }
    }

    return {
        onRequest: onRequest
    };
});
