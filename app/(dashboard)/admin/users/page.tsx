'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Users, Plus, Pencil, Trash2, Shield, ShieldCheck, X, Check,
  RefreshCw, UserPlus, Eye, EyeOff, ChevronDown,
  FileText, Truck, DollarSign, Settings, User,
} from 'lucide-react';

interface User {
  id: number;
  username: string;
  role: string;
  display_name: string;
  is_active: boolean;
  created_at: string;
  last_login: string | null;
}

const ROLES = [
  {
    value: 'owner',
    label: 'Owner',
    description: 'Full access to all modules and admin settings',
    color: 'bg-blue-100 text-blue-700 border-blue-200',
    icon: ShieldCheck,
    modules: ['Command Center', 'CFO', 'COO', 'CMO', 'AI', 'Admin'],
  },
  {
    value: 'admin',
    label: 'Admin',
    description: 'Command Center + user management',
    color: 'bg-indigo-100 text-indigo-700 border-indigo-200',
    icon: Shield,
    modules: ['Command Center (all)', 'Admin'],
  },
  {
    value: 'billing',
    label: 'Billing',
    description: 'AP tools: bills, POs, reconciliation, ACH',
    color: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    icon: DollarSign,
    modules: ['PO Verification', 'Open Bills', 'Reconciliation', 'Bank Recon', 'ACH Export', 'POs to Bill', 'Landed Cost', 'Email To-Do', 'Subcontractor'],
  },
  {
    value: 'operations',
    label: 'Operations',
    description: 'Logistics: dispatch, deliveries, cases',
    color: 'bg-amber-100 text-amber-700 border-amber-200',
    icon: Truck,
    modules: ['Command Center (dashboard)', 'Cases', 'Email To-Do'],
  },
  {
    value: 'employee',
    label: 'Employee',
    description: 'Employee portal only: clock in/out, schedule, pay stubs',
    color: 'bg-teal-100 text-teal-700 border-teal-200',
    icon: User,
    modules: ['Employee Portal'],
  },
];

function getRoleConfig(role: string) {
  return ROLES.find(r => r.value === role) || ROLES[1];
}

