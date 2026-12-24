'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { showOpened } from '../into-view';
import { accepted } from '../management.mjs';
import { alertKinds, type Alert, type Campaign, campaignActions, campaignConsequence, campaignFrom, campaignStates, type Campaigns, describeCampaign, outcomes, parseAlerts, parseCampaigns, rewardsLine, statsLine } from '../referrals.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton, TopBar } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

type Action = 'activate' | 'pause' | 'end';
const actionLabels: Record<Action, string> = { activate: msg('تشغيل الحملة'), pause: msg('إيقاف مؤقت'), end: msg('إنهاء الحملة') };

function Terms() {
  const t = useT();
  return <>
    <Field name="referrerReward" label={t('رصيد صاحب الدعوة بالجنيه')} />
    <Field name="refereeReward" label={t('رصيد الصاحب الجديد بالجنيه')} />
    <Field name="minOrder" label={t('أقل قيمة منتجات لأول طلب بالجنيه')} value="0" hint={t('أول طلب للصاحب الجديد لازم يتسلّم بالقيمة دي أو أكتر.')} />
    <Field name="rewardMin" label={t('أقل طلب يتستخدم فيه الرصيد بالجنيه')} value="0" />
    <Field name="validDays" label={t('صلاحية الرصيد بالأيام')} />
    <label>{t('تبدأ (بتوقيت القاهرة)')}<input type="datetime-local" name="startsAt" required /></label>
    <label>{t('تنتهي (بتوقيت القاهرة)')}<input type="datetime-local" name="endsAt" required /></label>
  </>;
}

