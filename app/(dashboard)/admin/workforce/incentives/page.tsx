'use client';

// Incentives admin — leaderboard, rules, rewards catalog, redemption queue.
// Owner/admin only.

import { useState, useEffect, useCallback } from 'react';
import { Trophy, Gift, Settings, Inbox, Plus, Check, X, Loader2, Sparkles, Coins } from 'lucide-react';

interface LeaderboardEntry {
  employee_id: number;
  employee_name: string;
  total_points: number;
  earned_this_period: number;
  rank: number;
}
interface Rule {
  id: number;
  rule_code: string;
  trigger_type: string;
  label: string;
  points: number;
  cooldown_sec: number;
  active: boolean;
}
interface Reward {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  reward_type: string;
  points_cost: number;
  cash_value: number | null;
  pto_hours: number | null;
  active: boolean;
}
interface Redemption {
  id: number;
  employee_id: number;
  employee_name: string;
  reward_id: number;
  reward_name: string;
  points_cost: number;
  status: string;
  notes: string | null;
  created_at: string;
}
interface Employee { id: number; first_name: string; last_name: string; }

type Tab = 'leaderboard' | 'rules' | 'rewards' | 'redemptions';

export default function IncentivesPage() {
  const [tab, setTab] = useState<Tab>('leaderboard');
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [pending, setPending] = useState<Redemption[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAward, setShowAward] = useState(false);
  const [showReward, setShowReward] = useState(false);
  const [sweeping, setSweeping] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    const [oRes, rRes, wRes, eRes] = await Promise.all([
      fetch('/api/workforce/incentives').then((r) => r.json()),
      fetch('/api/workforce/incentives/rules').then((r) => r.json()),
      fetch('/api/workforce/incentives/rewards').then((r) => r.json()),
      fetch('/api/workforce/employees').then((r) => r.json()),
    ]);
    setLeaderboard(oRes.leaderboard ?? []);
    setPending(oRes.pending_redemptions ?? []);
    setRules(rRes.rules ?? []);
    setRewards(wRes.rewards ?? []);
    setEmployees(eRes.employees ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  async function runSweep() {
    setSweeping(true);
    const res = await fetch('/api/workforce/incentives', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'sweep_no_incident' }),
    }).then((r) => r.json());
    setSweeping(false);
    alert(`Sweep done. Awarded ${res.awarded_count} employee(s), total ${res.total_points} pts.`);
    refresh();
  }

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex justify-between items-start mb-6">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy flex items-center gap-2">
            <Coins className="w-6 h-6 text-amber-500" /> Incentives
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Points reward on-time clock-ins, briefings, kudos, and incident-free weeks. Employees redeem for gift cards, PTO, lunch, or cash bonuses.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setShowAward(true)} className="inline-flex items-center gap-2 px-3 py-2 bg-amber-500 text-white text-sm rounded-lg hover:bg-amber-600">
            <Plus className="w-4 h-4" /> Award points
          </button>
          <button onClick={runSweep} disabled={sweeping} className="inline-flex items-center gap-2 px-3 py-2 bg-white border border-gray-300 text-gray-700 text-sm rounded-lg hover:bg-gray-50 disabled:opacity-50">
            <Sparkles className="w-4 h-4" /> {sweeping ? 'Sweeping...' : 'Run weekly sweep'}
          </button>
        </div>
      </div>

      <div className="flex gap-1 mb-4 border-b border-gray-200">
        <TabBtn active={tab === 'leaderboard'} onClick={() => setTab('leaderboard')} icon={<Trophy className="w-4 h-4" />}>Leaderboard</TabBtn>
        <TabBtn active={tab === 'redemptions'} onClick={() => setTab('redemptions')} icon={<Inbox className="w-4 h-4" />} count={pending.length}>Redemptions</TabBtn>
        <TabBtn active={tab === 'rewards'} onClick={() => setTab('rewards')} icon={<Gift className="w-4 h-4" />}>Catalog</TabBtn>
        <TabBtn active={tab === 'rules'} onClick={() => setTab('rules')} icon={<Settings className="w-4 h-4" />}>Rules</TabBtn>
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>
      ) : tab === 'leaderboard' ? (
        <LeaderboardTab entries={leaderboard} />
      ) : tab === 'redemptions' ? (
        <RedemptionsTab pending={pending} onChange={refresh} />
      ) : tab === 'rewards' ? (
        <RewardsTab rewards={rewards} onChange={refresh} onAdd={() => setShowReward(true)} />
      ) : (
        <RulesTab rules={rules} onChange={refresh} />
      )}

      {showAward && <AwardModal employees={employees} onClose={() => setShowAward(false)} onSent={() => { setShowAward(false); refresh(); }} />}
      {showReward && <RewardModal onClose={() => setShowReward(false)} onSent={() => { setShowReward(false); refresh(); }} />}
    </div>
  );
}

