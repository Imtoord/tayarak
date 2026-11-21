'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './web-session.mjs';
export function usePortalTask(expired: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const active = useRef(false), alive = useRef(true);
  const expiredRef = useRef(expired); expiredRef.current = expired;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = useCallback(async (action: () => Promise<void>) => {
    if (active.current || !alive.current) return; active.current = true; setBusy(true); setError('');
    try { await action(); } catch (error) { if (alive.current) { if (error instanceof ApiError && error.status === 401) expiredRef.current(); else setError(error instanceof ApiError ? error.message : 'تعذّر تحديث البيانات.'); } } finally { active.current = false; if (alive.current) setBusy(false); }
  }, []);
  return { busy, error, run };
}
