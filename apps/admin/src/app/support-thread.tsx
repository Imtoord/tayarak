'use client';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { accepted } from './management.mjs';
import RecoveryStatus from './recovery-status';
import { askers, moment, parseThread, plain, type Thread, ticketState, topics } from './support.mjs';
import { Badge, Icon, Skeleton } from './ui';
import { useRecovery } from './use-recovery';
import { ApiError, type WebSession } from './web-session.mjs';

/** One help request, for the team and for the shop that asked. */
export default function SupportThread({ session, expired, id, desk, onBack, onOrder }: { session: WebSession; expired: () => void; id: string; desk: boolean; onBack: () => void; onOrder?: (orderId: string) => void }) {
  const work = useRecovery(session, expired, accepted), { read } = work, locked = work.busy || work.uncertain;
  const [thread, setThread] = useState<Thread | null>(null), [draft, setDraft] = useState(''), [note, setNote] = useState(false);
  const load = useCallback(async () => {
    try { setThread(parseThread(await session.request(`support/tickets/${encodeURIComponent(id)}`))); }
    catch (e) { if (e instanceof ApiError && [401, 403, 404, 503].includes(e.status)) setThread(null); throw e; }
  }, [session, id]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const path = `support/tickets/${encodeURIComponent(id)}`;
  const send = (event: FormEvent) => { event.preventDefault(); const message = plain(draft); if (message) work.send(`${path}/messages`, { message, ...(desk && note ? { internal: true } : {}) }, note ? 'الملاحظة اتحفظت للفريق بس.' : 'الرد اتبعت.', async () => { setDraft(''); setNote(false); await load(); }); };
  const change = (body: Record<string, unknown>, done: string) => work.send(path, { expectedVersion: thread!.version, ...body }, done, load, 'PATCH');
  const state = thread && ticketState(thread, desk);
  return <><div className="button-row"><button onClick={onBack}>رجوع للقايمة</button><button disabled={work.busy} onClick={() => read(load)}><Icon name="refresh" />تحديث</button></div>
    {!thread && work.busy && <Skeleton rows={1} />}
    {thread && <article className="panel thread"><header className="map-heading"><div><h3>{topics[thread.topic]}</h3><p>رقم {thread.code}{thread.orderCode && ` • طلب ${thread.orderCode}`}{desk && ` • ${thread.openedBy} (${askers[thread.openerRole!] ?? 'حساب'})`}</p></div><Badge tone={state!.tone}>{state!.label}</Badge></header>
      <ol className="messages">{thread.messages.map(row => <li key={row.id} data-side={row.fromStaff ? 'staff' : 'asker'} data-internal={row.internal || undefined}><strong>{row.internal ? `ملاحظة للفريق • ${row.author}` : row.fromStaff ? desk ? row.author : 'طيارك' : desk ? thread.openedBy : 'أنت'}</strong><p>{row.body}</p><time dateTime={row.createdAt}>{moment(row.createdAt)}</time></li>)}</ol>
      <form onSubmit={send}><label>{thread.status === 'RESOLVED' ? 'اكتب علشان الطلب يتفتح تاني' : note ? 'ملاحظة للفريق' : 'الرد'}<textarea rows={3} maxLength={2000} required value={draft} disabled={locked} onChange={event => setDraft(event.target.value)} /></label>
        {desk && <label className="check"><input type="checkbox" checked={note} disabled={locked} onChange={event => setNote(event.target.checked)} />ملاحظة للفريق بس، صاحب الطلب مش هيشوفها</label>}
        <div className="button-row"><button className="primary" disabled={locked || !plain(draft)}>{note ? 'حفظ الملاحظة' : 'إرسال الرد'}</button>
          {desk && !thread.mine && <button type="button" disabled={locked} onClick={() => change({ assign: 'ME' }, 'الطلب بقى معاك.')}>همسكه أنا</button>}
          {thread.status !== 'RESOLVED' && <button type="button" disabled={locked} onClick={() => change({ status: 'RESOLVED' }, 'طلب المساعدة اتقفل.')}>المشكلة اتحلت</button>}
          {desk && thread.orderId && onOrder && <button type="button" onClick={() => onOrder(thread.orderId!)}>بيانات الطلب</button>}</div></form>
      {desk && <p className="small-note">{thread.assignedTo ? `مع ${thread.assignedTo}` : 'لسه ماحدش مسكه'}</p>}</article>}
    <RecoveryStatus {...work} /></>;
}
