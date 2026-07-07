// Briefing media upload API
//
// POST → create a Mux direct upload URL for video, or upload audio to Vercel Blob
// GET  → check Mux upload status
//
// Pattern ported from nextjs-boilerplate/app/api/admin/videos/upload/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';

const MUX_TOKEN_ID = process.env.MUX_TOKEN_ID;
const MUX_TOKEN_SECRET = process.env.MUX_TOKEN_SECRET;

function getMuxAuth(): string {
  if (!MUX_TOKEN_ID || !MUX_TOKEN_SECRET) throw new Error('Mux credentials not configured');
  return Buffer.from(`${MUX_TOKEN_ID}:${MUX_TOKEN_SECRET}`).toString('base64');
}

// POST: Create upload URL
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json();
  const { type } = body; // 'video' or 'audio'

  if (type === 'video') {
    return handleVideoUpload();
  }

  if (type === 'audio') {
    return handleAudioUpload(req);
  }

  return NextResponse.json({ error: 'type must be "video" or "audio"' }, { status: 400 });
}

// GET: Check Mux upload status
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const uploadId = searchParams.get('uploadId');
  if (!uploadId) return NextResponse.json({ error: 'uploadId required' }, { status: 400 });

  try {
    const auth = getMuxAuth();
    const res = await fetch(`https://api.mux.com/video/v1/uploads/${uploadId}`, {
      headers: { Authorization: `Basic ${auth}` },
    });

    if (!res.ok) {
      return NextResponse.json({ error: 'Failed to check upload status' }, { status: 500 });
    }

    const data = await res.json();
    const upload = data.data;

    if (upload.status === 'asset_created' && upload.asset_id) {
      // Get asset details for playback ID and duration
      const assetRes = await fetch(`https://api.mux.com/video/v1/assets/${upload.asset_id}`, {
        headers: { Authorization: `Basic ${auth}` },
      });

      if (assetRes.ok) {
        const assetData = await assetRes.json();
        const asset = assetData.data;
        const playbackId = asset.playback_ids?.[0]?.id;
        const duration = asset.duration;

        return NextResponse.json({
          status: 'ready',
          asset_id: upload.asset_id,
          playback_id: playbackId,
          duration_sec: duration ? Math.round(duration) : null,
          thumbnail_url: playbackId ? `https://image.mux.com/${playbackId}/thumbnail.jpg?width=640&height=360` : null,
        });
      }
    }

    return NextResponse.json({
      status: upload.status === 'waiting' ? 'waiting' : upload.status === 'uploading' ? 'uploading' : upload.status,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// ── Video: Mux Direct Upload ────────────────────────────────────────

async function handleVideoUpload(): Promise<NextResponse> {
  try {
    const auth = getMuxAuth();

    const res = await fetch('https://api.mux.com/video/v1/uploads', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        cors_origin: '*',
        new_asset_settings: {
          playback_policy: ['public'],
          max_resolution_tier: '1080p',
          encoding_tier: 'baseline',
        },
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return NextResponse.json({ error: `Mux error: ${err}` }, { status: 500 });
    }

    const data = await res.json();
    return NextResponse.json({
      upload_url: data.data.url,
      upload_id: data.data.id,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// ── Audio: Vercel Blob ──────────────────────────────────────────────

async function handleAudioUpload(req: NextRequest): Promise<NextResponse> {
  // For audio files, we use Vercel Blob storage
  // The client will upload the file in a follow-up request
  // This endpoint returns a pre-signed upload URL

  // Audio files can be uploaded to any CDN/storage and the URL provided when creating the briefing.
  // When Vercel Blob is configured (BLOB_READ_WRITE_TOKEN), audio uploads will go there.
  // For now, return guidance on supported upload paths.
  return NextResponse.json({
    message: 'Upload audio to your preferred storage and provide the URL when creating the briefing.',
    supported_formats: ['mp3', 'wav', 'ogg', 'm4a'],
    max_size_mb: 50,
  });
}
