'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';

interface HiringStats {
  active_postings: number;
  new_applications: number;
  reviewing: number;
  interviews: number;
  offered: number;
  hired: number;
  pending_offers: number;
  accepted_offers: number;
  pending_documents: number;
  completed_documents: number;
}

export default function HiringDashboard() {
  const [stats, setStats] = useState<HiringStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/admin/hiring/stats')
      .then(r => r.json())
      .then(data => { setStats(data); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const statCards = stats ? [
    { label: 'Active Postings', value: stats.active_postings, href: '/admin/hiring/postings', color: 'bg-blue-500' },
    { label: 'New Applications', value: stats.new_applications, href: '/admin/hiring/applications?status=new', color: 'bg-green-500' },
    { label: 'Under Review', value: stats.reviewing, href: '/admin/hiring/applications?status=reviewing', color: 'bg-yellow-500' },
    { label: 'Interviews', value: stats.interviews, href: '/admin/hiring/applications?status=interview', color: 'bg-purple-500' },
    { label: 'Offered', value: stats.offered, href: '/admin/hiring/applications?status=offered', color: 'bg-orange-500' },
    { label: 'Hired', value: stats.hired, href: '/admin/hiring/applications?status=hired', color: 'bg-emerald-500' },
    { label: 'Pending Documents', value: stats.pending_documents, href: '/admin/hiring/documents', color: 'bg-red-500' },
    { label: 'Completed Documents', value: stats.completed_documents, href: '/admin/hiring/documents', color: 'bg-teal-500' },
  ] : [];

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Hiring Dashboard</h1>
        <Link href="/admin/hiring/postings" className="bg-[#0082ca] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#006ba7]">
          Manage Job Postings
        </Link>
      </div>

      {loading ? (
        <div className="text-gray-500">Loading...</div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
            {statCards.map(card => (
              <Link key={card.label} href={card.href} className="bg-white rounded-lg border border-gray-200 p-4 hover:shadow-md transition-shadow">
                <div className={`w-10 h-10 ${card.color} rounded-lg flex items-center justify-center text-white font-bold text-lg mb-2`}>
                  {card.value}
                </div>
                <p className="text-sm text-gray-600">{card.label}</p>
              </Link>
            ))}
          </div>

          <div className="grid md:grid-cols-2 gap-6">
            <div className="bg-white rounded-lg border border-gray-200 p-6">
              <h2 className="text-lg font-bold text-gray-800 mb-4">Quick Actions</h2>
              <div className="space-y-3">
                <Link href="/admin/hiring/postings" className="flex items-center gap-3 p-3 rounded-lg hover:bg-gray-50 border border-gray-100">
                  <span className="w-8 h-8 bg-blue-100 rounded flex items-center justify-center">
                    <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                  </span>
                  <span className="text-sm font-medium text-gray-700">Create New Job Posting</span>
                </Link>
                <Link href="/admin/hiring/applications?status=new" className="flex items-center gap-3 p-3 rounded-lg hover:bg-gray-50 border border-gray-100">
                  <span className="w-8 h-8 bg-green-100 rounded flex items-center justify-center">
                    <svg className="w-4 h-4 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                  </span>
                  <span className="text-sm font-medium text-gray-700">Review New Applications</span>
                </Link>
                <Link href="/admin/hiring/offers" className="flex items-center gap-3 p-3 rounded-lg hover:bg-gray-50 border border-gray-100">
                  <span className="w-8 h-8 bg-purple-100 rounded flex items-center justify-center">
                    <svg className="w-4 h-4 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                  </span>
                  <span className="text-sm font-medium text-gray-700">Manage Offer Letters</span>
                </Link>
                <Link href="/admin/hiring/documents" className="flex items-center gap-3 p-3 rounded-lg hover:bg-gray-50 border border-gray-100">
                  <span className="w-8 h-8 bg-orange-100 rounded flex items-center justify-center">
                    <svg className="w-4 h-4 text-orange-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                  </span>
                  <span className="text-sm font-medium text-gray-700">Review New Hire Documents</span>
                </Link>
              </div>
            </div>

            <div className="bg-white rounded-lg border border-gray-200 p-6">
              <h2 className="text-lg font-bold text-gray-800 mb-4">Hiring Pipeline</h2>
              <div className="space-y-3">
                {[
                  { stage: 'New Applications', count: stats?.new_applications || 0, color: 'bg-green-400' },
                  { stage: 'Under Review', count: stats?.reviewing || 0, color: 'bg-yellow-400' },
                  { stage: 'Interview Stage', count: stats?.interviews || 0, color: 'bg-purple-400' },
                  { stage: 'Offered', count: stats?.offered || 0, color: 'bg-orange-400' },
                  { stage: 'Hired', count: stats?.hired || 0, color: 'bg-emerald-400' },
                ].map(stage => {
                  const max = Math.max(stats?.new_applications || 0, stats?.reviewing || 0, stats?.interviews || 0, stats?.offered || 0, stats?.hired || 0, 1);
                  return (
                    <div key={stage.stage}>
                      <div className="flex justify-between text-sm mb-1">
                        <span className="text-gray-600">{stage.stage}</span>
                        <span className="font-semibold text-gray-800">{stage.count}</span>
                      </div>
                      <div className="w-full bg-gray-100 rounded-full h-2">
                        <div className={`${stage.color} h-2 rounded-full`} style={{ width: `${(stage.count / max) * 100}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-6 pt-4 border-t">
                <p className="text-xs text-gray-400">
                  Public careers page: <a href="/careers" target="_blank" className="text-[#0082ca] hover:underline">/careers</a>
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
