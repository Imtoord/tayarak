'use client';
import { useI18n, useT } from '../../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { accepted } from '../../management.mjs';
import { consequence, describeRule, merchantAnswers, parseMerchantPromotions, type Promotion, promotionStates, usageLine } from '../../promotions.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

/** The promotions a shop pays for: it accepts or declines a draft, and sees what it has given so far. */
function ShopPromotions({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<Promotion[] | null>(null), [asking, setAsking] = useState(''), [note, setNote] = useState('');
  const load = useCallback(async () => { setAsking(''); setRows(parseMerchantPromotions(await session.request('merchant/promotions'))); }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const answer = (row: Promotion, accept: boolean) => { desk.send(`merchant/promotions/${encodeURIComponent(row.id)}/decision`, { expectedVersion: row.version, accept, ...(note.trim() ? { note: note.trim() } : {}) }, accept ? t('وافقت على العرض. الإدارة هتشغّله.') : t('رفضت العرض، ومش هيشتغل على فرعك.'), load); setNote(''); };
  return <><PageHead title={t('عروض فروعك')} actions={<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('العروض اللي فرعك بيتحمل خصمها. مفيش عرض بيشتغل على حسابك من غير موافقتك.')}</PageHead>
    <RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty title={t('مفيش عروض على حساب فروعك')} />}
    <section className="statement-layout" aria-label={t('العروض')}>{rows?.map(row => { const state = promotionStates[row.status]; return <article className="case-card" key={row.id}>
      <header><div><h3 dir="ltr">{row.code}</h3><p>{row.branchLabel} • {t(describeRule(row))}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>
      <p>{t('من {from} لحد {to} • {perCustomer} مرة للعميل • لحد {total} طلب', { from: date(row.startsAt, 'dateTime'), to: date(row.endsAt, 'dateTime'), perCustomer: row.perCustomerLimit, total: row.totalLimit })}</p>
      <p>{t(usageLine(row))}</p>
      {row.merchantAnswer && <p><Badge tone={merchantAnswers[row.merchantAnswer].tone}>{t(merchantAnswers[row.merchantAnswer].label)}</Badge></p>}
      {row.status === 'DRAFT' && (asking === row.id ? <div className="edit-form" role="alertdialog" aria-labelledby={`ask-${row.id}`}>
          <p id={`ask-${row.id}`}>{t(consequence('accept', row))} {t('الخصم ده بيتخصم من فلوس منتجاتك، مش من طيارك. أي تعديل في الشروط بيرجع يسألك تاني.')}</p>
          <label>{t('ملاحظة للإدارة (اختياري)')}<input value={note} onChange={event => setNote(event.target.value)} maxLength={500} autoComplete="off" /></label>
          <div className="button-row"><button className="primary" disabled={locked} onClick={() => answer(row, true)}>{t('موافق أتحمل الخصم')}</button><button disabled={locked} onClick={() => answer(row, false)}>{t('مش موافق')}</button><button disabled={locked} onClick={() => setAsking('')}>{t('رجوع')}</button></div></div>
        : <div className="button-row"><button className="primary" disabled={locked} onClick={() => { setNote(''); setAsking(row.id); }}>{row.merchantAnswer ? t('غيّر ردك') : t('رد على العرض')}</button></div>)}
      {row.status === 'ACTIVE' && <p className="small-note">{t('عايز توقفه؟ كلّم المساعدة والإدارة هتوقفه.')}</p>}
    </article>; })}</section></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('عروض فروعك')} roles={['MERCHANT']}>{(session, expired) => <ShopPromotions session={session} expired={expired} />}</SessionGate>; }
