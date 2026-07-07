'use client';

import { useState, useEffect } from 'react';
import { Bell, Calendar, MapPin, Clock, Loader2, Megaphone } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe } from '@/lib/dates';

interface CompanyEvent {
  id: number;
  title: string;
  description: string | null;
  event_type: 'bulletin' | 'event' | 'holiday' | 'meeting';
  event_date: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  is_all_day: boolean;
  image_url: string | null;
  published_at: string;
}

// "14:00:00" → "2:00 PM". Returns the raw value if it isn't parseable.
function formatTime(t: string | null): string {
  if (!t) return '';
  const m = t.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return t;
  const h = Number(m[1]);
  const mins = m[2];
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mins} ${ampm}`;
}

const typeStyles: Record<string, { bg: string; icon: typeof Bell; label: string }> = {
  bulletin: { bg: 'bg-blue-50 text-blue-700 border-blue-200', icon: Megaphone, label: 'Announcement' },
  event: { bg: 'bg-purple-50 text-purple-700 border-purple-200', icon: Calendar, label: 'Event' },
  holiday: { bg: 'bg-green-50 text-green-700 border-green-200', icon: Bell, label: 'Holiday' },
  meeting: { bg: 'bg-amber-50 text-amber-700 border-amber-200', icon: Clock, label: 'Meeting' },
};

export default function EventsPage() {
  const [events, setEvents] = useState<CompanyEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/workforce/events')
      .then((r) => r.ok ? r.json() : { events: [] })
      .then((data) => { setEvents(data.events ?? []); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-teal-600" /></div>;
  }

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      <h1 className="text-lg font-bold text-gray-900">Events & Announcements</h1>

      {events.length > 0 ? (
        <div className="space-y-3">
          {events.map((evt) => {
            const style = typeStyles[evt.event_type] ?? typeStyles.bulletin;
            const Icon = style.icon;
            return (
              <div key={evt.id} className={cn('rounded-xl border p-4', style.bg)}>
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-white/50 flex items-center justify-center flex-shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider opacity-70">{style.label}</span>
                      {evt.event_date && (
                        <span className="text-[10px] opacity-60">
                          {formatDateSafe(evt.event_date, { month: 'short', day: 'numeric' })}
                        </span>
                      )}
                    </div>
                    <h3 className="font-semibold text-sm">{evt.title}</h3>
                    {evt.description && <p className="text-sm mt-1 opacity-80">{evt.description}</p>}
                    <div className="flex flex-wrap gap-3 mt-2 text-xs opacity-70">
                      {evt.location && (
                        <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{evt.location}</span>
                      )}
                      {evt.start_time && (
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatTime(evt.start_time)}{evt.end_time ? ` — ${formatTime(evt.end_time)}` : ''}
                        </span>
                      )}
                      {evt.is_all_day && <span>All day</span>}
                    </div>
                  </div>
                </div>
                {evt.image_url && (
                  <img src={evt.image_url} alt="" className="mt-3 rounded-lg w-full max-h-48 object-cover" />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-center py-16 text-gray-500">
          <Bell className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No events or announcements</p>
          <p className="text-sm mt-1">Company news and events will appear here.</p>
        </div>
      )}
    </div>
  );
}
