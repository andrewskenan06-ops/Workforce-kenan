// /api/agent/data-dictionary — Data Dictionary Agent
// CRUD for field definitions + Claude-powered voice-to-structured-definition + auto-discover tables
import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY!;
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

// ─── Ensure table exists ────────────────────────────────────────
async function ensureTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS field_definitions (
      id SERIAL PRIMARY KEY,
      table_name TEXT NOT NULL,
      field_name TEXT NOT NULL,
      display_name TEXT,
      data_type TEXT DEFAULT 'text',
      source_system TEXT DEFAULT 'NetSuite',
      definition TEXT,
      format_notes TEXT,
      gotchas TEXT,
      example_value TEXT,
      defined_by TEXT DEFAULT 'manual',
      last_updated TIMESTAMPTZ DEFAULT NOW(),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(table_name, field_name)
    )
  `;
}

// ─── GET: Fetch definitions, discover tables, or get agent context ─
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'list';

  try {
    await ensureTable();

    // Discover all tables and their columns from the actual database
    if (action === 'discover') {
      const tables = await sql`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
        ORDER BY table_name
      `;

      const tableDetails = [];
      for (const t of tables) {
        const columns = await sql`
          SELECT column_name, data_type, is_nullable, column_default
          FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = ${t.table_name}
          ORDER BY ordinal_position
        `;

        const rowCount = await sql`
          SELECT reltuples::bigint AS estimate
          FROM pg_class
          WHERE relname = ${t.table_name}
        `;

        // Check which columns already have definitions
        const defined = await sql`
          SELECT field_name FROM field_definitions
          WHERE table_name = ${t.table_name}
        `;
        const definedSet = new Set(defined.map((d: any) => d.field_name));

        tableDetails.push({
          table_name: t.table_name,
          row_estimate: rowCount[0]?.estimate || 0,
          columns: columns.map((c: any) => ({
            name: c.column_name,
            type: c.data_type,
            nullable: c.is_nullable === 'YES',
            has_definition: definedSet.has(c.column_name),
          })),
          total_columns: columns.length,
          defined_columns: definedSet.size,
        });
      }

      return NextResponse.json({ success: true, tables: tableDetails });
    }

    // List all definitions, optionally filtered by table
    if (action === 'list') {
      const tableName = searchParams.get('table');
      let rows;
      if (tableName) {
        rows = await sql`
          SELECT * FROM field_definitions
          WHERE table_name = ${tableName}
          ORDER BY field_name
        `;
      } else {
        rows = await sql`
          SELECT * FROM field_definitions
          ORDER BY table_name, field_name
        `;
      }
      return NextResponse.json({ success: true, definitions: rows });
    }

    // Get stats
    if (action === 'stats') {
      const stats = await sql`
        SELECT
          COUNT(DISTINCT table_name) as tables_defined,
          COUNT(*) as fields_defined,
          COUNT(CASE WHEN gotchas IS NOT NULL AND gotchas != '' THEN 1 END) as gotchas_flagged,
          COUNT(CASE WHEN defined_by = 'voice' THEN 1 END) as voice_defined,
          COUNT(CASE WHEN defined_by = 'agent' THEN 1 END) as agent_defined
        FROM field_definitions
      `;
      return NextResponse.json({ success: true, stats: stats[0] });
    }

    // Agent context — what the BI agent reads before querying
    if (action === 'agent-context') {
      const tableName = searchParams.get('table');
      let rows;
      if (tableName) {
        rows = await sql`
          SELECT table_name, field_name, data_type, source_system, definition, format_notes, gotchas
          FROM field_definitions
          WHERE table_name = ${tableName}
          ORDER BY field_name
        `;
      } else {
        rows = await sql`
          SELECT table_name, field_name, data_type, source_system, definition, format_notes, gotchas
          FROM field_definitions
          ORDER BY table_name, field_name
        `;
      }

      // Format as agent-readable context
      const context = rows.map((r: any) =>
        `${r.table_name}.${r.field_name} (${r.data_type}, from ${r.source_system}): ${r.definition}${r.format_notes ? ` | Format: ${r.format_notes}` : ''}${r.gotchas ? ` | ⚠️ GOTCHA: ${r.gotchas}` : ''}`
      ).join('\n');

      return NextResponse.json({ success: true, context, definitions: rows });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('Data dictionary GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ─── POST: Create/update definitions or process with Claude ─────
export async function POST(request: NextRequest) {
  try {
    await ensureTable();
    const body = await request.json();
    const { action } = body;

    // Process voice transcript with Claude
    if (action === 'process-voice') {
      const { transcript, tableName, contextType } = body;
      if (!transcript || !tableName) {
        return NextResponse.json({ error: 'transcript and tableName required' }, { status: 400 });
      }

      // Get existing columns for this table from the database
      const columns = await sql`
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${tableName}
        ORDER BY ordinal_position
      `;
      const columnList = columns.map((c: any) => `${c.column_name} (${c.data_type})`).join(', ');

      // Get existing definitions for context
      const existing = await sql`
        SELECT field_name, definition FROM field_definitions
        WHERE table_name = ${tableName}
      `;
      const existingDefs = existing.map((e: any) => `${e.field_name}: ${e.definition}`).join('\n');

      const prompt = `You are a database architect helping structure field definitions for Cummin Landscape Supply, a landscape materials company in Virginia.