function Referrals({ session, expired, region, actorRole }: { session: WebSession; expired: () => void; region: string; actorRole: string }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, canWrite = actorRole !== 'FINANCE';
  const [data, setData] = useState<Campaigns | null>(null), [alerts, setAlerts] = useState<Alert[]>([]);
  const [view, setView] = useState<'CAMPAIGNS' | 'ALERTS'>('CAMPAIGNS'), [open, setOpen] = useState(false), [confirm, setConfirm] = useState<{ action: Action; row: Campaign } | null>(null), [reason, setReason] = useState('');
  const load = useCallback(async () => {
    setOpen(false); setConfirm(null);
    setData(parseCampaigns(await session.request(`admin/referral-campaigns?regionId=${encodeURIComponent(region)}`)));
    setAlerts(parseAlerts(await session.request(`admin/referral-alerts?regionId=${encodeURIComponent(region)}`)));
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const anotherActive = (row: Campaign) => !!data?.items.some(c => c.id !== row.id && c.status === 'ACTIVE');
  const act = () => { if (!confirm) return; const { action, row } = confirm; desk.send(`admin/referral-campaigns/${encodeURIComponent(row.id)}/${action}`, { expectedVersion: row.version, ...(action === 'activate' ? {} : { reason: reason.trim() }) }, action === 'activate' ? t('الحملة اشتغلت.') : action === 'pause' ? t('الحملة وقفت مؤقتًا.') : t('الحملة خلصت.'), load); setReason(''); };
  return <><TopBar><button className="icon-button" disabled={desk.busy} aria-label={t('تحديث')} onClick={() => read(load)}><Icon name="refresh" /></button>{canWrite && view === 'CAMPAIGNS' && <button className="primary" disabled={locked} onClick={() => setOpen(true)}><Icon name="plus" />{t('حملة جديدة')}</button>}</TopBar>
    <PageHead title={t('ادعي صحابك')} more={<><p>{t('لما أول طلب للصاحب الجديد يتسلّم، الحملة الشغالة في المنطقة بتحدد الرصيد لكل واحد فيهم.')}</p>{data && !data.attachOpen && <p>{t('إعدادات السيرفر الناقصة: {names}', { names: 'REFERRAL_ATTACH_DAYS, REFERRAL_BURST_PER_DAY' })}</p>}</>}>{t('كل عميل عنده كود دعوة. الرصيد خصم شخصي لمرة واحدة، مش فلوس.')}</PageHead>
    {data && !data.rewardsEnabled && <p className="info-note" role="note">{t('الرصيد مقفول لحد قرار صاحب المشروع والمحاسب في قيمته وشروطه. الأكواد شغالة، وبنسجّل بس مين كان هيستحق.')}</p>}
    {data && data.rewardsEnabled && !data.realOrdersEnabled && <p className="small-note" role="note">{t('الرصيد بيتستخدم على الطلبات التجريبية بس لحد قرار حسابات الخصومات.')}</p>}
    {data && !data.attachOpen && <p className="small-note" role="note">{t('العملاء الجداد لسه مش بيقدروا يكتبوا كود دعوة: مدة الكود وحد الدعوات في اليوم لسه ماتحددوش في إعدادات السيرفر.')}</p>}
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <div className="filter-row"><Segments label={t('العرض')} value={view} disabled={locked} onChange={setView} options={[{ value: 'CAMPAIGNS', label: t('الحملات') }, { value: 'ALERTS', label: t('تنبيهات التلاعب ({length})', { length: alerts.length }) }]} /></div>}
    {open && view === 'CAMPAIGNS' && <article ref={showOpened} className="case-card"><header><h3>{t('حملة جديدة (مسودة)')}</h3></header>
      <p className="small-note">{t('شروط الحملة مش بتتعدّل بعد الحفظ. لو محتاج تغيّر حاجة، اعمل حملة جديدة.')}</p>
      <EditForm submit={t('حفظ المسودة')} busy={locked} onCancel={() => setOpen(false)} onSave={(values, why) => desk.send('admin/referral-campaigns', { regionId: region, ...campaignFrom(values, why) }, t('المسودة اتحفظت. زميل تاني يقدر يشغّلها.'), { done: load })}><Terms /></EditForm></article>}
    {data && view === 'CAMPAIGNS' && <>{!data.items.length && <Empty icon="people" title={t('مفيش حملات لسه')} />}
      <section className="statement-layout" aria-label={t('الحملات')}>{data.items.map(row => { const can = campaignActions(row, canWrite, anotherActive(row)), state = campaignStates[row.status]; return <article className="case-card" key={row.id}>
        <header><div><h3>{t('من {from} لحد {to}', { from: date(row.startsAt, 'dateTime'), to: date(row.endsAt, 'dateTime') })}</h3><p>{t(describeCampaign(row))}{row.rewardMinGoodsPiasters ? ` ${t('• يتستخدم على طلب {amount} أو أكتر', { amount: money(row.rewardMinGoodsPiasters) })}` : ''}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>
        <p>{t(statsLine(row))}</p><p>{t(rewardsLine(row))}</p>
        {can.blocked && <p className="small-note">{t(can.blocked)}</p>}
        <div className="button-row">{(Object.keys(actionLabels) as Action[]).filter(a => can[a]).map(a => <button key={a} className={a === 'activate' ? 'primary' : undefined} disabled={locked} onClick={() => { setReason(''); setConfirm({ action: a, row }); }}>{row.status === 'PAUSED' && a === 'activate' ? t('تشغيل تاني') : t(actionLabels[a])}</button>)}</div>
        {confirm?.row.id === row.id && <form className="edit-form" role="alertdialog" aria-labelledby={`confirm-${row.id}`} onSubmit={event => { event.preventDefault(); act(); }}>
          <p id={`confirm-${row.id}`}><strong>{t('{action}؟', { action: actionLabels[confirm.action] })}</strong> {t(campaignConsequence(confirm.action, row, data.rewardsEnabled))}</p>
          {confirm.action !== 'activate' && <label>{t('السبب')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>}
          <div className="button-row"><button className="primary" disabled={locked}>{t('أيوه، {action}', { action: actionLabels[confirm.action] })}</button><button type="button" disabled={locked} onClick={() => setConfirm(null)}>{t('رجوع')}</button></div></form>}
      </article>; })}</section></>}
    {data && view === 'ALERTS' && <>
      <p className="small-note">{t('الدعوة اللي عليها تنبيه مش بتاخد رصيد أبدًا. التنبيه بيظهر هنا بعد ما أول طلب يتسلّم في المنطقة دي. «عنوان قريب» يعني أقل من {meters} متر.', { meters: data.addressRadiusMeters })}</p>
      {!alerts.length && <Empty icon="check" title={t('مفيش تنبيهات')} />}
      <section className="statement-layout" aria-label={t('تنبيهات التلاعب')}>{alerts.map(a => <article className="case-card" key={a.id}>
        <header><div><h3>{t(alertKinds[a.kind])}</h3><p>{date(a.createdAt, 'dateTime')}{a.detail ? ` • ${a.detail}` : ''}</p></div><Badge tone="warning">{t(outcomes[a.outcome])}</Badge></header>
        <p>{t('صاحب الدعوة')} <code dir="ltr">{a.referrerId}</code> • {t('الصاحب الجديد')} <code dir="ltr">{a.refereeId}</code></p>
      </article>)}</section></>}</>;
}

function WithActor({ session, expired }: { session: WebSession; expired: () => void }) {
  const { actor } = useSharedSession();
  return <RegionScope session={session} expired={expired}>{region => <Referrals session={session} expired={expired} region={region} actorRole={actor?.role ?? 'FINANCE'} />}</RegionScope>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('ادعي صحابك')} roles={['ADMIN', 'SUPER_ADMIN', 'FINANCE']}>{(session, expired) => <WithActor session={session} expired={expired} />}</SessionGate>; }
