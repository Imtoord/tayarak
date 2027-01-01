'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { usePortalTask } from './portal-task';
import { type After, followUp, parseCase, parsePage, RecoveryCommands, type RecoveryPage, type ReturnCase } from './recovery.mjs';
import { ApiError, type WebSession } from './web-session.mjs';

/** A failed read hides the old rows; an unknown write keeps its exact command. */
export function useRecovery(session: WebSession, expired: () => void, check?: <T>(row: T) => T) {
  const { busy, error, run: task } = usePortalTask(expired);
  const commands = useMemo(() => new RecoveryCommands(session, undefined, check), [session, check]);
  const [uncertain, setUncertain] = useState(false), [done, setDone] = useState(''), after = useRef<After | null>(null), message = useRef('');
  // `failures`: the person's own steps that went wrong since the last read or recorded step. `preparing`: where the chosen pictures go that are not ready yet.
  const [failures, setFailures] = useState(0), [preparing, setPreparing] = useState<string[]>([]);
  const finish = useCallback(async (action: () => Promise<unknown>) => {
    setDone('');
    let answer: unknown;
    try { answer = await action(); } catch (e) {
      setFailures(n => n + 1); setUncertain(!!commands.pending);
      // The refusal means the screen is stale, so refresh it and still show why.
      if (e instanceof ApiError && e.status === 409 && !commands.pending) await followUp(after.current, false);
      throw e;
    }
    setFailures(0); setUncertain(false); setDone(message.current); await followUp(after.current, true, answer);
  }, [commands]);
  // Everything a step changes is changed once it has started. A step that is not confirmed yet keeps its words and its follow-up for the retry.
  const send = (path: string, body: Record<string, unknown>, success: string, next: After, method = 'POST', picture?: Blob, wait = false) => void task(() => {
    if (!commands.pending) { after.current = next; message.current = success; }
    return finish(() => commands.send(path, body, method, picture));
  }, wait);
  /** Everything waits while a chosen picture is made ready, and then it is sent. Fails only when the picture cannot be used. */
  const sendPicture = async (path: string, prepare: () => Promise<Blob>, success: string, next: After) => {
    setPreparing(all => [...all, path]);
    let picture: Blob;
    try { picture = await prepare(); } finally { setPreparing(all => all.filter((_, i) => i !== all.indexOf(path))); }
    send(path, {}, success, next, 'POST', picture, true);
  };
  /** A step whose answer the page itself shows, such as a setup code. It is not kept for a retry. */
  const once = (action: () => Promise<void>) => void task(async () => {
    setDone('');
    try { await action(); } catch (e) { setFailures(n => n + 1); throw e; }
    setFailures(0);
  });
  const read = (action: () => Promise<void>) => void task(() => { setDone(''); setFailures(0); return action(); });
  return { busy: busy || preparing.length > 0, error, uncertain, done, failures, preparing, send, sendPicture, once, retry: () => void task(() => finish(() => commands.retry())), read };
}
export async function readCases(session: WebSession, path: string, view: string, before?: string | null): Promise<RecoveryPage<ReturnCase>> {
  return parsePage(await session.request(`${path}?view=${view}${before ? `&before=${encodeURIComponent(before)}` : ''}`), parseCase);
}
