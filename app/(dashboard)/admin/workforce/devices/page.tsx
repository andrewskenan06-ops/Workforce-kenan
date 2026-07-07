'use client';

// Admin: paired devices.
// Lists devices in the active tenant, lets admin pair "this computer,"
// edit label/location/role, deactivate, or remove.

import { useState, useEffect, useCallback, useRef } from 'react';
import { Monitor, Plus, Pencil, X, Check, RefreshCw, Trash2, Link2, Copy, ClipboardCheck, Clock } from 'lucide-react';
import { getOrCreateDeviceId } from '@/lib/devices/device';

interface Device {
  id: number;
  device_uuid: string;
  label: string;
  location: string | null;
  role: string | null;
  is_active: boolean;
  last_seen_at: string | null;
  notes: string | null;
}

const ROLE_OPTIONS = [
  { value: '', label: '— none —' },
  { value: 'clock_terminal', label: 'Clock terminal' },
  { value: 'admin_desk', label: 'Admin desk' },
  { value: 'signature_pad', label: 'Signature pad' },
  { value: 'kiosk', label: 'Kiosk' },
];

interface FormState {
  label: string;
  location: string;
  role: string;
  notes: string;
  is_active: boolean;
}

const EMPTY_FORM: FormState = {
  label: '',
  location: '',
  role: '',
  notes: '',
  is_active: true,
};

