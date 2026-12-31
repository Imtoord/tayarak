'use client';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { AskForm, useAsk } from '../inline-ask';
import { showOpened } from '../into-view';
import { accepted } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionBoundaryEditor from '../region-boundary-editor';
import { closedText, parseRollout, type Rollout, type RolloutRegion, type ServiceRow, serviceLabels, stateLabel, switchAction } from '../rollout.mjs';
import { RegionSwitch } from '../region-scope';
import { About, Badge, Empty, Icon, PageHead, Skeleton, Switch, TopBar } from '../ui';
import { keepWorkRegion, workRegion } from '../work-region.mjs';
import { useRecovery } from '../use-recovery';
import { ApiError, type WebSession } from '../web-session.mjs';
import LivePause from './live-pause';

type Region = { id: string; name: string; slug: string; isActive: boolean };
const icons: Record<string, string> = { SHOP_ORDERS: 'store', ANYTHING_ORDERS: 'box', PARCELS: 'box', RIDES: 'rider', CHAT: 'chat', SHOP_PICKUP: 'store', PHARMACY_CHAT: 'chat', SHOP_CHAT: 'chat', CLINICS: 'queue', PHARMACY_INVOICES: 'ledger' };

/**
 * «المناطق والخدمات» (design v5, picture 22): the regions as tabs; for the chosen one its boundary on one side and the
 * services of the rollout page on the other. /regions and /rollout both open it. The switch is the staff's own lock
 * (it never opens what the server settings keep closed); the chip beside it says whether the service really runs.
 */
