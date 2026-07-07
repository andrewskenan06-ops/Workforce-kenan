/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 *
 * CAO - Landed Cost Checker
 *
 * Displays item receipts missing landed cost and allows bulk updates.
 * Replicates the Landed Cost Checker functionality from the CAO web app.
 */
define(['N/ui/serverWidget', 'N/search', 'N/record', 'N/log', 'N/redirect', 'N/runtime'],
    (serverWidget, search, record, log, redirect, runtime) => {

        // Truck name → landed cost field mapping
        const TRUCK_FIELD_MAP = {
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

        // All landed cost field options for the dropdown
        const LANDED_COST_FIELDS = [
            { value: 'landedcostamount5', text: 'landedcostamount5 (Sub Flatbed/Dump/Contract)' },
            { value: 'landedcostamount7', text: 'landedcostamount7 (Item Vendor)' },
            { value: 'landedcostamount10', text: 'landedcostamount10 (FB#8)' },
            { value: 'landedcostamount11', text: 'landedcostamount11 (SA#9)' },
            { value: 'landedcostamount13', text: 'landedcostamount13 (SA#7)' },
            { value: 'landedcostamount18', text: 'landedcostamount18 (TA#12)' },
            { value: 'landedcostamount19', text: 'landedcostamount19 (TA#13)' },
            { value: 'landedcostamount20', text: 'landedcostamount20 (FB#14)' },
            { value: 'landedcostamount21', text: 'landedcostamount21 (Rental Flatbed1)' },
            { value: 'landedcostamount22', text: 'landedcostamount22 (FB#15)' }
        ];

        /**
         * Build the truck mapping reference HTML table
         */
        const buildMappingTableHtml = () => {
            return `
                <style>
                    .cao-mapping-table { border-collapse: collapse; margin: 10px 0 20px 0; font-size: 12px; }
                    .cao-mapping-table th { background: #607799; color: #fff; padding: 6px 12px; text-align: left; }
                    .cao-mapping-table td { padding: 4px 12px; border: 1px solid #ddd; }
                    .cao-mapping-table tr:nth-child(even) { background: #f4f6f9; }
                    .cao-info { background: #eef3fa; border: 1px solid #b8cde4; border-radius: 4px; padding: 12px 16px; margin-bottom: 16px; }
                    .cao-info h3 { margin: 0 0 8px 0; color: #334; }
                    .cao-success { background: #e6f9e6; border: 1px solid #8bc78b; border-radius: 4px; padding: 12px 16px; margin-bottom: 16px; color: #256625; }
                </style>
                <div class="cao-info">
                    <h3>Truck &rarr; Landed Cost Field Mapping</h3>
                    <table class="cao-mapping-table">
                        <tr><th>Truck</th><th>Landed Cost Field</th></tr>
                        <tr><td>Sub_Flatbed_#1, Sub Dump Truck #1, Sub Dump Truck #2, Sub Contract</td><td>landedcostamount5</td></tr>
                        <tr><td>Item Vendor</td><td>landedcostamount7</td></tr>
                        <tr><td>FB#8</td><td>landedcostamount10</td></tr>
                        <tr><td>SA#9</td><td>landedcostamount11</td></tr>
                        <tr><td>SA#7</td><td>landedcostamount13</td></tr>
                        <tr><td>TA#12</td><td>landedcostamount18</td></tr>
                        <tr><td>TA#13</td><td>landedcostamount19</td></tr>
                        <tr><td>FB#14</td><td>landedcostamount20</td></tr>
                        <tr><td>Rental (Flatbed1)</td><td>landedcostamount21</td></tr>
                        <tr><td>FB#15</td><td>landedcostamount22</td></tr>
                    </table>
                </div>`;
        };

        /**
         * Search for item receipts missing landed cost in the last 90 days
         */
        const searchMissingLandedCost = () => {
            const results = [];

            // Calculate date 90 days ago
            const now = new Date();
            const ninetyDaysAgo = new Date(now.getTime() - (90 * 24 * 60 * 60 * 1000));
            const month = String(ninetyDaysAgo.getMonth() + 1).padStart(2, '0');
            const day = String(ninetyDaysAgo.getDate()).padStart(2, '0');
            const year = ninetyDaysAgo.getFullYear();
            const dateFilter = `${month}/${day}/${year}`;

            let receiptSearch;

            try {
                // Try saved search first
                receiptSearch = search.load({ id: 'customsearch_web_sync_item_receipts' });
                log.debug('Landed Cost Checker', 'Using saved search customsearch_web_sync_item_receipts');

                // Add additional filters for missing landed cost
                const existingFilters = receiptSearch.filters.slice();
                existingFilters.push(
                    search.createFilter({ name: 'trandate', operator: search.Operator.ONORAFTER, values: [dateFilter] })
                );
                existingFilters.push(
                    search.createFilter({
                        name: 'formulanumeric',
                        operator: search.Operator.EQUALTO,
                        values: [0],
                        formula: "NVL({custbody241}, 0)"
                    })
                );
                receiptSearch.filters = existingFilters;
            } catch (e) {
                log.debug('Landed Cost Checker', 'Saved search not found, using ad-hoc search: ' + e.message);

                // Ad-hoc search for item receipts missing landed cost
                receiptSearch = search.create({
                    type: search.Type.ITEM_RECEIPT,
                    filters: [
                        ['mainline', 'is', 'T'],
                        'AND',
                        ['trandate', 'onorafter', dateFilter],
                        'AND',
                        [
                            ['custbody_shipping_rate', 'greaterthan', 0],
                            'OR',
                            ['custbody1', 'isnotempty', '']
                        ],
                        'AND',
                        ['formulanumeric: NVL({custbody241}, 0)', 'equalto', 0]
                    ],
                    columns: [
                        search.createColumn({ name: 'internalid', summary: null }),
                        search.createColumn({ name: 'trandate', sort: search.Sort.DESC }),
                        search.createColumn({ name: 'tranid' }),
                        search.createColumn({ name: 'entity' }),
                        search.createColumn({ name: 'companyname', join: 'vendor' }),
                        search.createColumn({ name: 'custbody1' }),
                        search.createColumn({ name: 'custbody_shipping_rate' }),
                        search.createColumn({ name: 'custbody241' })
                    ]
                });
            }

            // Run paged to handle large result sets
            const pagedData = receiptSearch.runPaged({ pageSize: 1000 });

            pagedData.pageRanges.forEach((pageRange) => {
                const page = pagedData.fetch({ index: pageRange.index });
                page.data.forEach((result) => {
                    results.push({
                        internalId: result.getValue('internalid') || result.id,
                        trandate: result.getValue('trandate'),
                        tranid: result.getValue('tranid'),
                        vendorName: result.getText('entity') || result.getValue({ name: 'companyname', join: 'vendor' }) || '',
                        truck: result.getText('custbody1') || result.getValue('custbody1') || '',
                        shippingRate: result.getValue('custbody_shipping_rate') || '0',
                        landedCost: result.getValue('custbody241') || '0'
                    });
                });
            });

            log.audit('Landed Cost Checker', `Found ${results.length} receipts missing landed cost`);
            return results;
        };

        /**
         * Search for item names on a given item receipt
         */
        const getReceiptItems = (receiptId) => {
            try {
                const itemSearch = search.create({
                    type: search.Type.ITEM_RECEIPT,
                    filters: [
                        ['internalid', 'is', receiptId],
                        'AND',
                        ['mainline', 'is', 'F'],
                        'AND',
                        ['taxline', 'is', 'F'],
                        'AND',
                        ['cogs', 'is', 'F']
                    ],
                    columns: [
                        search.createColumn({ name: 'item' })
                    ]
                });

                const items = [];
                itemSearch.run().each((result) => {
                    const itemName = result.getText('item');
                    if (itemName && !items.includes(itemName)) {
                        items.push(itemName);
                    }
                    return true;
                });
                return items.join(', ');
            } catch (e) {
                log.error('getReceiptItems', `Error getting items for receipt ${receiptId}: ${e.message}`);
                return '';
            }
        };

        /**
         * GET handler - Display the landed cost checker form
         */
        const onGet = (context) => {
            const form = serverWidget.createForm({ title: 'CAO - Landed Cost Checker' });

            // Check for success message parameter
            const updatedCount = context.request.parameters.updated;
            let headerHtml = buildMappingTableHtml();
            if (updatedCount) {
                headerHtml = `<div class="cao-success"><strong>Success:</strong> Updated landed cost on ${updatedCount} item receipt(s).</div>` + headerHtml;
            }

            // Add inline HTML for the truck mapping reference
            const htmlField = form.addField({
                id: 'custpage_mapping_html',
                type: serverWidget.FieldType.INLINEHTML,
                label: 'Mapping Reference'
            });
            htmlField.defaultValue = headerHtml;

            // Landed Cost Field dropdown
            const lcField = form.addField({
                id: 'custpage_lc_field',
                type: serverWidget.FieldType.SELECT,
                label: 'Landed Cost Field'
            });
            lcField.addSelectOption({ value: '', text: '-- Select --' });
            LANDED_COST_FIELDS.forEach((opt) => {
                lcField.addSelectOption({ value: opt.value, text: opt.text });
            });

            // Amount field
            const amountField = form.addField({
                id: 'custpage_lc_amount',
                type: serverWidget.FieldType.CURRENCY,
                label: 'Amount'
            });
            amountField.updateBreakType({ breakType: serverWidget.FieldBreakType.STARTCOL });

            // Submit button
            form.addSubmitButton({ label: 'Set Landed Cost' });

            // Create sublist for receipts
            const sublist = form.addSublist({
                id: 'custpage_receipts',
                type: serverWidget.SublistType.LIST,
                label: 'Item Receipts Missing Landed Cost'
            });

            // Checkbox for selection
            sublist.addField({
                id: 'custpage_select',
                type: serverWidget.FieldType.CHECKBOX,
                label: 'Select'
            });

            sublist.addField({
                id: 'custpage_trandate',
                type: serverWidget.FieldType.TEXT,
                label: 'Receive Date'
            });

            sublist.addField({
                id: 'custpage_tranid',
                type: serverWidget.FieldType.TEXT,
                label: 'Receipt #'
            });

            sublist.addField({
                id: 'custpage_vendor',
                type: serverWidget.FieldType.TEXT,
                label: 'Vendor'
            });

            sublist.addField({
                id: 'custpage_items',
                type: serverWidget.FieldType.TEXT,
                label: 'Items'
            });

            sublist.addField({
                id: 'custpage_truck',
                type: serverWidget.FieldType.TEXT,
                label: 'Truck'
            });

            sublist.addField({
                id: 'custpage_shipping_rate',
                type: serverWidget.FieldType.CURRENCY,
                label: 'Shipping Rate'
            });

            sublist.addField({
                id: 'custpage_landed_cost',
                type: serverWidget.FieldType.CURRENCY,
                label: 'Landed Cost'
            });

            // Hidden field for internal ID
            const idField = sublist.addField({
                id: 'custpage_internalid',
                type: serverWidget.FieldType.TEXT,
                label: 'Internal ID'
            });
            idField.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });

            // Suggested field (auto-mapped from truck name)
            sublist.addField({
                id: 'custpage_suggested_field',
                type: serverWidget.FieldType.TEXT,
                label: 'Suggested Field'
            });

            // Search and populate
            try {
                const receipts = searchMissingLandedCost();

                receipts.forEach((rcpt, idx) => {
                    sublist.setSublistValue({ id: 'custpage_trandate', line: idx, value: rcpt.trandate || '' });
                    sublist.setSublistValue({ id: 'custpage_tranid', line: idx, value: rcpt.tranid || '' });
                    sublist.setSublistValue({ id: 'custpage_vendor', line: idx, value: rcpt.vendorName || '' });
                    sublist.setSublistValue({ id: 'custpage_truck', line: idx, value: rcpt.truck || '' });
                    sublist.setSublistValue({ id: 'custpage_shipping_rate', line: idx, value: rcpt.shippingRate || '0' });
                    sublist.setSublistValue({ id: 'custpage_landed_cost', line: idx, value: rcpt.landedCost || '0' });
                    sublist.setSublistValue({ id: 'custpage_internalid', line: idx, value: rcpt.internalId || '' });

                    // Look up items for this receipt
                    const items = getReceiptItems(rcpt.internalId);
                    sublist.setSublistValue({ id: 'custpage_items', line: idx, value: items || '' });

                    // Auto-suggest the landed cost field based on truck name
                    const suggestedField = TRUCK_FIELD_MAP[rcpt.truck] || '';
                    sublist.setSublistValue({ id: 'custpage_suggested_field', line: idx, value: suggestedField });
                });
            } catch (e) {
                log.error('Landed Cost Checker GET', `Search error: ${e.message}\n${e.stack}`);
                const errorField = form.addField({
                    id: 'custpage_error_html',
                    type: serverWidget.FieldType.INLINEHTML,
                    label: 'Error'
                });
                errorField.defaultValue = `<div style="color:red;padding:10px;border:1px solid red;margin:10px 0;">
                    <strong>Error running search:</strong> ${e.message}</div>`;
            }

            context.response.writePage(form);
        };

        /**
         * POST handler - Process landed cost updates
         */
        const onPost = (context) => {
            const request = context.request;
            const lcField = request.parameters.custpage_lc_field;
            const lcAmount = parseFloat(request.parameters.custpage_lc_amount) || 0;

            if (!lcField) {
                // Redirect back with error - no field selected
                log.error('Landed Cost Checker POST', 'No landed cost field selected');
                redirect.toSuitelet({
                    scriptId: runtime.getCurrentScript().id,
                    deploymentId: runtime.getCurrentScript().deploymentId,
                    parameters: { error: 'Please select a Landed Cost Field.' }
                });
                return;
            }

            if (lcAmount <= 0) {
                log.error('Landed Cost Checker POST', 'No amount entered');
                redirect.toSuitelet({
                    scriptId: runtime.getCurrentScript().id,
                    deploymentId: runtime.getCurrentScript().deploymentId,
                    parameters: { error: 'Please enter an amount greater than 0.' }
                });
                return;
            }

            const lineCount = request.getLineCount({ group: 'custpage_receipts' });
            let updatedCount = 0;
            const errors = [];

            for (let i = 0; i < lineCount; i++) {
                const isSelected = request.getSublistValue({ group: 'custpage_receipts', name: 'custpage_select', line: i });

                if (isSelected !== 'T') {
                    continue;
                }

                const receiptId = request.getSublistValue({ group: 'custpage_receipts', name: 'custpage_internalid', line: i });
                const tranid = request.getSublistValue({ group: 'custpage_receipts', name: 'custpage_tranid', line: i });

                if (!receiptId) {
                    continue;
                }

                try {
                    log.audit('Landed Cost Checker', `Updating receipt ${tranid} (ID: ${receiptId}): ${lcField} = ${lcAmount}`);

                    // Load the item receipt record in standard mode
                    const rec = record.load({
                        type: record.Type.ITEM_RECEIPT,
                        id: receiptId,
                        isDynamic: false
                    });

                    // Set the landed cost amount on each item line
                    const itemLineCount = rec.getLineCount({ sublistId: 'item' });
                    for (let line = 0; line < itemLineCount; line++) {
                        rec.setSublistValue({
                            sublistId: 'item',
                            fieldId: lcField,
                            line: line,
                            value: lcAmount
                        });
                    }

                    rec.save({ enableSourcing: false, ignoreMandatoryFields: true });
                    updatedCount++;

                    log.audit('Landed Cost Checker', `Successfully updated receipt ${tranid} (ID: ${receiptId})`);
                } catch (e) {
                    log.error('Landed Cost Checker', `Error updating receipt ${tranid} (ID: ${receiptId}): ${e.message}`);
                    errors.push(`${tranid}: ${e.message}`);
                }
            }

            // Redirect back to GET with success message
            const params = { updated: updatedCount.toString() };
            if (errors.length > 0) {
                params.errors = errors.join(' | ');
            }

            redirect.toSuitelet({
                scriptId: runtime.getCurrentScript().id,
                deploymentId: runtime.getCurrentScript().deploymentId,
                parameters: params
            });
        };

        /**
         * Main entry point
         */
        const onRequest = (context) => {
            try {
                if (context.request.method === 'GET') {
                    onGet(context);
                } else {
                    onPost(context);
                }
            } catch (e) {
                log.error('Landed Cost Checker', `Unhandled error: ${e.message}\n${e.stack}`);
                context.response.write(`<html><body>
                    <h2>Error</h2>
                    <p style="color:red;">${e.message}</p>
                    <p>Check the script execution log for details.</p>
                </body></html>`);
            }
        };

        return { onRequest };
    });
