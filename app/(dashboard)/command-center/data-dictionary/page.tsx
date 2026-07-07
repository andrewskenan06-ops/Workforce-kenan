'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, Loader2, RefreshCw, Database, BookOpen, Mic, MicOff,
  Search, AlertTriangle, ChevronDown, ChevronRight, Trash2,
  Wand2, Download, CheckCircle, Info, Zap, Plus, X,
  MessageSquare, Send, User, Bot,
} from 'lucide-react';

// ─── Types ──────────────────────────────────────────────────────
interface TableInfo {
  table_name: string;
  row_estimate: number;
  columns: ColumnInfo[];
  total_columns: number;
  defined_columns: number;
}

interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  has_definition: boolean;
}

interface FieldDefinition {
  id: number;
  table_name: string;
  field_name: string;
  display_name: string;
  data_type: string;
  source_system: string;
  definition: string;
  format_notes: string | null;
  gotchas: string | null;
  example_value: string | null;
  defined_by: string;
  last_updated: string;
}

interface Stats {
  tables_defined: number;
  fields_defined: number;
  gotchas_flagged: number;
  voice_defined: number;
  agent_defined: number;
}

// ─── Constants ──────────────────────────────────────────────────
const SOURCE_COLORS: Record<string, string> = {
  'NetSuite': 'bg-emerald-100 text-emerald-700 border-emerald-200',
  'Samsara': 'bg-amber-100 text-amber-700 border-amber-200',
  'Helcim': 'bg-indigo-100 text-indigo-700 border-indigo-200',
  'Klaviyo': 'bg-pink-100 text-pink-700 border-pink-200',
  'Google Analytics': 'bg-blue-100 text-blue-700 border-blue-200',
  'Manual / Derived': 'bg-cyan-100 text-cyan-700 border-cyan-200',
};

const TYPE_COLORS: Record<string, string> = {
  'text': 'bg-indigo-50 text-indigo-600 border-indigo-200',
  'number': 'bg-emerald-50 text-emerald-600 border-emerald-200',
  'date': 'bg-amber-50 text-amber-600 border-amber-200',
  'boolean': 'bg-red-50 text-red-600 border-red-200',
  'id': 'bg-purple-50 text-purple-600 border-purple-200',
  'currency': 'bg-green-50 text-green-700 border-green-200',
  'percentage': 'bg-orange-50 text-orange-600 border-orange-200',
};

const SOURCE_DOTS: Record<string, string> = {
  'NetSuite': 'bg-emerald-500',
  'Samsara': 'bg-amber-500',
  'Helcim': 'bg-indigo-500',
  'Klaviyo': 'bg-pink-500',
  'Google Analytics': 'bg-blue-500',
  'Manual / Derived': 'bg-cyan-500',
};

