'use client';

import { useState, useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { BriefingVideoPlayer } from '@/components/workforce/briefing-video-player';
import { useBranding, brandStyle } from '@/lib/workforce/use-branding';
import { formatDateSafe } from '@/lib/dates';
import { useDeviceGuard } from '@/lib/devices/use-device-guard';
import { DeviceBlockScreen, DeviceLoadingScreen } from '@/components/devices/device-block-screen';

type Phase = 'pin' | 'approval' | 'lateness_ack' | 'status' | 'briefing' | 'task' | 'done' | 'error';

interface PendingTask {
  assignment_id: number;
  task_id: number;
  title: string;
  description: string | null;
  due_date: string | null;
  // Rich content (mirrors briefings — present after migration 043).
  content_type?: 'text' | 'video' | 'audio' | 'mixed';
  text_content?: string | null;
  video_url?: string | null;
  video_playback_id?: string | null;
  audio_url?: string | null;
  interaction_type?: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  interaction_prompt?: string | null;
}

interface ApprovalEntry {
  id: number;
  entry_date: string;
  regular_hours: number;
  overtime_hours: number;
  break_hours: number;
  total_hours: number;
  disputed_at: string | null;
  dispute_reason: string | null;
  is_incomplete?: boolean;
  clock_in_time?: string | null;
  clock_out_time?: string | null;
  break_segments?: Array<{ start: string; end: string }>;
}

interface ApprovalGate {
  approved: boolean;
  reason: string;
  entry: ApprovalEntry | null;
  yesterday: string;
}

interface EmployeeInfo {
  id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  photo_url: string | null;
}

interface BriefingItem {
  id: number;
  title: string;
  content_type: string;
  text_content: string | null;
  video_url: string | null;
  video_playback_id?: string | null;
  audio_url: string | null;
  interaction_type: string;
  interaction_prompt: string | null;
  interaction_config: Record<string, unknown>;
  gates_clock_in: boolean;
  completion: { interaction_passed: boolean | null } | null;
}

interface PositionChoice {
  payroll_item_regular_id: number;
  payroll_item_overtime_id: number | null;
  name: string;
  is_primary: boolean;
}

interface ScheduledShift {
  schedule_id: number;
  scheduled_start_at: string;
  scheduled_end_at: string;
  start_time: string;
  end_time: string;
  location_id: number | null;
  location_name: string | null;
}

function fmtShiftTime(hms: string): string {
  const [hh, mm] = hms.split(':').map(Number);
  const ampm = hh < 12 ? 'a' : 'p';
  const h12 = hh % 12 || 12;
  return `${h12}:${String(mm).padStart(2, '0')}${ampm}`;
}

const RESET_DELAY = 8000; // 8 seconds then back to PIN

function ClockTerminalInner() {
  const branding = useBranding();
  const [phase, setPhase] = useState<Phase>('pin');
  const [pin, setPin] = useState('');
  const [forgotPinOpen, setForgotPinOpen] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [employee, setEmployee] = useState<EmployeeInfo | null>(null);
  const [isClockedIn, setIsClockedIn] = useState(false);
  const [isOnBreak, setIsOnBreak] = useState(false);
  const [hoursToday, setHoursToday] = useState(0);
  const [briefings, setBriefings] = useState<BriefingItem[]>([]);
  const [briefingIdx, setBriefingIdx] = useState(0);
  const [pendingTasks, setPendingTasks] = useState<PendingTask[]>([]);
  const [taskIdx, setTaskIdx] = useState(0);
  const [approvalGate, setApprovalGate] = useState<ApprovalGate | null>(null);
  const [shiftReminder, setShiftReminder] = useState<ScheduledShift | null>(null);
  const [shiftConfirmOpen, setShiftConfirmOpen] = useState(false);
  // Multi-position picker. Populated by verify_pin when the employee has
  // allow_multiple_positions=true and at least one role to pick. Pre-select
  // the last-used one (server-resolved from their most recent clock_in).
  const [positions, setPositions] = useState<PositionChoice[]>([]);
  const [selectedPositionId, setSelectedPositionId] = useState<number | null>(null);
  const [disputeMode, setDisputeMode] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');
  const [doneMessage, setDoneMessage] = useState('');
  // Lateness coaching, shown as its own phase BEFORE the punch commits so the
  // employee can't reflex-tap through and have the punch already saved.
  const [latenessAck, setLatenessAck] = useState<{ message: string; tone: 'gentle' | 'firm'; tardyMinutes: number | null } | null>(null);
  // Forced read-time before the lateness "I understand" button enables. Stops
  // people from reflex-tapping through the coaching message.
  const LATENESS_ACK_DELAY_S = 5;
  const [latenessAckCountdown, setLatenessAckCountdown] = useState(0);
  // TTS mute toggle for the lateness ack. Persisted in localStorage so a kiosk
  // operator can silence it once and have it stick. Temporary — voice quality
  // will improve once we move to a paid TTS or better OS voices.
  const [ttsMuted, setTtsMuted] = useState(false);
  useEffect(() => {
    try {
      setTtsMuted(localStorage.getItem('kiosk_tts_muted') === '1');
    } catch { /* noop */ }
  }, []);
  const toggleTtsMuted = () => {
    setTtsMuted((m) => {
      const next = !m;
      try { localStorage.setItem('kiosk_tts_muted', next ? '1' : '0'); } catch { /* noop */ }
      if (next) {
        try { window.speechSynthesis.cancel(); } catch { /* noop */ }
      }
      return next;
    });
  };
  const [currentTime, setCurrentTime] = useState(new Date());
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Pending PIN auto-verify timer. Debounces tapping so we don't fire a
  // partial PIN before the user finishes (5- and 6-digit PINs were getting
  // "Invalid PIN" on the 4th tap before).
  const pinVerifyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const PIN_DEBOUNCE_MS = 900;

  // Live clock
  useEffect(() => {
    const t = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Auto-reset on done/error/status phases.
  useEffect(() => {
    if (phase === 'done') {
      resetTimer.current = setTimeout(goToPin, RESET_DELAY);
    }
    if (phase === 'error') {
      resetTimer.current = setTimeout(goToPin, RESET_DELAY);
    }
    // Also reset if stuck on status for 60 seconds (walked away)
    if (phase === 'status') {
      resetTimer.current = setTimeout(goToPin, 60000);
    }
    return () => { if (resetTimer.current) clearTimeout(resetTimer.current); };
  }, [phase]);

  // Countdown that gates the lateness "I understand" button so employees can't
  // reflex-tap past the message.
  useEffect(() => {
    if (phase !== 'lateness_ack' || !latenessAck) return;
    setLatenessAckCountdown(LATENESS_ACK_DELAY_S);
    const t = setInterval(() => {
      setLatenessAckCountdown((n) => {
        if (n <= 1) { clearInterval(t); return 0; }
        return n - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [phase, latenessAck]);

  // Speak the lateness message aloud when the ack screen opens. Primary path:
  // AWS Polly Matthew (neural) via /api/tts/polly — much more natural than the
  // OS voices. Fallback: browser speechSynthesis if Polly is unreachable
  // (offline kiosk, AWS down) so the message still gets spoken.
  useEffect(() => {
    if (phase !== 'lateness_ack' || !latenessAck) return;
    if (typeof window === 'undefined') return;
    if (ttsMuted) return;

    let cancelled = false;
    let audio: HTMLAudioElement | null = null;
    let objectUrl: string | null = null;

    const speakBrowser = () => {
      if (cancelled) return;
      if (!('speechSynthesis' in window)) return;
      const pickVoice = (): SpeechSynthesisVoice | null => {
        const voices = window.speechSynthesis.getVoices();
        if (voices.length === 0) return null;
        const en = voices.filter((v) => v.lang?.toLowerCase().startsWith('en'));
        const pool = en.length > 0 ? en : voices;
        const score = (v: SpeechSynthesisVoice) => {
          const n = v.name.toLowerCase();
          let s = 0;
          if (n.includes('natural')) s += 100;
          if (n.includes('neural')) s += 100;
          if (n.includes('online')) s += 50;
          if (n.includes('google')) s += 40;
          if (n.includes('premium') || n.includes('enhanced')) s += 30;
          if (n.includes('aria') || n.includes('jenny') || n.includes('samantha')) s += 20;
          if (v.lang?.toLowerCase() === 'en-us') s += 10;
          if (v.localService) s -= 5;
          return s;
        };
        return [...pool].sort((a, b) => score(b) - score(a))[0] ?? null;
      };
      const speak = () => {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(latenessAck.message);
          const v = pickVoice();
          if (v) u.voice = v;
          u.rate = 0.95;
          u.pitch = 1;
          u.volume = 1;
          window.speechSynthesis.speak(u);
        } catch { /* visual ack still works */ }
      };
      if (window.speechSynthesis.getVoices().length === 0) {
        const handler = () => {
          speak();
          window.speechSynthesis.removeEventListener('voiceschanged', handler);
        };
        window.speechSynthesis.addEventListener('voiceschanged', handler);
        return;
      }
      speak();
    };

    (async () => {
      try {
        const res = await fetch('/api/tts/polly', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: latenessAck.message }),
        });
        if (!res.ok) throw new Error(`polly ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        audio = new Audio(objectUrl);
        audio.volume = 1;
        await audio.play();
      } catch {
        speakBrowser();
      }
    })();

    return () => {
      cancelled = true;
      if (audio) { try { audio.pause(); } catch { /* noop */ } }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
    };
  }, [phase, latenessAck, ttsMuted]);


  // Hardware keyboard support on the PIN screen — digits, Backspace, Enter.
  useEffect(() => {
    if (phase !== 'pin' || loading) return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Don't steal keys when the Forgot PIN modal is up or focus is in an input.
      if (forgotPinOpen) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        tapDigit(e.key);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        clearPinVerifyTimer();
        setPin((p) => p.slice(0, -1));
        setError('');
      } else if (e.key === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        clearPinVerifyTimer();
        verifyPin(pin);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, loading, pin, forgotPinOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  function goToPin() {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    if (pinVerifyTimer.current) clearTimeout(pinVerifyTimer.current);
    pinVerifyTimer.current = null;
    setPhase('pin');
    setPin('');
    setError('');
    setLoading(false);
    setEmployee(null);
    setIsClockedIn(false);
    setIsOnBreak(false);
    setHoursToday(0);
    setApprovalGate(null);
    setShiftReminder(null);
    setShiftConfirmOpen(false);
    setDisputeMode(false);
    setDisputeReason('');
    setBriefings([]);
    setBriefingIdx(0);
    setPendingTasks([]);
    setTaskIdx(0);
    setDoneMessage('');
    setLatenessAck(null);
    setPositions([]);
    setSelectedPositionId(null);
  }

  // ── PIN ─────────────────────────────────────────────────────────

  function clearPinVerifyTimer() {
    if (pinVerifyTimer.current) {
      clearTimeout(pinVerifyTimer.current);
      pinVerifyTimer.current = null;
    }
  }

  function tapDigit(d: string) {
    if (pin.length >= 6) return;
    setError('');
    const next = pin + d;
    setPin(next);
    // Cancel any pending verify — we're still typing.
    clearPinVerifyTimer();
    if (next.length >= 4) {
      // Verify immediately at 6 digits (max length, can't type more);
      // otherwise wait until the user stops tapping for ~900ms. This is the
      // fix for spurious "Invalid PIN" errors on 5- and 6-digit PINs that
      // were firing on the 4th digit before the user finished.
      if (next.length === 6) {
        verifyPin(next);
      } else {
        pinVerifyTimer.current = setTimeout(() => {
          pinVerifyTimer.current = null;
          verifyPin(next);
        }, PIN_DEBOUNCE_MS);
      }
    }
  }

  async function verifyPin(p: string) {
    setLoading(true);
    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_pin', pin: p }),
      });
      const data = await res.json();

      if (!data.success) {
        setError(data.error ?? 'Invalid PIN');
        setPin('');
        setLoading(false);
        return;
      }

      setEmployee(data.employee);
      setIsClockedIn(data.clock?.is_clocked_in ?? false);
      setIsOnBreak(data.clock?.is_on_break ?? false);
      setHoursToday(data.clock?.hours_today ?? 0);

      // Missed clock-out from a prior shift? Pop the resolve modal before
      // anything else so the employee can fix it without first fighting an
      // "Already clocked in" error.
      if (data.missed_clock_out) {
        setForgotData(data.missed_clock_out);
        setForgotTime('');
        setForgotOpen(true);
        setPhase('status');
        setLoading(false);
        return;
      }

      // Load briefings — bypass any caching layers
      const bRes = await fetch(`/api/workforce/terminal?employee_id=${data.employee.id}&_=${Date.now()}`, { cache: 'no-store' });
      const bData = await bRes.json();

      // Trust the server-computed pending lists. The gate uses identical logic,
      // so if the gate is incomplete, this list has the missing briefings.
      const relevant = data.clock?.is_clocked_in
        ? (bData.briefings?.pending_clock_out ?? bData.briefings?.clock_out ?? [])
        : (bData.briefings?.pending_clock_in ?? bData.briefings?.today ?? []);

      // Safety net: if gate says incomplete but pending list is empty, fall back
      // to showing all matching briefings so the user is never stuck.
      const gate = data.clock?.is_clocked_in
        ? bData.briefings?.clock_out_gate
        : bData.briefings?.clock_in_gate;

      let toShow: BriefingItem[] = relevant;
      if (gate && !gate.complete && relevant.length === 0) {
        toShow = data.clock?.is_clocked_in
          ? (bData.briefings?.clock_out ?? [])
          : (bData.briefings?.today ?? []).filter((b: BriefingItem) => b.gates_clock_in);
      }

      setBriefings(toShow);
      setBriefingIdx(0);

      // All clock-IN gates (tasks, approval, lateness, shift-confirm modal)
      // must skip when the employee is just coming back from lunch.
      // getClockStatus reports is_clocked_in=false during a break, so we
      // also have to exclude is_on_break here — otherwise ending lunch
      // re-runs the whole first-clock-in flow.
      const isFirstClockIn = !data.clock?.is_clocked_in && !data.clock?.is_on_break;

      // Personal tasks gate clock-in only (not clock-out). Pending list comes
      // back on the verify_pin response.
      const tasks: PendingTask[] = isFirstClockIn
        ? (data.pending_tasks ?? [])
        : [];
      setPendingTasks(tasks);
      setTaskIdx(0);

      // Daily approval gate (clock-in only). If yesterday's hours are
      // pending approval, show that screen first before briefings.
      const approval: ApprovalGate | null = data.daily_approval ?? null;
      const needsApproval =
        isFirstClockIn &&
        approval &&
        !approval.approved &&
        approval.entry !== null;

      setApprovalGate(approval);
      setShiftReminder((data.shift_reminder as ScheduledShift | null) ?? null);

      // Multi-position picker — server returns [] when not applicable.
      const choices: PositionChoice[] = Array.isArray(data.positions) ? data.positions : [];
      setPositions(choices);
      if (choices.length > 0) {
        const lastId = typeof data.last_position_id === 'number' ? data.last_position_id : null;
        const preselect = choices.find((c) => c.payroll_item_regular_id === lastId)
          ?? choices.find((c) => c.is_primary)
          ?? choices[0];
        setSelectedPositionId(preselect.payroll_item_regular_id);
      } else {
        setSelectedPositionId(null);
      }

      // Lateness coaching gate (clock-in only). Show BEFORE everything else so
      // the employee can't reflex-tap past it and have the punch already saved.
      const preview = data.lateness_preview;
      const showLatenessAck =
        isFirstClockIn &&
        preview?.is_late &&
        preview?.message;
      if (showLatenessAck) {
        const tone: 'gentle' | 'firm' = preview.tone === 'firm' ? 'firm' : 'gentle';
        setLatenessAck({
          message: preview.message,
          tone,
          tardyMinutes: typeof preview.tardy_minutes === 'number' ? preview.tardy_minutes : null,
        });
      } else {
        setLatenessAck(null);
      }

      setLoading(false);

      if (showLatenessAck) {
        setPhase('lateness_ack');
      } else if (needsApproval) {
        setPhase('approval');
      } else if (toShow.length > 0) {
        setPhase('briefing');
      } else if (tasks.length > 0) {
        setPhase('task');
      } else {
        // No gates needed. For clock-IN, auto-open the shift-confirm modal
        // so we don't make them tap CLOCK IN then "Clock in" — one tap.
        // Skip the modal when on break so the status screen surfaces the
        // End Lunch button instead of the "no shift" message.
        setPhase('status');
        if (isFirstClockIn) setShiftConfirmOpen(true);
      }
    } catch {
      setError('Connection error');
      setPin('');
      setLoading(false);
    }
  }

  // After the pre-clock lateness ack: advance through the same gate chain
  // (approval → briefing → task → status) as a normal PIN verify.
  function advanceAfterLatenessAck() {
    const needsApproval =
      !isClockedIn &&
      approvalGate &&
      !approvalGate.approved &&
      approvalGate.entry !== null;
    if (needsApproval) {
      setPhase('approval');
    } else if (briefings.length > 0) {
      setPhase('briefing');
    } else if (pendingTasks.length > 0) {
      setPhase('task');
    } else {
      // No other gates — go straight to the shift-confirm modal so the
      // employee sees their schedule context as the next interaction, not
      // an intermediate status screen with another CLOCK IN button to chase.
      setPhase('status');
      setShiftConfirmOpen(true);
    }
  }

  // ── APPROVAL ────────────────────────────────────────────────────

  async function handleApproveDay() {
    if (!employee || !approvalGate?.entry) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve_day',
          employee_id: employee.id,
          entry_id: approvalGate.entry.id,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error ?? 'Failed to approve');
        setLoading(false);
        return;
      }
      // After approval, advance to briefings → tasks → status as gates clear.
      setApprovalGate({ ...approvalGate, approved: true });
      if (briefings.length > 0) {
        setPhase('briefing');
      } else if (pendingTasks.length > 0) {
        setPhase('task');
      } else {
        setPhase('status');
        if (!isClockedIn) setShiftConfirmOpen(true);
      }
    } catch {
      setError('Connection error');
    }
    setLoading(false);
  }

  async function handleDisputeDay() {
    if (!employee || !approvalGate?.entry) return;
    if (!disputeReason.trim()) {
      setError('Please describe what was wrong');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'dispute_day',
          employee_id: employee.id,
          entry_id: approvalGate.entry.id,
          reason: disputeReason.trim(),
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error ?? 'Failed to submit dispute');
        setLoading(false);
        return;
      }
      // Dispute is recorded — manager will review out of band. Don't block
      // clock-in; advance to briefings → tasks → status as gates clear.
      setApprovalGate({ ...approvalGate, approved: true });
      if (briefings.length > 0) {
        setPhase('briefing');
      } else if (pendingTasks.length > 0) {
        setPhase('task');
      } else {
        setPhase('status');
        if (!isClockedIn) setShiftConfirmOpen(true);
      }
    } catch {
      setError('Connection error');
    }
    setLoading(false);
  }

  // Forgot-to-clock-out resolver — surfaced automatically when clockIn detects
  // an open session from a prior Eastern day. Employee enters the time they
  // actually left; we insert the clock_out and then retry the clock_in.
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotData, setForgotData] = useState<{
    open_event_id: number;
    open_clock_in_time: string;
    open_event_date: string;
  } | null>(null);
  const [forgotTime, setForgotTime] = useState(''); // HH:MM 24h, local Eastern

  async function submitForgotClockOut() {
    if (!employee || !forgotData) return;
    if (!forgotTime) { setError('Please enter the time you left'); return; }
    setLoading(true);
    setError('');
    try {
      // Send the Eastern wall-clock value as-is — the server interprets it in
      // America/New_York. Don't construct an ISO/UTC string here; the server
      // (often UTC) would otherwise read 5:30pm ET as 5:30pm UTC.
      const local = `${forgotData.open_event_date} ${forgotTime}`;
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'resolve_missed_clock_out',
          employee_id: employee.id,
          open_event_id: forgotData.open_event_id,
          clock_out_time: local,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error ?? 'Failed to record clock-out');
        setLoading(false);
        return;
      }
      // Success — close modal and retry the clock-in so the employee lands
      // on the normal done screen.
      setForgotOpen(false);
      setForgotData(null);
      setForgotTime('');
      setLoading(false);
      await doClock();
    } catch {
      setError('Connection error');
      setLoading(false);
    }
  }

  // Missed-punch reporter — for days where they worked but never clocked.
  const [missedPunchOpen, setMissedPunchOpen] = useState(false);
  const [missedPunchDate, setMissedPunchDate] = useState('');
  const [missedClockIn, setMissedClockIn] = useState('');
  const [missedClockOut, setMissedClockOut] = useState('');
  const [missedReason, setMissedReason] = useState('');

  async function handleReportMissedPunch() {
    if (!employee) return;
    if (!missedPunchDate) { setError('Please pick a date'); return; }
    if (!missedClockIn && !missedClockOut) { setError('Enter at least one missing time'); return; }
    setLoading(true);
    setError('');
    try {
      // Build ISO timestamps from the date + time inputs.
      const buildTs = (t: string) => t ? `${missedPunchDate}T${t}:00` : undefined;
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'report_missed_punch',
          employee_id: employee.id,
          entry_date: missedPunchDate,
          claimed_clock_in: buildTs(missedClockIn),
          claimed_clock_out: buildTs(missedClockOut),
          reason: missedReason.trim() || 'Employee reported missed punch',
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error ?? 'Failed to submit');
        setLoading(false);
        return;
      }
      setMissedPunchOpen(false);
      setMissedPunchDate('');
      setMissedClockIn('');
      setMissedClockOut('');
      setMissedReason('');
      setDoneMessage(
        `${employee.preferred_name ?? employee.first_name}, your missed punch has been sent to your manager. You can keep clocking in/out normally — they'll fix the time.`
      );
      setPhase('done');
    } catch {
      setError('Connection error');
    }
    setLoading(false);
  }

  // ── BRIEFING ────────────────────────────────────────────────────

  async function completeBriefing() {
    const b = briefings[briefingIdx];
    if (!b || !employee) return;

    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'complete_briefing',
          employee_id: employee.id,
          briefing_id: b.id,
          // Already-clocked-in employees are completing clock-OUT briefings.
          context: isClockedIn ? 'clock_out' : 'clock_in',
          response: { acknowledged: true },
          passed: true,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error ?? 'Failed to record briefing');
        setLoading(false);
        return;
      }
    } catch {
      setError('Connection error');
      setLoading(false);
      return;
    }

    setLoading(false);

    if (briefingIdx < briefings.length - 1) {
      setBriefingIdx(briefingIdx + 1);
    } else if (pendingTasks.length > 0) {
      // Briefings done — now run the personal-task gate.
      setPhase('task');
    } else {
      // All briefings done. For clock-IN, jump straight to the shift-confirm
      // modal so the employee doesn't have to tap CLOCK IN, then "Clock in"
      // — one tap finishes the punch. Clock-OUT keeps the status screen.
      setPhase('status');
      if (!isClockedIn) setShiftConfirmOpen(true);
    }
  }

  // ── PERSONAL TASKS ──────────────────────────────────────────────

  async function completeTask() {
    const t = pendingTasks[taskIdx];
    if (!t || !employee) return;

    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'complete_task',
          employee_id: employee.id,
          assignment_id: t.assignment_id,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error ?? 'Failed to record task');
        setLoading(false);
        return;
      }
    } catch {
      setError('Connection error');
      setLoading(false);
      return;
    }

    setLoading(false);

    if (taskIdx < pendingTasks.length - 1) {
      setTaskIdx(taskIdx + 1);
    } else {
      // All tasks acknowledged. For clock-IN, auto-open the shift-confirm
      // modal so finishing the gate flow takes one tap, not two.
      setPhase('status');
      if (!isClockedIn) setShiftConfirmOpen(true);
    }
  }

  // ── CLOCK ───────────────────────────────────────────────────────

  async function doClock() {
    if (!employee) return;
    setLoading(true);
    setError('');

    const action = isClockedIn ? 'clock_out' : 'clock_in';

    let lat: number | undefined, lng: number | undefined, acc: number | undefined;
    try {
      const pos = await new Promise<GeolocationPosition>((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 5000 })
      );
      lat = pos.coords.latitude;
      lng = pos.coords.longitude;
      acc = pos.coords.accuracy;
    } catch { /* no geo */ }

    // Resolve chosen position (clock-in only). Picker is hidden on clock-out.
    const chosen = action === 'clock_in' && positions.length > 0
      ? positions.find((p) => p.payroll_item_regular_id === selectedPositionId) ?? null
      : null;

    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          employee_id: employee.id,
          latitude: lat, longitude: lng, geo_accuracy_m: acc,
          payroll_item_regular_id: chosen?.payroll_item_regular_id ?? null,
          payroll_item_overtime_id: chosen?.payroll_item_overtime_id ?? null,
        }),
      });
      const data = await res.json();

      if (data.success) {
        const name = employee.preferred_name ?? employee.first_name;
        const time = currentTime.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
        const baseMsg = action === 'clock_in'
          ? `${name}, you're clocked in at ${time}.`
          : `${name}, you're clocked out at ${time}. See you tomorrow!`;

        // Lateness coaching is now shown PRE-clock as its own phase, so by
        // the time we get here the employee has already acknowledged it.
        // Just show the regular success line.
        const friendly = action === 'clock_in' && data.lateness?.message && !data.lateness?.is_late
          ? `${baseMsg}\n\n${data.lateness.message}`
          : action === 'clock_in'
            ? `${baseMsg} Have a great day!`
            : baseMsg;
        setDoneMessage(friendly);
        setLatenessAck(null);
        setPhase('done');
      } else if (action === 'clock_in' && data.briefing_gate && !data.briefing_gate.complete && employee) {
        // Server says briefings are still outstanding — the kiosk's local
        // list was stale or filtered the same briefing differently than the
        // gate. Re-fetch the pending list and bounce them back into the
        // briefing flow so they can complete what's left instead of
        // dead-ending on the error screen.
        try {
          const bRes = await fetch(`/api/workforce/terminal?employee_id=${employee.id}&_=${Date.now()}`, { cache: 'no-store' });
          const bData = await bRes.json();
          const pending: BriefingItem[] = bData.briefings?.pending_clock_in ?? [];
          const fallback: BriefingItem[] = (bData.briefings?.today ?? []).filter((b: BriefingItem) => b.gates_clock_in);
          const toShow = pending.length > 0 ? pending : fallback;
          if (toShow.length > 0) {
            setBriefings(toShow);
            setBriefingIdx(0);
            setError('');
            setShiftConfirmOpen(false);
            setPhase('briefing');
          } else {
            setError(data.error ?? 'Clock action failed');
            setPhase('error');
          }
        } catch {
          setError(data.error ?? 'Clock action failed');
          setPhase('error');
        }
      } else if (action === 'clock_in' && data.missed_clock_out) {
        // Prior-day session was never closed. Prompt for the actual clock-out
        // time; on submit we insert it and retry this clock-in.
        setForgotData(data.missed_clock_out);
        setForgotTime('');
        setForgotOpen(true);
        setLoading(false);
        return;
      } else {
        setError(data.error ?? 'Clock action failed');
        setPhase('error');
      }
    } catch {
      setError('Connection error');
      setPhase('error');
    }
    setLoading(false);
  }

  // ── LUNCH / BREAK ───────────────────────────────────────────────

  async function doBreak() {
    if (!employee) return;
    setLoading(true);
    setError('');

    const action = isOnBreak ? 'break_end' : 'break_start';
    const name = employee.preferred_name ?? employee.first_name;
    const time = currentTime.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, employee_id: employee.id }),
      });
      const data = await res.json();

      if (data.success) {
        setDoneMessage(
          action === 'break_start'
            ? `${name}, lunch started at ${time}. The clock is paused — come back to the terminal to end lunch.`
            : `${name}, welcome back at ${time}. You're back on the clock.`,
        );
        setPhase('done');
      } else {
        setError(data.error ?? 'Lunch action failed');
        setPhase('error');
      }
    } catch {
      setError('Connection error');
      setPhase('error');
    }
    setLoading(false);
  }

  // ── RENDER ──────────────────────────────────────────────────────

  const timeStr = currentTime.toLocaleTimeString('en-US', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'America/New_York',
  });
  const dateStr = currentTime.toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York',
  });

  return (
    <div
      className="min-h-screen flex flex-col items-center justify-center p-4 select-none"
      style={{ ...brandStyle(branding), ['--brand-primary' as any]: '#0082CA', ['--brand-primary-strong' as any]: '#006fae' }}
    >
      {/* Branded header — kiosk is single-tenant and public (no auth, so the
          branding API returns 401 here). Hardcode the white wordmark on the
          navy kiosk background per the brand guide. */}
      <div className="mb-6 flex flex-col items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="https://cumminlandscapesupply.com/images/logo-color.png"
          alt="Cummin Landscape Supply"
          className="h-16 max-w-[240px] object-contain"
        />
      </div>

      {/* Clock */}
      <div className="text-center mb-6">
        <p className="text-5xl sm:text-6xl font-bold tabular-nums tracking-tight text-[#0082CA]">{timeStr}</p>
        <p className="text-base sm:text-lg text-slate-500 mt-1">{dateStr}</p>
      </div>

      {/* ── PIN PAD ──────────────────────────────────────────── */}
      {phase === 'pin' && (
        <div className="w-full max-w-xs space-y-5">
          <h2 className="text-xl font-bold text-center">Enter Your PIN</h2>

          <div
            className="mx-auto w-full max-w-[14rem] h-14 rounded-xl bg-[#0082CA] border border-[#006fae] flex items-center justify-center text-3xl font-bold tracking-[0.4em] tabular-nums select-none text-white"
            aria-label="PIN entry"
          >
            {'*'.repeat(pin.length)}
          </div>

          {error && <p className="text-center text-red-600 text-sm">{error}</p>}
          {loading && (
            <p
              className="text-center text-sm animate-pulse"
              style={{ color: 'var(--brand-primary)' }}
            >
              Verifying...
            </p>
          )}

          <div className="grid grid-cols-3 gap-2">
            {['1','2','3','4','5','6','7','8','9','','0','⌫'].map((key) => (
              <button
                key={key || 'blank'}
                onClick={() => key === '⌫' ? (clearPinVerifyTimer(), setPin(p => p.slice(0,-1)), setError('')) : key ? tapDigit(key) : null}
                disabled={loading || !key}
                className={cn(
                  'h-14 rounded-xl text-2xl font-bold transition-all',
                  !key ? 'invisible' :
                  key === '⌫' ? 'bg-gray-200 hover:bg-gray-300 text-gray-700' :
                  'bg-[#0082CA] hover:bg-[#006fae] text-white active:scale-95'
                )}
              >
                {key}
              </button>
            ))}
          </div>

          <div className="text-center pt-1">
            <button
              type="button"
              onClick={() => { setError(''); setForgotPinOpen(true); }}
              className="text-sm text-slate-500 hover:text-slate-900 underline-offset-4 hover:underline"
            >
              Forgot your PIN?
            </button>
          </div>
        </div>
      )}

      {forgotPinOpen && (
        <ForgotPinModal onClose={() => setForgotPinOpen(false)} />
      )}

      {/* ── APPROVAL ─────────────────────────────────────────── */}
      {phase === 'approval' && approvalGate?.entry && (
        <div className="w-full max-w-lg space-y-5">
          <p className="text-center text-sm text-slate-500">
            {employee?.preferred_name ?? employee?.first_name} — review yesterday&apos;s time
          </p>

          <h2 className="text-2xl font-bold text-center">
            {formatDateSafe(approvalGate.entry.entry_date, { weekday: 'long', month: 'long', day: 'numeric' })}
          </h2>

          {approvalGate.entry.is_incomplete && (
            <div className="bg-amber-900/40 border border-amber-500/60 rounded-2xl px-4 py-3 text-sm text-amber-100">
              <p className="font-semibold mb-1">Missing clock-out</p>
              <p>It looks like you didn&apos;t clock out for one of yesterday&apos;s sessions, so the hours below are incomplete. Tap <span className="font-semibold">There&apos;s a problem</span> and tell us what time you actually left.</p>
            </div>
          )}

          {/* Timeline — Clock In → Lunch → Back → Clock Out. Lunch is shown
              so the employee sees it's accounted for, but it's not in the
              paid total at the bottom (which matches what admin/payroll sees). */}
          {(() => {
            const fmt = (iso: string | null | undefined) =>
              iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '—';
            const rows: Array<{ label: string; time: string; tone: 'work' | 'lunch' }> = [];
            if (approvalGate.entry.clock_in_time) rows.push({ label: 'Clocked in', time: fmt(approvalGate.entry.clock_in_time), tone: 'work' });
            for (const seg of approvalGate.entry.break_segments ?? []) {
              rows.push({ label: 'Left for lunch', time: fmt(seg.start), tone: 'lunch' });
              rows.push({ label: 'Back from lunch', time: fmt(seg.end), tone: 'lunch' });
            }
            if (approvalGate.entry.clock_out_time) rows.push({ label: 'Clocked out', time: fmt(approvalGate.entry.clock_out_time), tone: 'work' });

            return (
              <div className="bg-slate-50 rounded-2xl p-5">
                <ul className="relative space-y-3">
                  {rows.map((r, i) => (
                    <li key={i} className="flex items-center gap-3">
                      <span
                        className={cn(
                          'inline-block w-2.5 h-2.5 rounded-full shrink-0',
                          r.tone === 'lunch' ? 'bg-amber-400' : 'bg-emerald-400',
                        )}
                      />
                      <span className={cn('text-sm flex-1', r.tone === 'lunch' ? 'text-amber-200/90' : 'text-slate-600')}>{r.label}</span>
                      <span className="text-base font-semibold text-slate-900 tabular-nums">{r.time}</span>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-slate-200 mt-4 pt-3 flex justify-between items-baseline">
                  <div className="flex flex-col">
                    <span className="text-xs uppercase tracking-wide text-slate-400">Paid hours</span>
                    {Number(approvalGate.entry.break_hours) > 0 && (
                      <span className="text-xs text-slate-400">Lunch ({Number(approvalGate.entry.break_hours).toFixed(2)}h) not included</span>
                    )}
                  </div>
                  <span className="text-3xl font-bold text-slate-900 tabular-nums">{Number(approvalGate.entry.total_hours).toFixed(2)}h</span>
                </div>
                {Number(approvalGate.entry.overtime_hours) > 0 && (
                  <div className="mt-1 flex justify-between text-sm">
                    <span className="text-amber-300">includes overtime</span>
                    <span className="font-semibold text-amber-300 tabular-nums">{Number(approvalGate.entry.overtime_hours).toFixed(2)}h</span>
                  </div>
                )}
              </div>
            );
          })()}

          {error && <p className="text-center text-red-600 text-sm">{error}</p>}

          {!disputeMode ? (
            <>
              <button
                onClick={handleApproveDay}
                disabled={loading}
                className="w-full py-5 rounded-2xl text-xl font-bold text-white shadow-lg active:scale-[0.97] transition-all disabled:opacity-50 hover:brightness-110"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                {loading ? 'Approving…' : 'Looks right — APPROVE'}
              </button>

              <button
                onClick={() => { setDisputeMode(true); setError(''); }}
                disabled={loading}
                className="w-full py-3 rounded-2xl text-base font-semibold bg-slate-50 hover:bg-slate-200 active:scale-[0.97] transition-all disabled:opacity-50"
              >
                There&apos;s a problem
              </button>
            </>
          ) : (
            <div className="space-y-3">
              <textarea
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="What's wrong? (e.g. I worked until 6pm, not 5pm)"
                rows={3}
                className="w-full bg-white border border-slate-300 rounded-xl px-4 py-3 text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-400"
                autoFocus
              />
              <div className="flex gap-2">
                <button
                  onClick={handleDisputeDay}
                  disabled={loading || disputeReason.trim().length < 3}
                  className="flex-1 py-3 rounded-2xl text-base font-semibold bg-orange-600 hover:bg-orange-500 active:scale-[0.97] transition-all disabled:opacity-50"
                >
                  {loading ? 'Submitting…' : 'Submit dispute'}
                </button>
                <button
                  onClick={() => { setDisputeMode(false); setDisputeReason(''); setError(''); }}
                  disabled={loading}
                  className="px-5 py-3 rounded-2xl text-base text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <button onClick={goToPin} className="block mx-auto text-sm text-slate-400 hover:text-slate-600">Cancel</button>
        </div>
      )}

      {/* ── LATENESS ACK (pre-clock) ─────────────────────────── */}
      {phase === 'lateness_ack' && latenessAck && (
        <div className="w-full max-w-lg space-y-6">
          <p className="text-center text-sm text-slate-500">
            {employee?.preferred_name ?? employee?.first_name}
          </p>

          {/* Hero: big tardy number */}
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-2">
              <svg
                className={cn(
                  'w-6 h-6 animate-pulse',
                  latenessAck.tone === 'firm' ? 'text-red-600' : 'text-amber-400',
                )}
                fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
              </svg>
              <p
                className={cn(
                  'text-xs font-bold uppercase tracking-[0.2em]',
                  latenessAck.tone === 'firm' ? 'text-red-300' : 'text-amber-300',
                )}
              >
                {latenessAck.tone === 'firm' ? 'Please read carefully' : 'Heads up'}
              </p>
            </div>
            {latenessAck.tardyMinutes != null && (
              <div className="space-y-0">
                <p
                  className={cn(
                    'text-7xl font-black tracking-tight leading-none',
                    latenessAck.tone === 'firm' ? 'text-red-300' : 'text-amber-300',
                  )}
                >
                  {latenessAck.tardyMinutes}
                </p>
                <p className="text-sm uppercase tracking-widest text-slate-500 font-semibold">
                  minute{latenessAck.tardyMinutes === 1 ? '' : 's'} late
                </p>
              </div>
            )}
          </div>

          {/* Message card */}
          <div
            className={cn(
              'rounded-2xl border p-5 backdrop-blur-sm',
              latenessAck.tone === 'firm'
                ? 'bg-red-950/40 border-red-500/60'
                : 'bg-amber-950/40 border-amber-500/60',
            )}
          >
            <div className="flex items-start gap-3">
              <svg
                className={cn(
                  'w-5 h-5 mt-1 flex-shrink-0 animate-pulse',
                  latenessAck.tone === 'firm' ? 'text-red-300' : 'text-amber-300',
                )}
                fill="currentColor" viewBox="0 0 24 24"
              >
                <path d="M3 9.5a1 1 0 011-1h2.382a1 1 0 00.894-.553l1.448-2.894A1 1 0 019.618 4.5h4.764a1 1 0 01.894.553l1.448 2.894a1 1 0 00.894.553H20a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1v-9zm9 8a4 4 0 100-8 4 4 0 000 8z" />
              </svg>
              <p className="text-lg text-slate-800 leading-relaxed font-medium">
                {latenessAck.message}
              </p>
            </div>
          </div>

          <button
            onClick={toggleTtsMuted}
            className="flex items-center gap-2 mx-auto text-xs text-slate-500 hover:text-slate-700 transition-colors"
          >
            {ttsMuted ? (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15zM17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                </svg>
                <span>Voice muted — tap to unmute</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                </svg>
                <span>Mute voice</span>
              </>
            )}
          </button>

          <button
            onClick={advanceAfterLatenessAck}
            disabled={latenessAckCountdown > 0}
            className={cn(
              'w-full py-5 rounded-2xl text-xl font-bold text-white shadow-lg active:scale-[0.97] transition-all',
              latenessAckCountdown > 0
                ? 'bg-slate-200 cursor-not-allowed opacity-70'
                : latenessAck.tone === 'firm'
                  ? 'bg-red-600 hover:bg-red-500'
                  : 'bg-amber-600 hover:bg-amber-500',
            )}
          >
            {latenessAckCountdown > 0 ? `I understand (${latenessAckCountdown})` : 'I understand'}
          </button>

          <button onClick={goToPin} className="block mx-auto text-sm text-slate-400 hover:text-slate-600">Cancel</button>
        </div>
      )}

      {/* ── BRIEFING ─────────────────────────────────────────── */}
      {phase === 'briefing' && briefings[briefingIdx] && (
        <div className="w-full max-w-lg space-y-5">
          <p className="text-center text-sm text-slate-500">
            {employee?.preferred_name ?? employee?.first_name} — Briefing {briefingIdx + 1} of {briefings.length}
          </p>

          <div className="bg-slate-200 rounded-full h-1">
            <div
              className="h-1 rounded-full transition-all"
              style={{
                width: `${((briefingIdx + 1) / briefings.length) * 100}%`,
                backgroundColor: 'var(--brand-primary)',
              }}
            />
          </div>

          <h2 className="text-xl font-bold text-center">{briefings[briefingIdx].title}</h2>

          {briefings[briefingIdx].text_content && (
            <div className="bg-slate-50 rounded-xl p-5 text-slate-700 leading-relaxed whitespace-pre-wrap max-h-64 overflow-y-auto">
              {briefings[briefingIdx].text_content}
            </div>
          )}

          {(briefings[briefingIdx].video_url || briefings[briefingIdx].video_playback_id) && (
            <BriefingVideoPlayer
              videoUrl={briefings[briefingIdx].video_url}
              playbackId={briefings[briefingIdx].video_playback_id}
              autoPlay
              className="w-full rounded-xl overflow-hidden"
            />
          )}

          {briefings[briefingIdx].audio_url && (
            <audio src={briefings[briefingIdx].audio_url!} controls autoPlay className="w-full" />
          )}

          {briefings[briefingIdx].interaction_prompt && (
            <p className="text-center text-amber-300 text-sm">{briefings[briefingIdx].interaction_prompt}</p>
          )}

          <button
            onClick={completeBriefing}
            disabled={loading}
            className="w-full py-4 rounded-2xl text-lg font-bold text-white shadow-lg active:scale-[0.97] transition-all disabled:opacity-50 hover:brightness-110"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            {loading ? 'Processing...' : briefingIdx < briefings.length - 1 ? 'Next Briefing' : 'I Acknowledge — Continue'}
          </button>

          <button onClick={goToPin} className="block mx-auto text-sm text-slate-400 hover:text-slate-600">Cancel</button>
        </div>
      )}

      {/* ── PERSONAL TASK ───────────────────────────────────── */}
      {phase === 'task' && pendingTasks[taskIdx] && (
        <div className="w-full max-w-lg space-y-5">
          <p className="text-center text-sm text-slate-500">
            {employee?.preferred_name ?? employee?.first_name} — Task {taskIdx + 1} of {pendingTasks.length}
          </p>

          <div className="bg-slate-200 rounded-full h-1">
            <div
              className="bg-indigo-400 h-1 rounded-full transition-all"
              style={{ width: `${((taskIdx + 1) / pendingTasks.length) * 100}%` }}
            />
          </div>

          <h2 className="text-xl font-bold text-center">{pendingTasks[taskIdx].title}</h2>

          {pendingTasks[taskIdx].due_date && (
            <p className="text-center text-amber-300 text-sm">
              Due {formatDateSafe(pendingTasks[taskIdx].due_date, { weekday: 'long', month: 'short', day: 'numeric' })}
            </p>
          )}

          {/* Description (short summary) */}
          {pendingTasks[taskIdx].description && (
            <p className="text-center text-slate-600 text-sm">
              {pendingTasks[taskIdx].description}
            </p>
          )}

          {/* Rich text content */}
          {pendingTasks[taskIdx].text_content && (
            <div className="bg-slate-50 rounded-xl p-5 text-slate-700 leading-relaxed whitespace-pre-wrap max-h-64 overflow-y-auto">
              {pendingTasks[taskIdx].text_content}
            </div>
          )}

          {/* Video */}
          {(pendingTasks[taskIdx].video_url || pendingTasks[taskIdx].video_playback_id) && (
            <BriefingVideoPlayer
              videoUrl={pendingTasks[taskIdx].video_url ?? null}
              playbackId={pendingTasks[taskIdx].video_playback_id ?? null}
              autoPlay
              className="w-full rounded-xl overflow-hidden"
            />
          )}

          {/* Audio */}
          {pendingTasks[taskIdx].audio_url && (
            <audio src={pendingTasks[taskIdx].audio_url!} controls autoPlay className="w-full" />
          )}

          {/* Interaction prompt */}
          {pendingTasks[taskIdx].interaction_prompt && (
            <p className="text-center text-amber-300 text-sm">{pendingTasks[taskIdx].interaction_prompt}</p>
          )}

          <button
            onClick={completeTask}
            disabled={loading}
            className="w-full py-4 rounded-2xl text-lg font-bold text-white shadow-lg active:scale-[0.97] transition-all disabled:opacity-50 hover:brightness-110"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            {loading ? 'Processing...' : taskIdx < pendingTasks.length - 1 ? 'Next Task' : 'I Acknowledge — Continue'}
          </button>

          <button onClick={goToPin} className="block mx-auto text-sm text-slate-400 hover:text-slate-600">Cancel</button>
        </div>
      )}

      {/* ── STATUS / CLOCK ───────────────────────────────────── */}
      {phase === 'status' && employee && (
        <div className="w-full max-w-sm space-y-5 text-center">
          {employee.photo_url ? (
            <img
              src={employee.photo_url}
              alt=""
              className="w-20 h-20 rounded-full mx-auto border-4 object-cover"
              style={{ borderColor: 'var(--brand-primary)' }}
            />
          ) : (
            <div
              className="w-20 h-20 rounded-full mx-auto flex items-center justify-center text-3xl font-bold text-white"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {employee.first_name[0]}{employee.last_name[0]}
            </div>
          )}

          <div>
            <h2 className="text-2xl font-bold">{employee.preferred_name ?? employee.first_name} {employee.last_name}</h2>
            <p className="text-slate-500 text-sm">#{employee.employee_number}</p>
          </div>

          {/* Status card — hours-today is the hero, status label sits
              above with a colored dot. Gradient gives it depth on the
              dark background without needing extra chrome. */}
          <div className={cn(
            'rounded-2xl px-5 py-4 border shadow-inner',
            isOnBreak    ? 'bg-amber-50 border-amber-300' :
            isClockedIn  ? 'bg-emerald-50 border-emerald-300' :
                           'bg-slate-50 border-slate-200',
          )}>
            <div className="flex items-center justify-center gap-2 text-xs uppercase tracking-[0.18em] font-semibold opacity-80">
              <span
                className={cn(
                  'inline-block w-2 h-2 rounded-full',
                  isOnBreak    ? 'bg-amber-400 animate-pulse'   :
                  isClockedIn  ? 'bg-emerald-400 animate-pulse' :
                                 'bg-gray-500',
                )}
              />
              <span className={cn(
                isOnBreak ? 'text-amber-700' :
                isClockedIn ? 'text-emerald-700' :
                'text-slate-500',
              )}>
                {isOnBreak ? 'On lunch' : isClockedIn ? 'Clocked in' : 'Not clocked in'}
              </span>
            </div>
            {(isOnBreak || isClockedIn) && (
              <p className="mt-2 text-center tabular-nums">
                <span className="text-3xl font-bold text-slate-900">{hoursToday.toFixed(1)}</span>
                <span className="text-sm text-slate-600 ml-1">hrs today</span>
              </p>
            )}
          </div>

          {error && <p className="text-red-600 text-sm">{error}</p>}

          {/* Primary clock-in/out button — hidden while on lunch (must end lunch first),
              and hidden while the shift-confirm modal is open so we don't show two
              "Clock In" buttons stacked. */}
          {!isOnBreak && !shiftConfirmOpen && (
            <button
              onClick={() => {
                if (isClockedIn) doClock();
                else setShiftConfirmOpen(true);
              }}
              disabled={loading}
              className={cn(
                'w-full py-5 rounded-2xl text-xl font-bold transition-all active:scale-[0.97] disabled:opacity-50 text-white shadow-xl flex items-center justify-center gap-3 ring-1 ring-white/10',
                isClockedIn
                  ? 'bg-gradient-to-b from-red-500 to-red-700 hover:from-red-400 hover:to-red-600 shadow-red-900/40'
                  : 'shadow-emerald-900/40',
              )}
              style={!isClockedIn ? { backgroundColor: 'var(--brand-primary)' } : undefined}
            >
              {loading ? 'Processing...' : (
                <>
                  {isClockedIn ? (
                    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                      <polyline points="16 17 21 12 16 7" />
                      <line x1="21" y1="12" x2="9" y2="12" />
                    </svg>
                  ) : (
                    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                      <polyline points="10 17 15 12 10 7" />
                      <line x1="15" y1="12" x2="3" y2="12" />
                    </svg>
                  )}
                  {isClockedIn ? 'CLOCK OUT' : 'CLOCK IN'}
                </>
              )}
            </button>
          )}

          {/* Lunch button — shown while on the clock (clocked in OR currently
              on lunch). Pauses and resumes the clock without ending the shift.
              Note: getClockStatus reports is_clocked_in=false during a break, so
              we explicitly include isOnBreak here. */}
          {(isClockedIn || isOnBreak) && (
            <button
              onClick={doBreak}
              disabled={loading}
              className={cn(
                'w-full py-4 rounded-2xl text-lg font-bold transition-all active:scale-[0.97] disabled:opacity-50 text-white shadow-lg flex items-center justify-center gap-3 ring-1 ring-white/10',
                isOnBreak
                  ? 'bg-gradient-to-b from-amber-400 to-amber-600 hover:from-amber-300 hover:to-amber-500 shadow-amber-900/40'
                  : 'bg-gradient-to-b from-amber-500 to-amber-700 hover:from-amber-400 hover:to-amber-600 shadow-amber-900/40',
              )}
            >
              {loading ? 'Processing...' : (
                <>
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17 8h1a4 4 0 0 1 0 8h-1" />
                    <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z" />
                    <line x1="6" y1="1" x2="6" y2="4" />
                    <line x1="10" y1="1" x2="10" y2="4" />
                    <line x1="14" y1="1" x2="14" y2="4" />
                  </svg>
                  {isOnBreak ? 'END LUNCH' : 'START LUNCH'}
                </>
              )}
            </button>
          )}

          <div className="flex flex-col items-center gap-2">
            <button
              onClick={() => {
                // Default to yesterday in tenant tz
                const y = new Date();
                y.setDate(y.getDate() - 1);
                setMissedPunchDate(y.toISOString().slice(0, 10));
                setMissedPunchOpen(true);
                setError('');
              }}
              className="text-xs text-amber-400 hover:text-amber-300 underline"
            >
              Forgot to punch in or out? Tell your manager
            </button>
            <button onClick={goToPin} className="text-sm text-slate-400 hover:text-slate-600">Cancel</button>
          </div>
        </div>
      )}

      {/* Scheduled-shift confirmation — guard rail before clock-in. Hide
          unconditionally when the employee is already on the clock (clocked in
          or on lunch) so a stuck shiftConfirmOpen=true can never cover the End
          Lunch button. */}
      {shiftConfirmOpen && employee && !isClockedIn && !isOnBreak && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-5">
            <h3 className="text-xl font-bold text-center">
              {shiftReminder ? 'Start your shift?' : 'No shift scheduled'}
            </h3>

            {shiftReminder ? (
              <p className="text-base text-slate-700 leading-relaxed text-center">
                You&rsquo;re scheduled{' '}
                <span className="font-bold" style={{ color: 'var(--brand-primary)' }}>
                  {fmtShiftTime(shiftReminder.start_time)}&ndash;{fmtShiftTime(shiftReminder.end_time)}
                </span>{' '}
                today
                {shiftReminder.location_name && (
                  <> at <span className="font-bold">{shiftReminder.location_name}</span></>
                )}
                . Clock in now?
              </p>
            ) : (
              <p className="text-base text-slate-700 leading-relaxed text-center">
                There&rsquo;s no shift on your schedule for today. You can still clock in &mdash;
                your manager will see it as an unscheduled punch.
              </p>
            )}

            {error && <p className="text-sm text-red-600 text-center">{error}</p>}

            {positions.length > 1 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 text-center">
                  Working as
                </p>
                <select
                  value={selectedPositionId ?? ''}
                  onChange={(e) => setSelectedPositionId(Number(e.target.value))}
                  className="w-full px-4 py-3 rounded-xl text-base font-semibold border-2 border-slate-200 bg-white text-slate-800 focus:outline-none focus:border-slate-400"
                >
                  {positions.map((p) => (
                    <option key={p.payroll_item_regular_id} value={p.payroll_item_regular_id}>
                      {p.name}{p.is_primary ? ' (primary)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-2">
              <button
                onClick={() => { setShiftConfirmOpen(false); doClock(); }}
                disabled={loading}
                className="w-full py-4 rounded-2xl text-lg font-bold text-white shadow-lg active:scale-[0.97] transition-all disabled:opacity-50 hover:brightness-110"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                {loading ? 'Processing…' : shiftReminder ? 'Clock in' : 'Clock in anyway'}
              </button>
              <button
                onClick={() => setShiftConfirmOpen(false)}
                disabled={loading}
                className="w-full py-3 rounded-2xl text-base font-semibold bg-slate-50 hover:bg-slate-200 active:scale-[0.97] transition-all disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Forgot-to-clock-out modal — auto-opened when clockIn detects an
          unclosed prior-day session. */}
      {forgotOpen && forgotData && employee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div className="bg-white border border-amber-700 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4">
            <div>
              <h3 className="text-lg font-bold text-amber-300">You forgot to clock out</h3>
              <p className="text-sm text-slate-600 mt-1">
                You clocked in on <span className="font-semibold">{formatDateSafe(forgotData.open_event_date, { weekday: 'long', month: 'short', day: 'numeric' })}</span> at{' '}
                <span className="font-semibold">
                  {new Date(forgotData.open_clock_in_time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}
                </span>{' '}
                but never clocked out. What time did you leave?
              </p>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Clock-out time</label>
              <input
                type="time"
                value={forgotTime}
                onChange={(e) => setForgotTime(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-3 text-slate-900 text-lg"
              />
              <p className="text-xs text-slate-400 mt-1">
                Your manager will be notified to review and confirm this time.
              </p>
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button
                onClick={submitForgotClockOut}
                disabled={loading || !forgotTime}
                className="flex-1 py-3 rounded-xl font-semibold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-50"
              >
                {loading ? 'Saving…' : 'Save & clock in'}
              </button>
              <button
                onClick={() => { setForgotOpen(false); setForgotData(null); setError(''); }}
                disabled={loading}
                className="px-4 py-3 rounded-xl font-medium text-slate-600 bg-slate-50 hover:bg-slate-200"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Missed-punch modal — overlays any phase */}
      {missedPunchOpen && employee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Report a missed punch</h3>
              <button onClick={() => setMissedPunchOpen(false)} className="text-slate-500 hover:text-slate-700 text-2xl leading-none">×</button>
            </div>
            <p className="text-sm text-slate-500">
              You can keep clocking in and out normally. Your manager will see this and fix the time.
            </p>

            <div>
              <label className="block text-xs text-slate-500 mb-1">Date</label>
              <input
                type="date"
                value={missedPunchDate}
                onChange={(e) => setMissedPunchDate(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Clock-in time</label>
                <input
                  type="time"
                  value={missedClockIn}
                  onChange={(e) => setMissedClockIn(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Clock-out time</label>
                <input
                  type="time"
                  value={missedClockOut}
                  onChange={(e) => setMissedClockOut(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-500 mb-1">What happened?</label>
              <textarea
                value={missedReason}
                onChange={(e) => setMissedReason(e.target.value)}
                placeholder="Forgot to clock out at end of shift, etc."
                rows={2}
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-slate-900 placeholder-slate-400"
              />
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <div className="flex gap-2">
              <button
                onClick={handleReportMissedPunch}
                disabled={loading}
                className="flex-1 py-3 rounded-xl text-base font-semibold text-white shadow-lg active:scale-[0.97] transition-all disabled:opacity-50 hover:brightness-110"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                {loading ? 'Sending…' : 'Send to manager'}
              </button>
              <button
                onClick={() => setMissedPunchOpen(false)}
                disabled={loading}
                className="px-5 py-3 rounded-xl text-base text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DONE ─────────────────────────────────────────────── */}
      {phase === 'done' && (
        <div className="w-full max-w-md text-center space-y-5">
          <div
            className="w-16 h-16 rounded-full mx-auto flex items-center justify-center"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <p className="text-xl font-bold whitespace-pre-line">{doneMessage}</p>

          <button onClick={goToPin} className="text-sm text-slate-400 hover:text-slate-600 underline">Done</button>
        </div>
      )}

      {/* ── ERROR ────────────────────────────────────────────── */}
      {phase === 'error' && (
        <div className="w-full max-w-sm text-center space-y-4">
          <div className="w-16 h-16 rounded-full mx-auto bg-red-600 flex items-center justify-center">
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </div>
          <p className="text-lg font-bold text-red-600">{error}</p>
          <button onClick={goToPin} className="text-sm text-slate-500 hover:text-slate-700 underline">Try Again</button>
        </div>
      )}
    </div>
  );
}

// ── Forgot PIN modal ────────────────────────────────────────────────
// Three steps: phone → SMS code → new PIN. On success the kiosk
// employee can immediately enter their new PIN at the keypad.
function ForgotPinModal({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<'phone' | 'code' | 'pin' | 'done'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submitPhone(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (phone.replace(/\D/g, '').length < 10) {
      setErr('Enter a 10-digit phone number');
      return;
    }
    setBusy(true);
    try {
      await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request_pin_reset', phone }),
      });
      // Always advance — never reveal whether the number matched.
      setStep('code');
    } catch {
      setErr('Connection error');
    }
    setBusy(false);
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (!/^\d{6}$/.test(code)) {
      setErr('Enter the 6-digit code');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_pin_reset_code', phone, code }),
      });
      const data = await res.json();
      if (!data.success) {
        setErr(data.error ?? 'Invalid code');
      } else {
        setResetToken(data.reset_token);
        setStep('pin');
      }
    } catch {
      setErr('Connection error');
    }
    setBusy(false);
  }

  async function submitNewPin(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (!/^\d{3,6}$/.test(newPin)) {
      setErr('PIN must be 3–6 digits');
      return;
    }
    if (newPin !== confirmPin) {
      setErr("PINs don't match");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'complete_pin_reset', reset_token: resetToken, new_pin: newPin }),
      });
      const data = await res.json();
      if (!data.success) {
        setErr(data.error ?? 'Could not set new PIN');
      } else {
        setStep('done');
      }
    } catch {
      setErr('Connection error');
    }
    setBusy(false);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-sm p-6 space-y-4 text-slate-900 shadow-xl">
        <div className="flex items-start justify-between">
          <h3 className="text-lg font-bold">Reset Your PIN</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-900 text-2xl leading-none">×</button>
        </div>

        {step === 'phone' && (
          <form onSubmit={submitPhone} className="space-y-3">
            <p className="text-sm text-slate-500">Enter the mobile number on file. We&apos;ll text you a 6-digit code.</p>
            <input
              type="tel"
              inputMode="tel"
              autoFocus
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="(555) 555-5555"
              className="w-full h-12 px-4 rounded-xl bg-slate-50 border border-slate-200 text-lg"
            />
            {err && <p className="text-sm text-red-600">{err}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full h-12 rounded-xl font-bold text-black disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {busy ? 'Sending…' : 'Send Code'}
            </button>
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={submitCode} className="space-y-3">
            <p className="text-sm text-slate-500">If your number is on file, we sent a 6-digit code. Enter it below.</p>
            <input
              type="tel"
              inputMode="numeric"
              autoFocus
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="123456"
              className="w-full h-14 px-4 rounded-xl bg-slate-50 border border-slate-200 text-3xl tracking-[0.4em] tabular-nums text-center"
            />
            {err && <p className="text-sm text-red-600">{err}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full h-12 rounded-xl font-bold text-black disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {busy ? 'Verifying…' : 'Verify Code'}
            </button>
            <button
              type="button"
              onClick={() => { setCode(''); setErr(''); setStep('phone'); }}
              className="w-full text-xs text-slate-500 hover:text-slate-900"
            >
              Use a different number
            </button>
          </form>
        )}

        {step === 'pin' && (
          <form onSubmit={submitNewPin} className="space-y-3">
            <p className="text-sm text-slate-500">Choose a new 4–6 digit PIN.</p>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              maxLength={6}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
              placeholder="New PIN"
              className="w-full h-12 px-4 rounded-xl bg-slate-50 border border-slate-200 text-lg tracking-[0.4em] text-center"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
              placeholder="Confirm PIN"
              className="w-full h-12 px-4 rounded-xl bg-slate-50 border border-slate-200 text-lg tracking-[0.4em] text-center"
            />
            {err && <p className="text-sm text-red-600">{err}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full h-12 rounded-xl font-bold text-black disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {busy ? 'Saving…' : 'Set New PIN'}
            </button>
          </form>
        )}

        {step === 'done' && (
          <div className="space-y-4 text-center">
            <div className="mx-auto w-14 h-14 rounded-full bg-emerald-500/20 flex items-center justify-center">
              <svg className="w-8 h-8 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <p className="font-semibold">PIN updated</p>
            <p className="text-sm text-slate-500">You can now clock in with your new PIN.</p>
            <button
              onClick={onClose}
              className="w-full h-12 rounded-xl font-bold text-black"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ClockTerminalPage() {
  const guard = useDeviceGuard('clock_terminal');
  if (guard.phase === 'loading') return <DeviceLoadingScreen />;
  if (guard.phase === 'blocked') {
    return <DeviceBlockScreen uuid={guard.uuid} reason={guard.reason} requiredRole="clock_terminal" />;
  }
  return <ClockTerminalInner />;
}
