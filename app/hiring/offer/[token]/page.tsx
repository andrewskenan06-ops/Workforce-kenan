'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams } from 'next/navigation';

interface OfferLetter {
  id: number;
  token: string;
  position_title: string;
  pay_rate: string;
  pay_type: string;
  start_date: string;
  schedule: string;
  letter_content: string;
  status: string;
  first_name: string;
  last_name: string;
  candidate_signature_url: string;
  candidate_signed_name: string;
  candidate_signed_at: string;
}

export default function OfferLetterPage() {
  const params = useParams();
  const [offer, setOffer] = useState<OfferLetter | null>(null);
  const [loading, setLoading] = useState(true);
  const [signing, setSigning] = useState(false);
  const [signed, setSigned] = useState(false);
  const [signedName, setSignedName] = useState('');
  const [error, setError] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    fetch(`/api/hiring/offer?token=${params.token}`)
      .then(r => { if (!r.ok) throw new Error('Not found'); return r.json(); })
      .then(data => { setOffer(data); setSignedName(`${data.first_name} ${data.last_name}`); setLoading(false); })
      .catch(() => { setError('Offer letter not found.'); setLoading(false); });
  }, [params.token]);

  // Signature pad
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
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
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

  const handleAccept = async () => {
    if (!signedName.trim()) { setError('Please type your full name.'); return; }
    if (isCanvasBlank()) { setError('Please sign in the signature box.'); return; }

    setSigning(true);
    setError('');

    try {
      const canvas = canvasRef.current!;
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob(b => resolve(b!), 'image/png'));

      const formData = new FormData();
      formData.append('token', params.token as string);
      formData.append('signed_name', signedName);
      formData.append('signature', blob, 'signature.png');

      const res = await fetch('/api/hiring/offer', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to sign');

      setSigned(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSigning(false);
    }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center text-gray-500">Loading offer letter...</div>;
  if (error && !offer) return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow p-8 text-center max-w-md">
        <p className="text-red-600 mb-4">{error}</p>
        <p className="text-sm text-gray-500">If you believe this is an error, please call 404-221-9285.</p>
      </div>
    </div>
  );
  if (!offer) return null;

  const alreadySigned = offer.status === 'accepted' || offer.status === 'declined' || offer.candidate_signed_at;

  if (signed || alreadySigned) return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-lg p-8 max-w-lg w-full text-center">
        <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <svg className="w-8 h-8 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
        </div>
        <h2 className="text-2xl font-bold text-[#023F62] mb-2">Offer Accepted!</h2>
        <p className="text-gray-600 mb-2">
          Welcome to Cummin Landscape Supply, <strong>{offer.first_name}</strong>!
        </p>
        <p className="text-gray-600 mb-4">
          We just sent your new hire documents to your email. Please complete and sign all forms before your start date.
        </p>
        <p className="text-gray-500 text-sm mb-6">
          Check your inbox for an email with a link to complete your I-9, W-4, G-4, Direct Deposit, and Background Check forms.
        </p>
        <p className="text-sm text-gray-400">Questions? Call us at 404-221-9285</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-[#023F62] text-white py-6">
        <div className="max-w-3xl mx-auto px-4 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/brand/logo-white.png" alt="Cummin Landscape Supply" className="h-10 mx-auto mb-2 object-contain" />
          <h1 className="text-2xl font-bold">Job Offer</h1>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-8">
        {/* Offer letter content */}
        <div className="bg-white rounded-lg shadow border border-gray-200 p-8 mb-6">
          <div className="prose max-w-none" dangerouslySetInnerHTML={{ __html: offer.letter_content || '' }} />
        </div>

        {/* Signature section */}
        <div className="bg-white rounded-lg shadow border border-gray-200 p-6">
          <h3 className="text-lg font-bold text-[#023F62] mb-4">Accept This Offer</h3>

          {error && <div className="bg-red-50 text-red-700 p-3 rounded-lg mb-4 text-sm">{error}</div>}

          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 mb-1">Type Your Full Legal Name</label>
            <input
              type="text"
              value={signedName}
              onChange={e => setSignedName(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-[#0082ca] focus:border-transparent"
              placeholder="First Last"
            />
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
              <button
                type="button"
                onClick={clearSignature}
                className="absolute top-2 right-2 text-xs text-gray-400 hover:text-gray-700 bg-white px-2 py-1 rounded border"
              >
                Clear
              </button>
            </div>
            <p className="text-xs text-gray-400 mt-1">Draw your signature using your mouse or finger</p>
          </div>

          <p className="text-xs text-gray-500 mb-4">
            By signing above, I accept this offer of employment and agree to the terms outlined in this letter.
            I understand this is at-will employment. Today&apos;s date: {new Date().toLocaleDateString()}
          </p>

          <button
            onClick={handleAccept}
            disabled={signing}
            className="w-full bg-[#00ce7c] text-white py-3 px-6 rounded-lg font-bold text-lg hover:bg-[#00b86e] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {signing ? 'Submitting...' : 'Accept Offer & Sign'}
          </button>
        </div>
      </div>
    </div>
  );
}
