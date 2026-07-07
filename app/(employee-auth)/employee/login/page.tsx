'use client';

// Employee personal-portal login. PIN-only.
// IMPORTANT: this only mints a session — it does NOT clock the employee in.
// Clock-in only happens at the shared /clock-terminal kiosk.

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

const PIN_DEBOUNCE_MS = 900;

export default function EmployeePinLoginPage() {
  const router = useRouter();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Debounce timer for auto-verify. Without this, a 5- or 6-digit PIN would
  // fire `verify('1234')` 200ms after the 4th tap and fail before the user
  // finished typing.
  const verifyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearVerifyTimer = () => {
    if (verifyTimer.current) {
      clearTimeout(verifyTimer.current);
      verifyTimer.current = null;
    }
  };

  // Hardware-keyboard support (digits, Backspace, Enter).
  useEffect(() => {
    if (loading) return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        tap(e.key);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        clearVerifyTimer();
        setPin((p) => p.slice(0, -1));
        setError('');
      } else if (e.key === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        clearVerifyTimer();
        verify(pin);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, pin]);

  function tap(d: string) {
    if (pin.length >= 6) return;
    setError('');
    const next = pin + d;
    setPin(next);
    clearVerifyTimer();
    if (next.length >= 4) {
      // Verify immediately at 6 digits (no more typing possible); otherwise
      // wait until the user stops tapping for ~900ms.
      if (next.length === 6) {
        verify(next);
      } else {
        verifyTimer.current = setTimeout(() => {
          verifyTimer.current = null;
          verify(next);
        }, PIN_DEBOUNCE_MS);
      }
    }
  }

  async function verify(p: string) {
    setLoading(true);
    try {
      const res = await fetch('/api/auth/employee-pin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: p }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Invalid PIN');
        setPin('');
        setLoading(false);
        return;
      }
      router.push(data.redirectTo ?? '/employee');
    } catch {
      setError('Network error. Try again.');
      setPin('');
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/logo-color.png" alt="Cummin Landscape Supply" className="h-12 mx-auto mb-4 object-contain" />
          <h1 className="text-2xl font-bold text-gray-900">Employee Sign-In</h1>
          <p className="text-sm text-gray-500 mt-1">Enter your PIN to access your dashboard.</p>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 space-y-5">
          {/* PIN display */}
          <div
            className="mx-auto w-full max-w-[14rem] h-14 rounded-xl bg-gray-100 border border-gray-200 flex items-center justify-center text-3xl font-bold tracking-[0.4em] text-indigo-600 tabular-nums select-none"
            aria-label="PIN entry"
          >
            {'*'.repeat(pin.length)}
          </div>

          {error && <p className="text-center text-red-600 text-sm">{error}</p>}
          {loading && (
            <p className="flex items-center justify-center gap-2 text-indigo-600 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" /> Verifying...
            </p>
          )}

          {/* Pad */}
          <div className="grid grid-cols-3 gap-2">
            {['1','2','3','4','5','6','7','8','9','','0','⌫'].map((key) => (
              <button
                key={key || 'blank'}
                onClick={() =>
                  key === '⌫'
                    ? (clearVerifyTimer(), setPin((p) => p.slice(0, -1)), setError(''))
                    : key
                    ? tap(key)
                    : null
                }
                disabled={loading || !key}
                className={cn(
                  'h-14 rounded-xl text-2xl font-bold transition-all',
                  !key
                    ? 'invisible'
                    : key === '⌫'
                    ? 'bg-gray-100 hover:bg-gray-200 text-gray-600'
                    : 'bg-gray-100 hover:bg-gray-200 active:bg-indigo-100 active:scale-95 text-gray-900',
                )}
              >
                {key}
              </button>
            ))}
          </div>

          <p className="text-center text-xs text-gray-400 pt-2">
            Signing in here does <span className="font-semibold">not</span> clock you in.
            <br />
            Use the on-site terminal for clock-in/out.
          </p>
        </div>

        <p className="text-center text-xs text-gray-400 mt-6">
          Manager?{' '}
          <a href="/login" className="text-indigo-600 hover:text-indigo-700 underline">
            Sign in with your username
          </a>
        </p>
      </div>
    </div>
  );
}
