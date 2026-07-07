'use client';

// Public device-pairing page. Sendable link that anyone holding the
// device can open to pair it — but only with a fresh, single-use token
// minted by an admin at /admin/workforce/devices.
//
// Required query param:
//   token  — opaque short-lived pairing token. Server consumes it on a
//            successful pair. Without it the page refuses to submit.
//
// Optional:
//   next   — where to redirect after success. Token may also carry a
//            next_path that takes precedence.
//
// Re-pairing an existing device still returns 401 from the API; the page
// surfaces that as "admin must re-pair from /admin/workforce/devices."

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Monitor, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { fetchDeviceConfig, getOrCreateDeviceId, type DeviceConfig } from '@/lib/devices/device';

interface TokenInfo {
  valid: true;
  role: string | null;
  label: string | null;
  location: string | null;
  next_path: string | null;
  expires_at: string;
  // Server-computed seconds remaining at fetch time. We turn this into a
  // local deadline so the countdown can't be thrown off by a skewed
  // device clock or a browser that parses expires_at differently.
  expires_in_seconds?: number;
  // Local-clock deadline (ms) derived from expires_in_seconds at fetch.
  deadline?: number;
}

interface TokenError {
  valid: false;
  reason: 'not_found' | 'used' | 'expired' | 'missing' | 'network';
  expires_at?: string;
  used_at?: string;
}

type TokenState = TokenInfo | TokenError;

export default function PairPage() {
  return (
    <Suspense fallback={<Splash text="Loading…" />}>
      <PairInner />
    </Suspense>
  );
}

