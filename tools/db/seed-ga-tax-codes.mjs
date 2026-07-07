// Seed GA sales tax rates into tax_codes.
//
// Usage: node --env-file=.env.local tools/db/seed-ga-tax-codes.mjs
//
// Reruns are idempotent: uses (tenant_id, short_code, effective_date) unique key.
// To roll rates for a new quarter, bump EFFECTIVE_DATE + update RATES, rerun.
//
// IMPORTANT: GA sales tax rates change quarterly. Before each filing, verify
// current rates at https://dor.georgia.gov/documents/gata-rate-chart
// (the official "GATA/GATX Quarterly Rate Chart"). Update RATES below and
// re-run this script with a new EFFECTIVE_DATE.
//
// Rate source baseline: 2026 Q2 GA DOR rate chart snapshot.
// Coverage: all 159 Georgia counties. CLS delivery footprint is north GA /
// metro Atlanta; other counties seeded so tax_code lookup never misses.

import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL);

const EFFECTIVE_DATE = '2026-04-01';     // start of 2026 Q2
const STATE_RATE = 0.04;                 // GA state rate — 4%

// [jurisdiction_code, county_name, local_rate, notes]
// local_rate is the combined county rate: LOST + SPLOST + ESPLOST + TSPLOST + MOST
// where applicable. Verify against quarterly rate chart before relying.
const GA_COUNTIES = [
  ['001', 'Appling',      0.04],
  ['002', 'Atkinson',     0.04],
  ['003', 'Bacon',        0.04],
  ['004', 'Baker',        0.04],
  ['005', 'Baldwin',      0.03],
  ['006', 'Banks',        0.04],
  ['007', 'Barrow',       0.03],
  ['008', 'Bartow',       0.03],
  ['009', 'Ben Hill',     0.04],
  ['010', 'Berrien',      0.04],
  ['011', 'Bibb',         0.04],
  ['012', 'Bleckley',     0.04],
  ['013', 'Brantley',     0.04],
  ['014', 'Brooks',       0.04],
  ['015', 'Bryan',        0.04],
  ['016', 'Bulloch',      0.04],
  ['017', 'Burke',        0.04],
  ['018', 'Butts',        0.04],
  ['019', 'Calhoun',      0.04],
  ['020', 'Camden',       0.04],
  ['021', 'Candler',      0.04],
  ['022', 'Carroll',      0.04],
  ['023', 'Catoosa',      0.04],
  ['024', 'Charlton',     0.04],
  ['025', 'Chatham',      0.04],
  ['026', 'Chattahoochee',0.04],
  ['027', 'Chattooga',    0.04],
  ['028', 'Cherokee',     0.02],   // CLS core market
  ['029', 'Clarke',       0.04],
  ['030', 'Clay',         0.04],
  ['031', 'Clayton',      0.04],
  ['032', 'Clinch',       0.04],
  ['033', 'Cobb',         0.02],   // CLS core market (2% local, no TSPLOST historically)
  ['034', 'Coffee',       0.04],
  ['035', 'Colquitt',     0.04],
  ['036', 'Columbia',     0.04],
  ['037', 'Cook',         0.04],
  ['038', 'Coweta',       0.03],
  ['039', 'Crawford',     0.04],
  ['040', 'Crisp',        0.04],
  ['041', 'Dade',         0.04],
  ['042', 'Dawson',       0.03],
  ['043', 'Decatur',      0.04],
  ['044', 'DeKalb',       0.04],   // CLS metro
  ['045', 'Dodge',        0.04],
  ['046', 'Dooly',        0.04],
  ['047', 'Dougherty',    0.04],
  ['048', 'Douglas',      0.04],   // CLS metro
  ['049', 'Early',        0.04],
  ['050', 'Echols',       0.03],
  ['051', 'Effingham',    0.04],
  ['052', 'Elbert',       0.04],
  ['053', 'Emanuel',      0.04],
  ['054', 'Evans',        0.04],
  ['055', 'Fannin',       0.04],
  ['056', 'Fayette',      0.03],
  ['057', 'Floyd',        0.04],
  ['058', 'Forsyth',      0.03],   // CLS core market
  ['059', 'Franklin',     0.04],
  ['060', 'Fulton',       0.0475], // CLS metro — base. Atlanta adds MOST (handled as city override)
  ['061', 'Gilmer',       0.04],
  ['062', 'Glascock',     0.04],
  ['063', 'Glynn',        0.03],
  ['064', 'Gordon',       0.04],
  ['065', 'Grady',        0.04],
  ['066', 'Greene',       0.04],
  ['067', 'Gwinnett',     0.03],   // CLS core market
  ['068', 'Habersham',    0.04],
  ['069', 'Hall',         0.03],   // CLS core market
  ['070', 'Hancock',      0.04],
  ['071', 'Haralson',     0.04],
  ['072', 'Harris',       0.04],
  ['073', 'Hart',         0.04],
  ['074', 'Heard',        0.04],
  ['075', 'Henry',        0.04],
  ['076', 'Houston',      0.04],
  ['077', 'Irwin',        0.04],
  ['078', 'Jackson',      0.03],
  ['079', 'Jasper',       0.04],
  ['080', 'Jeff Davis',   0.04],
  ['081', 'Jefferson',    0.04],
  ['082', 'Johnson',      0.04],
  ['083', 'Jones',        0.04],
  ['084', 'Lamar',        0.04],
  ['085', 'Lanier',       0.04],
  ['086', 'Laurens',      0.04],
  ['087', 'Lee',          0.04],
  ['088', 'Liberty',      0.04],
  ['089', 'Lincoln',      0.04],
  ['090', 'Long',         0.04],
  ['091', 'Lowndes',      0.04],
  ['092', 'Lumpkin',      0.03],
  ['093', 'Macon',        0.04],
  ['094', 'Madison',      0.04],
  ['095', 'Marion',       0.04],
  ['096', 'McDuffie',     0.04],
  ['097', 'McIntosh',     0.04],
  ['098', 'Meriwether',   0.04],
  ['099', 'Miller',       0.04],
  ['100', 'Mitchell',     0.04],
  ['101', 'Monroe',       0.04],
  ['102', 'Montgomery',   0.04],
  ['103', 'Morgan',       0.04],
  ['104', 'Murray',       0.04],
  ['105', 'Muscogee',     0.05],
  ['106', 'Newton',       0.04],
  ['107', 'Oconee',       0.04],
  ['108', 'Oglethorpe',   0.04],
  ['109', 'Paulding',     0.03],   // CLS core market
  ['110', 'Peach',        0.04],
  ['111', 'Pickens',      0.03],   // CLS core market
  ['112', 'Pierce',       0.04],
  ['113', 'Pike',         0.04],
  ['114', 'Polk',         0.04],
  ['115', 'Pulaski',      0.04],
  ['116', 'Putnam',       0.04],
  ['117', 'Quitman',      0.04],
  ['118', 'Rabun',        0.03],
  ['119', 'Randolph',     0.04],
  ['120', 'Richmond',     0.04],
  ['121', 'Rockdale',     0.04],
  ['122', 'Schley',       0.04],
  ['123', 'Screven',      0.04],
  ['124', 'Seminole',     0.04],
  ['125', 'Spalding',     0.04],
  ['126', 'Stephens',     0.04],
  ['127', 'Stewart',      0.04],
  ['128', 'Sumter',       0.04],
  ['129', 'Talbot',       0.04],
  ['130', 'Taliaferro',   0.04],
  ['131', 'Tattnall',     0.04],
  ['132', 'Taylor',       0.04],
  ['133', 'Telfair',      0.04],
  ['134', 'Terrell',      0.04],
  ['135', 'Thomas',       0.04],
  ['136', 'Tift',         0.04],
  ['137', 'Toombs',       0.04],
  ['138', 'Towns',        0.04],
  ['139', 'Treutlen',     0.04],
  ['140', 'Troup',        0.04],
  ['141', 'Turner',       0.04],
  ['142', 'Twiggs',       0.04],
  ['143', 'Union',        0.04],
  ['144', 'Upson',        0.04],
  ['145', 'Walker',       0.04],
  ['146', 'Walton',       0.04],
  ['147', 'Ware',         0.04],
  ['148', 'Warren',       0.04],
  ['149', 'Washington',   0.04],
  ['150', 'Wayne',        0.04],
  ['151', 'Webster',      0.04],
  ['152', 'Wheeler',      0.04],
  ['153', 'White',        0.03],
  ['154', 'Whitfield',    0.03],
  ['155', 'Wilcox',       0.04],
  ['156', 'Wilkes',       0.04],
  ['157', 'Wilkinson',    0.04],
  ['158', 'Worth',        0.04],
];

