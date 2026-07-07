'use client';

import { useState, useEffect } from 'react';
import {
  Users,
  Clock,
  PlayCircle,
  CalendarOff,
  AlertTriangle,
  TrendingUp,
  Award,
  Loader2,
  CheckCircle,
  XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface AnalyticsData {
  headcount: { active: number; on_leave: number; terminated_ytd: number; new_this_month: number };
  attendance: { clocked_in_now: number; avg_hours_per_day: number; overtime_this_week: number };
  briefings: { published_today: number; completion_rate_pct: number; avg_engagement_score: number };
  timeoff: { pending_requests: number; approved_this_month: number; denied_this_month: number };
  credentials: { expiring_30_days: number; expired: number; total_active: number };
  timesheets: { pending_approval: number; avg_weekly_hours: number };
}

export default function WorkforceAnalyticsPage() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/workforce/analytics')
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { setData(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>;
  }

  // Use placeholder data when API isn't wired yet
  const d = data ?? {
    headcount: { active: 0, on_leave: 0, terminated_ytd: 0, new_this_month: 0 },
    attendance: { clocked_in_now: 0, avg_hours_per_day: 0, overtime_this_week: 0 },
    briefings: { published_today: 0, completion_rate_pct: 0, avg_engagement_score: 0 },
    timeoff: { pending_requests: 0, approved_this_month: 0, denied_this_month: 0 },
    credentials: { expiring_30_days: 0, expired: 0, total_active: 0 },
    timesheets: { pending_approval: 0, avg_weekly_hours: 0 },
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-gray-900">Workforce Analytics</h1>
        <p className="text-sm text-gray-500 mt-1">Real-time workforce overview</p>
      </div>

      {/* Headcount */}
      <Section title="Headcount" icon={Users}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Active Employees" value={d.headcount.active} color="text-green-700" bg="bg-green-50" />
          <Stat label="On Leave" value={d.headcount.on_leave} color="text-amber-700" bg="bg-amber-50" />
          <Stat label="Terminated YTD" value={d.headcount.terminated_ytd} color="text-red-700" bg="bg-red-50" />
          <Stat label="New This Month" value={d.headcount.new_this_month} color="text-blue-700" bg="bg-blue-50" />
        </div>
      </Section>

      {/* Attendance */}
      <Section title="Attendance" icon={Clock}>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <Stat label="Clocked In Now" value={d.attendance.clocked_in_now} color="text-green-700" bg="bg-green-50" />
          <Stat label="Avg Hours/Day" value={`${d.attendance.avg_hours_per_day.toFixed(1)}h`} color="text-gray-700" bg="bg-gray-50" />
          <Stat label="OT This Week" value={`${d.attendance.overtime_this_week.toFixed(1)}h`} color={d.attendance.overtime_this_week > 20 ? 'text-red-700' : 'text-amber-700'} bg={d.attendance.overtime_this_week > 20 ? 'bg-red-50' : 'bg-amber-50'} />
        </div>
      </Section>

      {/* Briefings */}
      <Section title="Briefings & Training" icon={PlayCircle}>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <Stat label="Published Today" value={d.briefings.published_today} color="text-blue-700" bg="bg-blue-50" />
          <Stat
            label="Completion Rate"
            value={`${d.briefings.completion_rate_pct}%`}
            color={d.briefings.completion_rate_pct >= 90 ? 'text-green-700' : d.briefings.completion_rate_pct >= 70 ? 'text-amber-700' : 'text-red-700'}
            bg={d.briefings.completion_rate_pct >= 90 ? 'bg-green-50' : d.briefings.completion_rate_pct >= 70 ? 'bg-amber-50' : 'bg-red-50'}
          />
          <Stat label="Avg Engagement" value={`${(d.briefings.avg_engagement_score * 100).toFixed(0)}%`} color="text-purple-700" bg="bg-purple-50" />
        </div>
      </Section>

      {/* Time Off */}
      <Section title="Time Off" icon={CalendarOff}>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <Stat label="Pending Requests" value={d.timeoff.pending_requests} color={d.timeoff.pending_requests > 0 ? 'text-amber-700' : 'text-gray-700'} bg={d.timeoff.pending_requests > 0 ? 'bg-amber-50' : 'bg-gray-50'} />
          <Stat label="Approved This Month" value={d.timeoff.approved_this_month} color="text-green-700" bg="bg-green-50" />
          <Stat label="Denied This Month" value={d.timeoff.denied_this_month} color="text-red-700" bg="bg-red-50" />
        </div>
      </Section>

      {/* Credentials */}
      <Section title="Credentials & Compliance" icon={Award}>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <Stat label="Active Credentials" value={d.credentials.total_active} color="text-green-700" bg="bg-green-50" />
          <Stat label="Expiring (30 days)" value={d.credentials.expiring_30_days} color={d.credentials.expiring_30_days > 0 ? 'text-amber-700' : 'text-gray-700'} bg={d.credentials.expiring_30_days > 0 ? 'bg-amber-50' : 'bg-gray-50'} />
          <Stat label="Expired" value={d.credentials.expired} color={d.credentials.expired > 0 ? 'text-red-700' : 'text-gray-700'} bg={d.credentials.expired > 0 ? 'bg-red-50' : 'bg-gray-50'} />
        </div>
      </Section>

      {/* Timesheets */}
      <Section title="Timesheets & Payroll" icon={TrendingUp}>
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Pending Approval" value={d.timesheets.pending_approval} color={d.timesheets.pending_approval > 0 ? 'text-amber-700' : 'text-gray-700'} bg={d.timesheets.pending_approval > 0 ? 'bg-amber-50' : 'bg-gray-50'} />
          <Stat label="Avg Weekly Hours" value={`${d.timesheets.avg_weekly_hours.toFixed(1)}h`} color="text-gray-700" bg="bg-gray-50" />
        </div>
      </Section>
    </div>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon: typeof Users; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <Icon className="w-4 h-4 text-gray-400" />
        <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wider">{title}</h2>
      </div>
      {children}
    </div>
  );
}

function Stat({ label, value, color, bg }: { label: string; value: string | number; color: string; bg: string }) {
  return (
    <div className={cn('rounded-xl border border-gray-200 p-4', bg)}>
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <p className={cn('text-2xl font-bold', color)}>{value}</p>
    </div>
  );
}
