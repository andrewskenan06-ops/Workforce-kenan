# Device Pairing Module — Handoff

A portable "pair this browser to a workstation" pattern for Next.js + Neon (or any
Postgres) apps. Lets you treat a browser/iPad as a stable, named device so users
don't have to pick defaults (register, printer, role, location) on every action.

## What this gives you

- A `localStorage`-backed UUID per browser profile = stable "this computer" id
- A `paired_devices` table mapping UUID → friendly label + per-device defaults
- API routes for first-pair (open), re-pair (auth-gated), GET/PATCH/DELETE
- Admin UI to list, pair, edit, deactivate devices
- A banner pattern that prompts unpaired devices to pair themselves
- An `X-Device-Id` header convention so server routes can apply device defaults

## Mental model

- **Browsers can't see hostname/MAC/LAN IP**, so "this computer" is modeled
  client-side as a UUID in `localStorage`. Same browser profile on the same
  machine = same UUID forever (until storage is cleared).
- **"Recognized"** = a row exists in `paired_devices` for that UUID AND
  `is_active = true`. Until then, the app forces explicit picks.
- **Asymmetric auth**: first-pair is open (someone has to physically hold the
  device), re-pair requires a staff/admin session so a guessed UUID can't
  hijack a production device.
- **Incognito = new UUID each time** — by design. Don't try to fight it.

---

## 1. Migration — `paired_devices` table

Drop into your migrations folder (numbered to match your project).

```sql
-- paired_devices: workstation registry keyed by a client-generated UUID.
--
-- The browser stores a UUID in localStorage as `deviceId` and sends it on
-- every request as the X-Device-Id header. This table maps that UUID to a
-- human label and per-device defaults. Pairing creates the row; until then
-- the device is "unrecognized" and the app forces explicit picks.

CREATE TABLE IF NOT EXISTS paired_devices (
  id                  SERIAL PRIMARY KEY,
  device_uuid         TEXT NOT NULL UNIQUE,
  label               TEXT NOT NULL,
  location            TEXT,

  -- ADAPT: add per-device defaults your project actually uses.
  -- Examples (delete what you don't need):
  --   default_register_id INTEGER REFERENCES registers(id) ON DELETE SET NULL,
  --   default_printer_id  INTEGER REFERENCES printers(id)  ON DELETE SET NULL,
  --   role                TEXT,   -- e.g. 'counter' | 'signature_pad' | 'kiosk'

  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at        TIMESTAMPTZ,
  paired_by_user_id   INTEGER,
  notes               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_paired_devices_active
  ON paired_devices(is_active) WHERE is_active = TRUE;
CREATE INDEX IF NOT EXISTS idx_paired_devices_label
  ON paired_devices(LOWER(label));

COMMENT ON TABLE paired_devices IS
  'Workstation registry. device_uuid is a client-generated id stored in localStorage; admin pairs it with a label + defaults so users do not have to pick on every action.';
COMMENT ON COLUMN paired_devices.device_uuid IS
  'Stable per-browser UUID generated in localStorage on first load. Sent as X-Device-Id header.';
```

---

## 2. Client helper — `lib/devices/device.ts`

```ts
/**
 * Browser-side device identity.
 *
 * Browsers do not expose hostname / MAC / LAN IP, so "this computer" is
 * modeled as a UUID stored in localStorage. The server uses that UUID to
 * look up the paired_devices row and apply per-device defaults.
 *
 * The UUID alone does not grant any privilege — pairing (POST to
 * /api/devices/register with a label) creates the row. Until paired,
 * the device is "unrecognized" and the app should force explicit picks.
 */

const STORAGE_KEY = 'deviceId';
export const DEVICE_HEADER = 'X-Device-Id';

/**
 * Get the stable device id for this browser. Generates one on first call
 * and persists it. Returns null in non-browser contexts (SSR, build).
 */
export function getOrCreateDeviceId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing && existing.length > 0) return existing;
    const fresh = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : Array.from({ length: 16 },
          () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')
        ).join('');
    window.localStorage.setItem(STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return null;
  }
}

/** Clear the local device id. Server row is untouched — that is an admin action. */
export function clearDeviceId(): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* swallow */ }
}

export interface DeviceConfig {
  recognized: boolean;
  uuid: string;
  device?: {
    id: number;
    label: string;
    location: string | null;
    is_active: boolean;
    // ADAPT: add the per-device default columns you added to the table.
  };
}

/**
 * Fetch the device config for this browser. Returns recognized=false if
 * the device has not been paired yet. Callers decide whether to show a
 * "Pair this computer" banner.
 */
export async function fetchDeviceConfig(): Promise<DeviceConfig | null> {
  const uuid = getOrCreateDeviceId();
  if (!uuid) return null;
  try {
    // cache: 'no-store' is CRITICAL. iOS Safari (especially in Add-to-Home-
    // Screen PWA mode) will happily reuse a stale 'not_paired' response,
    // which means a freshly paired device keeps seeing the unpaired
    // response and the user is stuck on the "Pair this computer" banner.
    const r = await fetch(`/api/devices/${encodeURIComponent(uuid)}`, {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!r.ok) return { recognized: false, uuid };
    const data = await r.json();
    if (!data?.device) return { recognized: false, uuid };
    return { recognized: true, uuid, device: data.device };
  } catch {
    return { recognized: false, uuid };
  }
}

/**
 * Convenience wrapper for fetch() that injects the X-Device-Id header.
 * Use for any API call where the server should apply per-device defaults.
 */
export async function fetchWithDevice(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const uuid = getOrCreateDeviceId();
  const headers = new Headers(init.headers);
  if (uuid) headers.set(DEVICE_HEADER, uuid);
  return fetch(input, { ...init, headers, credentials: init.credentials ?? 'include' });
}
```

