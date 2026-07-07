# Moving this app to your own GitHub / Neon / Vercel

This is the **clone-the-whole-repo** path: copy everything to your personal accounts,
point it at a fresh empty Neon database, deploy on your own Vercel project. The analytics
side comes along but stays dormant — you can strip it later. Nothing here touches the
company's existing repo, database, or deployment.

> **Secrets never travel via git.** `.env.local` and `.vercel/` are gitignored, so they
> stay on this machine. You re-enter env values directly in the new Neon/Vercel dashboards.
> Only `.env.example` (names, no values) is in the repo.

---

## 1. Push a copy to your GitHub

1. On **your** GitHub account, create a new **empty** repo (no README/license), e.g. `workforce`.
2. From this project folder, add your repo as a second remote and push. This leaves the
   company `origin` untouched:

   ```bash
   git remote add mine https://github.com/<YOUR-USERNAME>/workforce.git
   git push mine main
   ```

   (If you'd rather it be the primary remote on a fresh clone, clone from `mine` afterward.)

---

## 2. Create a fresh Neon database + run migrations

1. On **your** Neon account, create a new project. Copy its two connection strings:
   - pooled  → `DATABASE_URL`
   - unpooled/direct → `DATABASE_URL_UNPOOLED`
2. Locally, create `.env.local` (copy `.env.example` as a starting point) and paste at minimum:

   ```
   DATABASE_URL=postgres://...        # pooled, from Neon
   DATABASE_URL_UNPOOLED=postgres://... # direct, from Neon
   SESSION_SECRET=<random 32+ char string>
   SECRETS_ENCRYPTION_KEY=<base64 32-byte key>   # openssl rand -base64 32
   CRON_SECRET=<random string>
   ```
3. Run all 81 migrations against the new empty DB:

   ```bash
   npx tsx scripts/run-migrations.ts
   ```

   It prints the DB host it's hitting and a JSON summary of applied migrations. Safe to
   re-run — it skips already-applied ones (`_migrations` table).

4. You now have the full schema (workforce **and** analytics tables) but **no data** — a
   clean slate. You'll need to create your first tenant + admin user; see `lib/db/` seed
   scripts in `scripts/` or ask and we'll write a one-shot seed.

---

## 3. Deploy on your Vercel

1. On **your** Vercel account, "Add New Project" → import the GitHub repo from step 1.
2. Framework preset: **Next.js** (auto-detected). Build command `next build` (default).
3. Add environment variables (Settings → Environment Variables). **Required to boot:**

   | Var | Where from |
   |-----|-----------|
   | `DATABASE_URL` | Neon (pooled) |
   | `DATABASE_URL_UNPOOLED` | Neon (direct) |
   | `SESSION_SECRET` | random 32+ chars |
   | `SECRETS_ENCRYPTION_KEY` | `openssl rand -base64 32` |
   | `CRON_SECRET` | random string |

   > Tip: Neon's Vercel integration can auto-inject `DATABASE_URL*`. Otherwise paste manually.

4. **Optional — enable per feature** (app boots without these; the feature is just off):

   | Feature | Vars |
   |---------|------|
   | File uploads (docs, media, pay stubs) | `BLOB_READ_WRITE_TOKEN` (Vercel Blob) |
   | SMS (shift reminders, coaching) | `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_PHONE_NUMBER` |
   | Email (hiring, payroll notices) | `RESEND_API_KEY` |
   | AI briefing generation | `ANTHROPIC_API_KEY` |
   | Briefing video playback | Mux tokens (see `components/workforce/briefing-video-player.tsx`) |
   | NetSuite payroll sync | `NETSUITE_*` (7 vars, see `.env.example`) |

   **Do NOT set** the analytics-only keys (`PLAID_*`, `AZURE_*`, `GOOGLE_*`, `KLAVIYO_*`,
   `MERCURY_*`, `SAMSARA_*`, `AWS_*`) unless you later light up the analytics dashboards.

5. Deploy.

---

## 4. Hostname note (important)

`middleware.ts` gates the employee portal to the host `my.cumminls.com` and redirects
employee paths there. On your own domain this will misroute until you update it. Search
`middleware.ts` for `cumminls.com` / `my.cumminls.com` and swap in your own domain(s),
or relax the host gate for a single-domain setup. Ask and I'll rewrite that block for
your domain.

---

## What "dormant analytics" means

The `(dashboard)` routes (CFO/COO/CMO/sales), `lib/erp`, `lib/plaid`, etc. still ship in
the bundle but do nothing without their env keys and data. When you're ready to make this a
pure workforce product, we can delete those route groups, `lib/` modules, and the
analytics-only deps (`@tremor/react`, `recharts`, `plaid`, `react-plaid-link`) in one pass.