export default function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [thisDeviceUuid, setThisDeviceUuid] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Device | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Share-pairing-link state. A link is no longer a static URL — admin
  // mints a short-lived, single-use token and shares /pair?token=X. The
  // token expires after 2 minutes or one successful pair, whichever
  // comes first.
  const [origin, setOrigin] = useState('');
  const [shareRole, setShareRole] = useState('clock_terminal');
  const [shareLabel, setShareLabel] = useState('');
  const [shareToken, setShareToken] = useState<{ token: string; expires_at: string } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [shareError, setShareError] = useState('');
  const [copied, setCopied] = useState(false);
  const [tokenNow, setTokenNow] = useState(() => Date.now());
  const tokenTickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const host = window.location.hostname;
      const isLocal =
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host.endsWith('.localhost');
      setOrigin(isLocal ? window.location.origin : 'https://my.cumminls.com');
    }
  }, []);

  // Live countdown for the current token. Stop the tick the moment the
  // token expires so the panel flips to the "expired" state cleanly.
  useEffect(() => {
    if (!shareToken) return;
    tokenTickRef.current = setInterval(() => {
      const left = new Date(shareToken.expires_at).getTime() - Date.now();
      setTokenNow(Date.now());
      if (left <= 0 && tokenTickRef.current) {
        clearInterval(tokenTickRef.current);
        tokenTickRef.current = null;
      }
    }, 1000);
    return () => {
      if (tokenTickRef.current) clearInterval(tokenTickRef.current);
    };
  }, [shareToken]);

  const shareUrl = (() => {
    if (!origin || !shareToken) return '';
    return `${origin}/pair?token=${encodeURIComponent(shareToken.token)}`;
  })();

  const shareMsLeft = shareToken
    ? Math.max(0, new Date(shareToken.expires_at).getTime() - tokenNow)
    : 0;
  const shareSecLeft = Math.ceil(shareMsLeft / 1000);
  const shareExpired = !!shareToken && shareMsLeft <= 0;

  async function generateShareLink() {
    setShareError('');
    setCopied(false);
    setGenerating(true);
    try {
      const r = await fetch('/api/admin/device-pair-tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: shareRole || null,
          label: shareLabel.trim() || null,
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Failed to generate link');
      setShareToken({ token: data.token, expires_at: data.expires_at });
      // Auto-copy so the admin can paste straight into SMS/email without
      // a second click.
      const url = `${origin}/pair?token=${encodeURIComponent(data.token)}`;
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      } catch { /* clipboard blocked — user can hit Copy */ }
    } catch (err: unknown) {
      setShareError(err instanceof Error ? err.message : 'Failed to generate link');
    } finally {
      setGenerating(false);
    }
  }

  async function copyShareLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // navigator.clipboard fails on http (non-localhost). Fall back to a
      // hidden textarea + execCommand for older clients.
      const ta = document.createElement('textarea');
      ta.value = shareUrl;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); setCopied(true); setTimeout(() => setCopied(false), 1500); }
      finally { document.body.removeChild(ta); }
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/admin/devices');
      if (!r.ok) {
        const data = await r.json().catch(() => ({}));
        if (r.status === 401) setError('You need to sign in as an owner or admin.');
        else setError(data.error || 'Failed to load devices');
        setDevices([]);
      } else {
        const data = await r.json();
        setDevices(data.devices ?? []);
      }
    } catch {
      setError('Network error loading devices');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    setThisDeviceUuid(getOrCreateDeviceId());
    load();
  }, [load]);

  const thisDevice = devices.find((d) => d.device_uuid === thisDeviceUuid);
  const thisIsRecognized = !!thisDevice && thisDevice.is_active;

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditing(null);
    setShowForm(false);
  }

  function openPairThis() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
  }

  function openEdit(d: Device) {
    setEditing(d);
    setForm({
      label: d.label,
      location: d.location ?? '',
      role: d.role ?? '',
      notes: d.notes ?? '',
      is_active: d.is_active,
    });
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSaving(true);

    try {
      if (editing) {
        const r = await fetch(`/api/devices/${encodeURIComponent(editing.device_uuid)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            label: form.label.trim(),
            location: form.location.trim() || null,
            role: form.role || null,
            notes: form.notes.trim() || null,
            is_active: form.is_active,
          }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Update failed');
        setSuccess(`Updated ${form.label}`);
      } else {
        if (!thisDeviceUuid) throw new Error('No device id — try reloading.');
        const r = await fetch('/api/devices/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uuid: thisDeviceUuid,
            label: form.label.trim(),
            location: form.location.trim() || null,
            role: form.role || null,
          }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Pair failed');
        setSuccess(`Paired this computer as "${form.label}"`);
      }
      resetForm();
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  async function handleRemove(d: Device) {
    if (!confirm(`Remove pairing for "${d.label}"? The device will go back to "unrecognized".`)) return;
    setError('');
    setSuccess('');
    try {
      const r = await fetch(`/api/devices/${encodeURIComponent(d.device_uuid)}`, { method: 'DELETE' });
      if (!r.ok) {
        const data = await r.json().catch(() => ({}));
        throw new Error(data.error || 'Delete failed');
      }
      setSuccess(`Removed ${d.label}`);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
              <Monitor className="w-5 h-5 text-blue-600" />
            </div>
            Paired devices
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Register each browser/tablet so the app can apply per-device defaults instead of asking on every action.
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm text-gray-600 hover:text-gray-900"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
      </div>

      {/* This-computer banner */}
      {thisDeviceUuid && !thisIsRecognized && (
        <div className="flex items-center justify-between gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl">
          <div>
            <div className="font-medium text-amber-900">This computer isn&apos;t paired.</div>
            <div className="text-xs text-amber-800 mt-0.5 font-mono break-all">UUID: {thisDeviceUuid}</div>
          </div>
          <button
            onClick={openPairThis}
            className="inline-flex items-center gap-2 px-3 py-2 bg-amber-600 text-white text-sm rounded-lg hover:bg-amber-700"
          >
            <Plus className="w-4 h-4" />
            Pair this computer
          </button>
        </div>
      )}

      {error && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">{error}</div>}
      {success && <div className="p-3 bg-green-50 border border-green-200 text-green-700 rounded-lg text-sm">{success}</div>}

      {/* Share-a-pairing-link panel — token-based, single-use, 15-minute TTL */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2 text-gray-900 font-medium">
          <Link2 className="w-4 h-4 text-blue-600" />
          Share a pairing link
        </div>
        <p className="text-xs text-gray-600">
          Mint a one-time link to text or email to a tablet, iPad, or phone. The link works for a single device and expires after 2 minutes — generate a fresh one each time.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Role</label>
            <select
              value={shareRole}
              onChange={(e) => { setShareRole(e.target.value); setShareToken(null); }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {ROLE_OPTIONS.filter((o) => o.value !== '').map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Pre-filled label (optional)</label>
            <input
              type="text"
              value={shareLabel}
              onChange={(e) => { setShareLabel(e.target.value); setShareToken(null); }}
              placeholder="e.g. Front counter tablet"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {!shareToken && (
          <button
            type="button"
            onClick={generateShareLink}
            disabled={generating}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            <Link2 className="w-4 h-4" />
            {generating ? 'Generating…' : 'Generate pairing link'}
          </button>
        )}

        {shareToken && !shareExpired && (
          <>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3 py-2 bg-gray-50 border border-gray-300 rounded-lg text-xs font-mono text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={copyShareLink}
                className={`inline-flex items-center gap-2 px-3 py-2 text-sm rounded-lg ${copied ? 'bg-green-600 text-white' : 'bg-blue-600 hover:bg-blue-700 text-white'}`}
              >
                {copied ? <ClipboardCheck className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 text-blue-700">
                <Clock className="w-3.5 h-3.5" />
                Expires in <span className="font-mono tabular-nums">{formatSec(shareSecLeft)}</span>
              </span>
              <button
                type="button"
                onClick={generateShareLink}
                disabled={generating}
                className="text-gray-600 hover:text-gray-900 underline disabled:opacity-50"
              >
                Generate a different link
              </button>
            </div>
          </>
        )}

        {shareToken && shareExpired && (
          <div className="flex items-center justify-between p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
            <span>This link expired or was used. Generate a fresh one to share again.</span>
            <button
              type="button"
              onClick={generateShareLink}
              disabled={generating}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-600 text-white rounded-md hover:bg-amber-700 disabled:opacity-50"
            >
              <Link2 className="w-3.5 h-3.5" />
              {generating ? 'Generating…' : 'Generate new'}
            </button>
          </div>
        )}

        {shareError && (
          <div className="p-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {shareError}
          </div>
        )}
      </div>

      {/* Pair / edit form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="p-5 bg-white border border-gray-200 rounded-xl space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-gray-900">
              {editing ? `Edit "${editing.label}"` : 'Pair this computer'}
            </h2>
            <button
              type="button"
              onClick={resetForm}
              className="text-gray-400 hover:text-gray-600"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Label *</label>
              <input
                type="text"
                required
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
                placeholder="e.g. Front counter iPad"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
              <input
                type="text"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="e.g. Cummin yard, lobby"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Role</label>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {ROLE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            {editing && (
              <div className="flex items-center gap-2 pt-6">
                <input
                  id="is_active"
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  className="w-4 h-4 rounded border-gray-300"
                />
                <label htmlFor="is_active" className="text-sm text-gray-700">Active</label>
              </div>
            )}
          </div>

          {editing && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
              <textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={2}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={resetForm}
              disabled={saving}
              className="px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !form.label.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              {editing ? 'Save' : 'Pair'}
            </button>
          </div>
        </form>
      )}

      {/* List */}
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-gray-500 text-sm">Loading…</div>
        ) : devices.length === 0 ? (
          <div className="p-8 text-center text-gray-500 text-sm">
            No devices paired yet. Use &quot;Pair this computer&quot; above to start.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Label</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Location</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Role</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Active</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Last seen</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">UUID</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {devices.map((d) => {
                const isMe = d.device_uuid === thisDeviceUuid;
                return (
                  <tr key={d.id} className={isMe ? 'bg-blue-50/40' : ''}>
                    <td className="px-4 py-3 text-gray-900 font-medium">
                      {d.label}
                      {isMe && <span className="ml-2 text-xs text-blue-700">(this computer)</span>}
                    </td>
                    <td className="px-4 py-3 text-gray-700">{d.location ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-700">{d.role ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 text-xs rounded-full ${d.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                        {d.is_active ? 'yes' : 'no'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {d.last_seen_at ? new Date(d.last_seen_at).toLocaleString() : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500">{d.device_uuid.slice(0, 8)}…</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openEdit(d)}
                          className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded"
                          aria-label="Edit"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleRemove(d)}
                          className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded"
                          aria-label="Remove"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function formatSec(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, '0')}`;
}
