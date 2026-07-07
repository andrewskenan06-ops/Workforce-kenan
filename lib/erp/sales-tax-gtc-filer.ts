// GA GTC ST-3 filer — headless browser upload of the ST-3 XML.
//
// GTC has no public API for sales-tax filing, so zero-touch filing has to
// drive the web UI. This module is the skeleton. Filling it in requires:
//
//   1. A GTC test/sandbox login (creds live in tenant_integrations under
//      integration_key='ga_gtc', encrypted).
//   2. Playwright installed (`pnpm add -D playwright && playwright install chromium`).
//   3. Running in a trusted environment — we're typing MFA codes and account
//      numbers into a government portal. Not Vercel's edge runtime.
//
// The flow GTC presents (from https://gtc.dor.ga.gov):
//   login → Sales & Use Tax account → file a return for period → Determine Form
//   → answer the three yes/no questions → "Import Return" → upload XML
//   → review summary → submit → confirmation page with confirmation number
//
// We return the confirmation number + a screenshot of the confirmation page
// as audit evidence, which the caller persists to tax_filing_periods.
//
// Security notes:
//   - Don't log routing/account/STN/MFA values.
//   - Run with `headless: false` once per tenant on first setup to let Justin
//     accept any browser-fingerprint / device-trust prompts; subsequent runs
//     reuse the storageState cookie jar.

export interface GtcCredentials {
  username: string;
  password: string;
  // TOTP secret for 2FA (base32). Optional if the account uses SMS — in that
  // case the filer will throw and a human has to relay the code.
  totp_secret?: string;
}

export interface GtcFilerInput {
  credentials: GtcCredentials;
  /** Absolute or tempfile path to the ST-3 XML we generated */
  xmlFilePath: string;
  /** Sales & Use Tax number we are filing under */
  stn: string;
  /** Period ending date (YYYY-MM-DD) — must match FilingPeriod in the XML */
  periodEnding: string;
  /** storageState path for cookie reuse across sessions (null = fresh) */
  storageStatePath?: string;
}

export interface GtcFilerResult {
  confirmation_number: string;
  period_ending: string;
  /** path to the screenshot of the confirmation page (local tmpfile) */
  receipt_screenshot_path: string;
  /** path to the submitted XML */
  submitted_xml_path: string;
}

/**
 * Upload an ST-3 XML to GTC and submit. Returns the confirmation number.
 *
 * NOT WIRED YET — throws until Playwright is installed and the selectors
 * below are confirmed against the live GTC UI on a test account.
 *
 * Rough outline of what this will do:
 *
 *   const browser = await chromium.launch({ headless: true });
 *   const context = await browser.newContext({ storageState: storageStatePath });
 *   const page = await context.newPage();
 *   await page.goto('https://gtc.dor.ga.gov');
 *   if (needsLogin) {
 *     await page.fill('#Username', creds.username);
 *     await page.fill('#Password', creds.password);
 *     await page.click('button[type="submit"]');
 *     if (creds.totp_secret) {
 *       await page.fill('#Code', computeTotp(creds.totp_secret));
 *       await page.click('button[type="submit"]');
 *     }
 *   }
 *   await page.click(`text=Sales & Use Tax`);
 *   await page.click(`text=File Return`);
 *   await page.selectOption('select[name=Period]', periodEnding);
 *   await page.click('text=Yes');  // Sales Tax activity
 *   await page.click('text=No');   // Use Tax — our XML carries it, but GTC still asks
 *   await page.click('text=Yes');  // Importing a file
 *   await page.setInputFiles('input[type=file]', xmlFilePath);
 *   await page.click('text=Import Return');
 *   await page.waitForSelector('text=Import Successful');
 *   await page.click('text=Submit');
 *   const confirmation = await page.locator('.confirmation-number').innerText();
 *   await page.screenshot({ path: receiptPath, fullPage: true });
 *
 * The screenshot + XML + confirmation go into tax_filing_periods for audit.
 */
export async function fileST3ViaGtc(_input: GtcFilerInput): Promise<GtcFilerResult> {
  throw new Error(
    'fileST3ViaGtc is not yet wired. See lib/erp/sales-tax-gtc-filer.ts for the outline. ' +
      'Need: Playwright installed + a GTC test account to verify selectors. ' +
      'Until then: generate the XML via /api/erp/sales-tax/liability?format=xml and upload manually at https://gtc.dor.ga.gov.'
  );
}

/**
 * Verify that a XML string parses and has the required top-level shape.
 * Cheap pre-flight check before pushing to GTC — faster than waiting for
 * their validator to reject.
 */
export function preflightValidate(xml: string): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!/<\?xml version="1\.0"/.test(xml)) errors.push('Missing XML declaration');
  if (!/<ST3ReturnFile>/.test(xml)) errors.push('Missing <ST3ReturnFile> root');
  if (!/<Returns>/.test(xml)) errors.push('Missing <Returns>');
  if (!/<Return>/.test(xml)) errors.push('No <Return> elements');
  if (!/<STN>/.test(xml)) errors.push('Missing <STN>');
  if (!/<FilingPeriod>\d{4}-\d{2}-\d{2}<\/FilingPeriod>/.test(xml))
    errors.push('FilingPeriod missing or not YYYY-MM-DD');
  if (!/<RoutingNumber>\d{9}<\/RoutingNumber>/.test(xml)) errors.push('RoutingNumber missing or not 9 digits');
  if (!/<AccountType>[CS]<\/AccountType>/.test(xml)) errors.push('AccountType must be C or S');
  if (!/<SalesDistributions>/.test(xml)) errors.push('Missing <SalesDistributions> block');
  return errors.length ? { ok: false, errors } : { ok: true };
}
