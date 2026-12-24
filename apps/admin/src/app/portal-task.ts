'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './web-session.mjs';
export function usePortalTask(expired: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const active = useRef<Promise<void> | null>(null), alive = useRef(true);
  const expiredRef = useRef(expired); expiredRef.current = expired;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** One action at a time: a second one does not start, or with [wait] it has its turn after the first. */
  const run = useCallback(async (action: () => Promise<void>, wait = false) => {
    while (wait && active.current) await active.current;
    if (active.current || !alive.current) return;
    let over = () => {}; active.current = new Promise<void>(end => { over = end; }); setBusy(true); setError('');
    try { await action(); } catch (error) { if (alive.current) { if (error instanceof ApiError && error.status === 401) expiredRef.current(); else setError(error instanceof ApiError ? error.message : 'تعذّر تحديث البيانات.'); } } finally { active.current = null; over(); if (alive.current) setBusy(false); }
  }, []);
  return { busy, error, run };
}
