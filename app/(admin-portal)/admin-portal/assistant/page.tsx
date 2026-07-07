'use client';

import { useState, useEffect, useRef } from 'react';
import {
  Send, Bot, User, Loader2, CheckCircle2, Circle, Clock, Mail,
  FileSignature, ListTodo, Trash2, AlertTriangle, ChevronRight,
  RefreshCw, X, Mic, MicOff, MessageSquare, Wand2, Smartphone, FileText,
} from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────

interface Message {
  role: 'user' | 'assistant';
  content: string;
  task?: Task | null;
  taskList?: Task[];
}

interface Task {
  id: number;
  type: string;
  status: string;
  title: string;
  description?: string;
  sign_text?: string;
  sign_size?: string;
  sign_quantity?: number;
  email_to?: string;
  email_subject?: string;
  email_body?: string;
  email_sent?: boolean;
  sms_to?: string;
  sms_body?: string;
  sms_sent?: boolean;
  remind_at?: string;
  reminder_sent?: boolean;
  due_date?: string;
  priority?: string;
  assigned_to?: string;
  notes?: string;
  created_at: string;
  completed_at?: string;
}

// ─── Example commands ─────────────────────────────────────────────

const EXAMPLES = [
  'Create a sign saying "No Trucks Beyond This Point" 24x36',
  'Email Ariel about the delivery schedule for tomorrow',
  'Text Ariel that the yard opens at 7 tomorrow',
  'Update the schedule published SMS to say "You\'re on for {{date}} from {{start_time}} to {{end_time}}"',
  'Remind me to order loader tires on Friday',
  'Add task: Get quotes for new mulch inventory',
  'Show my tasks',
];

// Chat mode prompts — open-ended, reasoning over schedules + employees.
const CHAT_EXAMPLES = [
  'Approve Ariel\'s pending PTO request',
  'Show me all pending PTO requests',
  'Move Donyal\'s Friday shift to start at 8 instead of 7',
  'Cancel Matthew\'s Saturday shift',
  'Add a shift for Ariel Friday 7a-3p',
  'Who is scheduled tomorrow and what shifts need coverage?',
];

// ─── Priority colors ─────────────────────────────────────────────

const PRIORITY_COLORS: Record<string, string> = {
  urgent: 'text-red-600 bg-red-50 border-red-200',
  high: 'text-orange-600 bg-orange-50 border-orange-200',
  normal: 'text-blue-600 bg-blue-50 border-blue-200',
  low: 'text-gray-500 bg-gray-50 border-gray-200',
};

const TYPE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  sign: FileSignature,
  email: Mail,
  sms: Smartphone,
  sms_template: FileText,
  reminder: Clock,
  todo: ListTodo,
};

// ─── Task Card Component ─────────────────────────────────────────

