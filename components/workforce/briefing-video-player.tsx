'use client';

// Plays briefing videos. Handles three cases:
//  1. video_playback_id is set  → Mux player by playback ID (HLS, hi/lo bitrate switching)
//  2. video_url is HLS (.m3u8)  → Mux player by URL (e.g. legacy or external HLS)
//  3. video_url is plain mp4/etc → native <video> element
//
// Without this, recorded videos (Mux HLS) don't play in Chrome/Edge/Firefox —
// only Safari has native HLS support.

import MuxPlayer from '@mux/mux-player-react';
import { useMemo } from 'react';

interface Props {
  videoUrl: string | null;
  playbackId?: string | null;
  className?: string;
  autoPlay?: boolean;
  onEnded?: () => void;
  onPlay?: () => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
}

function isHls(url: string | null | undefined): boolean {
  if (!url) return false;
  return /\.m3u8(\?|$)/i.test(url) || url.includes('stream.mux.com');
}

/** Extract a Mux playback id from a stream.mux.com URL, if present. */
function playbackIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(/stream\.mux\.com\/([A-Za-z0-9]+)\.m3u8/);
  return m ? m[1] : null;
}

export function BriefingVideoPlayer({
  videoUrl,
  playbackId,
  className,
  autoPlay = false,
  onEnded,
  onPlay,
  onTimeUpdate,
}: Props) {
  // Resolve which playback id to use (explicit > extracted from URL).
  const resolvedPlaybackId = useMemo(
    () => playbackId || playbackIdFromUrl(videoUrl),
    [playbackId, videoUrl]
  );

  // Mux: by playback id (preferred) or by HLS URL.
  if (resolvedPlaybackId) {
    return (
      <MuxPlayer
        playbackId={resolvedPlaybackId}
        streamType="on-demand"
        autoPlay={autoPlay}
        playsInline
        className={className}
        onEnded={onEnded}
        onPlay={onPlay}
        onTimeUpdate={(e) => {
          const el = e.currentTarget as HTMLVideoElement;
          if (onTimeUpdate && el.duration > 0) onTimeUpdate(el.currentTime, el.duration);
        }}
      />
    );
  }

  if (videoUrl && isHls(videoUrl)) {
    return (
      <MuxPlayer
        src={videoUrl}
        streamType="on-demand"
        autoPlay={autoPlay}
        playsInline
        className={className}
        onEnded={onEnded}
        onPlay={onPlay}
        onTimeUpdate={(e) => {
          const el = e.currentTarget as HTMLVideoElement;
          if (onTimeUpdate && el.duration > 0) onTimeUpdate(el.currentTime, el.duration);
        }}
      />
    );
  }

  // Fallback: native <video> for direct mp4/webm URLs.
  if (videoUrl) {
    return (
      // eslint-disable-next-line jsx-a11y/media-has-caption
      <video
        src={videoUrl}
        controls
        autoPlay={autoPlay}
        playsInline
        className={className}
        onEnded={onEnded}
        onPlay={onPlay}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          if (onTimeUpdate && el.duration > 0) onTimeUpdate(el.currentTime, el.duration);
        }}
      />
    );
  }

  return null;
}