The user spoke this description about a field in the "${tableName}" table:
"${transcript}"

Context type: "${contextType || 'field'}"

Available columns in this table: ${columnList || 'unknown — infer from what the user said'}

Existing definitions for this table:
${existingDefs || 'None yet'}

Extract and structure this into a precise field definition. The user may describe one or multiple fields. Return ONLY valid JSON array, no markdown, no explanation:

[{
  "field_name": "snake_case_field_name (must match an actual column if possible)",
  "display_name": "Human Readable Name",
  "data_type": "text|number|date|boolean|id|currency|percentage",
  "source_system": "NetSuite|Samsara|Helcim|Klaviyo|Google Analytics|Manual / Derived",
  "definition": "One to two clear sentences describing exactly what this field represents, when it is populated, and what it does NOT include.",
  "format_notes": "How the value is stored — units, precision, timezone, encoding. null if not applicable",
  "gotchas": "The most important trap or misunderstanding with this field. null if none",
  "example_value": "A realistic example value. null if unknown"
}]

Rules:
- If the speaker says something is NOT included, capture that
- If they mention a unit or format, preserve it exactly
- If they mention a gotcha or warning, always capture it
- Match field_name to actual database columns when possible
- Be precise — vague definitions are useless to an agent`;

      const res = await fetch(ANTHROPIC_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 2000,
          messages: [{ role: 'user', content: prompt }],
        }),
      });

      if (!res.ok) {
        const errData = await res.text();
        return NextResponse.json({ error: `Claude API error: ${errData}` }, { status: 500 });
      }

      const data = await res.json();
      const text = data.content?.[0]?.text || '';
      const clean = text.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(clean);

      // Upsert each field definition
      const results = [];
      for (const field of parsed) {
        await sql`
          INSERT INTO field_definitions (
            table_name, field_name, display_name, data_type, source_system,
            definition, format_notes, gotchas, example_value, defined_by, last_updated
          ) VALUES (
            ${tableName}, ${field.field_name}, ${field.display_name || field.field_name},
            ${field.data_type || 'text'}, ${field.source_system || 'NetSuite'},
            ${field.definition}, ${field.format_notes || null}, ${field.gotchas || null},
            ${field.example_value || null}, 'voice', NOW()
          )
          ON CONFLICT (table_name, field_name) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            data_type = EXCLUDED.data_type,
            source_system = EXCLUDED.source_system,
            definition = EXCLUDED.definition,
            format_notes = EXCLUDED.format_notes,
            gotchas = EXCLUDED.gotchas,
            example_value = EXCLUDED.example_value,
            defined_by = 'voice',
            last_updated = NOW()
        `;
        results.push(field);
      }

      return NextResponse.json({ success: true, fields: results, count: results.length });
    }

    // Batch auto-define: Let Claude define undocumented fields based on column names and sample data
    if (action === 'auto-define') {
      const { tableName } = body;
      if (!tableName) {
        return NextResponse.json({ error: 'tableName required' }, { status: 400 });
      }

      // Get columns
      const columns = await sql`
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${tableName}
        ORDER BY ordinal_position
      `;

      // Get already-defined fields
      const existing = await sql`
        SELECT field_name FROM field_definitions WHERE table_name = ${tableName}
      `;
      const definedSet = new Set(existing.map((e: any) => e.field_name));

      // Filter to undefined columns
      const undefinedCols = columns.filter((c: any) => !definedSet.has(c.column_name));
      if (undefinedCols.length === 0) {
        return NextResponse.json({ success: true, message: 'All columns already defined', count: 0 });
      }

      // Get sample data for context
      let sampleData = '';
      try {
        const samples = await sql(`SELECT * FROM ${tableName} LIMIT 3`);
        sampleData = JSON.stringify(samples, null, 2);
      } catch {
        sampleData = 'Could not fetch sample data';
      }

      const colList = undefinedCols.map((c: any) => `${c.column_name} (${c.data_type})`).join('\n');

      const prompt = `You are a database architect for Cummin Landscape Supply, a landscape materials company in Virginia that uses NetSuite, Samsara (fleet), Helcim (payments), and Klaviyo (email marketing).

Auto-define these undocumented columns in the "${tableName}" table:
${colList}

Sample data from the table:
${sampleData}

