'use client';

import { useEffect, useState, useCallback } from 'react';
import { Shield, Plus, X, Eye, EyeOff, Trash2, Key, Check, Building2, Mail, MessageSquare, Cloud, Sparkles, Calculator, CreditCard, Settings, Clock } from 'lucide-react';

interface IntegrationField {
  name: string;
  label: string;
  type: 'text' | 'password' | 'textarea' | 'number' | 'url' | 'email';
  secret: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
}

interface IntegrationType {
  key: string;
  label: string;
  category: string;
  description: string;
  docsUrl?: string;
  fields: IntegrationField[];
}

interface IntegrationSummary {
  integration_key: string;
  label: string | null;
  category: string | null;
  non_secret_config: Record<string, unknown>;
  secret_preview: Record<string, string>;
  has_secrets: boolean;
  is_active: boolean;
  last_rotated_at: string | null;
  last_used_at: string | null;
  updated_at: string;
  notes: string | null;
}

interface AuditEntry {
  id: number;
  integration_key: string;
  action: string;
  actor_username: string | null;
  called_from: string | null;
  request_ip: string | null;
  changed_fields: string[] | null;
  created_at: string;
}

interface TenantInfo {
  id: string;
  slug: string;
  name: string;
}

const CATEGORY_META: Record<string, { icon: React.ComponentType<{ className?: string }>; cls: string; label: string }> = {
  banking: { icon: Building2, cls: 'bg-emerald-50 text-emerald-700', label: 'Banking' },
  email: { icon: Mail, cls: 'bg-blue-50 text-blue-700', label: 'Email' },
  sms: { icon: MessageSquare, cls: 'bg-purple-50 text-purple-700', label: 'SMS' },
  storage: { icon: Cloud, cls: 'bg-sky-50 text-sky-700', label: 'Storage' },
  llm: { icon: Sparkles, cls: 'bg-amber-50 text-amber-700', label: 'AI / LLM' },
  erp: { icon: Settings, cls: 'bg-slate-50 text-slate-700', label: 'ERP' },
  accounting: { icon: Calculator, cls: 'bg-indigo-50 text-indigo-700', label: 'Accounting' },
  payments: { icon: CreditCard, cls: 'bg-rose-50 text-rose-700', label: 'Payments' },
  custom: { icon: Key, cls: 'bg-gray-50 text-gray-700', label: 'Custom' },
};

