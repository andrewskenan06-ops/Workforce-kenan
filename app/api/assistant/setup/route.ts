// /api/assistant/setup — Create the assistant_tasks table
import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';

export async function POST() {
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS assistant_tasks (
        id SERIAL PRIMARY KEY,
        type TEXT NOT NULL,           -- 'sign', 'email', 'reminder', 'todo'
        status TEXT NOT NULL DEFAULT 'pending',  -- 'pending', 'in_progress', 'done', 'cancelled'
        title TEXT NOT NULL,
        description TEXT,

        -- Sign-specific fields
        sign_text TEXT,
        sign_size TEXT,               -- e.g. '24x36', '18x24', '4x8'
        sign_quantity INTEGER DEFAULT 1,

        -- Email-specific fields
        email_to TEXT,
        email_subject TEXT,
        email_body TEXT,
        email_sent BOOLEAN DEFAULT false,

        -- Reminder-specific fields
        remind_at TIMESTAMPTZ,
        reminder_sent BOOLEAN DEFAULT false,

        -- Metadata
        created_by TEXT DEFAULT 'justin',
        assigned_to TEXT,
        due_date DATE,
        priority TEXT DEFAULT 'normal',  -- 'low', 'normal', 'high', 'urgent'
        notes TEXT,

        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        completed_at TIMESTAMPTZ
      )
    `;

    // SMS columns (added after initial release)
    await sql`ALTER TABLE assistant_tasks ADD COLUMN IF NOT EXISTS sms_to TEXT`;
    await sql`ALTER TABLE assistant_tasks ADD COLUMN IF NOT EXISTS sms_body TEXT`;
    await sql`ALTER TABLE assistant_tasks ADD COLUMN IF NOT EXISTS sms_sent BOOLEAN DEFAULT false`;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_assistant_tasks_status ON assistant_tasks(status)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_assistant_tasks_type ON assistant_tasks(type)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_assistant_tasks_remind_at ON assistant_tasks(remind_at) WHERE remind_at IS NOT NULL AND reminder_sent = false
    `;

    return NextResponse.json({ success: true, message: 'assistant_tasks table created' });
  } catch (error: any) {
    console.error('Setup error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
