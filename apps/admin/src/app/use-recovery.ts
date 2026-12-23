'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { usePortalTask } from './portal-task';
import { parseCase, parsePage, RecoveryCommands, type RecoveryPage, type ReturnCase } from './recovery.mjs';
import { ApiError, type WebSession } from './web-session.mjs';

/** A failed read hides the old rows; an unknown write keeps its exact command. */
export function useRecovery(session: WebSession, expired: () => void, check?: <T>(row: T) => T) {
  const { busy, error, run: task } = usePortalTask(expired);
  const commands = useMemo(() => new RecoveryCommands(session, undefined, check), [session, check]);
  const [uncertain, setUncertain] = useState(false), [done, setDone] = useState(''), after = useRef<((saved?: unknown) => Promise<void>) | null>(null), message = useRef('');
  const finish = useCallback(async (action: () => Promise<unknown>) => {
    setDone('');
    let saved: unknown;
    try { saved = await action(); } catch (e) {
      setUncertain(!!commands.pending);
      // The refusal means the screen is stale, so refresh it and still show why.
      if (e instanceof ApiError && e.status === 409 && !commands.pending) await after.current?.().catch(() => {});
      throw e;
    }
    setUncertain(false); setDone(message.current); await after.current?.(saved);
  }, [commands]);
  // `reload` gets the service's answer when the step was recorded, and nothing after a refusal.
  const send = (path: string, body: Record<string, unknown>, success: string, reload: (saved?: unknown) => Promise<void>, method = 'POST', picture?: Blob) => { after.current = reload; message.current = success; void task(() => finish(() => commands.send(path, body, method, picture))); };
  const sendPicture = (path: string, picture: Blob, success: string, reload: () => Promise<void>) => send(path, {}, success, reload, 'POST', picture);
  return { busy, error, uncertain, done, send, sendPicture, retry: () => void task(() => finish(() => commands.retry())), read: (action: () => Promise<void>) => { setDone(''); void task(action); } };
}
export async function readCases(session: WebSession, path: string, view: string, before?: string | null): Promise<RecoveryPage<ReturnCase>> {
  return parsePage(await session.request(`${path}?view=${view}${before ? `&before=${encodeURIComponent(before)}` : ''}`), parseCase);
}
