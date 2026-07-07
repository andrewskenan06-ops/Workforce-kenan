import { NextRequest, NextResponse } from 'next/server';
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { sql } from '@/lib/db';

export const runtime = 'nodejs';

const client = new PollyClient({
  region: process.env.AWS_REGION ?? 'us-east-1',
  credentials: {
    accessKeyId: (process.env.AWS_ACCESS_KEY_ID ?? process.env.AWS_ACCESS_KEY_CLS) as string,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY as string,
  },
});

// Polly neural voices we expose in the kiosk voice picker. Keep in sync with
// the dropdown in app/(dashboard)/admin/workforce/lateness-messages/page.tsx.
const ALLOWED_VOICES = new Set([
  'Matthew', 'Joanna', 'Ruth', 'Stephen', 'Danielle', 'Gregory',
  'Kevin', 'Kendra', 'Kimberly', 'Salli', 'Joey', 'Ivy',
]);

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { text?: string; voice?: string };
  const { text } = body;
  if (!text || typeof text !== 'string') {
    return NextResponse.json({ error: 'text required' }, { status: 400 });
  }
  // Voice resolution: explicit body.voice wins (used by the admin "preview"
  // button). Otherwise look up the tenant's saved kiosk_tts_voice pref so the
  // kiosk can call this endpoint without knowing the tenant or voice.
  let voice: string = 'Matthew';
  if (body.voice && ALLOWED_VOICES.has(body.voice)) {
    voice = body.voice;
  } else {
    try {
      const rows = (await sql`
        SELECT p.value
        FROM tenants t
        JOIN tenant_ui_prefs p ON p.tenant_id = t.id AND p.pref_key = 'kiosk_tts_voice'
        WHERE t.status = 'active'
        ORDER BY t.created_at ASC
        LIMIT 1
      `) as Array<{ value: unknown }>;
      const saved = typeof rows[0]?.value === 'string' ? (rows[0].value as string) : null;
      if (saved && ALLOWED_VOICES.has(saved)) voice = saved;
    } catch { /* fall through to Matthew */ }
  }

  try {
    const out = await client.send(
      new SynthesizeSpeechCommand({
        Text: text.slice(0, 1500),
        VoiceId: voice as 'Matthew',
        Engine: 'neural',
        OutputFormat: 'mp3',
        LanguageCode: 'en-US',
      }),
    );
    if (!out.AudioStream) {
      return NextResponse.json({ error: 'no audio' }, { status: 502 });
    }
    const bytes = await out.AudioStream.transformToByteArray();
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    const err = e as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
    console.error('[polly] synth failed', err);
    return NextResponse.json(
      { error: 'polly_failed', name: err?.name, message: err?.message, status: err?.$metadata?.httpStatusCode },
      { status: 500 },
    );
  }
}