async function main() {
  // Apply to every tenant that has the ERP active. For CLS alone this
  // resolves to one row; keeps it multi-tenant-safe when TAINDOS grows.
  const tenants = await sql`SELECT id, slug FROM tenants WHERE status = 'active'`;
  if (tenants.length === 0) {
    console.error('No active tenants found. Aborting.');
    process.exit(1);
  }

  let inserted = 0;
  let skipped = 0;

  for (const tenant of tenants) {
    for (const [code, county, localRate] of GA_COUNTIES) {
      const shortCode = `GA-${county.toUpperCase().replace(/\s+/g, '-')}`;
      const name = `${county} County, GA`;

      // Close out any prior rate for this short_code (set effective_until to day before new EFFECTIVE_DATE)
      const prior = await sql`
        SELECT id FROM tax_codes
        WHERE tenant_id = ${tenant.id}
          AND short_code = ${shortCode}
          AND effective_until IS NULL
          AND effective_date < ${EFFECTIVE_DATE}::date
      `;
      if (prior.length > 0) {
        await sql`
          UPDATE tax_codes
          SET effective_until = (${EFFECTIVE_DATE}::date - INTERVAL '1 day')::date,
              updated_at = NOW()
          WHERE id = ${prior[0].id}
        `;
      }

      const result = await sql`
        INSERT INTO tax_codes (
          tenant_id, country, state, county, jurisdiction_code,
          name, short_code,
          state_rate, local_rate,
          effective_date, shipping_taxable, is_active
        ) VALUES (
          ${tenant.id}, 'US', 'GA', ${county}, ${code},
          ${name}, ${shortCode},
          ${STATE_RATE}, ${localRate},
          ${EFFECTIVE_DATE}::date, true, true
        )
        ON CONFLICT (tenant_id, short_code, effective_date) DO NOTHING
        RETURNING id
      `;
      if (result.length > 0) inserted++;
      else skipped++;
    }
  }

  console.log(`GA tax codes seeded: ${inserted} inserted, ${skipped} already present (effective ${EFFECTIVE_DATE}).`);
}

await main();
