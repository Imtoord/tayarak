'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, parseVendors } from '../management.mjs';
import { consequence, describeRule, fundingLabels, merchantAnswers, parsePromotions, type Promotion, promotionActions, promotionForm, promotionFrom, promotionKinds, promotionStates, type Totals, usageLine } from '../promotions.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import { Select } from '../select';

type Branch = { id: string; label: string; vendor: string };
type Action = 'activate' | 'pause' | 'end';
const actionLabels: Record<Action, string> = { activate: msg('تشغيل العرض'), pause: msg('إيقاف مؤقت'), end: msg('إنهاء العرض') };

/** The terms of a promotion; one form for a new draft and for editing a draft. */
function Terms({ branches, start }: { branches: Branch[]; start?: Record<string, string> }) {
  const t = useT();
  const [kind, setKind] = useState(start?.kind ?? 'FIXED_GOODS'), [mode, setMode] = useState(start?.amountMode ?? 'AMOUNT'), [funding, setFunding] = useState(start?.funding ?? 'PLATFORM');
  const percent = kind === 'PERCENT_GOODS' || (kind === 'DELIVERY_FEE' && mode === 'PERCENT');
  return <>
    <Field name="code" label={t('الكود')} value={start?.code} decimal={false} hint={t('حروف إنجليزي وأرقام وشرطة. العميل يكتبه كابيتال أو سمول عادي.')} />
    <label>{t('نوع الخصم')}<Select name="kind" value={kind} onChange={event => setKind(event.target.value)}>{Object.entries(promotionKinds).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</Select></label>
    {kind === 'DELIVERY_FEE' && <label>{t('الخصم على التوصيل')}<Select name="amountMode" value={mode} onChange={event => setMode(event.target.value)}><option value="AMOUNT">{t('مبلغ ثابت')}</option><option value="PERCENT">{t('نسبة')}</option></Select></label>}
    {percent ? <><Field name="percent" label={t('النسبة %')} value={start?.percent} /><Field name="cap" label={kind === 'PERCENT_GOODS' ? t('أقصى خصم بالجنيه') : t('أقصى خصم بالجنيه (اختياري)')} value={start?.cap} required={kind === 'PERCENT_GOODS'} /></>
      : <Field name="amount" label={t('قيمة الخصم بالجنيه')} value={start?.amount} />}
    <Field name="minGoods" label={t('أقل قيمة منتجات بالجنيه')} value={start?.minGoods ?? '0'} />
    <label>{t('مين يتحمل الخصم')}<Select name="funding" value={funding} onChange={event => setFunding(event.target.value)}>{Object.entries(fundingLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</Select></label>
    <label>{funding === 'MERCHANT' ? t('الفرع') : t('الفرع (اختياري)')}<Select name="branchId" defaultValue={start?.branchId ?? ''} required={funding === 'MERCHANT'}><option value="">{funding === 'MERCHANT' ? t('اختار الفرع') : t('كل المحلات في المنطقة')}</option>{branches.map(b => <option key={b.id} value={b.id}>{b.vendor} • {b.label}</option>)}</Select></label>
    <label>{t('يبدأ (بتوقيت القاهرة)')}<input type="datetime-local" name="startsAt" defaultValue={start?.startsAt} required /></label>
    <label>{t('ينتهي (بتوقيت القاهرة)')}<input type="datetime-local" name="endsAt" defaultValue={start?.endsAt} required /></label>
    <Field name="perCustomer" label={t('مرات العميل الواحد')} value={start?.perCustomer ?? '1'} />
    <Field name="total" label={t('إجمالي المرات')} value={start?.total} />
    <Field name="budget" label={t('ميزانية الخصم بالجنيه (اختياري)')} value={start?.budget} required={false} />
  </>;
}

function Promotions({ session, expired, region, actorRole }: { session: WebSession; expired: () => void; region: string; actorRole: string }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, canWrite = actorRole !== 'FINANCE';
  const [data, setData] = useState<{ items: Promotion[]; totals: Totals; realOrdersEnabled: boolean } | null>(null), [branches, setBranches] = useState<Branch[]>([]);
  const [view, setView] = useState<'LIVE' | 'DRAFT' | 'ENDED'>('LIVE'), [open, setOpen] = useState(''), [confirm, setConfirm] = useState<{ action: Action; row: Promotion } | null>(null), [reason, setReason] = useState('');
  const load = useCallback(async () => {
    setOpen(''); setConfirm(null); setData(parsePromotions(await session.request(`admin/promotions?regionId=${encodeURIComponent(region)}`)));
    if (canWrite) setBranches(parseVendors(await session.request(`vendors?regionId=${encodeURIComponent(region)}`)).flatMap(v => v.branches.filter(b => b.regionId === region).map(b => ({ id: b.id, label: b.label, vendor: v.name }))));
  }, [session, region, canWrite]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const shown = data?.items.filter(p => view === 'LIVE' ? ['ACTIVE', 'PAUSED'].includes(p.status) : p.status === view) ?? [];
  const act = () => { if (!confirm) return; const { action, row } = confirm; desk.send(`admin/promotions/${encodeURIComponent(row.id)}/${action}`, { expectedVersion: row.version, ...(action === 'activate' ? {} : { reason: reason.trim() }) }, action === 'activate' ? t('العرض اشتغل.') : action === 'pause' ? t('العرض وقف مؤقتًا.') : t('العرض خلص.'), load); setReason(''); };
  return <><PageHead title={t('العروض والكوبونات')} actions={<>{canWrite && <button className="primary" disabled={locked} onClick={() => setOpen('new')}>{t('عرض جديد')}</button>}<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button></>}>
      {t('كل عرض بيبدأ مسودة، وزميل تاني لازم يشغّله. خصم المنتجات وخصم التوصيل بيتحسبوا لوحدهم، ومش بيغيّروا فلوس المحل أو رسوم المندوب أو العمولة.')}</PageHead>
    {data && !data.realOrdersEnabled && <p className="portal-error" role="note">{t('الطلبات الحقيقية مش بتقبل أكواد لحد ما صاحب المشروع والمحاسب يقرروا مين يتحمل الخصم وإزاي يتسجل (قرار D12). العروض شغالة على الطلبات التجريبية بس.')}</p>}
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {open === 'new' && <article className="case-card"><header><h3>{t('عرض جديد (مسودة)')}</h3></header>
      <EditForm submit={t('حفظ المسودة')} busy={locked} onCancel={() => setOpen('')} onSave={(values, why) => desk.send('admin/promotions', { regionId: region, ...promotionFrom(values, why) }, t('المسودة اتحفظت. زميل تاني يقدر يشغّلها.'), load)}><Terms branches={branches} /></EditForm></article>}
    {data && <><dl className="finance-balances" aria-label={t('الخصم اللي اتدى')}>{(Object.keys(fundingLabels) as (keyof Totals)[]).map(f => <div key={f}><dt>{t(fundingLabels[f])}</dt><dd>{t('{count} طلب • منتجات {goods} • توصيل {delivery}', { count: data.totals[f].redemptions, goods: money(data.totals[f].goodsDiscountPiasters), delivery: money(data.totals[f].deliveryDiscountPiasters) })}</dd></div>)}</dl>
      <div className="filter-row"><Segments label={t('العروض')} value={view} disabled={locked} onChange={setView} options={[{ value: 'LIVE', label: t('شغالة أو متوقفة') }, { value: 'DRAFT', label: t('مسودات') }, { value: 'ENDED', label: t('خلصت') }]} /></div>
      {!shown.length && <Empty title={t('مفيش عروض هنا')} />}
      <section className="statement-layout" aria-label={t('العروض')}>{shown.map(row => { const can = promotionActions(row, canWrite), state = promotionStates[row.status]; return <article className="case-card" key={row.id}>
        <header><div><h3 dir="ltr">{row.code}</h3><p>{t(promotionKinds[row.kind])} • {t(describeRule(row))}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>
        <p><strong>{t(fundingLabels[row.funding])}</strong>{row.branchLabel && ` • ${row.vendorName} • ${row.branchLabel}`}{row.funding === 'MERCHANT' && <> • <Badge tone={row.merchantAnswer ? merchantAnswers[row.merchantAnswer].tone : 'warning'}>{row.merchantAnswer ? t(merchantAnswers[row.merchantAnswer].label) : t('مستني رد المحل')}</Badge></>}</p>
        <p>{t('من {from} لحد {to} • {perCustomer} مرة للعميل • {used} من {total}', { from: date(row.startsAt, 'dateTime'), to: date(row.endsAt, 'dateTime'), perCustomer: row.perCustomerLimit, used: row.redeemedCount, total: row.totalLimit })}</p>
        <p>{t(usageLine(row))}{row.usage.released ? ` ${t('• {released} اتلغى ورجع', { released: row.usage.released })}` : ''}</p>
        {can.blocked && <p className="small-note">{t(can.blocked)}</p>}
        {open === row.id ? <EditForm submit={t('حفظ التعديل')} busy={locked} onCancel={() => setOpen('')} onSave={(values, why) => desk.send(`admin/promotions/${encodeURIComponent(row.id)}`, { ...promotionFrom(values, why), expectedVersion: row.version }, row.funding === 'MERCHANT' ? t('التعديل اتحفظ. المحل لازم يوافق تاني.') : t('التعديل اتحفظ.'), load, 'PATCH')}><Terms branches={branches} start={promotionForm(row)} /></EditForm>
          : <div className="button-row">{can.edit && <button disabled={locked} onClick={() => setOpen(row.id)}>{t('تعديل')}</button>}{(Object.keys(actionLabels) as Action[]).filter(a => can[a]).map(a => <button key={a} className={a === 'activate' ? 'primary' : undefined} disabled={locked} onClick={() => { setReason(''); setConfirm({ action: a, row }); }}>{row.status === 'PAUSED' && a === 'activate' ? t('تشغيل تاني') : t(actionLabels[a])}</button>)}</div>}
        {confirm?.row.id === row.id && <form className="edit-form" role="alertdialog" aria-labelledby={`confirm-${row.id}`} onSubmit={event => { event.preventDefault(); act(); }}>
          <p id={`confirm-${row.id}`}><strong>{t('{action}؟', { action: actionLabels[confirm.action] })}</strong> {t(consequence(confirm.action, row))}</p>
          {confirm.action !== 'activate' && <label>{t('السبب')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>}
          <div className="button-row"><button className="primary" disabled={locked}>{t('أيوه، {action}', { action: actionLabels[confirm.action] })}</button><button type="button" disabled={locked} onClick={() => setConfirm(null)}>{t('رجوع')}</button></div></form>}
      </article>; })}</section></>}</>;
}

function WithActor({ session, expired }: { session: WebSession; expired: () => void }) {
  const { actor } = useSharedSession();
  return <RegionScope session={session} expired={expired}>{region => <Promotions session={session} expired={expired} region={region} actorRole={actor?.role ?? 'FINANCE'} />}</RegionScope>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('العروض والكوبونات')} roles={['ADMIN', 'SUPER_ADMIN', 'FINANCE']}>{(session, expired) => <WithActor session={session} expired={expired} />}</SessionGate>; }
