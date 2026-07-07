// Browser-side device identity.
//
// Browsers do not expose hostname / MAC / LAN IP, so "this computer" is
// modeled as a UUID stored in localStorage. The server uses that UUID to
// look up the paired_devices row and apply per-device defaults.
//
// The UUID alone does not grant any privilege — pairing creates the row.
// Until paired, the device is "unrecognized" and the app should force
// explicit picks.

const STORAGE_KEY = 'deviceId';
export const DEVICE_HEADER = 'X-Device-Id';

export function getOrCreateDeviceId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing && existing.length > 0) return existing;
    const fresh = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Array.from({ length: 16 },
          () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0'),
        ).join('');
    window.localStorage.setItem(STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return null;
  }
}

export function clearDeviceId(): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* swallow */ }
}

export interface DeviceConfigDevice {
  id: number;
  device_uuid: string;
  label: string;
  location: string | null;
  role: string | null;
  is_active: boolean;
  last_seen_at: string | null;
  notes: string | null;
}

export interface DeviceConfig {
  recognized: boolean;
  uuid: string;
  device?: DeviceConfigDevice;
}

export async function fetchDeviceConfig(): Promise<DeviceConfig | null> {
  const uuid = getOrCreateDeviceId();
  if (!uuid) return null;
  try {
    // cache: 'no-store' is CRITICAL on iOS Safari PWAs. Without it, a
    // freshly paired iPad keeps seeing the cached 'not_paired' response
    // and the user is stuck on the pair banner.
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

export async function fetchWithDevice(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const uuid = getOrCreateDeviceId();
  const headers = new Headers(init.headers);
  if (uuid) headers.set(DEVICE_HEADER, uuid);
  return fetch(input, { ...init, headers, credentials: init.credentials ?? 'include' });
}