// ─── Component ──────────────────────────────────────────────────
export default function DataDictionaryPage() {
  // State
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [definitions, setDefinitions] = useState<FieldDefinition[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [activeTable, setActiveTable] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());

  // Voice state
  const [recording, setRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [processing, setProcessing] = useState(false);
  const [contextType, setContextType] = useState('field');
  const recognitionRef = useRef<any>(null);

  // Auto-define state
  const [autoDefining, setAutoDefining] = useState<string | null>(null);

  // Interview state
  const [mode, setMode] = useState<'voice' | 'interview'>('interview');
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatRecording, setChatRecording] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatRecognitionRef = useRef<any>(null);

  // Manual add state
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [manualField, setManualField] = useState({
    fieldName: '', displayName: '', dataType: 'text', sourceSystem: 'NetSuite',
    definition: '', formatNotes: '', gotchas: '', exampleValue: '',
  });

  // ─── Data Fetching ──────────────────────────────────────────
  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [tablesRes, statsRes] = await Promise.all([
        fetch('/api/agent/data-dictionary?action=discover'),
        fetch('/api/agent/data-dictionary?action=stats'),
      ]);
      const tablesData = await tablesRes.json();
      const statsData = await statsRes.json();
      if (tablesData.success) setTables(tablesData.tables);
      if (statsData.success) setStats(statsData.stats);
    } catch (err) {
      console.error('Failed to fetch:', err);
    }
    setLoading(false);
  }, []);

  const fetchDefinitions = useCallback(async (tableName: string) => {
    try {
      const res = await fetch(`/api/agent/data-dictionary?action=list&table=${encodeURIComponent(tableName)}`);
      const data = await res.json();
      if (data.success) setDefinitions(data.definitions);
    } catch (err) {
      console.error('Failed to fetch definitions:', err);
    }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  useEffect(() => {
    if (activeTable) fetchDefinitions(activeTable);
  }, [activeTable, fetchDefinitions]);

  // ─── Speech Recognition ─────────────────────────────────────
  useEffect(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    let finalTranscript = '';
    recognition.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalTranscript += t;
        else interim += t;
      }
      setTranscript(finalTranscript + interim);
    };
    recognition.onerror = () => { setRecording(false); };
    recognition.onend = () => {
      if (recognitionRef.current?._shouldRestart) {
        try { recognition.start(); } catch {}
      }
    };
    recognitionRef.current = recognition;

    return () => { try { recognition.stop(); } catch {} };
  }, []);

  function toggleRecording() {
    if (!recognitionRef.current) return;
    if (recording) {
      recognitionRef.current._shouldRestart = false;
      recognitionRef.current.stop();
      setRecording(false);
    } else {
      setTranscript('');
      recognitionRef.current._shouldRestart = true;
      try { recognitionRef.current.start(); } catch {}
      setRecording(true);
    }
  }

  // ─── Process with Claude ────────────────────────────────────
  async function processVoice() {
    if (!transcript.trim() || !activeTable) return;
    setProcessing(true);
    try {
      const res = await fetch('/api/agent/data-dictionary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'process-voice',
          transcript: transcript.trim(),
          tableName: activeTable,
          contextType,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setTranscript('');
        await fetchDefinitions(activeTable);
        await fetchAll();
      } else {
        alert('Error: ' + (data.error || 'Unknown error'));
      }
    } catch (err) {
      alert('Failed to process. Check connection.');
    }
    setProcessing(false);
  }

  // ─── Auto-define table ──────────────────────────────────────
  async function autoDefineTable(tableName: string) {
    setAutoDefining(tableName);
    try {
      const res = await fetch('/api/agent/data-dictionary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'auto-define', tableName }),
      });
      const data = await res.json();
      if (data.success) {
        if (activeTable === tableName) await fetchDefinitions(tableName);
        await fetchAll();
      }
    } catch (err) {
      console.error('Auto-define failed:', err);
    }
    setAutoDefining(null);
  }

  // ─── Interview chat ─────────────────────────────────────────
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  // Reset chat when table changes
  useEffect(() => {
    setChatMessages([]);
  }, [activeTable]);

  // Speech recognition for chat input
  useEffect(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    let finalTranscript = '';
    recognition.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalTranscript += t + ' ';
        else interim += t;
      }
      setChatInput(finalTranscript + interim);
    };
    recognition.onerror = () => { setChatRecording(false); };
    recognition.onend = () => {
      if (chatRecognitionRef.current?._shouldRestart) {
        try { recognition.start(); } catch {}
      }
    };
    chatRecognitionRef.current = recognition;

    return () => { try { recognition.stop(); } catch {} };
  }, []);

  function toggleChatRecording() {
    if (!chatRecognitionRef.current) return;
    if (chatRecording) {
      chatRecognitionRef.current._shouldRestart = false;
      chatRecognitionRef.current.stop();
      setChatRecording(false);
    } else {
      setChatInput('');
      chatRecognitionRef.current._shouldRestart = true;
      try { chatRecognitionRef.current.start(); } catch {}
      setChatRecording(true);
    }
  }

  async function startInterview(fieldName?: string) {
    if (!activeTable) return;
    setChatMessages([]);
    setChatLoading(true);
    try {
      const res = await fetch('/api/agent/data-dictionary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'interview',
          tableName: activeTable,
          messages: [],
          fieldName: fieldName || null,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setChatMessages([{ role: 'assistant', content: data.response }]);
        if (data.savedField) {
          await fetchDefinitions(activeTable);
          await fetchAll();
        }
      }
    } catch (err) {
      console.error('Interview start failed:', err);
    }
    setChatLoading(false);
  }

  async function sendChatMessage(text?: string) {
    const msg = text || chatInput.trim();
    if (!msg || !activeTable) return;

    // Stop recording if active
    if (chatRecording) {
      chatRecognitionRef.current._shouldRestart = false;
      chatRecognitionRef.current?.stop();
      setChatRecording(false);
    }

    const newMessages = [...chatMessages, { role: 'user' as const, content: msg }];
    setChatMessages(newMessages);
    setChatInput('');
    setChatLoading(true);

    try {
      const res = await fetch('/api/agent/data-dictionary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'interview',
          tableName: activeTable,
          messages: newMessages,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setChatMessages([...newMessages, { role: 'assistant', content: data.response }]);
        if (data.savedField) {
          await fetchDefinitions(activeTable);
          await fetchAll();
        }
      }
    } catch (err) {
      setChatMessages([...newMessages, { role: 'assistant', content: 'Error — check your connection and try again.' }]);
    }
    setChatLoading(false);
  }

  // ─── Delete definition ──────────────────────────────────────
  async function deleteDefinition(id: number) {
    try {
      await fetch(`/api/agent/data-dictionary?id=${id}`, { method: 'DELETE' });
      if (activeTable) await fetchDefinitions(activeTable);
      await fetchAll();
    } catch (err) {
      console.error('Delete failed:', err);
    }
  }

  // ─── Manual save ────────────────────────────────────────────
  async function saveManualField() {
    if (!activeTable || !manualField.fieldName) return;
    try {
      await fetch('/api/agent/data-dictionary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          tableName: activeTable,
          fieldName: manualField.fieldName,
          displayName: manualField.displayName || manualField.fieldName,
          dataType: manualField.dataType,
          sourceSystem: manualField.sourceSystem,
          definition: manualField.definition,
          formatNotes: manualField.formatNotes || null,
          gotchas: manualField.gotchas || null,
          exampleValue: manualField.exampleValue || null,
        }),
      });
      setShowManualAdd(false);
      setManualField({ fieldName: '', displayName: '', dataType: 'text', sourceSystem: 'NetSuite', definition: '', formatNotes: '', gotchas: '', exampleValue: '' });
      await fetchDefinitions(activeTable);
      await fetchAll();
    } catch (err) {
      console.error('Save failed:', err);
    }
  }

  // ─── Export ─────────────────────────────────────────────────
  async function exportJSON() {
    const res = await fetch('/api/agent/data-dictionary?action=list');
    const data = await res.json();
    if (!data.success) return;
    const blob = new Blob([JSON.stringify(data.definitions, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cummin_data_dictionary.json';
    a.click();
  }

  async function exportSQL() {
    const res = await fetch('/api/agent/data-dictionary?action=list');
    const data = await res.json();
    if (!data.success) return;
    const esc = (s: string) => (s || '').replace(/'/g, "''");
    const rows = data.definitions.map((d: FieldDefinition) =>
      `  ('${esc(d.table_name)}', '${esc(d.field_name)}', '${esc(d.data_type)}', '${esc(d.source_system)}', '${esc(d.definition)}', '${esc(d.format_notes || '')}', '${esc(d.gotchas || '')}', '${esc(d.example_value || '')}', NOW())`
    ).join(',\n');
    const sql = `INSERT INTO field_definitions (table_name, field_name, data_type, source_system, definition, format_notes, gotchas, example_value, last_updated)\nVALUES\n${rows}\nON CONFLICT (table_name, field_name) DO UPDATE SET\n  definition = EXCLUDED.definition,\n  format_notes = EXCLUDED.format_notes,\n  gotchas = EXCLUDED.gotchas,\n  last_updated = NOW();`;
    const blob = new Blob([sql], { type: 'text/sql' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cummin_data_dictionary.sql';
    a.click();
  }

  // ─── Filter tables ──────────────────────────────────────────
  const filteredTables = tables.filter(t =>
    t.table_name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const activeTableInfo = tables.find(t => t.table_name === activeTable);
  const definedFieldNames = new Set(definitions.map(d => d.field_name));
  const undefinedColumns = activeTableInfo?.columns.filter(c => !definedFieldNames.has(c.name)) || [];

  // ─── Render ─────────────────────────────────────────────────
  return (
    <div className="max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <Link href="/command-center" className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
            <ArrowLeft className="w-5 h-5 text-gray-500" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <BookOpen className="w-6 h-6 text-indigo-600" />
              Data Dictionary
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">
              Define every field so your agents know what the data actually means
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={exportJSON} className="px-3 py-2 text-sm border border-gray-200 rounded-lg hover:bg-gray-50 flex items-center gap-1.5">
            <Download className="w-4 h-4" /> JSON
          </button>
          <button onClick={exportSQL} className="px-3 py-2 text-sm border border-gray-200 rounded-lg hover:bg-gray-50 flex items-center gap-1.5">
            <Download className="w-4 h-4" /> SQL
          </button>
          <button onClick={fetchAll} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
            <RefreshCw className={`w-4 h-4 text-gray-500 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Stats bar */}
      {stats && (
        <div className="grid grid-cols-5 gap-3 mb-6">
          {[
            { label: 'Tables', value: stats.tables_defined, color: 'text-indigo-600' },
            { label: 'Fields Defined', value: stats.fields_defined, color: 'text-emerald-600' },
            { label: 'Gotchas Flagged', value: stats.gotchas_flagged, color: 'text-amber-600' },
            { label: 'Voice Defined', value: stats.voice_defined, color: 'text-purple-600' },
            { label: 'Agent Defined', value: stats.agent_defined, color: 'text-blue-600' },
          ].map(s => (
            <div key={s.label} className="bg-white border border-gray-200 rounded-xl px-4 py-3 text-center">
              <div className={`text-2xl font-bold ${s.color}`}>{s.value}</div>
              <div className="text-[10px] text-gray-500 uppercase tracking-wider mt-0.5">{s.label}</div>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-[300px_1fr] gap-5">
        {/* ─── Sidebar: Table List ──────────────────────────── */}
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Search tables..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
            />
          </div>

          <div className="text-[10px] text-gray-400 uppercase tracking-wider px-1">
            {filteredTables.length} Tables in Database
          </div>

          <div className="space-y-1.5 max-h-[calc(100vh-320px)] overflow-y-auto pr-1">
            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
              </div>
            ) : (
              filteredTables.map(t => {
                const pct = t.total_columns > 0 ? Math.round((t.defined_columns / t.total_columns) * 100) : 0;
                const isActive = t.table_name === activeTable;
                return (
                  <button
                    key={t.table_name}
                    onClick={() => setActiveTable(t.table_name)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg border transition-all ${
                      isActive
                        ? 'bg-indigo-50 border-indigo-300 shadow-sm'
                        : 'bg-white border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className={`text-sm font-medium ${isActive ? 'text-indigo-700' : 'text-gray-800'}`}>
                        {t.table_name}
                      </span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${
                        pct === 100 ? 'bg-emerald-100 text-emerald-700' :
                        pct > 0 ? 'bg-amber-100 text-amber-700' :
                        'bg-gray-100 text-gray-500'
                      }`}>
                        {t.defined_columns}/{t.total_columns}
                      </span>
                    </div>
                    {/* Progress bar */}
                    <div className="mt-1.5 h-1 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct === 100 ? 'bg-emerald-500' : pct > 0 ? 'bg-amber-400' : 'bg-gray-200'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between mt-1">
                      <span className="text-[10px] text-gray-400">
                        ~{Number(t.row_estimate).toLocaleString()} rows
                      </span>
                      <span className="text-[10px] text-gray-400">{pct}%</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Source systems legend */}
          <div className="border-t border-gray-200 pt-3 mt-3">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-2 px-1">Source Systems</div>
            <div className="space-y-1.5">
              {Object.entries(SOURCE_DOTS).map(([name, dot]) => (
                <div key={name} className="flex items-center gap-2 px-1">
                  <div className={`w-2 h-2 rounded-full ${dot}`} />
                  <span className="text-xs text-gray-500">{name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ─── Main Panel ──────────────────────────────────── */}
        <div className="space-y-4">
          {!activeTable ? (
            <div className="bg-white border border-gray-200 rounded-xl p-12 text-center">
              <Database className="w-12 h-12 text-gray-300 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-gray-600 mb-2">Select a table</h3>
              <p className="text-sm text-gray-400">
                Choose a table from the sidebar to view and define its fields
              </p>
            </div>
          ) : (
            <>
              {/* Mode Toggle */}
              <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1 w-fit">
                <button
                  onClick={() => setMode('interview')}
                  className={`px-3 py-1.5 text-sm rounded-md transition-colors flex items-center gap-1.5 ${
                    mode === 'interview' ? 'bg-white shadow-sm text-indigo-700 font-medium' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" /> Interview Me
                </button>
                <button
                  onClick={() => setMode('voice')}
                  className={`px-3 py-1.5 text-sm rounded-md transition-colors flex items-center gap-1.5 ${
                    mode === 'voice' ? 'bg-white shadow-sm text-indigo-700 font-medium' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" /> Voice / Type
                </button>
              </div>

              {/* Interview Panel */}
              {mode === 'interview' && (
                <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                  {/* Chat header */}
                  <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-indigo-50 to-white">
                    <div className="flex items-center gap-2">
                      <Bot className="w-4 h-4 text-indigo-600" />
                      <span className="text-sm font-semibold text-gray-800">Field Interview</span>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-100 text-indigo-600">
                        {undefinedColumns.length} fields remaining
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {chatMessages.length > 0 && (
                        <button
                          onClick={() => setChatMessages([])}
                          className="text-xs text-gray-400 hover:text-gray-600 px-2 py-1 rounded hover:bg-gray-100"
                        >
                          Clear
                        </button>
                      )}
                      <button
                        onClick={() => startInterview()}
                        disabled={chatLoading}
                        className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:bg-gray-300 flex items-center gap-1"
                      >
                        {chatMessages.length === 0 ? 'Start Interview' : 'Restart'}
                      </button>
                    </div>
                  </div>

                  {/* Chat messages */}
                  <div className="h-[340px] overflow-y-auto px-5 py-4 space-y-4">
                    {chatMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center">
                        <MessageSquare className="w-10 h-10 text-gray-200 mb-3" />
                        <p className="text-sm text-gray-500 font-medium mb-1">Ready to interview you about {activeTable}</p>
                        <p className="text-xs text-gray-400 max-w-sm mb-4">
                          Click "Start Interview" and I'll ask you about each field one at a time.
                          Just answer naturally — I'll handle the structuring.
                        </p>
                        {undefinedColumns.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 justify-center max-w-md">
                            {undefinedColumns.slice(0, 8).map(c => (
                              <button
                                key={c.name}
                                onClick={() => startInterview(c.name)}
                                className="text-[11px] px-2 py-1 rounded border border-gray-200 text-gray-500 hover:border-indigo-300 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"
                              >
                                {c.name}
                              </button>
                            ))}
                            {undefinedColumns.length > 8 && (
                              <span className="text-[11px] px-2 py-1 text-gray-400">+{undefinedColumns.length - 8} more</span>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      chatMessages.map((msg, i) => (
                        <div key={i} className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : ''}`}>
                          {msg.role === 'assistant' && (
                            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-indigo-100 flex items-center justify-center">
                              <Bot className="w-4 h-4 text-indigo-600" />
                            </div>
                          )}
                          <div className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                            msg.role === 'user'
                              ? 'bg-indigo-600 text-white'
                              : 'bg-gray-50 border border-gray-200 text-gray-700'
                          }`}>
                            {msg.content.split('\n').map((line, j) => (
                              <p key={j} className={j > 0 ? 'mt-2' : ''}>{line}</p>
                            ))}
                          </div>
                          {msg.role === 'user' && (
                            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-indigo-600 flex items-center justify-center">
                              <User className="w-4 h-4 text-white" />
                            </div>
                          )}
                        </div>
                      ))
                    )}
                    {chatLoading && (
                      <div className="flex gap-3">
                        <div className="flex-shrink-0 w-7 h-7 rounded-full bg-indigo-100 flex items-center justify-center">
                          <Bot className="w-4 h-4 text-indigo-600" />
                        </div>
                        <div className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 flex items-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                          <span className="text-sm text-gray-400">Thinking...</span>
                        </div>
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Chat input */}
                  {chatMessages.length > 0 && (
                    <div className="border-t border-gray-100 px-4 py-3 flex items-center gap-2">
                      <button
                        onClick={toggleChatRecording}
                        className={`flex-shrink-0 p-2 rounded-full transition-all ${
                          chatRecording
                            ? 'bg-red-100 text-red-600 animate-pulse'
                            : 'bg-gray-100 text-gray-500 hover:bg-indigo-50 hover:text-indigo-600'
                        }`}
                        title={chatRecording ? 'Stop recording' : 'Speak your answer'}
                      >
                        {chatRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                      </button>
                      <input
                        type="text"
                        value={chatInput}
                        onChange={e => setChatInput(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); } }}
                        placeholder={chatRecording ? 'Listening... speak your answer' : 'Type your answer or click the mic to speak...'}
                        className={`flex-1 px-3 py-2 text-sm border rounded-lg focus:outline-none focus:border-indigo-400 ${
                          chatRecording ? 'border-red-200 bg-red-50' : 'border-gray-200'
                        }`}
                        disabled={chatLoading}
                      />
                      <button
                        onClick={() => sendChatMessage()}
                        disabled={!chatInput.trim() || chatLoading}
                        className="flex-shrink-0 p-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:bg-gray-200 disabled:text-gray-400 transition-colors"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Voice Input Panel */}
              {mode === 'voice' && (
              <div className="bg-white border border-gray-200 rounded-xl p-5">
                <div className="flex items-start gap-4">
                  {/* Mic button */}
                  <button
                    onClick={toggleRecording}
                    className={`flex-shrink-0 w-14 h-14 rounded-full flex items-center justify-center transition-all ${
                      recording
                        ? 'bg-red-100 border-2 border-red-400 text-red-600 animate-pulse'
                        : 'bg-gray-100 border-2 border-gray-300 text-gray-500 hover:border-indigo-400 hover:text-indigo-600'
                    }`}
                  >
                    {recording ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-2">
                      <div>
                        <h3 className="text-sm font-semibold text-gray-800">
                          {recording ? 'Recording...' : 'Voice Define'}
                        </h3>
                        <p className="text-xs text-gray-400">
                          {recording
                            ? 'Speak naturally — describe the field, source, and any gotchas'
                            : 'Press the mic and describe what a field means in plain English'}
                        </p>
                      </div>
                    </div>

                    {/* Context type pills */}
                    <div className="flex items-center gap-2 mb-3">
                      <span className="text-[10px] text-gray-400">Context:</span>
                      {[
                        { key: 'field', label: 'Field Definition' },
                        { key: 'gotcha', label: 'Gotcha / Warning' },
                        { key: 'format', label: 'Format Note' },
                        { key: 'example', label: 'Example' },
                      ].map(ctx => (
                        <button
                          key={ctx.key}
                          onClick={() => setContextType(ctx.key)}
                          className={`text-[11px] px-2.5 py-1 rounded-md border transition-colors ${
                            contextType === ctx.key
                              ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                              : 'bg-gray-50 border-gray-200 text-gray-500 hover:border-gray-300'
                          }`}
                        >
                          {ctx.label}
                        </button>
                      ))}
                    </div>

                    {/* Transcript box */}
                    <div
                      contentEditable={!recording}
                      suppressContentEditableWarning
                      onBlur={e => setTranscript(e.currentTarget.textContent || '')}
                      className={`min-h-[60px] p-3 rounded-lg border text-sm leading-relaxed ${
                        transcript
                          ? 'bg-white border-gray-300 text-gray-800'
                          : 'bg-gray-50 border-gray-200 text-gray-400 italic'
                      }`}
                    >
                      {transcript || 'Tap the mic and say something like: "The amount field stores the total in cents, not dollars. It comes from Helcim and you have to divide by 100."'}
                    </div>

                    {/* Process button */}
                    <button
                      onClick={processVoice}
                      disabled={!transcript.trim() || processing}
                      className={`mt-3 w-full py-2.5 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
                        transcript.trim() && !processing
                          ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                          : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                      }`}
                    >
                      {processing ? (
                        <><Loader2 className="w-4 h-4 animate-spin" /> Structuring with Claude...</>
                      ) : (
                        <><Wand2 className="w-4 h-4" /> Structure with Claude</>
                      )}
                    </button>
                  </div>
                </div>
              </div>
              )}

              {/* Table header + actions */}
              <div className="bg-white border border-gray-200 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">{activeTable}</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {definitions.length} fields defined &middot; {undefinedColumns.length} remaining &middot; ~{Number(activeTableInfo?.row_estimate || 0).toLocaleString()} rows
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => autoDefineTable(activeTable)}
                    disabled={autoDefining === activeTable || undefinedColumns.length === 0}
                    className={`px-3 py-2 text-sm rounded-lg border flex items-center gap-1.5 transition-colors ${
                      autoDefining === activeTable
                        ? 'bg-gray-50 text-gray-400 border-gray-200'
                        : undefinedColumns.length === 0
                        ? 'bg-gray-50 text-gray-400 border-gray-200 cursor-not-allowed'
                        : 'border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100'
                    }`}
                  >
                    {autoDefining === activeTable ? (
                      <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Defining...</>
                    ) : (
                      <><Zap className="w-3.5 h-3.5" /> Auto-Define {undefinedColumns.length > 0 ? `(${undefinedColumns.length})` : ''}</>
                    )}
                  </button>
                  <button
                    onClick={() => setShowManualAdd(true)}
                    className="px-3 py-2 text-sm rounded-lg border border-indigo-300 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Field
                  </button>
                </div>
              </div>

              {/* Undefined columns callout */}
              {undefinedColumns.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                  <button
                    onClick={() => {
                      const s = new Set(expandedTables);
                      if (s.has('undefined')) s.delete('undefined');
                      else s.add('undefined');
                      setExpandedTables(s);
                    }}
                    className="flex items-center gap-2 w-full text-left"
                  >
                    {expandedTables.has('undefined') ? <ChevronDown className="w-4 h-4 text-amber-600" /> : <ChevronRight className="w-4 h-4 text-amber-600" />}
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span className="text-sm font-medium text-amber-800">
                      {undefinedColumns.length} columns still need definitions
                    </span>
                  </button>
                  {expandedTables.has('undefined') && (
                    <div className="mt-2 flex flex-wrap gap-1.5 pl-10">
                      {undefinedColumns.map(c => (
                        <span key={c.name} className="text-xs px-2 py-1 bg-white border border-amber-200 rounded text-amber-700">
                          {c.name} <span className="text-amber-400">({c.type})</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Field definition cards */}
              <div className="space-y-3">
                {definitions.length === 0 ? (
                  <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
                    <BookOpen className="w-10 h-10 text-gray-300 mx-auto mb-3" />
                    <p className="text-sm text-gray-500 mb-1">No fields defined yet</p>
                    <p className="text-xs text-gray-400">Use the voice recorder above, click Auto-Define, or add manually</p>
                  </div>
                ) : (
                  definitions.map(d => (
                    <div key={d.id} className="bg-white border border-gray-200 rounded-xl p-4 hover:border-gray-300 transition-colors">
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex items-center gap-2.5">
                          <h3 className="text-sm font-bold text-gray-900">{d.field_name}</h3>
                          <span className={`text-[10px] px-2 py-0.5 rounded border uppercase tracking-wide font-medium ${TYPE_COLORS[d.data_type] || TYPE_COLORS['text']}`}>
                            {d.data_type}
                          </span>
                          {d.display_name && d.display_name !== d.field_name && (
                            <span className="text-xs text-gray-400">({d.display_name})</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1.5">
                            <div className={`w-2 h-2 rounded-full ${SOURCE_DOTS[d.source_system] || 'bg-gray-400'}`} />
                            <span className="text-[10px] text-gray-500">{d.source_system}</span>
                          </div>
                          <button
                            onClick={() => deleteDefinition(d.id)}
                            className="p-1 text-gray-300 hover:text-red-500 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="text-sm text-gray-600 leading-relaxed mb-2">{d.definition}</p>

                      {d.gotchas && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-2">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 mt-0.5 flex-shrink-0" />
                            <span className="text-xs text-amber-800 leading-relaxed">{d.gotchas}</span>
                          </div>
                        </div>
                      )}

                      {d.format_notes && (
                        <div className="bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 mb-2">
                          <div className="flex items-start gap-2">
                            <Info className="w-3.5 h-3.5 text-indigo-500 mt-0.5 flex-shrink-0" />
                            <span className="text-xs text-indigo-800 leading-relaxed">{d.format_notes}</span>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center gap-3 mt-2">
                        {d.example_value && (
                          <span className="text-xs text-gray-400">
                            Example: <span className="text-emerald-600 font-medium">{d.example_value}</span>
                          </span>
                        )}
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${
                          d.defined_by === 'voice' ? 'bg-purple-50 text-purple-600' :
                          d.defined_by === 'agent' ? 'bg-blue-50 text-blue-600' :
                          'bg-gray-50 text-gray-500'
                        }`}>
                          {d.defined_by === 'voice' ? 'voice' : d.defined_by === 'agent' ? 'auto' : 'manual'}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Manual Add Modal */}
      {showManualAdd && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setShowManualAdd(false)}>
          <div className="bg-white rounded-2xl p-6 w-full max-w-lg shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-gray-900">Add Field Definition</h3>
              <button onClick={() => setShowManualAdd(false)} className="p-1 hover:bg-gray-100 rounded"><X className="w-5 h-5" /></button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Field Name</label>
                  <select
                    value={manualField.fieldName}
                    onChange={e => setManualField({ ...manualField, fieldName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
                  >
                    <option value="">Select column...</option>
                    {undefinedColumns.map(c => (
                      <option key={c.name} value={c.name}>{c.name} ({c.type})</option>
                    ))}
                    <option value="__custom__">Custom field name...</option>
                  </select>
                  {manualField.fieldName === '__custom__' && (
                    <input
                      type="text"
                      placeholder="custom_field_name"
                      onChange={e => setManualField({ ...manualField, fieldName: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg mt-1 focus:outline-none focus:border-indigo-400"
                    />
                  )}
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Display Name</label>
                  <input
                    type="text"
                    placeholder="Human-readable name"
                    value={manualField.displayName}
                    onChange={e => setManualField({ ...manualField, displayName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Data Type</label>
                  <select
                    value={manualField.dataType}
                    onChange={e => setManualField({ ...manualField, dataType: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
                  >
                    {['text', 'number', 'date', 'boolean', 'id', 'currency', 'percentage'].map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Source System</label>
                  <select
                    value={manualField.sourceSystem}
                    onChange={e => setManualField({ ...manualField, sourceSystem: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
                  >
                    {['NetSuite', 'Samsara', 'Helcim', 'Klaviyo', 'Google Analytics', 'Manual / Derived'].map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Definition</label>
                <textarea
                  placeholder="What this field represents, when it's populated, what it does NOT include..."
                  value={manualField.definition}
                  onChange={e => setManualField({ ...manualField, definition: e.target.value })}
                  rows={3}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Format Notes</label>
                <input
                  type="text"
                  placeholder="How the value is stored — units, precision, timezone..."
                  value={manualField.formatNotes}
                  onChange={e => setManualField({ ...manualField, formatNotes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Gotchas / Warnings</label>
                <input
                  type="text"
                  placeholder="The most important trap or misunderstanding with this field..."
                  value={manualField.gotchas}
                  onChange={e => setManualField({ ...manualField, gotchas: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Example Value</label>
                <input
                  type="text"
                  placeholder="A realistic example..."
                  value={manualField.exampleValue}
                  onChange={e => setManualField({ ...manualField, exampleValue: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setShowManualAdd(false)} className="px-4 py-2 text-sm border border-gray-200 rounded-lg hover:bg-gray-50">Cancel</button>
                <button
                  onClick={saveManualField}
                  disabled={!manualField.fieldName || manualField.fieldName === '__custom__'}
                  className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:bg-gray-300 disabled:cursor-not-allowed"
                >
                  Save Definition
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
