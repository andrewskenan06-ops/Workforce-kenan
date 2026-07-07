# GA DOR ST-3 File Format Reference

Artifacts downloaded from dor.georgia.gov on 2026-04-20. Used as source of truth for the ST-3 XML exporter in [lib/erp/sales-tax-report.ts](../../lib/erp/sales-tax-report.ts).

## Files

| File | Source | Notes |
|------|--------|-------|
| `ST3_FileSchemaV2018.xsd` | https://dor.georgia.gov/document/document/st3fileschemav2018zip/download | Released 2018-04-01 (removed Schedule C and Atlanta Fields). Still current. |

**Excel template (not committed — fetch when needed)**: per-quarter versioned XLS at `https://dor.georgia.gov/document/document/version1<N>q<YY>xls/download` (e.g. Q2 2026 = `version12q260xls`). Authored 2009, revised each quarter. Not tracked in repo because template cells/sheets shift between versions and the file is 4 MB — we don't rely on it (we emit XML instead).

## XML Format Summary

Per the XSD:

```
<ST3ReturnFile>
  <Returns>
    <Return>                     <!-- multiple allowed -->
      <STN>...</STN>             <!-- sales & use number -->
      <FilingPeriod>YYYY-MM-DD</FilingPeriod>  <!-- period ending -->
      <Amended>false</Amended>
      <Master>false</Master>
      <NoSales>false</NoSales>
      <Name>...</Name>
      <Address1>...</Address1>
      <Address2>...</Address2>

      <!-- Part A: summary -->
      <TotalSales>                 <!-- Line 1 -->
      <ExemptSales>                <!-- Line 2 -->
      <TaxableSales>               <!-- Line 3 -->
      <TotalSalesTax>              <!-- Line 4 -->
      <TotalUseTax>                <!-- Line 5 -->
      <Pre-PaidLocalSUMF>          <!-- Line 7 — yes, literal hyphen in element name -->
      <TotalTaxCollected>          <!-- Line 8 -->
      <TotalSalesAndUseTax>        <!-- Line 9 -->
      <ExcessTax>                  <!-- Line 10 -->
      <TotalVendorsComp>           <!-- Line 11 -->
      <PreviousPrePaid>            <!-- Line 12 -->
      <CurrentPrePaid>             <!-- Line 13 -->
      <TotalRemittanceDue>         <!-- Line 14 -->

      <!-- Part B: state-level -->
      <StateTaxableSales>
      <StateTaxableJetFuelSales>
      <StateTaxableEnergySales>

      <!-- Part D: vendor compensation (motor vehicle) -->
      <VCNonMFFirst3000TAX> / VCNonMFAfter3000TAX / VCOnroadMFTAX / VCOffroadMFTAX
      <VCNonMFFirst3000>    / VCNonMFAfter3000    / VCOnroadMF    / VCOffroadMF

      <!-- Part E: bad debt (optional) -->
      <BadDebtCredit>
      <BadDebtCollected>

      <!-- Distributions (the jurisdiction breakdown) -->
      <SalesDistributions>
        <SalesDistribution>
          <SalesJurisdictionCode>000</SalesJurisdictionCode>
          <SalesTaxableSales>
          <SalesRateEndDate>YYYY-MM-DD</SalesRateEndDate>
          <SalesTaxAmount>
        </SalesDistribution>
        ...
      </SalesDistributions>

      <MasterSalesDistributions>   <!-- only for Master=true filers -->
        <MasterSalesDistribution>
          <MasterSalesLocationSTN>
          <MasterSalesJurisdictionCode>
          <MasterSalesTaxableSales>
          <MasterSalesTaxCollected>
          <MasterSalesRateEndDate>
          <MasterSalesTaxAmount>
        </MasterSalesDistribution>
        ...
      </MasterSalesDistributions>

      <UseTaxDistributions>
        <UseTaxDistribution>
          <UseJurisdictionCode>
          <UseTaxReasonCode>      <!-- 01/02/03/04 -->
          <UseRateEndDate>
          <UseTaxAmount>
          <UseLocationSTN>
        </UseTaxDistribution>
        ...
      </UseTaxDistributions>

      <MFTables>        <!-- motor fuel addendum -->
      <MFOffRoadTables> <!-- off-road fuel worksheet -->

      <!-- Payment block (required) -->
      <NotificationEmail>
      <RoutingNumber>
      <AccountNumber>
      <AccountType>C|S</AccountType>
      <PaymentAmount>
      <PaymentDate>YYYY-MM-DD</PaymentDate>
    </Return>
  </Returns>
  <SoftwareVendor>...</SoftwareVendor>
  <SoftwareProduct>...</SoftwareProduct>
  <SoftwareErrorMessage>...</SoftwareErrorMessage>
</ST3ReturnFile>
```

## Gotchas

- `Pre-PaidLocalSUMF` contains a literal hyphen. XML parsers need it exactly.
- `SalesRateEndDate` on each distribution line is the **rate's effective-until date**, not the filing period end. For rates still in force, the DOR convention is the far-future sentinel `9999-12-31`.
- Jurisdiction codes include indicator suffixes (`044A`, `060A`, `106E`, `148TE1`). Emit the suffix based on `tax_codes.indicator` + city-of-Atlanta flag.
- Use tax reason codes: `01` Georgia Use (local only), `02` Withdrawal from Inventory (local only), `03` Import-Use (state only, must pair with `000`), `04` Import-Use (local only).
- Excel template is **versioned per quarter** (`1_2Q26`, `1_1Q26`…). Template cells/sheets can move between versions — this is why we prefer XML as the canonical output.
- Annual filers cannot use either file path; DOR requires manual entry for annual returns.
