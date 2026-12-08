'use client';
import { useCallback, useEffect, useState } from 'react';
import { accepted } from '../../management.mjs';
import { consequence, describeRule, merchantAnswers, parseMerchantPromotions, type Promotion, promotionStates, usageLine } from '../../promotions.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' });

/** The promotions a shop pays for: it accepts or declines a draft, and sees what it has given so far. */
function ShopPromotions({ session, expired }: { session: WebSession; expired: () => void }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<Promotion[] | null>(null), [asking, setAsking] = useState(''), [note, setNote] = useState('');
  const load = useCallback(async () => { setAsking(''); setRows(parseMerchantPromotions(await session.request('merchant/promotions'))); }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const answer = (row: Promotion, accept: boolean) => { desk.send(`merchant/promotions/${encodeURIComponent(row.id)}/decision`, { expectedVersion: row.version, accept, ...(note.trim() ? { note: note.trim() } : {}) }, accept ? 'وافقت على العرض. الإدارة هتشغّله.' : 'رفضت العرض، ومش هيشتغل على فرعك.', load); setNote(''); };
  return <><PageHead title="عروض فروعك" actions={<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" />تحديث</button>}>العروض اللي فرعك بيتحمل خصمها. مفيش عرض بيشتغل على حسابك من غير موافقتك.</PageHead>
    <RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty title="مفيش عروض على حساب فروعك" />}
    <section className="statement-layout" aria-label="العروض">{rows?.map(row => { const state = promotionStates[row.status]; return <article className="case-card" key={row.id}>
      <header><div><h3 dir="ltr">{row.code}</h3><p>{row.branchLabel} • {describeRule(row)}</p></div><Badge tone={state.tone}>{state.label}</Badge></header>
      <p>من {cairo.format(new Date(row.startsAt))} لحد {cairo.format(new Date(row.endsAt))} • {row.perCustomerLimit} مرة للعميل • لحد {row.totalLimit} طلب</p>
      <p>{usageLine(row)}</p>
      {row.merchantAnswer && <p><Badge tone={merchantAnswers[row.merchantAnswer].tone}>{merchantAnswers[row.merchantAnswer].label}</Badge></p>}
      {row.status === 'DRAFT' && (asking === row.id ? <div className="edit-form" role="alertdialog" aria-labelledby={`ask-${row.id}`}>
          <p id={`ask-${row.id}`}>{consequence('accept', row)} الخصم ده بيتخصم من فلوس منتجاتك، مش من طيارك. أي تعديل في الشروط بيرجع يسألك تاني.</p>
          <label>ملاحظة للإدارة (اختياري)<input value={note} onChange={event => setNote(event.target.value)} maxLength={500} autoComplete="off" /></label>
          <div className="button-row"><button className="primary" disabled={locked} onClick={() => answer(row, true)}>موافق أتحمل الخصم</button><button disabled={locked} onClick={() => answer(row, false)}>مش موافق</button><button disabled={locked} onClick={() => setAsking('')}>رجوع</button></div></div>
        : <div className="button-row"><button className="primary" disabled={locked} onClick={() => { setNote(''); setAsking(row.id); }}>{row.merchantAnswer ? 'غيّر ردك' : 'رد على العرض'}</button></div>)}
      {row.status === 'ACTIVE' && <p className="small-note">عايز توقفه؟ كلّم المساعدة والإدارة هتوقفه.</p>}
    </article>; })}</section></>;
}
export default function Page() { return <SessionGate title="عروض فروعك" roles={['MERCHANT']}>{(session, expired) => <ShopPromotions session={session} expired={expired} />}</SessionGate>; }
