'use client';

// Browser-native video recording → Mux Direct Upload.
//
// Uses MediaRecorder to capture webm from the user's camera/mic, then PUTs the
// blob to a Mux upload URL obtained from /api/workforce/briefings/upload, and
// polls until the asset is ready.

import { useEffect, useRef, useState } from 'react';
import { Camera, Square, Loader2, X, RotateCcw, CheckCircle, Video } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface RecordedVideo {
  video_url: string;          // Mux HLS playback URL
  video_playback_id: string;
  video_duration_sec: number | null;
  thumbnail_url: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onUploaded: (v: RecordedVideo) => void;
}

type Phase = 'idle' | 'requesting' | 'ready' | 'recording' | 'reviewing' | 'uploading' | 'processing' | 'done' | 'error';

const MAX_RECORDING_SEC = 5 * 60; // 5 minutes
const MAX_POLL_ATTEMPTS = 60;     // ~3 minutes at 3s interval

function pickMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const t of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) return t;
  }
  return 'video/webm';
}

export function VideoRecorder({ open, onClose, onUploaded }: Props) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [progress, setProgress] = useState<string>('');

  const liveRef = useRef<HTMLVideoElement | null>(null);
  const reviewRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);

  // Reset state when modal opens.
  useEffect(() => {
    if (open) {
      setPhase('idle');
      setError(null);
      setElapsed(0);
      setProgress('');
      chunksRef.current = [];
      blobRef.current = null;
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    }
    return () => {
      stopStream();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function stopStream() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  async function startCamera() {
    setPhase('requesting');
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: true,
      });
      streamRef.current = stream;
      if (liveRef.current) {
        liveRef.current.srcObject = stream;
        liveRef.current.muted = true;
        await liveRef.current.play().catch(() => {});
      }
      setPhase('ready');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not access camera');
      setPhase('error');
    }
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) return;
    chunksRef.current = [];
    const mime = pickMimeType();
    const recorder = new MediaRecorder(stream, { mimeType: mime });
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mime });
      blobRef.current = blob;
      const url = URL.createObjectURL(blob);
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = url;
      // Show review video
      setPhase('reviewing');
      setTimeout(() => {
        if (reviewRef.current) {
          reviewRef.current.src = url;
          reviewRef.current.load();
        }
      }, 50);
      // Stop the live preview tracks now that we're reviewing.
      stopStream();
    };
    recorder.start(1000);
    recorderRef.current = recorder;
    setElapsed(0);
    setPhase('recording');
    timerRef.current = window.setInterval(() => {
      setElapsed((s) => {
        const next = s + 1;
        if (next >= MAX_RECORDING_SEC) {
          stopRecording();
          return next;
        }
        return next;
      });
    }, 1000);
  }

  function stopRecording() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    recorderRef.current?.stop();
  }

  function discardAndRetake() {
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    blobUrlRef.current = null;
    blobRef.current = null;
    chunksRef.current = [];
    setElapsed(0);
    startCamera();
  }

  async function uploadAndProcess() {
    const blob = blobRef.current;
    if (!blob) return;
    setPhase('uploading');
    setProgress('Requesting upload URL…');
    setError(null);

    try {
      // 1. Get Mux direct upload URL
      const initRes = await fetch('/api/workforce/briefings/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'video' }),
      });
      if (!initRes.ok) {
        const d = await initRes.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to initialize upload');
      }
      const { upload_url, upload_id } = await initRes.json();
      if (!upload_url || !upload_id) throw new Error('Missing upload URL');

      // 2. PUT the blob to Mux
      setProgress('Uploading to Mux…');
      const putRes = await fetch(upload_url, {
        method: 'PUT',
        body: blob,
        headers: { 'Content-Type': blob.type || 'video/webm' },
      });
      if (!putRes.ok) {
        throw new Error(`Upload failed (${putRes.status})`);
      }

      // 3. Poll for asset readiness
      setPhase('processing');
      setProgress('Mux is processing the video…');
      let attempts = 0;
      let ready: RecordedVideo | null = null;
      while (attempts < MAX_POLL_ATTEMPTS) {
        attempts++;
        await new Promise((r) => setTimeout(r, 3000));
        const statusRes = await fetch(`/api/workforce/briefings/upload?uploadId=${encodeURIComponent(upload_id)}`);
        if (!statusRes.ok) continue;
        const data = await statusRes.json();
        if (data.status === 'ready' && data.playback_id) {
          ready = {
            video_url: `https://stream.mux.com/${data.playback_id}.m3u8`,
            video_playback_id: data.playback_id,
            video_duration_sec: data.duration_sec ?? null,
            thumbnail_url: data.thumbnail_url ?? null,
          };
          break;
        }
        setProgress(`Processing… (${attempts * 3}s)`);
      }
      if (!ready) throw new Error("Mux didn't finish processing in time. The video should appear shortly — try again or paste the URL manually.");

      setPhase('done');
      onUploaded(ready);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
      setPhase('error');
    }
  }

  if (!open) return null;

  const elapsedLabel = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 px-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
          <h3 className="font-semibold text-gray-900 flex items-center gap-2">
            <Camera className="w-5 h-5 text-indigo-600" /> Record briefing video
          </h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
            disabled={phase === 'uploading' || phase === 'processing'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Idle: prompt to enable camera */}
          {phase === 'idle' && (
            <div className="text-center py-10 space-y-4">
              <div className="w-16 h-16 mx-auto bg-indigo-100 rounded-full flex items-center justify-center">
                <Camera className="w-8 h-8 text-indigo-600" />
              </div>
              <p className="text-sm text-gray-600 max-w-sm mx-auto">
                Record a briefing using your camera and microphone. Up to 5 minutes.
              </p>
              <button
                onClick={startCamera}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                Enable camera
              </button>
            </div>
          )}

          {phase === 'requesting' && (
            <div className="text-center py-10">
              <Loader2 className="w-8 h-8 animate-spin text-indigo-600 mx-auto mb-3" />
              <p className="text-sm text-gray-600">Waiting for camera permission…</p>
            </div>
          )}

          {/* Live preview (ready or recording) */}
          {(phase === 'ready' || phase === 'recording') && (
            <>
              <div className="relative rounded-xl overflow-hidden bg-black aspect-video">
                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                <video ref={liveRef} className="w-full h-full object-cover" autoPlay playsInline muted />
                {phase === 'recording' && (
                  <div className="absolute top-3 left-3 flex items-center gap-2 px-2.5 py-1 rounded-full bg-red-600 text-white text-xs font-semibold">
                    <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                    REC {elapsedLabel}
                  </div>
                )}
              </div>
              <div className="flex justify-center gap-3">
                {phase === 'ready' && (
                  <button
                    onClick={startRecording}
                    className="px-6 py-3 rounded-full bg-red-600 text-white font-semibold hover:bg-red-700 flex items-center gap-2 shadow-lg"
                  >
                    <span className="w-3 h-3 rounded-full bg-white" />
                    Start recording
                  </button>
                )}
                {phase === 'recording' && (
                  <button
                    onClick={stopRecording}
                    className="px-6 py-3 rounded-full bg-gray-900 text-white font-semibold hover:bg-gray-800 flex items-center gap-2 shadow-lg"
                  >
                    <Square className="w-4 h-4 fill-white" />
                    Stop
                  </button>
                )}
              </div>
            </>
          )}

          {/* Review */}
          {phase === 'reviewing' && (
            <>
              <div className="rounded-xl overflow-hidden bg-black aspect-video">
                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                <video ref={reviewRef} className="w-full h-full object-contain" controls playsInline />
              </div>
              <div className="flex justify-center gap-3">
                <button
                  onClick={discardAndRetake}
                  className="px-4 py-2.5 rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-50 font-medium flex items-center gap-2"
                >
                  <RotateCcw className="w-4 h-4" /> Re-record
                </button>
                <button
                  onClick={uploadAndProcess}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 flex items-center gap-2"
                >
                  <Video className="w-4 h-4" /> Use this video
                </button>
              </div>
            </>
          )}

          {/* Uploading / processing */}
          {(phase === 'uploading' || phase === 'processing') && (
            <div className="text-center py-10 space-y-3">
              <Loader2 className="w-8 h-8 animate-spin text-indigo-600 mx-auto" />
              <p className="text-sm font-medium text-gray-900">
                {phase === 'uploading' ? 'Uploading…' : 'Processing…'}
              </p>
              <p className="text-xs text-gray-500">{progress}</p>
              <p className="text-xs text-gray-400">Please don't close this window.</p>
            </div>
          )}

          {/* Done */}
          {phase === 'done' && (
            <div className="text-center py-10 space-y-3">
              <CheckCircle className="w-12 h-12 text-green-600 mx-auto" />
              <p className="text-sm font-medium text-gray-900">Video ready!</p>
              <p className="text-xs text-gray-500">It's been added to the briefing.</p>
              <button
                onClick={onClose}
                className="mt-2 px-5 py-2 rounded-xl bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                Done
              </button>
            </div>
          )}

          {/* Error */}
          {phase === 'error' && (
            <div className="space-y-3">
              <div className={cn(
                'rounded-xl border-2 p-4',
                'bg-red-50 border-red-200 text-red-800'
              )}>
                <p className="font-medium text-sm mb-1">Couldn't record video</p>
                <p className="text-sm">{error}</p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => { setPhase('idle'); setError(null); }}
                  className="px-4 py-2 rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-50"
                >
                  Try again
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