function TaskCard({ task, onComplete, onDelete }: {
  task: Task;
  onComplete: (id: number) => void;
  onDelete: (id: number) => void;
}) {
  const Icon = TYPE_ICONS[task.type] || ListTodo;
  const isDone = task.status === 'done';
  const priorityClass = PRIORITY_COLORS[task.priority || 'normal'];

  return (
    <div className={`border rounded-lg p-3 text-sm ${isDone ? 'opacity-50 bg-gray-50' : 'bg-white'} ${priorityClass}`}>
      <div className="flex items-start gap-2">
        <button
          onClick={() => !isDone && onComplete(task.id)}
          className="mt-0.5 flex-shrink-0"
          disabled={isDone}
        >
          {isDone
            ? <CheckCircle2 className="w-4 h-4 text-green-500" />
            : <Circle className="w-4 h-4 text-gray-400 hover:text-green-500" />
          }
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <Icon className="w-3.5 h-3.5 flex-shrink-0" />
            <span className={`font-medium ${isDone ? 'line-through' : ''}`}>
              {task.title}
            </span>
          </div>
          {task.description && (
            <p className="text-xs text-gray-500 mt-0.5">{task.description}</p>
          )}
          {task.sign_text && (
            <p className="text-xs mt-1">
              Sign: &quot;{task.sign_text}&quot;
              {task.sign_size && ` — ${task.sign_size}`}
              {task.sign_quantity && task.sign_quantity > 1 && ` x${task.sign_quantity}`}
            </p>
          )}
          {task.email_to && (
            <p className="text-xs mt-1">
              To: {task.email_to}
              {task.email_sent && <span className="text-green-600 ml-1">(sent)</span>}
            </p>
          )}
          {task.sms_to && (
            <p className="text-xs mt-1">
              Text to: {task.sms_to}
              {task.sms_sent && <span className="text-green-600 ml-1">(sent)</span>}
            </p>
          )}
          {task.sms_body && (
            <p className="text-xs mt-1 italic text-gray-600">&quot;{task.sms_body}&quot;</p>
          )}
          {task.remind_at && (
            <p className="text-xs mt-1">
              <Clock className="w-3 h-3 inline mr-0.5" />
              {new Date(task.remind_at).toLocaleString()}
            </p>
          )}
          <div className="flex items-center gap-2 mt-1.5">
            <span className="text-[10px] uppercase tracking-wider opacity-60">{task.type}</span>
            {task.priority && task.priority !== 'normal' && (
              <span className="text-[10px] uppercase tracking-wider font-semibold">
                {task.priority === 'urgent' && <AlertTriangle className="w-3 h-3 inline mr-0.5" />}
                {task.priority}
              </span>
            )}
            {task.assigned_to && (
              <span className="text-[10px]">→ {task.assigned_to}</span>
            )}
          </div>
        </div>
        <button
          onClick={() => onDelete(task.id)}
          className="text-gray-300 hover:text-red-400 flex-shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────

export default function AssistantPage() {
  const [mode, setMode] = useState<'tasks' | 'chat'>('tasks');
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatMessages, setChatMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(true);
  const [setupDone, setSetupDone] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const recognitionRef = useRef<any>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll — follows whichever stream is active.
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, chatMessages, mode]);

  // Speech recognition setup
  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      setSpeechSupported(true);
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      recognition.onresult = (event: any) => {
        let finalTranscript = '';
        let interimTranscript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += transcript;
          } else {
            interimTranscript += transcript;
          }
        }
        // Show interim results as they speak, replace with final when done
        setInput(finalTranscript || interimTranscript);
      };

      recognition.onend = () => {
        setListening(false);
      };

      recognition.onerror = (event: any) => {
        console.error('Speech recognition error:', event.error);
        setListening(false);
      };

      recognitionRef.current = recognition;
    }
  }, []);

  function toggleListening() {
    if (!recognitionRef.current) return;
    if (listening) {
      recognitionRef.current.stop();
      setListening(false);
    } else {
      setInput('');
      recognitionRef.current.start();
      setListening(true);
    }
  }

  // Setup table + load tasks on mount
  useEffect(() => {
    async function init() {
      try {
        // Ensure table exists
        if (!setupDone) {
          await fetch('/api/assistant/setup', { method: 'POST' });
          setSetupDone(true);
        }
        await loadTasks();
      } catch (e) {
        console.error('Init error:', e);
        setLoadingTasks(false);
      }
    }
    init();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadTasks() {
    setLoadingTasks(true);
    try {
      const res = await fetch('/api/assistant?action=tasks');
      const data = await res.json();
      if (data.success) {
        setTasks(data.tasks || []);
      }
    } catch (e) {
      console.error('Load tasks error:', e);
    }
    setLoadingTasks(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || loading) return;

    if (mode === 'chat') {
      await handleChatSubmit();
      return;
    }

    const userMsg: Message = { role: 'user', content: input };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'command', command: input }),
      });
      const data = await res.json();

      const assistantMsg: Message = {
        role: 'assistant',
        content: data.response || 'Done.',
        task: data.task || null,
        taskList: data.tasks || undefined,
      };

      setMessages((prev) => [...prev, assistantMsg]);

      // Refresh task list
      await loadTasks();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `Error: ${msg}` },
      ]);
    }

    setLoading(false);
  }

  // Chat mode — POST the full history to /api/assistant/chat. The server
  // runs the agentic loop with workforce tools and returns one reply.
  async function handleChatSubmit() {
    const userMsg: Message = { role: 'user', content: input };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Chat failed');

      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: data.reply || '(no response)' },
      ]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `Error: ${msg}` },
      ]);
    }

    setLoading(false);
  }

  async function completeTask(id: number) {
    await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update', taskId: id, status: 'done' }),
    });
    await loadTasks();
  }

  async function deleteTask(id: number) {
    await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', taskId: id }),
    });
    await loadTasks();
  }

  const activeTasks = tasks.filter((t) => t.status !== 'done');
  const doneTasks = tasks.filter((t) => t.status === 'done');
  const activeMessages = mode === 'chat' ? chatMessages : messages;
  const activeExamples = mode === 'chat' ? CHAT_EXAMPLES : EXAMPLES;

  return (
    <div className="flex gap-4 h-[calc(100vh-12rem)]">
      {/* ── Chat Panel ── */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="mb-3">
          <h1 className="text-2xl font-bold text-cls-navy">Assistant</h1>
          <p className="text-gray-500 text-sm">
            {mode === 'chat'
              ? 'Ask questions about scheduling, staffing, and operations'
              : 'Type or speak what you need — signs, emails, reminders, tasks'}
          </p>
        </div>

        {/* Mode tabs */}
        <div className="mb-3 inline-flex p-1 bg-gray-100 rounded-lg gap-1">
          <button
            type="button"
            onClick={() => setMode('tasks')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-sm rounded-md transition-colors ${
              mode === 'tasks' ? 'bg-white text-cls-navy shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Wand2 className="w-4 h-4" />
            Tasks
          </button>
          <button
            type="button"
            onClick={() => setMode('chat')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-sm rounded-md transition-colors ${
              mode === 'chat' ? 'bg-white text-cls-navy shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            Chat
          </button>
        </div>

        <div className="flex-1 bg-white rounded-lg border border-gray-200 flex flex-col overflow-hidden">
          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {activeMessages.length === 0 ? (
              <div className="text-center py-10">
                <Bot className="w-10 h-10 text-cls-blue mx-auto mb-3" />
                <h3 className="text-base font-semibold text-gray-700 mb-1">
                  {mode === 'chat' ? 'Ask me anything about staffing' : 'What can I help with?'}
                </h3>
                <p className="text-gray-400 text-sm mb-5">
                  {mode === 'chat'
                    ? 'I can read schedules and the employee roster to suggest ideas'
                    : 'Just type what you need done'}
                </p>
                <div className="flex flex-wrap justify-center gap-2 max-w-xl mx-auto">
                  {activeExamples.map((ex, i) => (
                    <button
                      key={i}
                      onClick={() => setInput(ex)}
                      className="px-3 py-1.5 bg-gray-50 border border-gray-200 text-gray-600 text-xs rounded-full hover:bg-cls-blue hover:text-white hover:border-cls-blue transition-colors"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              activeMessages.map((msg, i) => (
                <div key={i} className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : ''}`}>
                  {msg.role === 'assistant' && (
                    <div className="w-7 h-7 rounded-full bg-cls-blue flex items-center justify-center flex-shrink-0">
                      <Bot className="w-4 h-4 text-white" />
                    </div>
                  )}
                  <div className={`max-w-[75%] ${msg.role === 'user' ? '' : ''}`}>
                    <div
                      className={`p-3 rounded-lg text-sm ${
                        msg.role === 'user'
                          ? 'bg-cls-blue text-white'
                          : 'bg-gray-50 text-gray-800 border border-gray-200'
                      }`}
                    >
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    </div>

                    {/* Inline task card for created tasks */}
                    {msg.task && (
                      <div className="mt-2">
                        <TaskCard task={msg.task} onComplete={completeTask} onDelete={deleteTask} />
                      </div>
                    )}

                    {/* Task list response */}
                    {msg.taskList && msg.taskList.length > 0 && (
                      <div className="mt-2 space-y-1.5">
                        {msg.taskList.map((t) => (
                          <TaskCard key={t.id} task={t} onComplete={completeTask} onDelete={deleteTask} />
                        ))}
                      </div>
                    )}
                  </div>
                  {msg.role === 'user' && (
                    <div className="w-7 h-7 rounded-full bg-gray-200 flex items-center justify-center flex-shrink-0">
                      <User className="w-4 h-4 text-gray-600" />
                    </div>
                  )}
                </div>
              ))
            )}
            {loading && (
              <div className="flex gap-3">
                <div className="w-7 h-7 rounded-full bg-cls-blue flex items-center justify-center">
                  <Bot className="w-4 h-4 text-white" />
                </div>
                <div className="bg-gray-50 border border-gray-200 p-3 rounded-lg">
                  <Loader2 className="w-4 h-4 animate-spin text-cls-blue" />
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <form onSubmit={handleSubmit} className="p-3 border-t border-gray-200">
            {listening && (
              <div className="flex items-center gap-2 mb-2 px-2 py-1.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-600">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
                </span>
                Listening... speak your command, then tap the mic to send
              </div>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={listening ? 'Listening...' : 'Type or tap the mic to speak...'}
                className={`flex-1 px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-cls-blue focus:border-cls-blue ${listening ? 'border-red-300 bg-red-50' : 'border-gray-300'}`}
                disabled={loading}
              />
              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleListening}
                  disabled={loading}
                  className={`px-3 py-2 rounded-lg transition-colors ${
                    listening
                      ? 'bg-red-500 text-white hover:bg-red-600 animate-pulse'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                  title={listening ? 'Stop listening' : 'Start voice input'}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}
              <button
                type="submit"
                disabled={!input.trim() || loading}
                className="px-3 py-2 bg-cls-blue text-white rounded-lg hover:bg-cls-navy disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* ── Tasks Sidebar ── */}
      <div className="w-80 flex-shrink-0 flex flex-col bg-white rounded-lg border border-gray-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <h2 className="font-semibold text-sm text-gray-700">Tasks & Reminders</h2>
          <button
            onClick={loadTasks}
            className="text-gray-400 hover:text-cls-blue"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingTasks ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {loadingTasks && tasks.length === 0 ? (
            <div className="text-center py-8 text-gray-400 text-sm">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
              Loading...
            </div>
          ) : activeTasks.length === 0 ? (
            <div className="text-center py-8 text-gray-400 text-sm">
              <CheckCircle2 className="w-8 h-8 mx-auto mb-2 opacity-30" />
              All clear! No active tasks.
            </div>
          ) : (
            activeTasks.map((task) => (
              <TaskCard key={task.id} task={task} onComplete={completeTask} onDelete={deleteTask} />
            ))
          )}

          {/* Completed section */}
          {doneTasks.length > 0 && (
            <details className="mt-4">
              <summary className="text-xs text-gray-400 cursor-pointer hover:text-gray-600 flex items-center gap-1">
                <ChevronRight className="w-3 h-3" />
                {doneTasks.length} completed
              </summary>
              <div className="mt-2 space-y-1.5">
                {doneTasks.map((task) => (
                  <TaskCard key={task.id} task={task} onComplete={completeTask} onDelete={deleteTask} />
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
