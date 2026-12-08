'use client';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted } from '../management.mjs';
import { alertKinds, type Alert, type Campaign, campaignActions, campaignConsequence, campaignFrom, campaignStates, type Campaigns, describeCampaign, outcomes, parseAlerts, parseCampaigns, rewardsLine, statsLine } from '../referrals.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';

const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' });
type Action = 'activate' | 'pause' | 'end';
const actionLabels: Record<Action, string> = { activate: 'تشغيل الحملة', pause: 'إيقاف مؤقت', end: 'إنهاء الحملة' };

function Terms() {
  return <>
    <Field name="referrerReward" label="رصيد صاحب الدعوة بالجنيه" />
    <Field name="refereeReward" label="رصيد الصاحب الجديد بالجنيه" />
    <Field name="minOrder" label="أقل قيمة منتجات لأول طلب بالجنيه" value="0" hint="أول طلب للصاحب الجديد لازم يتسلّم بالقيمة دي أو أكتر." />
    <Field name="rewardMin" label="أقل طلب يتستخدم فيه الرصيد بالجنيه" value="0" />
    <Field name="validDays" label="صلاحية الرصيد بالأيام" />
    <label>تبدأ (بتوقيت القاهرة)<input type="datetime-local" name="startsAt" required /></label>
    <label>تنتهي (بتوقيت القاهرة)<input type="datetime-local" name="endsAt" required /></label>
  </>;
}