function TabBtn({ active, onClick, icon, count, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; count?: number; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-2 px-4 py-2 text-sm border-b-2 ${active ? 'border-amber-500 text-amber-700 font-semibold' : 'border-transparent text-gray-600 hover:text-gray-900'}`}
    >
      {icon} {children}
      {count !== undefined && count > 0 && (
        <span className="px-1.5 py-0.5 bg-amber-500 text-white text-xs rounded-full">{count}</span>
      )}
    </button>
  );
}

function LeaderboardTab({ entries }: { entries: LeaderboardEntry[] }) {
  if (entries.length === 0) {
    return <div className="text-center py-12 text-gray-500 border-2 border-dashed border-gray-200 rounded-lg">No points awarded yet. Wait for the first on-time clock-in or run the weekly sweep.</div>;
  }
  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-gray-50">
          <tr>
            <th className="px-4 py-2 text-left font-medium text-gray-600 w-12">#</th>
            <th className="px-4 py-2 text-left font-medium text-gray-600">Employee</th>
            <th className="px-4 py-2 text-right font-medium text-gray-600">Earned (30d)</th>
            <th className="px-4 py-2 text-right font-medium text-gray-600">Balance</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.employee_id} className="border-t border-gray-100">
              <td className="px-4 py-2 font-bold text-gray-400">{e.rank}</td>
              <td className="px-4 py-2 font-medium">{e.employee_name}</td>
              <td className="px-4 py-2 text-right text-amber-600 font-semibold">+{e.earned_this_period}</td>
              <td className="px-4 py-2 text-right font-bold">{e.total_points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RedemptionsTab({ pending, onChange }: { pending: Redemption[]; onChange: () => void }) {
  async function decide(id: number, action: 'approve' | 'reject' | 'fulfill', notes?: string) {
    const res = await fetch(`/api/workforce/incentives/redemptions/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, notes }),
    }).then((r) => r.json());
    if (!res.ok && res.error) alert(`Could not ${action}: ${res.error}`);
    onChange();
  }
  if (pending.length === 0) return <div className="text-center py-12 text-gray-500 border-2 border-dashed border-gray-200 rounded-lg">No pending redemptions.</div>;
  return (
    <div className="space-y-2">
      {pending.map((r) => (
        <div key={r.id} className="bg-white border border-gray-200 rounded-lg p-4 flex items-center justify-between">
          <div>
            <div className="font-medium">{r.employee_name} → <span className="text-amber-600">{r.reward_name}</span></div>
            <div className="text-xs text-gray-500">{r.points_cost} pts · {new Date(r.created_at).toLocaleString()}</div>
            {r.notes && <div className="text-xs text-gray-600 mt-1">Note: {r.notes}</div>}
          </div>
          <div className="flex gap-2">
            <button onClick={() => decide(r.id, 'approve')} className="inline-flex items-center gap-1 px-3 py-1.5 bg-green-600 text-white text-xs rounded-lg hover:bg-green-700"><Check className="w-3 h-3" /> Approve</button>
            <button onClick={() => decide(r.id, 'reject', prompt('Reject reason?') ?? undefined)} className="inline-flex items-center gap-1 px-3 py-1.5 bg-gray-200 text-gray-700 text-xs rounded-lg hover:bg-gray-300"><X className="w-3 h-3" /> Reject</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function RewardsTab({ rewards, onChange, onAdd }: { rewards: Reward[]; onChange: () => void; onAdd: () => void }) {
  async function toggle(r: Reward) {
    await fetch('/api/workforce/incentives/rewards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...r, active: !r.active }),
    });
    onChange();
  }
  return (
    <div>
      <div className="flex justify-end mb-3">
        <button onClick={onAdd} className="inline-flex items-center gap-2 px-3 py-1.5 bg-amber-500 text-white text-sm rounded-lg hover:bg-amber-600"><Plus className="w-4 h-4" /> Add reward</button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {rewards.map((r) => (
          <div key={r.id} className={`border rounded-lg p-4 ${r.active ? 'bg-white border-gray-200' : 'bg-gray-50 border-gray-200 opacity-60'}`}>
            <div className="flex justify-between items-start mb-1">
              <div className="font-semibold">{r.name}</div>
              <span className="text-amber-600 font-bold">{r.points_cost} pts</span>
            </div>
            <div className="text-xs text-gray-500 uppercase tracking-wide">{r.reward_type.replace('_', ' ')}</div>
            {r.description && <p className="text-sm text-gray-700 mt-2">{r.description}</p>}
            <div className="flex justify-between items-center mt-3 text-xs text-gray-500">
              <div>
                {r.cash_value && <span>${r.cash_value} value</span>}
                {r.pto_hours && <span>{r.pto_hours}h PTO</span>}
              </div>
              <button onClick={() => toggle(r)} className="text-xs underline">{r.active ? 'Deactivate' : 'Activate'}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function RulesTab({ rules, onChange }: { rules: Rule[]; onChange: () => void }) {
  async function save(rule: Rule, patch: Partial<Rule>) {
    await fetch('/api/workforce/incentives/rules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...rule, ...patch }),
    });
    onChange();
  }
  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-gray-50">
          <tr>
            <th className="px-4 py-2 text-left font-medium text-gray-600">Rule</th>
            <th className="px-4 py-2 text-left font-medium text-gray-600">Trigger</th>
            <th className="px-4 py-2 text-right font-medium text-gray-600">Points</th>
            <th className="px-4 py-2 text-right font-medium text-gray-600">Cooldown</th>
            <th className="px-4 py-2 text-center font-medium text-gray-600">Active</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id} className="border-t border-gray-100">
              <td className="px-4 py-2">
                <div className="font-medium">{r.label}</div>
                <div className="text-xs text-gray-500">{r.rule_code}</div>
              </td>
              <td className="px-4 py-2 text-xs text-gray-600">{r.trigger_type}</td>
              <td className="px-4 py-2 text-right">
                <input type="number" defaultValue={r.points} onBlur={(e) => save(r, { points: Number(e.target.value) })} className="w-20 px-2 py-1 border border-gray-300 rounded text-right text-sm" />
              </td>
              <td className="px-4 py-2 text-right text-xs text-gray-500">{r.cooldown_sec > 0 ? `${Math.round(r.cooldown_sec / 3600)}h` : '—'}</td>
              <td className="px-4 py-2 text-center">
                <input type="checkbox" defaultChecked={r.active} onChange={(e) => save(r, { active: e.target.checked })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AwardModal({ employees, onClose, onSent }: { employees: Employee[]; onClose: () => void; onSent: () => void }) {
  const [form, setForm] = useState({ employee_id: employees[0]?.id ?? 0, points: 10, reason: '' });
  const [saving, setSaving] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch('/api/workforce/incentives', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'award', ...form, trigger: 'manager_award' }),
    });
    setSaving(false);
    onSent();
  }
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-md w-full">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold flex items-center gap-2"><Coins className="w-5 h-5 text-amber-500" /> Award points</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3">
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Employee</span>
            <select value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}
            </select>
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Points</span>
            <input type="number" value={form.points} onChange={(e) => setForm({ ...form, points: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Reason</span>
            <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="Why? (shows on ledger)" required />
          </label>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-amber-500 text-white text-sm rounded-lg hover:bg-amber-600 disabled:opacity-50">
              {saving ? 'Saving...' : 'Award'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RewardModal({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [form, setForm] = useState({
    slug: '',
    name: '',
    description: '',
    reward_type: 'gift_card',
    points_cost: 100,
    cash_value: 0,
    pto_hours: 0,
  });
  const [saving, setSaving] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch('/api/workforce/incentives/rewards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...form,
        cash_value: form.cash_value || null,
        pto_hours: form.pto_hours || null,
      }),
    });
    setSaving(false);
    onSent();
  }
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-md w-full">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold flex items-center gap-2"><Gift className="w-5 h-5 text-amber-500" /> Add reward</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3">
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Slug (unique)</span>
            <input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Name</span>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Description</span>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm block">
              <span className="text-gray-600 block mb-1">Type</span>
              <select value={form.reward_type} onChange={(e) => setForm({ ...form, reward_type: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                <option value="gift_card">Gift card</option>
                <option value="pto_hours">PTO hours</option>
                <option value="lunch">Lunch</option>
                <option value="cash_bonus">Cash bonus</option>
                <option value="swag">Swag</option>
                <option value="custom">Custom</option>
              </select>
            </label>
            <label className="text-sm block">
              <span className="text-gray-600 block mb-1">Points cost</span>
              <input type="number" value={form.points_cost} onChange={(e) => setForm({ ...form, points_cost: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
            </label>
            <label className="text-sm block">
              <span className="text-gray-600 block mb-1">Cash value $</span>
              <input type="number" step="0.01" value={form.cash_value} onChange={(e) => setForm({ ...form, cash_value: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
            <label className="text-sm block">
              <span className="text-gray-600 block mb-1">PTO hours</span>
              <input type="number" step="0.25" value={form.pto_hours} onChange={(e) => setForm({ ...form, pto_hours: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
          </div>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-amber-500 text-white text-sm rounded-lg hover:bg-amber-600 disabled:opacity-50">
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
