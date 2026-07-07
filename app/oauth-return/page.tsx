'use client';

// /oauth-return — Plaid redirects here after OAuth banks (Chase,
// Capital One, USAA, Wells business) finish their auth flow. The
// original Link session needs to be resumed with two pieces:
//   1. The link_token that opened Link originally (kept in session
//      storage so this page can read it back).
//   2. The full current URL — Plaid embeds the OAuth result in the
//      query string, and Link parses it.
//
// Plaid dashboard → Team settings → API → Allowed redirect URIs must
// include `https://<your-domain>/oauth-return` for this to work at
// all. The PLAID_REDIRECT_URI env var passed into /link-token must
// match exactly.
import { useEffect, useState } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import { useRouter } from 'next/navigation';
import { Loader2, AlertTriangle } from 'lucide-react';

export default function PlaidOAuthReturn() {
  const router = useRouter();
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Load the link_token that PlaidConnectPanel stashed in sessionStorage
  // before opening Link. If it's missing we can't resume — bounce back
  // to the rec page so the user can click Connect again.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = window.sessionStorage.getItem('plaid_link_token');
    if (stored) {
      setLinkToken(stored);
    } else {
      setError('Link session expired. Go back to Bank Reconciliation and click Connect bank again.');
    }
  }, []);

  const { open, ready } = usePlaidLink({
    token: linkToken,
    receivedRedirectUri: typeof window !== 'undefined' ? window.location.href : undefined,
    onSuccess: async (public_token, metadata) => {
      try {
        const res = await fetch('/api/bank-feeds/plaid/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ public_token, metadata }),
        });
        const json = await res.json();
        if (!json.success) {
          setError(json.error || 'Exchange failed');
          return;
        }
        // Clean up and return to rec page where the new Item is listed.
        window.sessionStorage.removeItem('plaid_link_token');
        router.push('/command-center/bank-reconciliation');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Exchange failed');
      }
    },
    onExit: () => {
      window.sessionStorage.removeItem('plaid_link_token');
      router.push('/command-center/bank-reconciliation');
    },
  });

  useEffect(() => {
    if (linkToken && ready) open();
  }, [linkToken, ready, open]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="max-w-md w-full bg-white rounded-xl shadow-lg border border-gray-200 p-6 text-center">
        {error ? (
          <>
            <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
            <h1 className="mt-3 text-lg font-semibold text-cls-navy">Plaid return error</h1>
            <p className="mt-2 text-sm text-gray-600">{error}</p>
            <button
              onClick={() => router.push('/command-center/bank-reconciliation')}
              className="mt-4 px-4 py-2 bg-cls-navy text-white rounded-lg text-sm font-medium hover:bg-cls-navy/90"
            >
              Back to Bank Reconciliation
            </button>
          </>
        ) : (
          <>
            <Loader2 className="w-8 h-8 text-cls-navy mx-auto animate-spin" />
            <h1 className="mt-3 text-lg font-semibold text-cls-navy">Finishing bank connection…</h1>
            <p className="mt-2 text-sm text-gray-600">Resuming Plaid Link after your bank&apos;s secure sign-in.</p>
          </>
        )}
      </div>
    </div>
  );
}
