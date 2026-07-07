$tables = @("truck_data","general_ledger","sales_by_item","sales_transactions","delivery_tat","deliveries_shipped_detail","employee_time","paycheck","fuel_bills","production_data","marketing_data","call_data","shopping_cart","cases","engagement","item_receipts","google_search_console","sales_order_master","google_search_query","marketing_actions")

foreach ($table in $tables) {
    Write-Host "Syncing $table..." -ForegroundColor Cyan
    try {
        $result = Invoke-RestMethod -Uri "https://chief-analytics-officer.vercel.app/api/sync?action=$table" -TimeoutSec 120
        Write-Host "  Fetched: $($result.fetched), Upserted: $($result.upserted)" -ForegroundColor Green
    } catch {
        Write-Host "  Error: $_" -ForegroundColor Red
    }
}
Write-Host "Done!" -ForegroundColor Yellow