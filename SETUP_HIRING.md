# Hiring Module Setup — CAO (Cummin)

Exported from **nextjs-boilerplate** @ `d1eff000f5cbdb2e933469c71520131037cdf199` on 2026-04-21T09:32:26.793Z.

## Install dependencies

```
npm install resend
# pdf-lib is already installed (workforce module)
```

## Required env vars

```
RESEND_API_KEY=re_...              # required for sending offer letters + doc emails
FROM_EMAIL=hiring@yourcompany.com  # optional; defaults to orders@mail.cumminls.com
NEXTAUTH_URL=https://yoursite.com  # used as the base URL in email links
BLOB_READ_WRITE_TOKEN=vercel_...   # resume + signature uploads
```

## Run the migration

- `026_hiring_module.sql` creates 5 tables (job_postings, job_applications, offer_letters, hire_document_templates, hire_document_submissions) and seeds 6 default document templates (I-9, W-4, G-4, Direct Deposit, Background Check, DOT Drug & Alcohol).

Run your existing migrator.

## Known: branding is hardcoded to Cummin

The email template, document seeds, and a few labels still say "Cummin Landscape Supply". Search the copied files and replace:

```
grep -rn "Cummin Landscape Supply" lib/ app/
```

Primary spots to edit:
- `lib/email/hiring-emails.ts` — logo URL, "Cummin Landscape Supply" → your company
- `lib/db/migrations/026_hiring_module.sql` — instructions + legal_text in the INSERT statements

## Sidebar nav entries

Add to your admin layout:

```tsx
{ label: 'Hiring Dashboard', href: '/admin/hiring' },
{ label: 'Job Postings', href: '/admin/hiring/postings' },
{ label: 'Applications', href: '/admin/hiring/applications' },
{ label: 'Offer Letters', href: '/admin/hiring/offers' },
{ label: 'New Hire Documents', href: '/admin/hiring/documents' },
```

## Auth compat

A `lib/auth/hiring-auth.ts` shim was written that adapts this repo's auth to the shape the hiring module expects (boilerplate returns `AdminSession | NextResponse`).

- CAO flavor: wraps `getSession()` from `@/lib/auth`. Admin roles are {owner, admin, manager}.

## Public-facing routes

The candidate-facing flow (no login) lives at:
- `/hiring/status/<token>` — application status
- `/hiring/offer/<token>` — view + sign offer letter
- `/hiring/documents/<token>` — complete I-9 / W-4 / etc

Add a public apply form at `/careers` (or similar) that POSTs to `/api/hiring/apply`. That page wasn't included in the export — build per your site.

## What did NOT ship

- Public careers/apply page (site-specific styling)
- Any existing branding / email theme — you must edit the hiring-emails template

## Manifest

See `.hiring-export.json` for full file list.
