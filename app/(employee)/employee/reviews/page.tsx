'use client';

import { useState, useEffect } from 'react';
import { Star, Loader2, Calendar, User, CheckCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Review {
  id: number;
  review_period: string;
  review_type: string;
  scheduled_date: string | null;
  overall_score: number | null;
  categories: Array<{ name: string; score: number; weight: number; comments: string }>;
  reviewer_comments: string | null;
  goals_next_period: string | null;
  status: string;
  completed_at: string | null;
  acknowledged_by_emp: boolean;
}

export default function ReviewsPage() {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [selectedReview, setSelectedReview] = useState<Review | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/workforce/my-reviews', { cache: 'no-store' });
        const data = await r.json();
        const rows: Review[] = (data.reviews ?? []).map((rv: any) => ({
          id: rv.id,
          review_period: rv.review_period ?? '',
          review_type: rv.review_type ?? '',
          scheduled_date: rv.scheduled_date ?? null,
          overall_score: rv.overall_score != null ? Number(rv.overall_score) : null,
          categories: Array.isArray(rv.categories) ? rv.categories : [],
          reviewer_comments: rv.reviewer_comments ?? null,
          goals_next_period: rv.goals_next_period ?? null,
          status: rv.status ?? 'scheduled',
          completed_at: rv.completed_at ?? null,
          acknowledged_by_emp: !!rv.acknowledged_by_emp,
        }));
        setReviews(rows);
      } catch {
        setReviews([]);
      }
      setLoading(false);
    })();
  }, []);

  if (loading) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-teal-600" /></div>;
  }

  if (selectedReview) {
    return <ReviewDetail review={selectedReview} onBack={() => setSelectedReview(null)} />;
  }

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      <h1 className="text-lg font-bold text-gray-900">Performance Reviews</h1>

      {reviews.length > 0 ? (
        <div className="space-y-2">
          {reviews.map((r) => (
            <button
              key={r.id}
              onClick={() => setSelectedReview(r)}
              className="w-full flex items-center gap-3 p-4 bg-white rounded-xl border border-gray-200 hover:shadow-md transition-all text-left"
            >
              <div className={cn(
                'w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0',
                r.status === 'completed' ? 'bg-green-50' : r.status === 'scheduled' ? 'bg-amber-50' : 'bg-blue-50'
              )}>
                <Star className={cn('w-5 h-5',
                  r.status === 'completed' ? 'text-green-600' : r.status === 'scheduled' ? 'text-amber-600' : 'text-blue-600'
                )} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm text-gray-900">{r.review_period}</p>
                <p className="text-xs text-gray-500 capitalize">{r.review_type} review</p>
              </div>
              <div className="text-right flex-shrink-0">
                {r.overall_score != null ? (
                  <p className="font-bold text-lg text-gray-900">{r.overall_score.toFixed(1)}</p>
                ) : (
                  <span className={cn(
                    'text-xs px-2 py-1 rounded-full font-medium',
                    r.status === 'scheduled' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'
                  )}>
                    {r.status === 'scheduled' ? 'Upcoming' : 'In Progress'}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="text-center py-16 text-gray-500">
          <Star className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No reviews yet</p>
          <p className="text-sm mt-1">Performance reviews will appear here when scheduled.</p>
        </div>
      )}
    </div>
  );
}

function ReviewDetail({ review, onBack }: { review: Review; onBack: () => void }) {
  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      <button onClick={onBack} className="text-sm text-teal-600 hover:text-teal-800">&larr; Back to Reviews</button>

      <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <div className="flex justify-between items-start">
          <div>
            <h2 className="font-bold text-gray-900">{review.review_period}</h2>
            <p className="text-sm text-gray-500 capitalize">{review.review_type} review</p>
          </div>
          {review.overall_score != null && (
            <div className="text-center">
              <p className="text-3xl font-bold text-gray-900">{review.overall_score.toFixed(1)}</p>
              <p className="text-[10px] text-gray-500">Overall</p>
            </div>
          )}
        </div>

        {/* Category scores */}
        {review.categories.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Categories</h3>
            {review.categories.map((cat, i) => (
              <div key={i}>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-700">{cat.name}</span>
                  <span className="font-semibold text-gray-900">{cat.score}/5</span>
                </div>
                <div className="bg-gray-200 rounded-full h-2">
                  <div className="bg-teal-500 h-2 rounded-full" style={{ width: `${(cat.score / 5) * 100}%` }} />
                </div>
                {cat.comments && <p className="text-xs text-gray-500 mt-1">{cat.comments}</p>}
              </div>
            ))}
          </div>
        )}

        {review.reviewer_comments && (
          <div>
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Manager Comments</h3>
            <p className="text-sm text-gray-700 whitespace-pre-wrap">{review.reviewer_comments}</p>
          </div>
        )}

        {review.goals_next_period && (
          <div>
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Goals for Next Period</h3>
            <p className="text-sm text-gray-700 whitespace-pre-wrap">{review.goals_next_period}</p>
          </div>
        )}
      </div>
    </div>
  );
}