---

## 3. API route — `app/api/devices/register/route.ts`

```ts
import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

// ADAPT: import your auth helpers. The pattern is "first-pair is open,
// re-pair requires a staff/admin session." Replace these stubs.
async function getStaffOrAdminSession(_req: NextRequest): Promise<{ userId: number | null } | null> {
  // return null when no session
  // return { userId: <number | null> } when authed
  return null;
}

const sql = neon(process.env.DATABASE_URL!);

/**
 * POST /api/devices/register
 *
 * Pair the current browser to a device row. Idempotent — re-posting the
 * same UUID updates label/location and returns the existing id.
 *
 * Body: { uuid: string, label: string, location?: string,
 *         /* per-device default ids you added go here *\/ }
 *
 * Auth model:
 *   - First pair (UUID has no row): NO auth required. Anyone physically
 *     holding the device can pair it once. The label is the audit trail.
 *   - Re-pair (UUID already exists): requires staff/admin session, so a
 *     guessed UUID cannot hijack a paired device.
 *
 * Why asymmetric: customer-facing iPads typically have no session, and
 * forcing admin to sign in on the iPad just to flip a switch is a dead-
 * end onboarding ritual. First-pair is naturally rate-limited by physical
 * access. Re-pair stays gated because the existing row may be in use.
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const uuid = String(body.uuid ?? '').trim();
  const label = String(body.label ?? '').trim().slice(0, 80);
  const location = body.location ? String(body.location).trim().slice(0, 80) : null;
  // ADAPT: parse your per-device default ids out of body here.

  if (!uuid) return NextResponse.json({ error: 'uuid required' }, { status: 400 });
  if (!label) return NextResponse.json({ error: 'label required' }, { status: 400 });

  const existing = await sql`
    SELECT id FROM paired_devices WHERE device_uuid = ${uuid} LIMIT 1
  ` as Array<{ id: number }>;

  let pairingUserId: number | null = null;
  if (existing.length > 0) {
    // Re-pair gate.
    const session = await getStaffOrAdminSession(request);
    if (!session) {
      return NextResponse.json({
        error: 'Re-pairing an existing device requires a staff or admin session.',
      }, { status: 401 });
    }
    pairingUserId = session.userId ?? null;
  } else {
    // First-pair: capture the user id opportunistically, but do not reject.
    const session = await getStaffOrAdminSession(request);
    pairingUserId = session?.userId ?? null;
  }

  if (existing.length > 0) {
    await sql`
      UPDATE paired_devices
      SET label = ${label},
          location = ${location},
          is_active = TRUE,
          updated_at = NOW(),
          last_seen_at = NOW()
      WHERE id = ${existing[0].id}
    `;
    const rows = await sql`SELECT * FROM paired_devices WHERE id = ${existing[0].id}`;
    return NextResponse.json({ success: true, updated: true, device: rows[0] });
  }

  const inserted = await sql`
    INSERT INTO paired_devices (device_uuid, label, location, paired_by_user_id, last_seen_at)
    VALUES (${uuid}, ${label}, ${location}, ${pairingUserId}, NOW())
    RETURNING *
  `;
  return NextResponse.json({ success: true, updated: false, device: inserted[0] });
}

export const dynamic = 'force-dynamic';
```

