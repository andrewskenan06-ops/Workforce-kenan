'use client';

import { useState } from 'react';
import { Lock, CheckCircle, AlertCircle, Bell, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export default function EmployeeSettingsPage() {
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);

  async function handleChangePin(e: React.FormEvent) {
    e.preventDefault();
    setResult(null);

    if (newPin !== confirmPin) {
      setResult({ success: false, message: 'PINs do not match' });
      return;
    }
    if (!/^\d{3,6}$/.test(newPin)) {
      setResult({ success: false, message: 'PIN must be 3-6 digits' });
      return;
    }

    setSaving(true);
    try {
      // Server derives employee from the session; current_pin must match THIS employee.
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'change_own_pin', current_pin: currentPin, new_pin: newPin }),
      });
      const data = await res.json();

      if (data.success) {
        setResult({ success: true, message: 'PIN changed successfully' });
        setCurrentPin('');
        setNewPin('');
        setConfirmPin('');
      } else {
        setResult({ success: false, message: data.error ?? 'Failed to change PIN' });
      }
    } catch {
      setResult({ success: false, message: 'Network error' });
    }
    setSaving(false);
  }

  return (
    <div className="space-y-6 pb-20 lg:pb-0 max-w-md">
      <h1 className="text-lg font-bold text-gray-900">Settings</h1>

      {/* Change PIN */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-center gap-2 mb-4">
          <Lock className="w-5 h-5 text-teal-600" />
          <h2 className="font-semibold text-gray-900">Change Clock-In PIN</h2>
        </div>

        <form onSubmit={handleChangePin} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Current PIN</label>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={currentPin}
              onChange={e => setCurrentPin(e.target.value.replace(/\D/g, ''))}
              placeholder="Enter current PIN"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono tracking-widest"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">New PIN</label>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={newPin}
              onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))}
              placeholder="3-6 digits"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono tracking-widest"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Confirm New PIN</label>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={confirmPin}
              onChange={e => setConfirmPin(e.target.value.replace(/\D/g, ''))}
              placeholder="Confirm PIN"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono tracking-widest"
            />
          </div>

          {result && (
            <div className={cn('flex items-center gap-2 text-sm p-2 rounded-lg',
              result.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>
              {result.success ? <CheckCircle className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
              {result.message}
            </div>
          )}

          <button
            type="submit"
            disabled={saving || !currentPin || !newPin || !confirmPin}
            className="w-full py-2.5 bg-teal-600 text-white rounded-lg font-medium hover:bg-teal-700 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
            Change PIN
          </button>
        </form>
      </div>

      {/* Notification preferences — placeholder for future */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-center gap-2 mb-3">
          <Bell className="w-5 h-5 text-teal-600" />
          <h2 className="font-semibold text-gray-900">Notifications</h2>
        </div>
        <p className="text-sm text-gray-500">Notification preferences will be available here.</p>
      </div>
    </div>
  );
}