function PairInner() {
  const params = useSearchParams();
  const token = params.get('token');
  const nextParam = params.get('next') ?? '';

  const [uuid, setUuid] = useState<string | null>(null);
  const [config, setConfig] = useState<DeviceConfig | null>(null);
  const [tokenState, setTokenState] = useState<TokenState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [phase, setPhase] = useState<'loading' | 'ready' | 'success'>('loading');

  const [label, setLabel] = useState('');
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setUuid(getOrCreateDeviceId());
    fetchDeviceConfig().then((c) => setConfig(c));

    if (!token) {
      setTokenState({ valid: false, reason: 'missing' });
      setPhase('ready');
      return;
    }

    (async () => {
      try {
        const r = await fetch(`/api/devices/pair-token/${encodeURIComponent(token)}`, { cache: 'no-store' });
        const data = await r.json();
        if (r.ok && data.valid) {
          // Anchor the countdown to the LOCAL clock using the server's
          // seconds-remaining. Falls back to parsing expires_at only if an
          // older server response omits the field.
          const secs =
            typeof data.expires_in_seconds === 'number'
              ? data.expires_in_seconds
              : Math.max(0, (new Date(data.expires_at).getTime() - Date.now()) / 1000);
          const deadline = Date.now() + secs * 1000;
          setTokenState({ valid: true, ...data, deadline });
          setLabel(data.label ?? '');
          setLocation(data.location ?? '');
        } else {
          setTokenState({
            valid: false,
            reason: data.reason ?? 'not_found',
            expires_at: data.expires_at,
            used_at: data.used_at,
          });
        }
      } catch {
        setTokenState({ valid: false, reason: 'network' });
      } finally {
        setPhase('ready');
      }
    })();
  }, [token]);

  // Live countdown for an active token. Stop ticking the moment it goes
  // expired so the UI flips to the "ask for a new link" state.
  useEffect(() => {
    if (!tokenState || !tokenState.valid) return;
    const deadline = tokenState.deadline ?? new Date(tokenState.expires_at).getTime();
    tickRef.current = setInterval(() => {
      const left = deadline - Date.now();
      setNow(Date.now());
      if (left <= 0 && tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
        setTokenState({ valid: false, reason: 'expired', expires_at: tokenState.expires_at });
      }
    }, 1000);
    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [tokenState]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || !uuid || !tokenState?.valid) return;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/devices/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uuid,
          token,
          label: label.trim(),
          location: location.trim() || null,
          role: tokenState.role,
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Pair failed');
      setPhase('success');
      const dest = data.next_path || tokenState.next_path || nextParam || defaultNextFor(tokenState.role);
      if (dest) {
        setTimeout(() => { window.location.href = dest; }, 1400);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Pair failed');
    } finally {
      setBusy(false);
    }
  }

  if (phase === 'loading') return <Splash text="Checking device…" />;

  // iOS Safari Private Browsing throws on localStorage.setItem, which
  // leaves us with no stable device ID. Tell the user explicitly instead
  // of silently disabling the submit button.
  if (uuid === null) {
    return (
      <Shell>
        <div className="text-center space-y-2">
          <div className="w-14 h-14 mx-auto bg-amber-500/15 rounded-full flex items-center justify-center">
            <AlertTriangle className="w-7 h-7 text-amber-400" />
          </div>
          <h1 className="text-xl font-semibold">Can&apos;t pair this browser</h1>
          <p className="text-sm text-gray-300">
            Storage is blocked, so we can&apos;t give this device a stable ID. On iPad,
            turn off Private Browsing (or Lockdown Mode) in Safari and reload this page.
          </p>
        </div>
      </Shell>
    );
  }

  if (phase === 'success') {
    const dest = (tokenState?.valid && tokenState.next_path) || nextParam || (tokenState?.valid ? defaultNextFor(tokenState.role) : '');
    return (
      <Shell>
        <div className="text-center space-y-3">
          <div className="w-16 h-16 mx-auto bg-green-500/15 rounded-full flex items-center justify-center">
            <CheckCircle2 className="w-8 h-8 text-green-400" />
          </div>
          <h1 className="text-xl font-semibold">Device paired</h1>
          <p className="text-sm text-gray-300">
            {dest ? 'Redirecting…' : 'You can close this tab.'}
          </p>
          {!dest && (
            <p className="text-xs text-gray-500">
              <a href="/clock-terminal" className="underline">Open clock terminal</a>
            </p>
          )}
        </div>
      </Shell>
    );
  }

  // Token problem — show a clear "ask admin for a new link" message.
  if (!tokenState?.valid) {
    return (
      <Shell>
        <div className="text-center space-y-2">
          <div className="w-14 h-14 mx-auto bg-amber-500/15 rounded-full flex items-center justify-center">
            <AlertTriangle className="w-7 h-7 text-amber-400" />
          </div>
          <h1 className="text-xl font-semibold">Pairing link unavailable</h1>
          <p className="text-sm text-gray-300">{reasonMessage(tokenState?.reason)}</p>
          <p className="text-xs text-gray-500 pt-2">
            Ask an owner or admin to mint a fresh link from
            <span className="font-mono text-gray-300"> /admin/workforce/devices</span>.
          </p>
        </div>

        {config?.recognized && config.device && (
          <div className="p-3 bg-gray-900/60 border border-gray-700 rounded-lg text-xs text-gray-300 space-y-1">
            <div className="text-gray-500">This device is already paired as</div>
            <div className="font-medium">{config.device.label}{config.device.role ? <> (<span className="font-mono">{config.device.role}</span>)</> : null}</div>
          </div>
        )}
      </Shell>
    );
  }

  // Active token — render the form.
  const deadline = tokenState.deadline ?? new Date(tokenState.expires_at).getTime();
  const msLeft = Math.max(0, deadline - now);
  const secLeft = Math.ceil(msLeft / 1000);

  const alreadyPaired = config?.recognized && config.device?.is_active;
  const sameRole = !tokenState.role || config?.device?.role === tokenState.role;

  return (
    <Shell>
      <div className="text-center">
        <div className="w-14 h-14 mx-auto bg-blue-500/15 rounded-full flex items-center justify-center">
          <Monitor className="w-7 h-7 text-blue-400" />
        </div>
        <h1 className="text-xl font-semibold mt-3">Pair this device</h1>
        <p className="mt-1 text-sm text-gray-300">
          {tokenState.role
            ? <>Claim this device as <span className="font-mono text-blue-300">{tokenState.role}</span>.</>
            : 'Bind this browser to a workstation label so the app can apply defaults.'}
        </p>
      </div>

      <div className="flex items-center justify-center gap-2 text-xs text-gray-300 bg-gray-900/60 border border-gray-700 rounded-lg px-3 py-2">
        <Clock className="w-3.5 h-3.5 text-blue-300" />
        Link expires in <span className="font-mono tabular-nums text-blue-300">{formatSec(secLeft)}</span>
      </div>

      {alreadyPaired && sameRole && (
        <div className="p-3 bg-green-900/30 border border-green-700/50 rounded-lg text-xs text-green-200">
          This device is already paired as <strong>{config?.device?.label}</strong>
          {config?.device?.role ? <> (<span className="font-mono">{config.device.role}</span>)</> : null}.
        </div>
      )}
      {alreadyPaired && !sameRole && (
        <div className="p-3 bg-amber-900/30 border border-amber-700/50 rounded-lg text-xs text-amber-200">
          This device is already paired as <strong>{config?.device?.label}</strong>
          {config?.device?.role ? <> (<span className="font-mono">{config.device.role}</span>)</> : null}.
          Re-pairing requires an admin sign-in at <span className="font-mono">/admin/workforce/devices</span>.
        </div>
      )}

      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="block text-xs text-gray-400 mb-1">Label *</label>
          <input
            type="text"
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Front counter tablet"
            className="w-full px-3 py-3 bg-gray-900 border border-gray-700 rounded-lg text-base text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
          />
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">Location (optional)</label>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Cummin yard, lobby"
            className="w-full px-3 py-3 bg-gray-900 border border-gray-700 rounded-lg text-base text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
          />
        </div>

        {error && <div className="text-xs text-red-400">{error}</div>}

        <button
          type="submit"
          disabled={busy || !label.trim() || msLeft <= 0}
          className="w-full py-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-base font-medium touch-manipulation"
        >
          {busy ? 'Pairing…' : 'Pair this device'}
        </button>
        <p className="text-[11px] text-gray-500 text-center">
          One-time link. Single device, single use, expires after a short window.
        </p>
      </form>

      <div className="text-left bg-gray-900/60 border border-gray-700 rounded-lg p-3 text-xs space-y-1">
        <div className="text-gray-400">This device&apos;s ID</div>
        <div className="font-mono text-gray-100 break-all">{uuid ?? '—'}</div>
      </div>
    </Shell>
  );
}

function reasonMessage(reason: TokenError['reason'] | undefined): string {
  switch (reason) {
    case 'missing':   return 'This URL is missing a pairing token.';
    case 'not_found': return 'That pairing token is not recognized.';
    case 'used':      return 'This pairing link has already been used.';
    case 'expired':   return 'This pairing link has expired.';
    case 'network':   return 'Could not reach the server. Check your connection and reload.';
    default:          return 'This pairing link is no longer valid.';
  }
}

function defaultNextFor(role: string | null): string {
  if (role === 'clock_terminal') return '/clock-terminal';
  return '';
}

function formatSec(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-900 text-white p-6">
      <div className="max-w-md w-full bg-gray-800 border border-gray-700 rounded-2xl p-8 space-y-5">
        {children}
      </div>
    </div>
  );
}

function Splash({ text }: { text: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-900 text-gray-400 text-sm">
      {text}
    </div>
  );
}
