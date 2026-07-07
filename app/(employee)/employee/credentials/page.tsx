'use client';

import { useState, useEffect } from 'react';
import { Award, AlertTriangle, CheckCircle, Clock, Loader2, FileText } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe, parseDate } from '@/lib/dates';

// Days from now until a YYYY-MM-DD expiry, anchored at local noon so a bare
// date string doesn't read as UTC midnight (which marks credentials expired
// hours early in ET).
function daysUntil(expiry: string | null): number | null {
  const d = parseDate(expiry);
  return d ? (d.getTime() - Date.now()) / 86400000 : null;
}

interface Credential {
  id: number;
  credential_type: string;
  credential_name: string;
  issuing_authority: string | null;
  credential_number: string | null;
  issued_date: string | null;
  expiry_date: string | null;
  status: string;
  is_verified: boolean;
  document_url: string | null;
}

export default function CredentialsPage() {
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/workforce/credentials')
      .then((r) => r.ok ? r.json() : { credentials: [] })
      .then((data) => {
        setCredentials(data.credentials ?? []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-teal-600" /></div>;
  }

  const active = credentials.filter((c) => c.status === 'active');
  const expiringSoon = active.filter((c) => {
    const days = daysUntil(c.expiry_date);
    return days != null && days <= 30 && days > 0;
  });
  const expired = credentials.filter((c) => c.status === 'expired');

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      <h1 className="text-lg font-bold text-gray-900">Credentials</h1>

      {/* Expiring soon warning */}
      {expiringSoon.length > 0 && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-4">
          <div className="flex items-center gap-2 text-amber-800">
            <AlertTriangle className="w-5 h-5" />
            <p className="font-semibold text-sm">{expiringSoon.length} credential(s) expiring within 30 days</p>
          </div>
        </div>
      )}

      {/* Credential list */}
      {credentials.length > 0 ? (
        <div className="space-y-2">
          {credentials.map((cred) => {
            const isExpired = cred.status === 'expired';
            const days = daysUntil(cred.expiry_date);
            const isExpiringSoon = !isExpired && days != null && days <= 30;
            const daysUntilExpiry = days != null ? Math.ceil(days) : null;

            return (
              <div
                key={cred.id}
                className={cn(
                  'bg-white rounded-xl border p-4',
                  isExpired ? 'border-red-200' : isExpiringSoon ? 'border-amber-200' : 'border-gray-200'
                )}
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <Award className={cn('w-5 h-5', isExpired ? 'text-red-500' : isExpiringSoon ? 'text-amber-500' : 'text-teal-600')} />
                    <div>
                      <p className="font-medium text-sm text-gray-900">{cred.credential_name}</p>
                      <p className="text-xs text-gray-500 capitalize">{cred.credential_type.replace('_', ' ')}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {cred.is_verified && <CheckCircle className="w-4 h-4 text-green-500" />}
                    {cred.document_url && (
                      <a href={cred.document_url} target="_blank" rel="noreferrer" className="text-teal-600 hover:text-teal-800">
                        <FileText className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                  {cred.issuing_authority && <span>{cred.issuing_authority}</span>}
                  {cred.credential_number && <span>#{cred.credential_number}</span>}
                  {cred.issued_date && <span>Issued: {formatDate(cred.issued_date)}</span>}
                </div>

                {cred.expiry_date && (
                  <div className={cn(
                    'mt-2 text-xs font-medium flex items-center gap-1',
                    isExpired ? 'text-red-600' : isExpiringSoon ? 'text-amber-600' : 'text-gray-500'
                  )}>
                    <Clock className="w-3 h-3" />
                    {isExpired
                      ? `Expired ${formatDate(cred.expiry_date)}`
                      : `Expires ${formatDate(cred.expiry_date)}${daysUntilExpiry != null ? ` (${daysUntilExpiry} days)` : ''}`}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-center py-16 text-gray-500">
          <Award className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No credentials on file</p>
          <p className="text-sm mt-1">Certifications, licenses, and safety cards will appear here.</p>
        </div>
      )}
    </div>
  );
}

function formatDate(d: string): string {
  return formatDateSafe(d, { month: 'short', day: 'numeric', year: 'numeric' });
}
