'use client';

// Client-side branding hook. Fetches /api/workforce/branding once,
// caches in module scope across mounts, and returns the current values
// plus an inline-style object for the brand CSS vars.

import { useEffect, useState } from 'react';

export interface BrandingState {
  name: string;
  logo_url: string | null;
  primary: string;
  secondary: string;
  loaded: boolean;
}

const FALLBACK: BrandingState = {
  name: '',
  logo_url: null,
  primary: '#0d9488', // teal-600
  secondary: '#134B70',
  loaded: false,
};

let cache: BrandingState | null = null;
let inflight: Promise<BrandingState> | null = null;

async function fetchBranding(): Promise<BrandingState> {
  if (cache) return cache;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch('/api/workforce/branding');
      if (!res.ok) return { ...FALLBACK, loaded: true };
      const data = await res.json();
      const b = data.branding ?? {};
      const next: BrandingState = {
        name: b.name || '',
        logo_url: b.brand_logo_url || null,
        primary: b.brand_primary_color || FALLBACK.primary,
        secondary: b.brand_secondary_color || FALLBACK.secondary,
        loaded: true,
      };
      cache = next;
      return next;
    } catch {
      return { ...FALLBACK, loaded: true };
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export function useBranding(): BrandingState {
  const [state, setState] = useState<BrandingState>(cache ?? FALLBACK);

  useEffect(() => {
    if (cache?.loaded) return;
    fetchBranding().then(setState);
  }, []);

  return state;
}

/** CSS-var style object to spread onto a wrapping element. */
export function brandStyle(b: BrandingState): React.CSSProperties {
  return {
    // @ts-expect-error CSS custom properties
    '--brand-primary': b.primary,
    '--brand-primary-soft': hexToRgba(b.primary, 0.1),
    '--brand-primary-strong': shade(b.primary, -10),
    '--brand-secondary': b.secondary,
  };
}

// ── Color helpers ───────────────────────────────────────────────────

function hexToRgba(hex: string, alpha: number): string {
  const m = hex.replace('#', '').match(/.{1,2}/g);
  if (!m || m.length < 3) return `rgba(13, 148, 136, ${alpha})`;
  const [r, g, b] = m.map((x) => parseInt(x, 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function shade(hex: string, percent: number): string {
  const m = hex.replace('#', '').match(/.{1,2}/g);
  if (!m || m.length < 3) return hex;
  const [r, g, b] = m.map((x) => parseInt(x, 16));
  const adj = (c: number) => {
    const v = Math.round(c * (1 + percent / 100));
    return Math.max(0, Math.min(255, v));
  };
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(adj(r))}${toHex(adj(g))}${toHex(adj(b))}`;
}
