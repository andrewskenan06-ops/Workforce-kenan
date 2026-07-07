'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams } from 'next/navigation';

interface DocumentSubmission {
  id: number;
  token: string;
  template_name: string;
  template_slug: string;
  document_type: string;
  form_fields: FormField[];
  instructions: string;
  legal_text: string;
  status: string;
  form_data: Record<string, string>;
  first_name: string;
  last_name: string;
  offer_letter_id: number;
}

interface FormField {
  name: string;
  label: string;
  type: string;
  required: boolean;
  section?: string;
  options?: string[];
  placeholder?: string;
}

interface OfferInfo {
  id: number;
  token: string;
  position_title: string;
  first_name: string;
  last_name: string;
}

interface SubmissionSummary {
  id: number;
  token: string;
  template_name: string;
  template_slug: string;
  document_type: string;
  status: string;
}

export default function DocumentsPage() {
  const params = useParams();
  const [loading, setLoading] = useState(true);
  const [submissions, setSubmissions] = useState<SubmissionSummary[]>([]);
  const [currentDoc, setCurrentDoc] = useState<DocumentSubmission | null>(null);
  const [formData, setFormData] = useState<Record<string, string>>({});
  const [signedName, setSignedName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [allDone, setAllDone] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  // Load initial data — first try as a single doc token, then as offer context
  useEffect(() => {
    loadDocument(params.token as string);
  }, [params.token]);

  const loadDocument = async (token: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/hiring/documents?token=${token}`);
      if (res.ok) {
        const doc = await res.json();
        setCurrentDoc(doc);
        setSignedName(`${doc.first_name} ${doc.last_name}`);

        // Pre-fill: start with prefill data, then overlay any saved form data
        const initialData: Record<string, string> = {};
        if (doc.prefill) {
          Object.entries(doc.prefill).forEach(([k, v]) => {
            if (v) initialData[k] = v as string;
          });
        }
        if (doc.form_data && Object.keys(doc.form_data).length > 0) {
          Object.entries(doc.form_data).forEach(([k, v]) => {
            if (v) initialData[k] = v as string;
          });
        }
        setFormData(initialData);

        // Load all sibling submissions for progress tracking
        if (doc.all_submissions) {
          setSubmissions(doc.all_submissions);
          // If this doc is already completed, find the first pending one
          if (doc.status === 'completed') {
            const pending = doc.all_submissions.find((s: SubmissionSummary) => s.status === 'pending');
            if (pending) {
              await loadSingleDoc(pending.token);
            } else {
              setAllDone(true);
            }
          }
        }
        setLoading(false);
        return;
      }
    } catch {}

    setError('Documents not found. Please check your email for the correct link.');
    setLoading(false);
  };

  const loadSingleDoc = async (token: string) => {
    const res = await fetch(`/api/hiring/documents?token=${token}`);
    if (res.ok) {
      const doc = await res.json();
      setCurrentDoc(doc);

      // Pre-fill from prefill data, then overlay any saved form data
      const initialData: Record<string, string> = {};
      if (doc.prefill) {
        Object.entries(doc.prefill).forEach(([k, v]) => {
          if (v) initialData[k] = v as string;
        });
      }
      if (doc.form_data && Object.keys(doc.form_data).length > 0) {
        Object.entries(doc.form_data).forEach(([k, v]) => {
          if (v) initialData[k] = v as string;
        });
      }
      setFormData(initialData);
      clearSignature();
    }
  };

  // Signature pad handlers
  const getCanvasPoint = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ('touches' in e) {
      return { x: (e.touches[0].clientX - rect.left) * scaleX, y: (e.touches[0].clientY - rect.top) * scaleY };
    }
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
  }, []);

  const startDrawing = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    isDrawingRef.current = true;
    lastPointRef.current = getCanvasPoint(e);
  }, [getCanvasPoint]);

  const draw = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    if (!isDrawingRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const point = getCanvasPoint(e);
    if (!point || !lastPointRef.current) return;
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(point.x, point.y);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.stroke();
    lastPointRef.current = point;
  }, [getCanvasPoint]);

  const stopDrawing = useCallback(() => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  }, []);

  const clearSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const isCanvasBlank = (): boolean => {
    const canvas = canvasRef.current;
    if (!canvas) return true;
    const ctx = canvas.getContext('2d');
    if (!ctx) return true;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 0) return false;
    }
    return true;
  };

  const handleSubmitDocument = async () => {
    if (!currentDoc) return;

    // Validate required fields
    const fields: FormField[] = typeof currentDoc.form_fields === 'string'
      ? JSON.parse(currentDoc.form_fields)
      : currentDoc.form_fields;

    for (const field of fields) {
      if (field.required && !formData[field.name]?.trim()) {
        setError(`Please fill in: ${field.label}`);
        return;
      }
    }

    if (!signedName.trim()) { setError('Please type your full name.'); return; }
    if (isCanvasBlank()) { setError('Please sign in the signature box.'); return; }

    setSubmitting(true);
    setError('');

    try {
      const canvas = canvasRef.current!;
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob(b => resolve(b!), 'image/png'));

      const fd = new FormData();
      fd.append('token', currentDoc.token);
      fd.append('form_data', JSON.stringify(formData));
      fd.append('signed_name', signedName);
      fd.append('signature', blob, 'signature.png');

      const res = await fetch('/api/hiring/documents', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to submit');

      // Update submissions list locally
      const updatedSubs = submissions.map(s => s.token === currentDoc.token ? { ...s, status: 'completed' } : s);
      setSubmissions(updatedSubs);

      if (data.allCompleted) {
        setAllDone(true);
        setCurrentDoc(null);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        // Find next pending document from the updated list
        const nextPending = updatedSubs.find(s => s.status === 'pending');
        if (nextPending) {
          setFormData({});
          await loadSingleDoc(nextPending.token);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          setAllDone(true);
          setCurrentDoc(null);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const renderField = (field: FormField) => {
    const value = formData[field.name] || '';
    const onChange = (val: string) => setFormData(prev => ({ ...prev, [field.name]: val }));
    const baseClass = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[#0082ca] focus:border-transparent';

    switch (field.type) {
      case 'radio':
        return (
          <div className="space-y-2">
            {field.options?.map(opt => (
              <label key={opt} className="flex items-start gap-2 cursor-pointer">
                <input type="radio" name={field.name} value={opt} checked={value === opt} onChange={() => onChange(opt)}
                  className="mt-1 text-[#0082ca]" />
                <span className="text-sm text-gray-700">{opt}</span>
              </label>
            ))}
          </div>
        );
      case 'checkbox':
        return (
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={value === 'yes'} onChange={e => onChange(e.target.checked ? 'yes' : '')}
              className="text-[#0082ca]" />
            <span className="text-sm text-gray-700">{field.label}</span>
          </label>
        );
      case 'ssn':
        return <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder="XXX-XX-XXXX"
          className={baseClass} maxLength={11} autoComplete="off" />;
      case 'date':
        return <input type="date" value={value} onChange={e => onChange(e.target.value)} className={baseClass} />;
      case 'email':
        return <input type="email" value={value} onChange={e => onChange(e.target.value)} className={baseClass} />;
      case 'phone':
        return <input type="tel" value={value} onChange={e => onChange(e.target.value)} className={baseClass} />;
      case 'currency':
        return <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder="$0.00" className={baseClass} />;
      case 'state_select':
        return (
          <select value={value} onChange={e => onChange(e.target.value)} className={baseClass}>
            <option value="">Select state...</option>
            {['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC'].map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        );
      default:
        return <input type="text" value={value} onChange={e => onChange(e.target.value)}
          placeholder={field.placeholder} className={baseClass} />;
    }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center text-gray-500">Loading documents...</div>;

  if (error && !currentDoc) return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow p-8 text-center max-w-md">
        <p className="text-red-600 mb-4">{error}</p>
        <p className="text-sm text-gray-500">Call 404-221-9285 for help.</p>
      </div>
    </div>
  );

  if (allDone) return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-lg p-8 max-w-lg w-full text-center">
        <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <svg className="w-8 h-8 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
        </div>
        <h2 className="text-2xl font-bold text-[#023F62] mb-2">All Documents Complete!</h2>
        <p className="text-gray-600 mb-6">
          Thank you for completing all your new hire documents. Our team has been notified and will review everything shortly.
        </p>
        <p className="text-sm text-gray-500">
          If you have any questions before your start date, call us at 404-221-9285.
        </p>
      </div>
    </div>
  );

  if (!currentDoc) return null;

  const fields: FormField[] = typeof currentDoc.form_fields === 'string'
    ? JSON.parse(currentDoc.form_fields)
    : currentDoc.form_fields;

  // Group fields by section
  const sections: Record<string, FormField[]> = {};
  fields.forEach(f => {
    const section = f.section || 'General';
    if (!sections[section]) sections[section] = [];
    sections[section].push(f);
  });

  const completedCount = submissions.filter(s => s.status === 'completed' || s.status === 'reviewed').length;
  const totalCount = submissions.length;

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-[#023F62] text-white py-6">
        <div className="max-w-3xl mx-auto px-4 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/brand/logo-white.png" alt="Cummin Landscape Supply" className="h-10 mx-auto mb-2 object-contain" />
          <h1 className="text-2xl font-bold">New Hire Documents</h1>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-6">
        {/* Progress bar */}
        {totalCount > 0 && (
          <div className="bg-white rounded-lg border border-gray-200 p-4 mb-6">
            <div className="flex justify-between text-sm text-gray-600 mb-2">
              <span>Progress: {completedCount} of {totalCount} documents</span>
              <span>{Math.round((completedCount / totalCount) * 100)}%</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-2">
              <div className="bg-[#00ce7c] h-2 rounded-full transition-all" style={{ width: `${(completedCount / totalCount) * 100}%` }} />
            </div>
            {/* Document list */}
            <div className="mt-3 space-y-1">
              {submissions.map(s => (
                <div key={s.token} className={`flex items-center gap-2 text-sm ${s.token === currentDoc.token ? 'font-semibold text-[#023F62]' : 'text-gray-500'}`}>
                  {s.status === 'completed' || s.status === 'reviewed' ? (
                    <svg className="w-4 h-4 text-green-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                  ) : s.token === currentDoc.token ? (
                    <svg className="w-4 h-4 text-[#0082ca] shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                  ) : (
                    <svg className="w-4 h-4 text-gray-300 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                  )}
                  {s.template_name}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Current document form */}
        <div className="bg-white rounded-lg shadow border border-gray-200 p-6">
          <h2 className="text-xl font-bold text-[#023F62] mb-1">{currentDoc.template_name}</h2>

          {currentDoc.instructions && (
            <p className="text-sm text-gray-600 mb-4 bg-blue-50 p-3 rounded">{currentDoc.instructions}</p>
          )}

          {error && <div className="bg-red-50 text-red-700 p-3 rounded-lg mb-4 text-sm">{error}</div>}

          {/* Form fields by section */}
          {Object.entries(sections).map(([sectionName, sectionFields]) => (
            <div key={sectionName} className="mb-6">
              <h3 className="text-md font-semibold text-gray-700 mb-3 border-b pb-2">{sectionName}</h3>
              <div className="space-y-4">
                {sectionFields.map(field => (
                  <div key={field.name}>
                    {field.type !== 'checkbox' && (
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        {field.label} {field.required && <span className="text-red-500">*</span>}
                      </label>
                    )}
                    {renderField(field)}
                  </div>
                ))}
              </div>
            </div>
          ))}

          {/* Legal text */}
          {currentDoc.legal_text && (
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 mb-6">
              <p className="text-sm text-gray-700 leading-relaxed">{currentDoc.legal_text}</p>
            </div>
          )}

          {/* Signature */}
          <div className="border-t pt-6">
            <h3 className="text-md font-semibold text-gray-700 mb-3">Signature</h3>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Printed Name</label>
              <input type="text" value={signedName} onChange={e => setSignedName(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-[#0082ca] focus:border-transparent" />
            </div>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Sign Below</label>
              <div className="border-2 border-dashed border-gray-300 rounded-lg relative bg-white">
                <canvas
                  ref={canvasRef}
                  width={600}
                  height={200}
                  className="w-full cursor-crosshair touch-none"
                  onMouseDown={startDrawing}
                  onMouseMove={draw}
                  onMouseUp={stopDrawing}
                  onMouseLeave={stopDrawing}
                  onTouchStart={startDrawing}
                  onTouchMove={draw}
                  onTouchEnd={stopDrawing}
                />
                <button type="button" onClick={clearSignature}
                  className="absolute top-2 right-2 text-xs text-gray-400 hover:text-gray-700 bg-white px-2 py-1 rounded border">
                  Clear
                </button>
              </div>
              <p className="text-xs text-gray-400 mt-1">Date: {new Date().toLocaleDateString()}</p>
            </div>

            <button
              onClick={handleSubmitDocument}
              disabled={submitting}
              className="w-full bg-[#00ce7c] text-white py-3 px-6 rounded-lg font-bold text-lg hover:bg-[#00b86e] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting ? 'Submitting...' : 'Sign & Submit Document'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