---

## 4. API route — `app/api/devices/[uuid]/route.ts`

```ts
import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

// ADAPT: replace with your real auth helper.
async function requireStaffOrAdmin(_req: NextRequest) {
  const ok = false;
  return ok
    ? { ok: true as const }
    : { ok: false as const, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
}

const sql = neon(process.env.DATABASE_URL!);

/**
 * GET    /api/devices/[uuid] — read device config (called on every load to
 *                              pick up defaults). 404 when not paired so
 *                              the client knows to show the pair banner.
 *                              Bumps last_seen_at.
 *
 * PATCH  /api/devices/[uuid] — admin update. Auth required.
 *
 * DELETE /api/devices/[uuid] — admin remove pairing. Auth required.
 */

export async function GET(_request: NextRequest, { params }: { params: Promise<{ uuid: string }> }) {
  const { uuid } = await params;
  if (!uuid) return NextResponse.json({ error: 'uuid required' }, { status: 400 });

  const rows = await sql`
    SELECT id, device_uuid, label, location, is_active, last_seen_at, notes
    FROM paired_devices
    WHERE device_uuid = ${uuid} AND is_active = TRUE
    LIMIT 1
  ` as Array<Record<string, unknown>>;

  if (rows.length === 0) {
    return NextResponse.json({ error: 'not_paired', uuid }, { status: 404 });
  }

  const device = rows[0];

  // Best-effort heartbeat — failure does not affect the read.
  try {
    await sql`UPDATE paired_devices SET last_seen_at = NOW() WHERE id = ${Number(device.id)}`;
  } catch { /* swallow */ }

  return NextResponse.json({ device });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ uuid: string }> }) {
  const auth = await requireStaffOrAdmin(request);
  if (!auth.ok) return auth.error;

  const { uuid } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const label    = body.label;
  const location = body.location;
  const isActive = body.is_active;
  const notes    = body.notes;
  // ADAPT: read any per-device default ids out of body here and add to UPDATE.

  await sql`
    UPDATE paired_devices
    SET label     = COALESCE(${label === undefined ? null : (label as string | null)}::text, label),
        location  = CASE WHEN ${location !== undefined}::boolean THEN ${(location as string | null) ?? null}::text ELSE location END,
        is_active = COALESCE(${isActive === undefined ? null : Boolean(isActive)}::boolean, is_active),
        notes     = CASE WHEN ${notes !== undefined}::boolean THEN ${(notes as string | null) ?? null}::text ELSE notes END,
        updated_at = NOW()
    WHERE device_uuid = ${uuid}
  `;

  const rows = await sql`SELECT * FROM paired_devices WHERE device_uuid = ${uuid} LIMIT 1`;
  if (rows.length === 0) return NextResponse.json({ error: 'Device not found' }, { status: 404 });
  return NextResponse.json({ success: true, device: rows[0] });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ uuid: string }> }) {
  const auth = await requireStaffOrAdmin(request);
  if (!auth.ok) return auth.error;

  const { uuid } = await params;
  await sql`DELETE FROM paired_devices WHERE device_uuid = ${uuid}`;
  return NextResponse.json({ success: true });
}

export const dynamic = 'force-dynamic';
```

---

## 5. Server-side helper — read device on incoming requests

Drop wherever your server utilities live (e.g. `lib/devices/server.ts`).

```ts
import { neon } from '@neondatabase/serverless';
import { DEVICE_HEADER } from './device';

const sql = neon(process.env.DATABASE_URL!);

export interface PairedDeviceRow {
  id: number;
  device_uuid: string;
  label: string;
  location: string | null;
  is_active: boolean;
  // ADAPT: add the per-device default columns you added to the table.
}

/**
 * Resolve the paired device for an incoming request. Returns null when:
 *  - the header is missing (e.g. server-to-server call)
 *  - the UUID is not paired yet
 *  - the device row exists but is inactive
 *
 * Callers should treat null as "fall back to explicit picks / defaults"
 * rather than as an error.
 */
export async function getDeviceFromRequest(request: Request): Promise<PairedDeviceRow | null> {
  const uuid = request.headers.get(DEVICE_HEADER);
  if (!uuid) return null;
  const rows = await sql`
    SELECT * FROM paired_devices
    WHERE device_uuid = ${uuid} AND is_active = TRUE
    LIMIT 1
  ` as PairedDeviceRow[];
  return rows[0] ?? null;
}
```