export default function IntegrationsPage() {
  const [types, setTypes] = useState<IntegrationType[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationSummary[]>([]);
  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [audit, setAudit] = useState<AuditEntry[]>([]);

  const load = useCallback(() => {
    setLoading(true);
    fetch('/api/admin/integrations')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d) {
          setTypes(d.types ?? []);
          setIntegrations(d.integrations ?? []);
          setTenant(d.tenant ?? null);
        }
        setLoading(false);
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  async function openAudit() {
    setAuditOpen(true);
    const res = await fetch('/api/admin/integrations/audit');
    if (res.ok) {
      const d = await res.json();
      setAudit(d.entries ?? []);
    }
  }

  const existingKeys = new Set(integrations.map(i => i.integration_key));
  const availableTypes = types.filter(t => !existingKeys.has(t.key));

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <Shield className="w-6 h-6 text-emerald-600" />
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">Integrations &amp; Secrets</h1>
            <p className="text-sm text-gray-500">
              API keys &amp; credentials for <strong>{tenant?.name ?? '—'}</strong>. Secrets are encrypted at rest (AES-256-GCM).
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={openAudit}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">
            <Clock className="w-4 h-4" /> Audit log
          </button>
          <button onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700">
            <Plus className="w-4 h-4" /> Add integration
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-6 text-sm text-gray-500">Loading…</div>
      ) : integrations.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-xl p-10 text-center">
          <Key className="w-8 h-8 text-gray-300 mx-auto mb-3" />
          <p className="text-sm text-gray-600">No integrations configured for this tenant yet.</p>
          <button onClick={() => setShowAdd(true)} className="mt-3 text-sm text-emerald-600 hover:underline">
            Add the first one →
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {integrations.map(i => {
            const type = types.find(t => t.key === i.integration_key);
            const catMeta = CATEGORY_META[i.category ?? 'custom'] ?? CATEGORY_META.custom;
            const Icon = catMeta.icon;
            return (
              <div key={i.integration_key} className="bg-white border border-gray-200 rounded-xl p-5">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-start gap-3">
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${catMeta.cls}`}>
                      <Icon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-gray-900">{i.label ?? type?.label ?? i.integration_key}</h3>
                      <p className="text-xs text-gray-500">{catMeta.label} · {i.integration_key}</p>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    {i.is_active ? (
                      <span className="px-2 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700">Active</span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-xs bg-gray-100 text-gray-500">Inactive</span>
                    )}
                  </div>
                </div>

                {type && (
                  <div className="space-y-1 text-sm mb-3">
                    {type.fields.map(f => {
                      const val = f.secret
                        ? (i.secret_preview[f.name] ?? '—')
                        : String(i.non_secret_config[f.name] ?? '—');
                      return (
                        <div key={f.name} className="flex items-center justify-between text-xs">
                          <span className="text-gray-500">{f.label}</span>
                          <span className={`font-mono ${f.secret ? 'text-gray-600' : 'text-gray-900'}`}>{val}</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-gray-100 text-xs text-gray-500">
                  <span>Rotated {i.last_rotated_at ? new Date(i.last_rotated_at).toLocaleDateString() : '—'}</span>
                  <div className="flex gap-2">
                    <button onClick={() => setEditKey(i.integration_key)} className="text-cls-blue hover:underline">Edit</button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showAdd && (
        <AddModal
          types={availableTypes}
          onClose={() => setShowAdd(false)}
          onPick={(key) => { setShowAdd(false); setEditKey(key); }}
        />
      )}

      {editKey && (
        <EditModal
          integrationKey={editKey}
          existing={integrations.find(i => i.integration_key === editKey) ?? null}
          onClose={() => setEditKey(null)}
          onSaved={() => { setEditKey(null); load(); }}
        />
      )}

      {auditOpen && <AuditModal entries={audit} onClose={() => setAuditOpen(false)} />}
    </div>
  );
}

function AddModal({ types, onClose, onPick }: { types: IntegrationType[]; onClose: () => void; onPick: (key: string) => void }) {
  const [query, setQuery] = useState('');
  const filtered = query
    ? types.filter(t => `${t.label} ${t.category} ${t.description}`.toLowerCase().includes(query.toLowerCase()))
    : types;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl max-w-2xl w-full max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between p-6 border-b">
          <h2 className="text-lg font-semibold">Add an integration</h2>
          <button onClick={onClose}><X className="w-4 h-4 text-gray-400" /></button>
        </div>
        <div className="p-6 pb-3">
          <input
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search integrations…"
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div className="overflow-y-auto px-6 pb-6 grid grid-cols-1 md:grid-cols-2 gap-3">
          {filtered.map(t => {
            const catMeta = CATEGORY_META[t.category] ?? CATEGORY_META.custom;
            const Icon = catMeta.icon;
            return (
              <button
                key={t.key}
                onClick={() => onPick(t.key)}
                className="text-left border border-gray-200 rounded-lg p-4 hover:border-emerald-300 hover:bg-emerald-50/30 transition"
              >
                <div className="flex items-start gap-3">
                  <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${catMeta.cls}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-gray-900 text-sm">{t.label}</h3>
                    <p className="text-xs text-gray-500">{catMeta.label}</p>
                    <p className="text-xs text-gray-600 mt-1 line-clamp-2">{t.description}</p>
                  </div>
                </div>
              </button>
            );
          })}
          {filtered.length === 0 && <div className="col-span-2 text-center text-sm text-gray-500 py-6">No matches.</div>}
        </div>
      </div>
    </div>
  );
}

function EditModal({ integrationKey, existing, onClose, onSaved }: {
  integrationKey: string;
  existing: IntegrationSummary | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [type, setType] = useState<IntegrationType | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showSecrets, setShowSecrets] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    fetch(`/api/admin/integrations/${integrationKey}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d?.type) {
          setType(d.type);
          if (d.integration) {
            setLabel(d.integration.label ?? '');
            setNotes(d.integration.notes ?? '');
            setIsActive(d.integration.is_active);
            const initial: Record<string, string> = {};
            for (const f of d.type.fields) {
              if (!f.secret) initial[f.name] = String(d.integration.non_secret_config[f.name] ?? '');
              else initial[f.name] = '';  // never prefill secret
            }
            setValues(initial);
          } else {
            setLabel(d.type.label);
          }
        }
      });
  }, [integrationKey]);

  async function reveal() {
    const res = await fetch(`/api/admin/integrations/${integrationKey}/reveal`, { method: 'POST' });
    if (res.ok) {
      const d = await res.json();
      setRevealed(d.values);
      setShowSecrets(true);
    } else {
      alert('Only the owner can reveal secrets.');
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setErr(null);
    try {
      // Drop empty secret fields so they don't wipe existing values on edit
      const fields: Record<string, unknown> = {};
      for (const f of type?.fields ?? []) {
        const v = values[f.name];
        if (f.secret && (v === '' || v === undefined)) continue;
        fields[f.name] = v;
      }
      const res = await fetch(`/api/admin/integrations/${integrationKey}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, notes, is_active: isActive, fields }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      onSaved();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error');
      setSaving(false);
    }
  }

  async function del() {
    if (!confirm('Delete this integration? This cannot be undone.')) return;
    const res = await fetch(`/api/admin/integrations/${integrationKey}`, { method: 'DELETE' });
    if (res.ok) onSaved();
    else alert('Only the owner can delete integrations.');
  }

  if (!type) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white rounded-xl max-w-xl w-full max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-6 border-b">
          <div>
            <h2 className="text-lg font-semibold">{existing ? 'Edit' : 'Add'} {type.label}</h2>
            <p className="text-xs text-gray-500">{type.description}</p>
          </div>
          <button type="button" onClick={onClose}><X className="w-4 h-4 text-gray-400" /></button>
        </div>

        <div className="overflow-y-auto p-6 space-y-4">
          {err && <div className="bg-red-50 border border-red-200 rounded px-3 py-2 text-sm text-red-700">{err}</div>}

          <Field label="Display label">
            <input value={label} onChange={e => setLabel(e.target.value)}
              placeholder={type.label}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>

          {existing && (
            <div className="bg-amber-50 border border-amber-200 rounded px-3 py-2 text-xs text-amber-800 flex items-center justify-between">
              <span>Secret fields left blank will keep their current value.</span>
              <button type="button" onClick={reveal} className="font-medium hover:underline flex items-center gap-1">
                {showSecrets ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                Reveal current
              </button>
            </div>
          )}

          {type.fields.map(f => (
            <Field key={f.name} label={`${f.label}${f.required ? ' *' : ''}`} help={f.help}>
              {f.type === 'textarea' ? (
                <textarea
                  required={f.required && !f.secret}
                  value={values[f.name] ?? ''}
                  onChange={e => setValues({ ...values, [f.name]: e.target.value })}
                  rows={3}
                  placeholder={f.placeholder}
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm font-mono"
                />
              ) : (
                <input
                  type={f.type === 'password' ? (showSecrets ? 'text' : 'password') : f.type}
                  required={f.required && !f.secret}
                  value={values[f.name] ?? ''}
                  onChange={e => setValues({ ...values, [f.name]: e.target.value })}
                  placeholder={f.secret && existing
                    ? (revealed ? String(revealed[f.name] ?? '') : '•••• (leave blank to keep)')
                    : f.placeholder}
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm font-mono"
                />
              )}
              {f.secret && revealed && revealed[f.name] !== undefined && revealed[f.name] !== null && (
                <p className="text-xs text-gray-500 mt-1">
                  Current: <code>{showSecrets ? String(revealed[f.name]) : '••••' + String(revealed[f.name]).slice(-4)}</code>
                </p>
              )}
            </Field>
          ))}

          <Field label="Notes">
            <textarea value={notes} onChange={e => setNotes(e.target.value)}
              rows={2}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isActive} onChange={e => setIsActive(e.target.checked)} />
            Active
          </label>
        </div>

        <div className="flex items-center justify-between p-6 border-t">
          {existing ? (
            <button type="button" onClick={del}
              className="inline-flex items-center gap-1 text-sm text-red-600 hover:underline">
              <Trash2 className="w-4 h-4" /> Delete
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded border border-gray-300 text-sm">Cancel</button>
            <button type="submit" disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
              {saving ? 'Saving…' : <><Check className="w-4 h-4" /> Save</>}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function AuditModal({ entries, onClose }: { entries: AuditEntry[]; onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl max-w-2xl w-full max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between p-6 border-b">
          <h2 className="text-lg font-semibold">Integrations audit log</h2>
          <button onClick={onClose}><X className="w-4 h-4 text-gray-400" /></button>
        </div>
        <div className="overflow-y-auto p-0">
          {entries.length === 0 ? (
            <div className="p-10 text-center text-sm text-gray-500">No audit entries yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="text-left px-4 py-2">When</th>
                  <th className="text-left px-4 py-2">Integration</th>
                  <th className="text-left px-4 py-2">Action</th>
                  <th className="text-left px-4 py-2">Actor</th>
                  <th className="text-left px-4 py-2">Detail</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(e => (
                  <tr key={e.id} className="border-t border-gray-100">
                    <td className="px-4 py-2 text-xs text-gray-500">{new Date(e.created_at).toLocaleString()}</td>
                    <td className="px-4 py-2 text-xs">{e.integration_key}</td>
                    <td className="px-4 py-2 text-xs">
                      <span className={`px-2 py-0.5 rounded text-xs ${
                        e.action === 'reveal' ? 'bg-amber-50 text-amber-700' :
                        e.action === 'deleted' ? 'bg-red-50 text-red-700' :
                        e.action === 'read_server' ? 'bg-blue-50 text-blue-700' :
                        'bg-emerald-50 text-emerald-700'
                      }`}>{e.action}</span>
                    </td>
                    <td className="px-4 py-2 text-xs text-gray-600">{e.actor_username ?? e.called_from ?? '—'}</td>
                    <td className="px-4 py-2 text-xs text-gray-500">
                      {e.changed_fields?.length ? e.changed_fields.join(', ') : (e.request_ip ?? '')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-gray-700 mb-1">{label}</span>
      {children}
      {help && <p className="text-xs text-gray-500 mt-1">{help}</p>}
    </label>
  );
}
