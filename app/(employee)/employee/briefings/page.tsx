'use client';

import { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { BriefingVideoPlayer } from '@/components/workforce/briefing-video-player';
import {
  PlayCircle,
  CheckCircle,
  Clock,
  AlertCircle,
  Volume2,
  Video,
  FileText,
  ChevronRight,
  Loader2,
  Lock,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type GateContext = 'clock_in' | 'clock_out';

interface BriefingData {
  id: number;
  title: string;
  content_type: 'video' | 'audio' | 'text' | 'mixed';
  video_url: string | null;
  video_playback_id: string | null;
  video_duration_sec: number | null;
  audio_url: string | null;
  audio_duration_sec: number | null;
  text_content: string | null;
  thumbnail_url: string | null;
  interaction_required: boolean;
  interaction_type: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  interaction_prompt: string | null;
  interaction_config: Record<string, unknown>;
  min_watch_pct: number;
  gates_clock_in: boolean;
  gates_clock_out: boolean;
  completion: {
    completed_at: string | null;
    watch_pct: number | null;
    interaction_passed: boolean | null;
  } | null;
}

export default function BriefingsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
        </div>
      }
    >
      <BriefingsPageInner />
    </Suspense>
  );
}

function BriefingsPageInner() {
  const searchParams = useSearchParams();
  const context: GateContext = searchParams.get('context') === 'clock_out' ? 'clock_out' : 'clock_in';

  const [briefings, setBriefings] = useState<BriefingData[]>([]);
  const [activeBriefing, setActiveBriefing] = useState<BriefingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mission, setMission] = useState<{ statement: string | null; values: Array<{ title: string; description?: string }> }>({ statement: null, values: [] });

  const reloadBriefings = useCallback(() => {
    const url = context === 'clock_out'
      ? '/api/workforce/briefings?context=clock_out'
      : '/api/workforce/briefings';
    return fetch(url, { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        setBriefings(data.briefings ?? []);
        setLoading(false);
      })
      .catch(() => {
        setError('Failed to load briefings');
        setLoading(false);
      });
  }, [context]);

  useEffect(() => {
    reloadBriefings();

    // Load tenant branding for the mission/values banner
    fetch('/api/workforce/branding')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.branding) {
          setMission({
            statement: d.branding.mission_statement ?? null,
            values: Array.isArray(d.branding.core_values) ? d.branding.core_values : [],
          });
        }
      })
      .catch(() => {});
  }, [reloadBriefings]);

  // Re-pull when the tab regains focus so a completion that landed on
  // another tab (or the kiosk) shows up here without a manual refresh.
  useEffect(() => {
    function onFocus() { reloadBriefings(); }
    function onVisibility() {
      if (document.visibilityState === 'visible') reloadBriefings();
    }
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reloadBriefings]);

  function handleComplete(briefingId: number) {
    setBriefings((prev) =>
      prev.map((b) =>
        b.id === briefingId
          ? { ...b, completion: { completed_at: new Date().toISOString(), watch_pct: 100, interaction_passed: true } }
          : b
      )
    );
    setActiveBriefing(null);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-20 text-red-600">
        <AlertCircle className="w-8 h-8 mx-auto mb-2" />
        <p>{error}</p>
      </div>
    );
  }

  // Show active briefing player
  if (activeBriefing) {
    return (
      <BriefingPlayer
        briefing={activeBriefing}
        context={context}
        onComplete={handleComplete}
        onBack={() => setActiveBriefing(null)}
      />
    );
  }

  const completedCount = briefings.filter((b) => b.completion?.interaction_passed).length;
  const gatesField = context === 'clock_out' ? 'gates_clock_out' : 'gates_clock_in';
  const gateCount = briefings.filter((b) => b[gatesField]).length;
  const gateCompletedCount = briefings.filter((b) => b[gatesField] && b.completion?.interaction_passed).length;
  const actionLabel = context === 'clock_out' ? 'clock out' : 'clock in';

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      {/* Mission & values — shown above the day's briefings so it's reinforced daily */}
      {(mission.statement || mission.values.length > 0) && (
        <div className="rounded-xl bg-gradient-to-br from-indigo-50 to-purple-50 border border-indigo-200 p-4 space-y-3">
          {mission.statement && (
            <div>
              <p className="text-[10px] font-semibold text-indigo-600 uppercase tracking-wider">Our mission</p>
              <p className="text-sm text-indigo-900 mt-1 leading-relaxed">{mission.statement}</p>
            </div>
          )}
          {mission.values.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {mission.values.map((v, i) => (
                <span
                  key={i}
                  title={v.description}
                  className="text-[11px] px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-indigo-700 font-medium"
                >
                  {v.title}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Status banner */}
      <div
        className={cn(
          'rounded-xl p-4 border',
          gateCompletedCount >= gateCount
            ? 'bg-green-50 border-green-200 text-green-800'
            : 'bg-amber-50 border-amber-200 text-amber-800'
        )}
      >
        <div className="flex items-center gap-2">
          {gateCompletedCount >= gateCount ? (
            <CheckCircle className="w-5 h-5" />
          ) : (
            <Lock className="w-5 h-5" />
          )}
          <div>
            <p className="font-semibold text-sm">
              {gateCompletedCount >= gateCount
                ? `All briefings complete — you can ${actionLabel}`
                : `${gateCount - gateCompletedCount} briefing(s) required before ${actionLabel}`}
            </p>
            <p className="text-xs mt-0.5">
              {completedCount} of {briefings.length} total completed
            </p>
          </div>
        </div>
      </div>

      {/* Briefing list */}
      <div className="space-y-2">
        {briefings.map((briefing) => {
          const isComplete = briefing.completion?.interaction_passed;
          const isStarted = briefing.completion && !isComplete;
          const ContentIcon =
            briefing.content_type === 'video' ? Video :
            briefing.content_type === 'audio' ? Volume2 : FileText;

          return (
            <button
              key={briefing.id}
              onClick={() => !isComplete && setActiveBriefing(briefing)}
              disabled={!!isComplete}
              className={cn(
                'w-full flex items-center gap-3 p-4 rounded-xl border text-left transition-all',
                isComplete
                  ? 'bg-green-50 border-green-200 opacity-75'
                  : isStarted
                  ? 'bg-blue-50 border-blue-200 hover:shadow-md'
                  : 'bg-white border-gray-200 hover:shadow-md hover:border-teal-300'
              )}
            >
              <div
                className={cn(
                  'w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0',
                  isComplete ? 'bg-green-100' : isStarted ? 'bg-blue-100' : 'bg-gray-100'
                )}
              >
                {isComplete ? (
                  <CheckCircle className="w-5 h-5 text-green-600" />
                ) : (
                  <ContentIcon
                    className={cn('w-5 h-5', isStarted ? 'text-blue-600' : 'text-gray-500')}
                  />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <p className={cn('font-medium text-sm', isComplete && 'line-through text-green-700')}>
                  {briefing.title}
                </p>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-xs text-gray-500 capitalize">{briefing.content_type}</span>
                  {briefing[gatesField] && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium">
                      Required
                    </span>
                  )}
                  {briefing.video_duration_sec && (
                    <span className="text-xs text-gray-400">
                      {Math.ceil(briefing.video_duration_sec / 60)} min
                    </span>
                  )}
                </div>
              </div>

              {!isComplete && <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" />}
            </button>
          );
        })}

        {briefings.length === 0 && (
          <div className="text-center py-12 text-gray-500">
            <PlayCircle className="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p className="text-sm">No briefings scheduled for today</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Briefing Player Component ────────────────────────────────────────

function BriefingPlayer({
  briefing,
  context,
  onComplete,
  onBack,
}: {
  briefing: BriefingData;
  context: GateContext;
  onComplete: (id: number) => void;
  onBack: () => void;
}) {
  const [phase, setPhase] = useState<'watching' | 'interaction' | 'done'>('watching');
  const [watchPct, setWatchPct] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [interactionValue, setInteractionValue] = useState('');
  const startedRef = useRef<Promise<void> | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const progressInterval = useRef<ReturnType<typeof setInterval>>(null);
  // Last whole-second we POSTed progress for, so onTimeUpdate (fires ~4×/sec)
  // doesn't slam the API four times per 10s tick.
  const lastReportedSec = useRef(-10);

  // Start the briefing on mount. Keep the promise so submit can await it —
  // otherwise a fast clicker can submit before the completion row exists.
  useEffect(() => {
    startedRef.current = fetch(`/api/workforce/briefings/${briefing.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', context }),
    }).then(() => undefined).catch(() => undefined);

    return () => {
      if (progressInterval.current) clearInterval(progressInterval.current);
    };
  }, [briefing.id, context]);

  // Track watch progress for video/audio
  const startProgressTracking = useCallback(
    (mediaEl: HTMLVideoElement | HTMLAudioElement) => {
      progressInterval.current = setInterval(() => {
        if (mediaEl.duration > 0) {
          const pct = Math.round((mediaEl.currentTime / mediaEl.duration) * 100);
          setWatchPct(pct);
          // Report progress to server every 10 seconds
          fetch(`/api/workforce/briefings/${briefing.id}/progress`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              watch_duration_sec: Math.round(mediaEl.currentTime),
              watch_pct: pct,
            }),
          });
        }
      }, 10000);
    },
    [briefing.id]
  );

  function handleMediaEnded() {
    setWatchPct(100);
    if (progressInterval.current) clearInterval(progressInterval.current);
    // Move to interaction phase if the watch requirement is met
    if (briefing.interaction_required) {
      setPhase('interaction');
    } else {
      handleSubmitInteraction(true);
    }
  }

  // For text briefings — mark as read
  function handleMarkAsRead() {
    setWatchPct(100);
    if (briefing.interaction_required) {
      setPhase('interaction');
    } else {
      handleSubmitInteraction(true);
    }
  }

  // Can proceed to interaction? Must have watched enough
  const canProceedToInteraction = watchPct >= briefing.min_watch_pct;

  async function handleSubmitInteraction(passed: boolean) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      // Make sure the 'start' row exists before we try to UPDATE it.
      if (startedRef.current) await startedRef.current;

      const response =
        briefing.interaction_type === 'acknowledge'
          ? { acknowledged: true }
          : briefing.interaction_type === 'response'
          ? { text: interactionValue }
          : briefing.interaction_type === 'quiz'
          ? { answer: interactionValue }
          : { completed: true };

      const res = await fetch(`/api/workforce/briefings/${briefing.id}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit', response, passed, context }),
      });

      // Read body once. Tolerate non-JSON error bodies (e.g. a Vercel HTML 500).
      const raw = await res.text();
      let data: { passed?: boolean; error?: string } = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch { /* leave empty */ }

      if (!res.ok) {
        setSubmitting(false);
        setSubmitError(data.error || `Couldn't save (server returned ${res.status}). Please try again.`);
        return;
      }

      if (data.passed) {
        setPhase('done');
        onComplete(briefing.id);
        return;
      }

      // Server accepted the request but didn't pass — only meaningful for quiz.
      setSubmitting(false);
      setSubmitError(
        briefing.interaction_type === 'quiz'
          ? 'That answer wasn’t correct. Please try again.'
          : 'Could not record your response. Please try again.'
      );
    } catch (e) {
      setSubmitting(false);
      setSubmitError(e instanceof Error && e.message ? e.message : 'Network error. Please try again.');
    }
  }

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      {/* Header */}
      <div className="flex items-center gap-2">
        <button onClick={onBack} className="text-sm text-teal-600 hover:text-teal-800">
          &larr; Back
        </button>
        <span className="text-gray-300">|</span>
        <h1 className="text-lg font-semibold text-gray-900">{briefing.title}</h1>
      </div>

      {/* Watch progress bar */}
      <div className="bg-gray-200 rounded-full h-2 overflow-hidden">
        <div
          className={cn(
            'h-full rounded-full transition-all duration-500',
            watchPct >= briefing.min_watch_pct ? 'bg-green-500' : 'bg-teal-500'
          )}
          style={{ width: `${watchPct}%` }}
        />
      </div>
      <p className="text-xs text-gray-500">
        {watchPct}% watched (minimum {briefing.min_watch_pct}% required)
      </p>

      {/* Media player */}
      {phase === 'watching' && (
        <div className="space-y-4">
          {/* Video */}
          {(briefing.content_type === 'video' || briefing.content_type === 'mixed') && (briefing.video_url || briefing.video_playback_id) && (
            <div className="rounded-xl overflow-hidden bg-black aspect-video">
              <BriefingVideoPlayer
                videoUrl={briefing.video_url}
                playbackId={briefing.video_playback_id}
                className="w-full h-full"
                onEnded={handleMediaEnded}
                onTimeUpdate={(currentTime, duration) => {
                  const pct = Math.round((currentTime / duration) * 100);
                  setWatchPct(pct);
                  // Throttle progress reports to once per 10s — onTimeUpdate
                  // fires ~4×/sec, so a modulo check alone would POST 4 times.
                  const sec = Math.floor(currentTime);
                  if (sec >= lastReportedSec.current + 10) {
                    lastReportedSec.current = sec;
                    fetch(`/api/workforce/briefings/${briefing.id}/progress`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ watch_duration_sec: sec, watch_pct: pct }),
                    }).catch(() => {});
                  }
                }}
              />
            </div>
          )}

          {/* Audio */}
          {(briefing.content_type === 'audio' || briefing.content_type === 'mixed') && briefing.audio_url && (
            <div className="bg-white rounded-xl border border-gray-200 p-6">
              <div className="flex items-center gap-3 mb-4">
                <Volume2 className="w-6 h-6 text-teal-600" />
                <span className="font-medium text-gray-900">Audio Briefing</span>
              </div>
              <audio
                ref={audioRef}
                src={briefing.audio_url}
                controls
                className="w-full"
                onPlay={() => startProgressTracking(audioRef.current!)}
                onEnded={handleMediaEnded}
              />
            </div>
          )}

          {/* Text content */}
          {(briefing.content_type === 'text' || briefing.content_type === 'mixed') && briefing.text_content && (
            <div className="bg-white rounded-xl border border-gray-200 p-6">
              <div className="prose prose-sm max-w-none text-gray-700 whitespace-pre-wrap">
                {briefing.text_content}
              </div>
            </div>
          )}

          {/* Text-only: "I've read this" button */}
          {briefing.content_type === 'text' && (
            <button
              onClick={handleMarkAsRead}
              className="w-full py-3 bg-teal-600 text-white rounded-xl font-medium hover:bg-teal-700 transition-colors"
            >
              I've Read This Briefing
            </button>
          )}

          {/* Video/audio: proceed to interaction button (only after enough watching) */}
          {briefing.content_type !== 'text' && canProceedToInteraction && briefing.interaction_required && (
            <button
              onClick={() => setPhase('interaction')}
              className="w-full py-3 bg-teal-600 text-white rounded-xl font-medium hover:bg-teal-700 transition-colors"
            >
              Continue to Complete Briefing
            </button>
          )}
        </div>
      )}

      {/* Interaction gate */}
      {phase === 'interaction' && (
        <div className="bg-white rounded-xl border-2 border-teal-200 p-6 space-y-4">
          <div className="flex items-center gap-2 text-teal-700">
            <AlertCircle className="w-5 h-5" />
            <span className="font-semibold text-sm">Complete to Finish</span>
          </div>

          {/* Interaction prompt */}
          {briefing.interaction_prompt && (
            <p className="text-gray-800 font-medium">{briefing.interaction_prompt}</p>
          )}

          {submitError && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Acknowledge */}
          {briefing.interaction_type === 'acknowledge' && (
            <button
              onClick={() => handleSubmitInteraction(true)}
              disabled={submitting}
              className="w-full py-3 bg-teal-600 text-white rounded-xl font-medium hover:bg-teal-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
              I Acknowledge This Briefing
            </button>
          )}

          {/* Quiz / Response */}
          {(briefing.interaction_type === 'quiz' || briefing.interaction_type === 'response') && (
            <div className="space-y-3">
              <textarea
                value={interactionValue}
                onChange={(e) => setInteractionValue(e.target.value)}
                placeholder={
                  briefing.interaction_type === 'quiz'
                    ? 'Enter your answer...'
                    : 'Share your thoughts...'
                }
                className="w-full border border-gray-300 rounded-lg p-3 text-sm focus:ring-2 focus:ring-teal-500 focus:border-teal-500"
                rows={3}
              />
              <button
                onClick={() => handleSubmitInteraction(interactionValue.trim().length > 0)}
                disabled={submitting || !interactionValue.trim()}
                className="w-full py-3 bg-teal-600 text-white rounded-xl font-medium hover:bg-teal-700 transition-colors disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : 'Submit'}
              </button>
            </div>
          )}

          {/* Checklist */}
          {briefing.interaction_type === 'checklist' && (
            <ChecklistInteraction
              config={briefing.interaction_config}
              onSubmit={(allChecked) => handleSubmitInteraction(allChecked)}
              submitting={submitting}
            />
          )}
        </div>
      )}
    </div>
  );
}

// ── Checklist sub-component ──────────────────────────────────────────

function ChecklistInteraction({
  config,
  onSubmit,
  submitting,
}: {
  config: Record<string, unknown>;
  onSubmit: (allChecked: boolean) => void;
  submitting: boolean;
}) {
  const items = (config.items as string[]) ?? ['I understand the briefing'];
  const [checked, setChecked] = useState<boolean[]>(items.map(() => false));

  const allChecked = checked.every(Boolean);

  return (
    <div className="space-y-3">
      {items.map((item, i) => (
        <label key={i} className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={checked[i]}
            onChange={() => {
              const next = [...checked];
              next[i] = !next[i];
              setChecked(next);
            }}
            className="mt-0.5 w-4 h-4 rounded border-gray-300 text-teal-600 focus:ring-teal-500"
          />
          <span className="text-sm text-gray-700">{item}</span>
        </label>
      ))}
      <button
        onClick={() => onSubmit(allChecked)}
        disabled={submitting || !allChecked}
        className="w-full py-3 bg-teal-600 text-white rounded-xl font-medium hover:bg-teal-700 transition-colors disabled:opacity-50"
      >
        {submitting ? 'Submitting...' : 'Complete Checklist'}
      </button>
    </div>
  );
}