function Referrals({ session, expired, region, actorRole }: { session: WebSession; expired: () => void; region: string; actorRole: string }) {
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
  const act = () => { if (!confirm) return; const { action, row } = confirm; desk.send(`admin/referral-campaigns/${encodeURIComponent(row.id)}/${action}`, { expectedVersion: row.version, ...(action === 'activate' ? {} : { reason: reason.trim() }) }, action === 'activate' ? 'الحملة اشتغلت.' : action === 'pause' ? 'الحملة وقفت مؤقتًا.' : 'الحملة خلصت.', load); setReason(''); };
  return <><PageHead title="ادعي صحابك" actions={<>{canWrite && view === 'CAMPAIGNS' && <button className="primary" disabled={locked} onClick={() => setOpen(true)}>حملة جديدة</button>}<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" />تحديث</button></>}>
      كل عميل عنده كود دعوة. لما أول طلب للصاحب الجديد يتسلّم، الحملة الشغالة في المنطقة بتحدد الرصيد لكل واحد فيهم. الرصيد خصم شخصي لمرة واحدة، مش فلوس.</PageHead>
    {data && !data.rewardsEnabled && <p className="portal-error" role="note">الرصيد مقفول لحد ما صاحب المشروع والمحاسب يقرروا قيمته وشروطه (قرار D13). الأكواد شغالة، وبنسجّل بس مين كان هيستحق.</p>}
    {data && data.rewardsEnabled && !data.realOrdersEnabled && <p className="small-note" role="note">الرصيد بيتستخدم على الطلبات التجريبية بس لحد قرار حسابات الخصومات (D12).</p>}
    {data && !data.attachOpen && <p className="small-note" role="note">العملاء الجداد مش هيقدروا يكتبوا كود دعوة لحد ما الإعدادات REFERRAL_ATTACH_DAYS و REFERRAL_BURST_PER_DAY تتحدد.</p>}
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <div className="filter-row"><Segments label="العرض" value={view} disabled={locked} onChange={setView} options={[{ value: 'CAMPAIGNS', label: 'الحملات' }, { value: 'ALERTS', label: `تنبيهات التلاعب (${alerts.length})` }]} /></div>}
    {open && view === 'CAMPAIGNS' && <article className="case-card"><header><h3>حملة جديدة (مسودة)</h3></header>
      <p className="small-note">شروط الحملة مش بتتعدّل بعد الحفظ. لو محتاج تغيّر حاجة، اعمل حملة جديدة.</p>
      <EditForm submit="حفظ المسودة" busy={locked} onCancel={() => setOpen(false)} onSave={(values, why) => desk.send('admin/referral-campaigns', { regionId: region, ...campaignFrom(values, why) }, 'المسودة اتحفظت. زميل تاني يقدر يشغّلها.', load)}><Terms /></EditForm></article>}
    {data && view === 'CAMPAIGNS' && <>{!data.items.length && <Empty title="مفيش حملات لسه" />}
      <section className="statement-layout" aria-label="الحملات">{data.items.map(row => { const can = campaignActions(row, canWrite, anotherActive(row)), state = campaignStates[row.status]; return <article className="case-card" key={row.id}>
        <header><div><h3>من {cairo.format(new Date(row.startsAt))} لحد {cairo.format(new Date(row.endsAt))}</h3><p>{describeCampaign(row)}{row.rewardMinGoodsPiasters ? ` • يتستخدم على طلب ${egp(row.rewardMinGoodsPiasters)} أو أكتر` : ''}</p></div><Badge tone={state.tone}>{state.label}</Badge></header>
        <p>{statsLine(row)}</p><p>{rewardsLine(row)}</p>
        {can.blocked && <p className="small-note">{can.blocked}</p>}
        <div className="button-row">{(Object.keys(actionLabels) as Action[]).filter(a => can[a]).map(a => <button key={a} className={a === 'activate' ? 'primary' : undefined} disabled={locked} onClick={() => { setReason(''); setConfirm({ action: a, row }); }}>{row.status === 'PAUSED' && a === 'activate' ? 'تشغيل تاني' : actionLabels[a]}</button>)}</div>
        {confirm?.row.id === row.id && <form className="edit-form" role="alertdialog" aria-labelledby={`confirm-${row.id}`} onSubmit={event => { event.preventDefault(); act(); }}>
          <p id={`confirm-${row.id}`}><strong>{actionLabels[confirm.action]}؟</strong> {campaignConsequence(confirm.action, row, data.rewardsEnabled)}</p>
          {confirm.action !== 'activate' && <label>السبب<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>}
          <div className="button-row"><button className="primary" disabled={locked}>أيوه، {actionLabels[confirm.action]}</button><button type="button" disabled={locked} onClick={() => setConfirm(null)}>رجوع</button></div></form>}
      </article>; })}</section></>}
    {data && view === 'ALERTS' && <>
      <p className="small-note">الدعوة اللي عليها تنبيه مش بتاخد رصيد أبدًا. التنبيه بيظهر هنا بعد ما أول طلب يتسلّم في المنطقة دي. «عنوان قريب» يعني أقل من {data.addressRadiusMeters} متر.</p>
      {!alerts.length && <Empty title="مفيش تنبيهات" />}
      <section className="statement-layout" aria-label="تنبيهات التلاعب">{alerts.map(a => <article className="case-card" key={a.id}>
        <header><div><h3>{alertKinds[a.kind]}</h3><p>{cairo.format(new Date(a.createdAt))}{a.detail ? ` • ${a.detail}` : ''}</p></div><Badge tone="warning">{outcomes[a.outcome]}</Badge></header>
        <p>صاحب الدعوة <code dir="ltr">{a.referrerId}</code> • الصاحب الجديد <code dir="ltr">{a.refereeId}</code></p>
      </article>)}</section></>}</>;
}

function WithActor({ session, expired }: { session: WebSession; expired: () => void }) {
  const { actor } = useSharedSession();
  return <RegionScope session={session} expired={expired}>{region => <Referrals session={session} expired={expired} region={region} actorRole={actor?.role ?? 'FINANCE'} />}</RegionScope>;
}
export default function Page() { return <SessionGate title="ادعي صحابك" roles={['ADMIN', 'SUPER_ADMIN', 'FINANCE']}>{(session, expired) => <WithActor session={session} expired={expired} />}</SessionGate>; }