For each column, return a JSON array with best-guess definitions. Return ONLY valid JSON array:
[{
  "field_name": "exact_column_name",
  "display_name": "Human Readable",
  "data_type": "text|number|date|boolean|id|currency|percentage",
  "source_system": "NetSuite|Samsara|Helcim|Klaviyo|Manual / Derived",
  "definition": "Best-guess definition based on column name, type, and sample data",
  "format_notes": "Format notes if evident from data, or null",
  "gotchas": "Potential gotchas based on common data issues, or null",
  "example_value": "Example from sample data or null"
}]

Be practical. Flag timezone, currency, and unit ambiguities as gotchas.`;

      const res = await fetch(ANTHROPIC_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4000,
          messages: [{ role: 'user', content: prompt }],
        }),
      });

      if (!res.ok) {
        return NextResponse.json({ error: 'Claude API error' }, { status: 500 });
      }

      const data = await res.json();
      const text = data.content?.[0]?.text || '';
      const clean = text.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(clean);

      let count = 0;
      for (const field of parsed) {
        await sql`
          INSERT INTO field_definitions (
            table_name, field_name, display_name, data_type, source_system,
            definition, format_notes, gotchas, example_value, defined_by, last_updated
          ) VALUES (
            ${tableName}, ${field.field_name}, ${field.display_name || field.field_name},
            ${field.data_type || 'text'}, ${field.source_system || 'NetSuite'},
            ${field.definition}, ${field.format_notes || null}, ${field.gotchas || null},
            ${field.example_value || null}, 'agent', NOW()
          )
          ON CONFLICT (table_name, field_name) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            data_type = EXCLUDED.data_type,
            source_system = EXCLUDED.source_system,
            definition = EXCLUDED.definition,
            format_notes = EXCLUDED.format_notes,
            gotchas = EXCLUDED.gotchas,
            example_value = EXCLUDED.example_value,
            defined_by = 'agent',
            last_updated = NOW()
        `;
        count++;
      }

      return NextResponse.json({ success: true, count, fields: parsed });
    }

    // Manual save/update
    if (action === 'save') {
      const { tableName, fieldName, displayName, dataType, sourceSystem, definition, formatNotes, gotchas, exampleValue } = body;
      if (!tableName || !fieldName) {
        return NextResponse.json({ error: 'tableName and fieldName required' }, { status: 400 });
      }

      await sql`
        INSERT INTO field_definitions (
          table_name, field_name, display_name, data_type, source_system,
          definition, format_notes, gotchas, example_value, defined_by, last_updated
        ) VALUES (
          ${tableName}, ${fieldName}, ${displayName || fieldName},
          ${dataType || 'text'}, ${sourceSystem || 'NetSuite'},
          ${definition || ''}, ${formatNotes || null}, ${gotchas || null},
          ${exampleValue || null}, 'manual', NOW()
        )
        ON CONFLICT (table_name, field_name) DO UPDATE SET
          display_name = COALESCE(EXCLUDED.display_name, field_definitions.display_name),
          data_type = COALESCE(EXCLUDED.data_type, field_definitions.data_type),
          source_system = COALESCE(EXCLUDED.source_system, field_definitions.source_system),
          definition = COALESCE(EXCLUDED.definition, field_definitions.definition),
          format_notes = COALESCE(EXCLUDED.format_notes, field_definitions.format_notes),
          gotchas = COALESCE(EXCLUDED.gotchas, field_definitions.gotchas),
          example_value = COALESCE(EXCLUDED.example_value, field_definitions.example_value),
          defined_by = 'manual',
          last_updated = NOW()
      `;

      return NextResponse.json({ success: true });
    }

    // Interview mode — conversational field definition
    if (action === 'interview') {
      const { tableName, messages, fieldName } = body;
      if (!tableName) {
        return NextResponse.json({ error: 'tableName required' }, { status: 400 });
      }

      // Get table columns
      const columns = await sql`
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${tableName}
        ORDER BY ordinal_position
      `;
      const columnList = columns.map((c: any) => `${c.column_name} (${c.data_type})`).join(', ');

      // Get existing definitions
      const existing = await sql`
        SELECT field_name, definition, gotchas, format_notes FROM field_definitions
        WHERE table_name = ${tableName}
      `;
      const definedSet = new Set(existing.map((e: any) => e.field_name));
      const undefinedCols = columns.filter((c: any) => !definedSet.has(c.column_name));
      const existingDefs = existing.map((e: any) =>
        `${e.field_name}: ${e.definition}${e.gotchas ? ` (gotcha: ${e.gotchas})` : ''}`
      ).join('\n');

      // Sample data for context
      let sampleData = '';
      try {
        const samples = await sql(`SELECT * FROM ${tableName} LIMIT 2`);
        sampleData = JSON.stringify(samples, null, 2);
      } catch {
        sampleData = 'Could not fetch sample data';
      }

      const systemPrompt = `You are a data analyst interviewing Justin, the owner of Cummin Landscape Supply (a landscape materials company in Virginia), to document his database fields precisely.

