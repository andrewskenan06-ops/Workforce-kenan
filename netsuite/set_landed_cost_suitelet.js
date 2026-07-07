/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 *
 * Set Landed Cost Suitelet
 * Cummin Landscape Supply
 *
 * Sets the shipping rate (custbody_shipping_rate) on item receipts
 * which triggers the UserEvent script to allocate to the correct
 * landed cost amount field based on truck.
 *
 * Usage: POST with JSON body:
 *   { "receipt_id": "123456", "amount": 50 }
 *
 * Or GET for simple form-based usage:
 *   ?receipt_id=123456&amount=50&action=set
 *
 * Also supports bulk:
 *   POST { "receipts": [{ "receipt_id": "123", "amount": 50 }, ...] }
 */

define(['N/record', 'N/search', 'N/log', 'N/http'], function(record, search, log, http) {

    // Truck name -> landed cost amount field mapping
    var TRUCK_FIELD_MAP = {
        'sub_flatbed_#1': 'landedcostamount5',
        'sub dump truck #1': 'landedcostamount5',
        'sub dump truck #2': 'landedcostamount5',
        'sub contract': 'landedcostamount5',
        'item vendor': 'landedcostamount7',
        'fb#8': 'landedcostamount10',
        'sa#9': 'landedcostamount11',
        'sa#7': 'landedcostamount13',
        'ta#12': 'landedcostamount18',
        'ta#13': 'landedcostamount19',
        'fb#14': 'landedcostamount20',
        'rental (flatbed1)': 'landedcostamount21',
        'fb#15': 'landedcostamount22',
        'fb#17_sub_#1': 'landedcostamount5'
    };

    function getLcField(truckName) {
        if (!truckName) return null;
        var lower = truckName.toLowerCase().trim();
        // Exact match first
        if (TRUCK_FIELD_MAP[lower]) return TRUCK_FIELD_MAP[lower];
        // Partial match
        for (var key in TRUCK_FIELD_MAP) {
            if (lower.indexOf(key) !== -1 || key.indexOf(lower) !== -1) {
                return TRUCK_FIELD_MAP[key];
            }
        }
        return null;
    }

    function setLandedCost(receiptId, amount) {
        try {
            if (!receiptId || amount === undefined || amount === null) {
                return { success: false, error: 'receipt_id and amount are required', receipt_id: receiptId };
            }

            var numAmount = parseFloat(amount);
            if (isNaN(numAmount)) {
                return { success: false, error: 'Invalid amount: ' + amount, receipt_id: receiptId };
            }

            log.audit('Set Landed Cost', 'Receipt: ' + receiptId + ', Amount: ' + numAmount);

            // Load the receipt
            var rec = record.load({
                type: record.Type.ITEM_RECEIPT,
                id: parseInt(receiptId),
                isDynamic: false
            });

            var docNumber = rec.getValue('tranid');
            var truckName = rec.getText('custbody1');
            var currentRate = rec.getValue('custbody_shipping_rate');

            // Determine the correct landed cost field from truck
            var lcField = getLcField(truckName);

            log.debug('Receipt Info', {
                id: receiptId,
                docNumber: docNumber,
                truck: truckName,
                lcField: lcField,
                currentRate: currentRate
            });

            // Set the shipping rate body field
            rec.setValue({ fieldId: 'custbody_shipping_rate', value: numAmount });

            // If we know the landed cost field, set it on each line
            if (lcField) {
                var lineCount = rec.getLineCount({ sublistId: 'item' });
                for (var i = 0; i < lineCount; i++) {
                    try {
                        rec.setSublistValue({
                            sublistId: 'item',
                            fieldId: lcField,
                            line: i,
                            value: numAmount
                        });
                    } catch (lineErr) {
                        log.debug('Line set error (non-fatal)', {
                            line: i,
                            field: lcField,
                            error: lineErr.message
                        });
                    }
                }
            }

            // Calculate total landed cost (sum all fields)
            var totalLc = 0;
            var lcFields = [
                'landedcostamount1', 'landedcostamount2', 'landedcostamount3',
                'landedcostamount4', 'landedcostamount5', 'landedcostamount6',
                'landedcostamount7', 'landedcostamount8', 'landedcostamount9',
                'landedcostamount10', 'landedcostamount11', 'landedcostamount12',
                'landedcostamount13', 'landedcostamount14', 'landedcostamount15',
                'landedcostamount16', 'landedcostamount17', 'landedcostamount18',
                'landedcostamount19', 'landedcostamount20', 'landedcostamount21',
                'landedcostamount22'
            ];

            // Read line 0 to get all landed cost values
            if (rec.getLineCount({ sublistId: 'item' }) > 0) {
                for (var f = 0; f < lcFields.length; f++) {
                    try {
                        var val = parseFloat(rec.getSublistValue({
                            sublistId: 'item',
                            fieldId: lcFields[f],
                            line: 0
                        })) || 0;
                        totalLc += val;
                    } catch (e) {
                        // field may not exist
                    }
                }
            }

            // Set total landed cost body field
            try {
                rec.setValue({ fieldId: 'custbody_total_landed_cost', value: totalLc });
            } catch (tlcErr) {
                log.debug('Total LC set error', tlcErr.message);
            }

            // Save
            var savedId = rec.save({
                enableSourcing: false,
                ignoreMandatoryFields: true
            });

            log.audit('Landed Cost Set', {
                receiptId: receiptId,
                docNumber: docNumber,
                truck: truckName,
                lcField: lcField,
                amount: numAmount,
                totalLc: totalLc,
                savedId: savedId
            });

            return {
                success: true,
                receipt_id: String(savedId),
                document_number: docNumber,
                truck: truckName,
                lc_field: lcField,
                amount: numAmount,
                total_landed_cost: totalLc
            };

        } catch (e) {
            log.error('Set Landed Cost Error', {
                receiptId: receiptId,
                error: e.message,
                stack: e.stack
            });
            return {
                success: false,
                receipt_id: String(receiptId),
                error: e.message
            };
        }
    }

    function onRequest(context) {
        if (context.request.method === 'GET') {
            var action = context.request.parameters.action;
            var receiptId = context.request.parameters.receipt_id;
            var amount = context.request.parameters.amount;

            if (action === 'set' && receiptId && amount) {
                var result = setLandedCost(receiptId, amount);
                context.response.setHeader({ name: 'Content-Type', value: 'application/json' });
                context.response.write(JSON.stringify(result));
                return;
            }

            // Show simple info page
            context.response.setHeader({ name: 'Content-Type', value: 'application/json' });
            context.response.write(JSON.stringify({
                script: 'Set Landed Cost Suitelet',
                usage: {
                    get: 'GET ?action=set&receipt_id=123456&amount=50',
                    post_single: 'POST { "receipt_id": "123456", "amount": 50 }',
                    post_bulk: 'POST { "receipts": [{ "receipt_id": "123", "amount": 50 }, ...] }'
                },
                truck_mapping: TRUCK_FIELD_MAP
            }));
            return;
        }

        // POST handler
        var body;
        try {
            body = JSON.parse(context.request.body);
        } catch (e) {
            context.response.setHeader({ name: 'Content-Type', value: 'application/json' });
            context.response.write(JSON.stringify({ success: false, error: 'Invalid JSON body' }));
            return;
        }

        var results;

        if (body.receipts && Array.isArray(body.receipts)) {
            // Bulk mode
            results = [];
            for (var i = 0; i < body.receipts.length; i++) {
                var r = body.receipts[i];
                results.push(setLandedCost(r.receipt_id, r.amount));
            }
            context.response.setHeader({ name: 'Content-Type', value: 'application/json' });
            context.response.write(JSON.stringify({
                success: true,
                total: results.length,
                successful: results.filter(function(r) { return r.success; }).length,
                failed: results.filter(function(r) { return !r.success; }).length,
                results: results
            }));
        } else if (body.receipt_id) {
            // Single mode
            var result = setLandedCost(body.receipt_id, body.amount);
            context.response.setHeader({ name: 'Content-Type', value: 'application/json' });
            context.response.write(JSON.stringify(result));
        } else {
            context.response.setHeader({ name: 'Content-Type', value: 'application/json' });
            context.response.write(JSON.stringify({ success: false, error: 'Provide receipt_id or receipts array' }));
        }
    }

    return {
        onRequest: onRequest
    };
});