function formatDate(d: string | null) {
  if (!d) return 'Never';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function timeAgo(d: string | null) {
  if (!d) return 'Never';
  const diff = Date.now() - new Date(d).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(d);
}

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [showPasswords, setShowPasswords] = useState(false);

  // Form state
  const [formUsername, setFormUsername] = useState('');
  const [formDisplayName, setFormDisplayName] = useState('');
  const [formRole, setFormRole] = useState('billing');
  const [formPassword, setFormPassword] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/users');
      if (!res.ok) {
        if (res.status === 403) { setError('Only owners can manage users.'); setLoading(false); return; }
        throw new Error('Failed to load users');
      }
      setUsers(await res.json());
    } catch {
      setError('Failed to load users. Make sure the users table has been set up.');
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchUsers(); }, [fetchUsers]);

  function resetForm() {
    setFormUsername(''); setFormDisplayName(''); setFormRole('billing');
    setFormPassword(''); setFormActive(true); setEditingUser(null); setShowForm(false);
  }

  function openEdit(user: User) {
    setEditingUser(user); setFormUsername(user.username); setFormDisplayName(user.display_name);
    setFormRole(user.role); setFormPassword(''); setFormActive(user.is_active); setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setSuccess(''); setSaving(true);
    try {
      if (editingUser) {
        const body: Record<string, unknown> = {
          id: editingUser.id, display_name: formDisplayName, role: formRole, is_active: formActive,
        };
        if (formPassword) body.password = formPassword;
        const res = await fetch('/api/admin/users', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!res.ok) { const data = await res.json(); throw new Error(data.error || 'Update failed'); }
        setSuccess(`Updated ${formDisplayName}`);
      } else {
        if (!formPassword) { setError('Password is required for new users'); setSaving(false); return; }
        const res = await fetch('/api/admin/users', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: formUsername.toLowerCase().trim(), password: formPassword, role: formRole, display_name: formDisplayName.trim() }),
        });
        if (!res.ok) { const data = await res.json(); throw new Error(data.error || 'Create failed'); }
        setSuccess(`Created user ${formUsername}`);
      }
      resetForm(); fetchUsers();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  async function handleDelete(user: User) {
    if (!confirm(`Delete user "${user.display_name}" (${user.username})? This cannot be undone.`)) return;
    setError('');
    const res = await fetch('/api/admin/users', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: user.id }) });
    if (res.ok) { setSuccess(`Deleted ${user.username}`); fetchUsers(); }
    else { setError('Failed to delete user'); }
  }

  async function handleToggleActive(user: User) {
    const res = await fetch('/api/admin/users', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: user.id, is_active: !user.is_active }),
    });
    if (res.ok) { fetchUsers(); setSuccess(`${user.display_name} ${user.is_active ? 'disabled' : 'enabled'}`); }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
              <Users className="w-5 h-5 text-blue-600" />
            </div>
            Users & Permissions
          </h1>
          <p className="text-sm text-gray-500 mt-1">Manage team access to the CAO dashboard</p>
        </div>
        <button
          onClick={() => { resetForm(); setShowForm(true); }}
          className="px-4 py-2.5 text-sm text-white bg-blue-600 rounded-xl hover:bg-blue-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <UserPlus className="w-4 h-4" /> Add User
        </button>
      </div>

      {/* Messages */}
      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}
      {success && (
        <div className="text-sm text-green-600 bg-green-50 border border-green-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {success}
          <button onClick={() => setSuccess('')} className="ml-2"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Add/Edit Form */}
      {showForm && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-gray-900 mb-5">
            {editingUser ? `Edit ${editingUser.display_name}` : 'Add New User'}
          </h2>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Username</label>
                <input
                  type="text" value={formUsername} onChange={(e) => setFormUsername(e.target.value)}
                  disabled={!!editingUser} placeholder="e.g. ariel"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 disabled:text-gray-500 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Display Name</label>
                <input
                  type="text" value={formDisplayName} onChange={(e) => setFormDisplayName(e.target.value)}
                  placeholder="e.g. Ariel Gibbs"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
                Password {editingUser && <span className="text-gray-400 normal-case">(leave blank to keep current)</span>}
              </label>
              <div className="relative">
                <input
                  type={showPasswords ? 'text' : 'password'} value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)} placeholder={editingUser ? 'Leave blank to keep current' : 'Set password'}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm pr-10 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                  required={!editingUser}
                />
                <button type="button" onClick={() => setShowPasswords(!showPasswords)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                  {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Role selection cards */}
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-2 uppercase tracking-wide">Role</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {ROLES.map(role => {
                  const Icon = role.icon;
                  const isSelected = formRole === role.value;
                  return (
                    <button
                      key={role.value} type="button"
                      onClick={() => setFormRole(role.value)}
                      className={`text-left p-4 rounded-xl border-2 transition-all ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/50 shadow-sm'
                          : 'border-gray-200 hover:border-gray-300 bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${role.color}`}>
                          <Icon className="w-3 h-3" /> {role.label}
                        </span>
                        {isSelected && <Check className="w-4 h-4 text-blue-500 ml-auto" />}
                      </div>
                      <p className="text-xs text-gray-500 mt-1">{role.description}</p>
                      <div className="flex flex-wrap gap-1 mt-2">
                        {role.modules.map(m => (
                          <span key={m} className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">{m}</span>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {editingUser && (
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={formActive} onChange={(e) => setFormActive(e.target.checked)}
                  className="rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                Account is active
              </label>
            )}

            <div className="flex gap-3 pt-2">
              <button type="submit" disabled={saving}
                className="px-5 py-2.5 text-sm text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2 shadow-sm transition-colors">
                <Check className="w-4 h-4" /> {saving ? 'Saving...' : editingUser ? 'Update User' : 'Create User'}
              </button>
              <button type="button" onClick={resetForm}
                className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200 transition-colors">
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Users List */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading users...</span>
          </div>
        ) : users.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <Users className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No users found</p>
            <p className="text-sm mt-1">Click "Add User" to create the first account.</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {users.map((user) => {
              const roleCfg = getRoleConfig(user.role);
              const Icon = roleCfg.icon;
              return (
                <div key={user.id} className={`flex items-center gap-4 px-5 py-4 hover:bg-gray-50/50 transition-colors ${!user.is_active ? 'opacity-50' : ''}`}>
                  {/* Avatar */}
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold ${
                    user.role === 'owner' ? 'bg-blue-100 text-blue-700' :
                    user.role === 'admin' ? 'bg-indigo-100 text-indigo-700' :
                    user.role === 'billing' ? 'bg-emerald-100 text-emerald-700' :
                    'bg-amber-100 text-amber-700'
                  }`}>
                    {user.display_name.charAt(0).toUpperCase()}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-gray-900">{user.display_name}</span>
                      <span className="text-xs text-gray-400 font-mono">@{user.username}</span>
                      {!user.is_active && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-100 text-red-600 font-medium">Disabled</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${roleCfg.color}`}>
                        <Icon className="w-2.5 h-2.5" /> {roleCfg.label}
                      </span>
                      <span className="text-xs text-gray-400">
                        Last login: {timeAgo(user.last_login)}
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleToggleActive(user)}
                      className={`p-2 rounded-lg transition-colors ${
                        user.is_active
                          ? 'text-gray-400 hover:text-amber-600 hover:bg-amber-50'
                          : 'text-gray-400 hover:text-green-600 hover:bg-green-50'
                      }`}
                      title={user.is_active ? 'Disable' : 'Enable'}
                    >
                      {user.is_active ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                    <button
                      onClick={() => openEdit(user)}
                      className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                      title="Edit"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(user)}
                      className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                      title="Delete"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Role Reference */}
      <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
          <Settings className="w-4 h-4 text-gray-400" /> Role Permissions Reference
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {ROLES.map(role => {
            const Icon = role.icon;
            return (
              <div key={role.value} className="bg-white rounded-xl border border-gray-200 p-3">
                <div className="flex items-center gap-2 mb-2">
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${role.color}`}>
                    <Icon className="w-3 h-3" /> {role.label}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mb-2">{role.description}</p>
                <div className="flex flex-wrap gap-1">
                  {role.modules.map(m => (
                    <span key={m} className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">{m}</span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
