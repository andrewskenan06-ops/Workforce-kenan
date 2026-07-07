'use client';

import { useEffect, useState } from 'react';
import { fetchDeviceConfig, getOrCreateDeviceId, type DeviceConfig } from './device';

export type DeviceGuardState =
  | { phase: 'loading'; uuid: string | null }
  | { phase: 'allowed'; uuid: string; config: DeviceConfig }
  | { phase: 'blocked'; uuid: string; reason: 'not_paired' | 'wrong_role' | 'inactive' };

// Client-side guard for pages that must run on a specific paired-device role
// (e.g. /clock-terminal must only render on a device paired as 'clock_terminal').
//
// Returns:
//   { phase: 'loading' }       — still fetching device config; render a spinner.
//   { phase: 'allowed' }       — paired and role matches; render the page.
//   { phase: 'blocked', reason } — render the block screen with the UUID so an
//                                  admin can pair it from /admin/workforce/devices.
//
// Why client-side: the X-Device-Id header isn't sent on top-level page loads
// (the browser doesn't carry localStorage values into request headers), so
// middleware can't see it. The guard runs after hydration.
export function useDeviceGuard(requiredRole: string): DeviceGuardState {
  const [state, setState] = useState<DeviceGuardState>(() => ({
    phase: 'loading',
    uuid: typeof window !== 'undefined' ? getOrCreateDeviceId() : null,
  }));

  useEffect(() => {
    let cancelled = false;
    fetchDeviceConfig().then((config) => {
      if (cancelled) return;
      const uuid = config?.uuid ?? getOrCreateDeviceId() ?? '';
      if (!config || !config.recognized || !config.device) {
        setState({ phase: 'blocked', uuid, reason: 'not_paired' });
        return;
      }
      if (!config.device.is_active) {
        setState({ phase: 'blocked', uuid, reason: 'inactive' });
        return;
      }
      if (config.device.role !== requiredRole) {
        setState({ phase: 'blocked', uuid, reason: 'wrong_role' });
        return;
      }
      setState({ phase: 'allowed', uuid, config });
    });
    return () => { cancelled = true; };
  }, [requiredRole]);

  return state;
}