Usage in any route that should apply per-device defaults:

```ts
const device = await getDeviceFromRequest(request);
const registerId = body.registerId ?? device?.default_register_id ?? null;
```

---

## 6. Admin UI — `app/admin/devices/page.tsx`

Minimal but complete. Lists devices, lets admin pair "this computer," edit, deactivate.

```tsx
'use client';

import { useEffect, useState, useCallback } from 'react';
import { getOrCreateDeviceId } from '@/lib/devices/device';

interface Device {
  id: number;
  device_uuid: string;
  label: string;
  location: string | null;
  is_active: boolean;
  last_seen_at: string | null;
  notes: string | null;
}

export default function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [edit, setEdit] = useState<Partial<Device>>({});
  const [busy, setBusy] = useState(false);
  const [thisDeviceUuid, setThisDeviceUuid] = useState<string | null>(null);

  // Pair-this-computer modal state.
  const [pairOpen, setPairOpen] = useState(false);
  const [pairLabel, setPairLabel] = useState('');
  const [pairLocation, setPairLocation] = useState('');
  const [pairError, setPairError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // ADAPT: replace with however you list devices for the admin.
      // Simple version: a dedicated GET /api/admin/devices that returns
      // SELECT * FROM paired_devices ORDER BY label.
      const r = await fetch('/api/admin/devices');
      const data = await r.json();
      if (!r.ok) throw new Error(data?.error || 'Failed to load');
      setDevices(data.devices || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setThisDeviceUuid(getOrCreateDeviceId());
    load();
  }, [load]);

  const thisDevice = devices.find((d) => d.device_uuid === thisDeviceUuid);
  const thisIsRecognized = !!thisDevice;

  const submitPair = async () => {
    setPairError(null);
    if (!pairLabel.trim()) { setPairError('Label required'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/devices/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uuid: thisDeviceUuid,
          label: pairLabel.trim(),
          location: pairLocation.trim() || null,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data?.error || 'Pair failed');
      setPairOpen(false);
      setPairLabel('');
      setPairLocation('');
      await load();
    } catch (e) {
      setPairError(e instanceof Error ? e.message : 'Pair failed');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (d: Device) => {
    setEditingId(d.id);
    setEdit({ label: d.label, location: d.location, is_active: d.is_active, notes: d.notes });
  };
  const cancelEdit = () => { setEditingId(null); setEdit({}); };

  const saveEdit = async (uuid: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/devices/${encodeURIComponent(uuid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(edit),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data?.error || 'Save failed');
      cancelEdit();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally { setBusy(false); }
  };

  const removeDevice = async (uuid: string) => {
    if (!confirm('Remove this device pairing?')) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/devices/${encodeURIComponent(uuid)}`, { method: 'DELETE' });
      if (!r.ok) throw new Error('Delete failed');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    } finally { setBusy(false); }
  };

  return (
    <div style={{ padding: 24 }}>
      <h1>Paired Devices</h1>

      {!thisIsRecognized && thisDeviceUuid && (
        <div style={{ padding: 12, border: '1px solid #c80', background: '#fff8e6', marginBottom: 16 }}>
          <strong>This computer is not paired.</strong>{' '}
          <button onClick={() => setPairOpen(true)}>Pair this computer</button>
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>UUID: {thisDeviceUuid}</div>
        </div>
      )}

      {error && <div style={{ color: 'crimson' }}>{error}</div>}
      {loading ? <div>Loading…</div> : (
        <table cellPadding={6} style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead>
            <tr style={{ background: '#eee' }}>
              <th align="left">Label</th>
              <th align="left">Location</th>
              <th align="left">Active</th>
              <th align="left">Last seen</th>
              <th align="left">UUID</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => {
              const isMe = d.device_uuid === thisDeviceUuid;
              const editing = editingId === d.id;
              return (
                <tr key={d.id} style={{ borderTop: '1px solid #ddd', background: isMe ? '#eef7ff' : undefined }}>
                  <td>{editing
                    ? <input value={edit.label ?? ''} onChange={(e) => setEdit({ ...edit, label: e.target.value })} />
                    : <>{d.label}{isMe && ' (this computer)'}</>}</td>
                  <td>{editing
                    ? <input value={edit.location ?? ''} onChange={(e) => setEdit({ ...edit, location: e.target.value })} />
                    : (d.location ?? '—')}</td>
                  <td>{editing
                    ? <input type="checkbox" checked={!!edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />
                    : (d.is_active ? 'yes' : 'no')}</td>
                  <td>{d.last_seen_at ? new Date(d.last_seen_at).toLocaleString() : '—'}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{d.device_uuid.slice(0, 8)}…</td>
                  <td>
                    {editing ? (
                      <>
                        <button disabled={busy} onClick={() => saveEdit(d.device_uuid)}>Save</button>{' '}
                        <button disabled={busy} onClick={cancelEdit}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => startEdit(d)}>Edit</button>{' '}
                        <button onClick={() => removeDevice(d.device_uuid)}>Remove</button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {pairOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'grid', placeItems: 'center' }}>
          <div style={{ background: '#fff', padding: 24, borderRadius: 8, minWidth: 320 }}>
            <h2 style={{ marginTop: 0 }}>Pair this computer</h2>
            <div style={{ display: 'grid', gap: 8 }}>
              <label>Label <input value={pairLabel} onChange={(e) => setPairLabel(e.target.value)} autoFocus /></label>
              <label>Location <input value={pairLocation} onChange={(e) => setPairLocation(e.target.value)} /></label>
              {/* ADAPT: add inputs for per-device default ids (register, printer, role). */}
              {pairError && <div style={{ color: 'crimson' }}>{pairError}</div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button onClick={() => setPairOpen(false)} disabled={busy}>Cancel</button>
                <button onClick={submitPair} disabled={busy}>Pair</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
```

You'll also need a tiny admin listing route. Drop in `app/api/admin/devices/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

// ADAPT: gate with your admin auth.
const sql = neon(process.env.DATABASE_URL!);

export async function GET(_req: NextRequest) {
  const devices = await sql`
    SELECT * FROM paired_devices ORDER BY is_active DESC, label
  `;
  return NextResponse.json({ devices });
}

export const dynamic = 'force-dynamic';
```

---

## 7. Wiring it into the rest of the app

### Show a "pair this computer" banner globally

Mount a small client component near the top of your app (or in any layout that
wraps the screens where pairing matters). It only renders when the device is
unrecognized.

```tsx
'use client';
import { useEffect, useState } from 'react';
import { fetchDeviceConfig } from '@/lib/devices/device';

export function DevicePairBanner() {
  const [recognized, setRecognized] = useState<boolean | null>(null);
  useEffect(() => { fetchDeviceConfig().then((c) => setRecognized(!!c?.recognized)); }, []);
  if (recognized === null || recognized) return null;
  return (
    <div style={{ padding: 8, background: '#fff8e6', borderBottom: '1px solid #c80', textAlign: 'center' }}>
      This computer isn't paired. <a href="/admin/devices">Pair it →</a>
    </div>
  );
}
```

### Send the device id on every API call

Anywhere you'd write `fetch(...)`, use `fetchWithDevice(...)` from the helper.
That injects the `X-Device-Id` header so server routes can apply defaults via
`getDeviceFromRequest()`.

### Apply per-device defaults on the server

```ts
// in any route handler that benefits from device defaults
const device = await getDeviceFromRequest(request);
const registerId = body.registerId ?? device?.default_register_id ?? null;
```

---

## Adaptation checklist (things to change per project)

1. **Add per-device default columns** to the migration (register, printer, role,
   whatever your project picks on every action).
2. **Reflect those columns** in `DeviceConfig.device`, `PairedDeviceRow`, the
   register POST body parsing, the PATCH UPDATE, and the pair-modal inputs.
3. **Wire real auth** in `getStaffOrAdminSession()` and `requireStaffOrAdmin()`.
   The pattern is "first-pair open, re-pair gated."
4. **Pick a route prefix** that matches the project (`/api/devices/...` is
   generic; rename to `/api/pos/devices` or similar if you want).
5. **Decide where the pair banner mounts** (app-wide layout vs. only on screens
   where pairing matters).

---

## Hard-won lessons baked in

- **`cache: 'no-store'` on the device config fetch is non-negotiable on iOS
  Safari PWAs.** Without it, a freshly paired iPad keeps seeing the cached
  `not_paired` response and the user is stuck on the pair banner. Real bug.
- **Asymmetric auth (open first-pair, gated re-pair)** beats "always require
  admin." Forcing admin to log in on a customer-facing iPad just to flip one
  bit is a dead-end onboarding ritual.
- **Bump `last_seen_at` on GET, swallow failures.** Heartbeats should never
  break the read path.
- **The UUID alone confers no privilege.** Treat it as identity, not auth.
  Pairing creates the trust relationship; every privileged operation still
  needs a real session.
