'use client';

import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';

interface Application {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  job_title: string;
  position_applied: string;
  status: string;
  created_at: string;
  reviewed_at: string;
}

const statusInfo: Record<string, { label: string; color: string; description: string }> = {
  new: { label: 'Received', color: 'bg-blue-100 text-blue-800', description: 'Your application has been received and is awaiting review.' },
  reviewing: { label: 'Under Review', color: 'bg-yellow-100 text-yellow-800', description: 'Our hiring team is currently reviewing your application.' },
  interview: { label: 'Interview', color: 'bg-purple-100 text-purple-800', description: 'We\'d like to schedule an interview! Someone will contact you soon.' },
  offered: { label: 'Offer Sent', color: 'bg-green-100 text-green-800', description: 'An offer letter has been sent to your email. Please check your inbox.' },
  hired: { label: 'Hired', color: 'bg-green-100 text-green-800', description: 'Welcome to the team! Check your email for new hire documents.' },
  rejected: { label: 'Not Selected', color: 'bg-gray-100 text-gray-800', description: 'We\'ve decided to move forward with other candidates. Thank you for your interest.' },
};

export default function ApplicationStatusPage() {
  const params = useParams();
  const [application, setApplication] = useState<Application | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/hiring/apply?token=${params.token}`)
      .then(r => { if (!r.ok) throw new Error('Not found'); return r.json(); })
      .catch(() => {
        // Token-based lookup not in the public API yet, so we show a fallback
        setError('Application not found. Please check your email for the correct link.');
        setLoading(false);
      });
    // For now, use a simple token lookup
    fetch(`/api/hiring/status?token=${params.token}`)
      .then(r => { if (!r.ok) throw new Error('Not found'); return r.json(); })
      .then(data => { setApplication(data); setLoading(false); })
      .catch(() => {
        setError('Application not found. Please check your email for the correct link.');
        setLoading(false);
      });
  }, [params.token]);

  if (loading) return <div className="min-h-screen flex items-center justify-center text-gray-500">Loading...</div>;

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-lg p-8 max-w-lg w-full">
        <div className="text-center mb-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/logo-color.png" alt="Cummin Landscape Supply" className="h-10 mx-auto mb-3 object-contain" />
          <h1 className="text-2xl font-bold text-[#023F62]">Application Status</h1>
        </div>

        {error ? (
          <div className="text-center">
            <p className="text-gray-600 mb-4">{error}</p>
            <Link href="/careers" className="text-[#0082ca] hover:underline">View Open Positions</Link>
          </div>
        ) : application ? (
          <>
            <div className="border border-gray-200 rounded-lg p-4 mb-4">
              <p className="text-sm text-gray-500">Applicant</p>
              <p className="font-semibold text-gray-800">{application.first_name} {application.last_name}</p>
              <p className="text-sm text-gray-500 mt-2">Position</p>
              <p className="font-semibold text-gray-800">{application.job_title || application.position_applied}</p>
              <p className="text-sm text-gray-500 mt-2">Applied</p>
              <p className="font-semibold text-gray-800">{new Date(application.created_at).toLocaleDateString()}</p>
            </div>

            <div className="text-center p-6 rounded-lg bg-gray-50">
              <p className="text-sm text-gray-500 mb-2">Current Status</p>
              <span className={`inline-block px-4 py-2 rounded-full text-lg font-bold ${statusInfo[application.status]?.color || 'bg-gray-100 text-gray-800'}`}>
                {statusInfo[application.status]?.label || application.status}
              </span>
              <p className="text-gray-600 mt-3 text-sm">
                {statusInfo[application.status]?.description || ''}
              </p>
            </div>

            <p className="text-xs text-gray-400 text-center mt-6">
              Questions? Call us at 404-221-9285
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