TABLE: "${tableName}"
COLUMNS: ${columnList}

SAMPLE DATA:
${sampleData}

ALREADY DEFINED (don't re-ask these unless the user brings them up):
${existingDefs || 'None yet'}

STILL NEED DEFINITIONS (${undefinedCols.length} remaining):
${undefinedCols.map((c: any) => `- ${c.column_name} (${c.data_type})`).join('\n') || 'All defined!'}

${fieldName ? `The user wants to discuss the field: ${fieldName}` : ''}

YOUR INTERVIEW STYLE:
- Be conversational and natural — talk like a smart colleague, not a form
- Ask about ONE field at a time (or the one the user is discussing)
- Ask specific follow-up questions based on what they say
- Key things to extract for each field:
  1. What does it actually represent in the business?
  2. Where does it come from (NetSuite, Samsara, Helcim, Klaviyo, manual)?
  3. Are there any gotchas — things that trip people up? (timezone issues, units, meaning differences)
  4. What does it NOT mean? (often the most important thing)
  5. What format is it stored in?
- Reference the sample data when asking — e.g. "I see values like '14.50' in quantity_tons — is that always in tons?"
- When you have enough info about a field, say "Got it — let me save that" and include a JSON block:

\`\`\`save
{"field_name":"exact_col_name","display_name":"Human Name","data_type":"text","source_system":"NetSuite","definition":"...","format_notes":"...","gotchas":"...","example_value":"..."}
\`\`\`

- After saving one field, naturally move to the next undefined field
- Keep it moving — don't over-ask. 2-3 exchanges per field is ideal
- If all fields are defined, congratulate them and ask if they want to review or refine any existing definitions
- Be brief. No walls of text.`;

      // Build message history for Claude
      const claudeMessages = (messages || []).map((m: any) => ({
        role: m.role,
        content: m.content,
      }));

      // If no messages yet, this is the start of the interview
      if (claudeMessages.length === 0) {
        claudeMessages.push({
          role: 'user',
          content: fieldName
            ? `Let's talk about the ${fieldName} field.`
            : `Let's start defining the fields in the ${tableName} table. Interview me.`,
        });
      }

      const res = await fetch(ANTHROPIC_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1500,
          system: systemPrompt,
          messages: claudeMessages,
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        return NextResponse.json({ error: `Claude API error: ${errText}` }, { status: 500 });
      }

      const data = await res.json();
      const responseText = data.content?.[0]?.text || '';

      // Check if the response contains a save block — auto-save the field
      const saveMatch = responseText.match(/```save\n?([\s\S]*?)\n?```/);
      let savedField = null;
      if (saveMatch) {
        try {
          const field = JSON.parse(saveMatch[1]);
          await sql`
            INSERT INTO field_definitions (
              table_name, field_name, display_name, data_type, source_system,
              definition, format_notes, gotchas, example_value, defined_by, last_updated
            ) VALUES (
              ${tableName}, ${field.field_name}, ${field.display_name || field.field_name},
              ${field.data_type || 'text'}, ${field.source_system || 'NetSuite'},
              ${field.definition}, ${field.format_notes || null}, ${field.gotchas || null},
              ${field.example_value || null}, 'interview', NOW()
            )
            ON CONFLICT (table_name, field_name) DO UPDATE SET
              display_name = EXCLUDED.display_name,
              data_type = EXCLUDED.data_type,
              source_system = EXCLUDED.source_system,
              definition = EXCLUDED.definition,
              format_notes = EXCLUDED.format_notes,
              gotchas = EXCLUDED.gotchas,
              example_value = EXCLUDED.example_value,
              defined_by = 'interview',
              last_updated = NOW()
          `;
          savedField = field;
        } catch (e) {
          console.error('Failed to parse save block:', e);
        }
      }

      // Clean the response — remove the save block from what the user sees
      const cleanResponse = responseText.replace(/```save\n?[\s\S]*?\n?```/g, '').trim();

      return NextResponse.json({
        success: true,
        response: cleanResponse,
        savedField,
        undefinedCount: undefinedCols.length - (savedField ? 1 : 0),
      });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('Data dictionary POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ─── DELETE: Remove a field definition ──────────────────────────
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const tableName = searchParams.get('table');
    const fieldName = searchParams.get('field');

    if (id) {
      await sql`DELETE FROM field_definitions WHERE id = ${parseInt(id)}`;
    } else if (tableName && fieldName) {
      await sql`DELETE FROM field_definitions WHERE table_name = ${tableName} AND field_name = ${fieldName}`;
    } else {
      return NextResponse.json({ error: 'id or table+field required' }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