export default function RegionsAndServices({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, owner = session.actor?.role === 'SUPER_ADMIN';
  const services = useRecovery(session, expired), asking = useAsk();
  const [rows, setRows] = useState<Region[] | null>(null), [rollout, setRollout] = useState<Rollout | null>(null), [picked, setPicked] = useState(() => workRegion(session).region), [open, setOpen] = useState(false), added = useRef('');
  const loadServices = useCallback(async () => { setRollout(parseRollout(await session.request('admin/rollout'))); }, [session]);
  const load = useCallback(async () => {
    const list = await session.request<Region[]>('regions'); keepWorkRegion(session, { regions: list }); setRows(list); setOpen(false);
    // A region just added opens at once, so its boundary and services are the next thing on screen.
    const fresh = added.current && list.find(row => row.name === added.current); added.current = '';
    if (fresh) { keepWorkRegion(session, { region: fresh.id }); setPicked(fresh.id); }
    await loadServices();
  }, [session, loadServices]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const region = rows?.find(row => row.id === picked) ?? rows?.[0], plan = region && rollout?.regions.find(row => row.id === region.id);
  const flip = (place: RolloutRegion, row: ServiceRow) => { const action = switchAction(row); asking.open({ id: `${place.id}:${row.service}`, field: 'note', danger: !action.enabled, label: `${t(serviceLabels[row.service].label)} — ${place.name}: ${t(action.prompt)}`, submit: t(action.label),
    send: reason => services.send(`admin/regions/${encodeURIComponent(place.id)}/services/${row.service}`, { enabled: action.enabled, reason, expectedVersion: row.switch.version }, action.enabled ? t('القفل اتشال.') : t('الخدمة اتقفلت في المنطقة.'), loadServices, 'PUT') }); };
  return <>{owner && <TopBar><button className="primary" aria-expanded={open} disabled={locked} onClick={() => setOpen(!open)}><Icon name="plus" /><span>{t('منطقة جديدة')}</span></button></TopBar>}
    <PageHead title={t('مناطق الخدمة')}>{t('كل منطقة ليها محلاتها ومندوبينها وأسعارها.')}</PageHead>
    <RecoveryStatus {...desk} />{owner && open && <section ref={showOpened} className="panel"><h3>{t('منطقة جديدة')}</h3><EditForm submit={t('إضافة المنطقة')} busy={locked} onCancel={() => setOpen(false)} onSave={(values, reason) => { const slug = String(values.slug).trim().toLowerCase(); if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new ApiError(400, t('الاسم المختصر حروف إنجليزي صغيرة وأرقام، وبينهم شرطة.')); added.current = String(values.name).trim(); desk.send('regions', { name: added.current, slug, reason }, t('المنطقة اتضافت.'), { done: load }); }}><Field name="name" label={t('اسم المنطقة')} decimal={false} /><Field name="slug" label={t('اسم مختصر بالإنجليزي')} hint={t('زي minya-center')} decimal={false} /></EditForm></section>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title={t('لسه مفيش مناطق')}>{t('ابدأ بإضافة أول منطقة.')}</Empty>}
    {rows && rows.length > 1 && region && <RegionSwitch regions={rows} value={region.id} onChange={id => { keepWorkRegion(session, { region: id }); setPicked(id); asking.close(); }} />}
    {region && <div className="region-layout">
      <article className="case-card region-card" key={region.id}><header><div><h3>{region.name}</h3><p><bdi dir="ltr">{region.slug}</bdi></p></div><Badge tone={region.isActive ? 'success' : 'neutral'}>{region.isActive ? t('شغالة') : t('مقفولة')}</Badge></header>
        {plan && <LivePause session={session} expired={expired} region={plan} reload={loadServices} />}
        <RegionBoundaryEditor session={session} expired={expired} regionId={region.id} /></article>
      <section className="case-card" aria-labelledby="region-services"><header><div><h3 id="region-services">{t('الخدمات في {name}', { name: region.name })}</h3></div></header>
        <RecoveryStatus {...services} />
        {!plan && !desk.busy && <p className="small-note">{t('مفيش بيانات تشغيل للمنطقة دي.')}</p>}
        {plan && <ul className="service-list">{plan.services.map(row => { const info = serviceLabels[row.service], state = stateLabel(row), action = switchAction(row);
          return <li key={row.service} data-held={(row.switch.enabled && !row.open) || undefined}><span className="figure-icon" aria-hidden="true"><Icon name={icons[row.service] ?? 'gear'} /></span>
            <div className="service-text"><strong>{t(info.label)}</strong>
              {row.closedBy && <small>{t(closedText(row))}{row.closedBy === 'NOT_IN_SERVER_SETTINGS' && <> (<bdi dir="ltr">{info.setting}</bdi>)</>}</small>}
              {!row.switch.enabled && row.switch.reason !== null && <small>{t('مقفولة من هنا: {reason}', { reason: '\u2068' + row.switch.reason + '\u2069' })}{row.switch.updatedBy ? ` — ${row.switch.updatedBy}` : ''}{row.switch.updatedAt ? t('، ') + date(row.switch.updatedAt) : ''}</small>}</div>
            {(!rollout?.canSwitch || row.open !== row.switch.enabled) && <Badge tone={state.tone}>{t(state.text)}</Badge>}
            {rollout?.canSwitch && <Switch on={row.switch.enabled} disabled={services.busy || services.uncertain} label={`${t(info.label)}: ${t(action.label)}`} onChange={() => flip(plan, row)} />}
            <AskForm asking={asking} id={`${plan.id}:${row.service}`} busy={services.busy || services.uncertain} /></li>; })}</ul>}
        {rollout && !rollout.canSwitch && <p className="hint">{t('إنت شايف مناطقك بس. القفل والفتح للمدير العام.')}</p>}
        {rollout && <About><p>{t('بعد إضافة منطقة، حدد أسعارها وحدودها، واعمل حساب لمديرها.')}</p><p>{t('كل خدمة بتتفتح الأول من إعدادات السيرفر بقرار المالك، ومحدش يقدر يفتحها من هنا. جوه ده، المدير العام يقدر يقفل خدمة في منطقة (ويرجّعها) من غير ما السيرفر يتعاد تشغيله. الطلبات المفتوحة بتكمل عادي.')}</p>
          <p>{t('«استلام من المحل» و«محادثة الصيدليات» و«محادثة المحلات قبل الطلب» مقفولين من الأول، والمدير العام بيفتحهم من هنا لكل منطقة لوحدها.')}</p>
          <p>{t('التغيير بيوصل لكل نسخ السيرفر في خلال {seconds} ثواني، وبيتسجل في سجل المراجعة بالسبب.', { seconds: rollout.cacheSeconds })}</p></About>}</section></div>}</>;
}
