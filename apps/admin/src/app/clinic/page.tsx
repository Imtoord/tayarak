'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { msg } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { type Action, actionDone, actionLabels, canLower, canRestore, delays, historyLine, isFull, lineUp, localPhone, mainAction, otherVisits, parseQueue, type QueueRow, type QueueView, roundTheClock, rowActions, sourceLabels, stateOf, toTell, visitText } from '../clinic.mjs';
import { AskForm, useAsk } from '../inline-ask';
import { accepted } from '../management.mjs';
import Notifications from '../notifications';
import RecoveryStatus from '../recovery-status';
import SessionGate from '../session-gate';
import Sheet from '../sheet';
import { Badge, Empty, Icon, Refresh, TopBar } from '../ui';
import { useRecovery } from '../use-recovery';
import { ApiError, type WebSession } from '../web-session.mjs';
import AddPatient from './add-patient';
import CloseDay, { WhoIsTold } from './close-day';
import FinishDay from './finish-day';
import LowerPrice from './lower-price';
import { useClinics } from './use-clinics';

const clock = { hour: 'numeric', minute: '2-digit' } as const, longDay = { weekday: 'long', day: 'numeric', month: 'long' } as const;
type Tab = 'line' | 'done' | 'noShow' | 'cancelled';

/** «الدور النهارده» (docs/production/CLINICS.md): who is inside, who is next, and one press for each step of the day. */
export default function Page() {
  return <SessionGate title={msg('الدور النهارده')} roles={['MERCHANT']}>{(session, expired) => <Queue session={session} expired={expired} />}</SessionGate>;
}

function Queue({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk, asking = useAsk();
  const { clinics, clinicId, find, picker } = useClinics(session), [view, setView] = useState<QueueView | null>(null), [stale, setStale] = useState(false);
  const [tab, setTab] = useState<Tab>('line'), [sheet, setSheet] = useState<'add' | 'delay' | 'close' | 'finish' | null>(null), [open, setOpen] = useState('');
  const [pricing, setPricing] = useState<QueueRow | null>(null);
  // The big button changes its patient after each press; a second press by a nervous finger must not finish the next one too.
  const [settling, setSettling] = useState(false), locked = desk.busy || desk.uncertain, reads = useRef({ asked: 0, shown: 0 });
  const load = useCallback(async (id: string) => {
    const turn = ++reads.current.asked, next = parseQueue(await session.request(`clinics/${id}/queue`));
    // A slow answer never covers one that was asked for after it.
    if (turn > reads.current.shown) { reads.current.shown = turn; setView(next); setStale(false); }
    return next;
  }, [session]);
  const first = useCallback(async () => { const id = await find(); if (id) await load(id); }, [find, load]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(first); }, [first]);
  // The doctor and the desk work on the same queue from two places, so it reads itself again, quietly.
  useEffect(() => {
    if (!clinicId) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && !locked) void load(clinicId).catch(problem => { if (problem instanceof ApiError && problem.status === 401) expired(); else setStale(true); }); }, 10_000);
    return () => clearInterval(timer);
  }, [clinicId, load, locked, expired]);
  useEffect(() => { if (!settling) return; const timer = setTimeout(() => setSettling(false), 1500); return () => clearTimeout(timer); }, [settling]);

  if (!clinics || (clinicId && !view)) return <RecoveryStatus {...desk} />;
  if (!view) return <Empty icon="queue" title={msg('مفيش عيادة على حسابك')}>{t('الإدارة بتضيفك على العيادة اللي بتشتغل فيها.')}</Empty>;

  const line = lineUp(view), next = line.waiting[0] ?? null, doctor = view.role === 'DOCTOR', reload = async () => { await load(clinicId); }, path = `clinics/${clinicId}`;
  const close = () => setSheet(null);
  const step = (row: QueueRow, action: Action) => desk.send(`${path}/appointments/${row.id}/${action}`, { expectedVersion: row.version }, t(actionDone[action]), { done: () => setOpen(''), reload });
  const move = (to: QueueRow | null) => desk.send(`${path}/queue/next`, { currentId: line.inside?.id ?? null, nextId: to?.id ?? null }, to ? t('{name} دخل للدكتور.', { name: to.name }) : t('الكشف خلص.'), { done: () => { setOpen(''); setSettling(true); }, reload });
  const chooseClinic = (id: string) => { setView(null); setOpen(''); setTab('line'); read(async () => { await load(id); }); };
  const finish = !next ? t('خلصت') : doctor ? t('خلصت، ابعت اللي بعده') : t('خلصت، دخّل اللي بعده');
  const rows = tab === 'line' ? [...line.waiting, ...line.coming] : line[tab], closedToday = !!view.closed, works = !!view.opensAt;
  // Past the full number the doctor adds, and the desk only somebody urgent; both see that it is one more.
  const full = isFull(view), takes = view.takesPatients && view.isActive && !closedToday && works, urgent = view.clinic.urgentPricePiasters !== null, canAdd = takes && (!full || doctor || urgent), old = view.unfinished, coming = toTell(line.coming);
  const tabs: { value: Tab; label: string; count: number }[] = [{ value: 'line', label: t('الدور'), count: line.waiting.length + line.coming.length }, { value: 'done', label: t('خلصوا'), count: line.done.length }, { value: 'noShow', label: t('ماحضروش'), count: line.noShow.length },
    ...(line.cancelled.length ? [{ value: 'cancelled' as const, label: t('اتلغوا'), count: line.cancelled.length }] : [])];
  const tiles: { label: string; value: React.ReactNode; brief: boolean }[] = [
    ...(doctor ? [{ label: t('إيراد النهارده'), value: money(view.revenuePiasters ?? 0), brief: true }] : []),
    { label: t('مستنيين'), value: view.counts.waiting, brief: true }, { label: t('لسه جايين'), value: view.counts.coming, brief: !doctor }, { label: t('خلصوا'), value: view.counts.done, brief: doctor }, { label: t('ماحضروش'), value: view.counts.noShow, brief: false },
    { label: t('محجوز النهارده'), value: <>{view.counts.booked} <small>{t('من {count}', { count: view.clinic.capacity })}</small></>, brief: !doctor }];
  const changes = (row: QueueRow) => otherVisits(row, view.clinic).map(other => {
    const words = { visit: t(visitText(other)), price: other.pricePiasters ? money(other.pricePiasters) : t('مجانًا') };
    return { label: t(other.label), ask: () => asking.open({ id: row.id, label: t('زيارة {name} تبقى {visit} بـ{price}؟', { name: row.name, ...words }), submit: t('أيوه، غيّرها'), send: () => desk.send(`${path}/appointments/${row.id}/visit`, { expectedVersion: row.version, visitType: other.visitType, urgent: other.urgent, expectedPricePiasters: other.pricePiasters }, t('بقت {visit} بـ{price}.', words), { done: () => setOpen(''), reload }) }) }; });
  const inside = line.inside && !line.inside.urgent ? changes(line.inside)[0] : undefined;
  const pays = (row: QueueRow) => <>{row.pricePiasters ? money(row.pricePiasters) : t('مجانًا')}{!!row.fullPricePiasters && <> {t('بدل {price}', { price: money(row.fullPricePiasters) })}</>}</>;
  const more = (row: QueueRow) => <>{rowActions[row.status].map(action => <button key={action} type="button" className={action === 'cancel' ? 'danger' : undefined} disabled={locked} onClick={() => action === 'cancel'
    ? asking.open({ id: row.id, danger: true, label: t('هتلغي حجز {name}؟', { name: row.name }), submit: t('أيوه، الغي الحجز'), send: () => step(row, action) }) : step(row, action)}>{t(actionLabels[action as Exclude<Action, 'wait'>])}</button>)}
    {changes(row).map(one => <button key={one.label} type="button" disabled={locked} onClick={one.ask}>{one.label}</button>)}
    {canLower(row) && <button type="button" disabled={locked} onClick={() => setPricing(row)}>{t('نزّل السعر')}</button>}
    {row.status === 'ARRIVED' && row !== next && <button type="button" disabled={locked} onClick={() => asking.open({ id: row.id, submit: t('أيوه، دخّله'), label: line.inside ? t('هتخلّص كشف {inside} وتدخّل {name} قبل دوره؟', { inside: line.inside.name, name: row.name }) : t('هتدخّل {name} قبل دوره؟', { name: row.name }), send: () => move(row) })}>{t('دخّله دلوقتي')}</button>}</>;

  return <>
    <TopBar>{picker(chooseClinic)}
      <button type="button" disabled={locked || closedToday || !works} onClick={() => setSheet('delay')}><Icon name="clock" /><span className="label">{t('الدكتور متأخر')}</span></button>
      <button type="button" disabled={locked || closedToday || !works} onClick={() => setSheet('close')}><Icon name="ban" /><span className="label">{t('اقفل النهارده')}</span></button></TopBar>
    <Refresh busy={locked} onClick={() => read(reload)} />
    <p className="queue-day">{date(`${view.day}T12:00:00Z`, longDay)}{works && <> • {roundTheClock(view) ? t('طول اليوم') : t('من {from} لحد {to}', { from: date(view.opensAt!, clock), to: date(view.closesAt!, clock) })}</>}</p>
    {!sheet && !pricing && <RecoveryStatus {...desk} />}
    {stale && <p className="quiet-note" role="status">{t('الدور مابيتحدّثش دلوقتي. راجع الإنترنت.')}</p>}
    {old && <div className="queue-notice" data-tone="warning"><p><strong>{t('دور {day} لسه ماتقفلش', { day: date(`${old.day}T12:00:00Z`, longDay) })}</strong> • {t('ماتسجلش مين كشف: {count}', { count: old.items.length })}</p><button type="button" disabled={locked} onClick={() => setSheet('finish')}>{t('سجّل مين كشف')}</button></div>}
    {closedToday && <div className="queue-notice" data-tone="danger"><p><strong>{t('العيادة مقفولة النهارده')}</strong>{view.closed!.reason && <> • {view.closed!.reason}</>}</p><button type="button" disabled={locked} onClick={() => desk.send(`${path}/days/${view.day}/closure`, {}, t('العيادة اتفتحت. اللي اتلغوا رجّعهم من «اتلغوا».'), reload, 'DELETE')}>{t('افتح تاني')}</button></div>}
    {view.delay && <div className="queue-notice" data-tone="warning"><p>{t('الدكتور متأخر لحد {time}', { time: date(view.delay.until, clock) })}</p><button type="button" disabled={locked} onClick={() => desk.send(`${path}/delay`, { minutes: 0 }, t('التأخير اتشال.'), reload)}>{t('شيل التأخير')}</button></div>}
    {!works && !closedToday && <p className="quiet-note">{t('النهارده مش يوم شغل. الدكتور يقدر يغيّر المواعيد من «الأسعار والمواعيد».')}</p>}
    <Notifications session={session} expired={expired} clinic brief />
    {!view.isActive && <p className="quiet-note">{t('طيارك لسه ماشغّلتش العيادة، فمينفعش تضيف مرضى جداد.')}</p>}
    {view.isActive && !view.takesPatients && <p className="quiet-note">{t('خدمة العيادات مقفولة في المنطقة دي، فمينفعش تضيف مرضى جداد.')}</p>}

    {(line.inside || next) && <section className="now-card" aria-label={t('اللي عند الدكتور')}>
      <span className="turn" data-now={line.inside ? '' : undefined}>{(line.inside ?? next)!.turnNumber}</span>
      <div className="now-who"><span>{line.inside ? t('جوه عند الدكتور من {time}', { time: date(line.inside.startedAt!, clock) }) : t('مفيش حد عند الدكتور. الدور على')}</span><strong>{(line.inside ?? next)!.name}</strong><span>{t(visitText((line.inside ?? next)!))} • {pays((line.inside ?? next)!)}</span></div>
      {line.inside && <div className="now-next"><span>{t('اللي بعده')}</span><strong>{next ? `${next.turnNumber} • ${next.name}` : t('محدش مستني')}</strong></div>}
      <button type="button" className="primary" disabled={locked || settling} onClick={() => move(next)}><Icon name="next" />{line.inside ? finish : t('دخّله للدكتور')}</button>
      {line.inside && <button type="button" className="link-button" disabled={locked || settling} onClick={() => step(line.inside!, 'wait')}>{t('دخل بالغلط؟ رجّعه يستنى')}</button>}
      {line.inside && inside && <><button type="button" className="link-button" disabled={locked || settling} onClick={inside.ask}>{line.inside.visitType === 'EXAM' ? t('دي إعادة مش كشف؟') : t('ده كشف مش إعادة؟')}</button><AskForm asking={asking} id={line.inside.id} busy={locked} /></>}
      {line.inside && canLower(line.inside) && <button type="button" className="link-button" disabled={locked || settling} onClick={() => setPricing(line.inside)}>{t('نزّل السعر')}</button>}
    </section>}

    <div className="queue-tiles">{tiles.map(tile => <article key={tile.label} data-brief={tile.brief || undefined}><span>{tile.label}</span><strong>{tile.value}</strong></article>)}</div>

    <div className="queue-bar"><div className="queue-tabs" role="group" aria-label={t('عرض الدور')}>{tabs.map(one => <button type="button" className="chip" key={one.value} aria-pressed={tab === one.value} onClick={() => { setTab(one.value); setOpen(''); }}>{one.label} {one.count}</button>)}</div>
      <button type="button" className="primary" disabled={locked || !canAdd} onClick={() => setSheet('add')}><Icon name="userPlus" />{t('ضيف مريض')}</button></div>
    {takes && full && <p className="quiet-note">{doctor ? t('العدد كمل النهارده. اللي هتضيفه هيبقى زيادة عن العدد.') : urgent ? t('العدد كمل النهارده. تقدر تضيف كشف مستعجل بس، والدكتور يضيف أي حد زيادة.') : t('العدد كمل النهارده. الدكتور بس يقدر يضيف حد زيادة.')}</p>}
    {rows.length === 0 ? <Empty icon="queue" title={tab === 'line' ? msg('مفيش حد في الدور') : msg('مفيش حد هنا')}>{tab === 'line' && canAdd ? t('ضيف أول مريض من «ضيف مريض».') : undefined}</Empty>
    : <div className="table-card"><table className="data-table queue-table"><thead><tr><th scope="col">{t('الدور')}</th><th scope="col">{t('المريض')}</th><th scope="col">{t('الزيارة')}</th><th scope="col">{t('يدفع')}</th><th scope="col">{t('جاي منين')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('خطوات')}</span></th></tr></thead>
      <tbody>{rows.map(row => { const state = stateOf(row), main = row.status === 'CANCELLED' && !canRestore(row) ? undefined : mainAction[row.status], history = historyLine(row), extra = rowActions[row.status].length > 0 || canLower(row);
        return <Fragment key={row.id}><tr><td className="turn-cell"><span className="turn" data-here={row.status === 'ARRIVED' ? '' : undefined}>{row.turnNumber}</span></td>
          <td className="who-cell"><strong>{row.name}</strong>{history && <small>{t(history)}</small>}<small className="queue-brief">{t(visitText(row))} • {pays(row)}</small></td>
          <td className="wide-cell">{row.urgent || row.visitType === 'FOLLOW_UP' ? <Badge tone={row.urgent ? 'danger' : 'warning'}>{visitText(row)}</Badge> : t(visitText(row))}</td><td className="wide-cell"><strong>{pays(row)}</strong></td>
          <td className="wide-cell"><Badge tone={row.source === 'APP' ? 'info' : 'neutral'}>{sourceLabels[row.source]}</Badge></td><td className="state-cell"><Badge tone={state.tone}>{state.text}</Badge></td>
          <td className="cell-actions">{main && !(closedToday && main !== 'confirm') && <button type="button" className="arrived" disabled={locked} onClick={() => step(row, main)}>{t(actionLabels[main as Exclude<Action, 'wait'>])}</button>}
            {row.phone && <a className="button icon-button call" href={`tel:${localPhone(row.phone)}`} aria-label={t('كلّم {name}', { name: row.name })}><Icon name="phone" /></a>}
            {extra && <button type="button" className="icon-button" aria-expanded={open === row.id} aria-label={t('خطوات تانية لـ{name}', { name: row.name })} onClick={() => { setOpen(open === row.id ? '' : row.id); asking.close(); }}><Icon name="dots" /></button>}</td></tr>
          {open === row.id && <tr className="row-detail"><td colSpan={7}><p className="queue-phone">{row.phone ? <>{t('الموبايل')} <bdi dir="ltr">{localPhone(row.phone)}</bdi></> : t('من غير موبايل')} • {t(sourceLabels[row.source])}{row.loweredBy && <> • {t('السعر نزّله {name}', { name: row.loweredBy })}</>}</p><div className="button-row">{more(row)}</div><AskForm asking={asking} id={row.id} busy={locked} /></td></tr>}</Fragment>; })}</tbody></table></div>}

    {sheet === 'add' && <AddPatient session={session} clinicId={clinicId} mode={view.clinic.queueMode} today={view.today} day={view.day} full={full} doctor={doctor} desk={desk} reload={reload} onClose={close} onExpired={expired} />}
    {sheet === 'finish' && old && <FinishDay desk={desk} old={old} onClose={close} send={(came, absent) => desk.send(`${path}/days/${old.day}/finish`, { came, absent }, t('اتسجل مين كشف يوم {day}.', { day: date(`${old.day}T12:00:00Z`, longDay) }), { done: close, reload })} />}
    {pricing && <LowerPrice desk={desk} row={pricing} onClose={() => setPricing(null)} send={piasters => desk.send(`${path}/appointments/${pricing.id}/price`, { expectedVersion: pricing.version, pricePiasters: piasters }, piasters ? t('{name} هيدفع {price}.', { name: pricing.name, price: money(piasters) }) : t('{name} مش هيدفع حاجة.', { name: pricing.name }), { done: () => { setPricing(null); setOpen(''); }, reload: async () => { const next = await load(clinicId); setPricing(old => old && (next.items.find(row => row.id === old.id) ?? null)); } })} />}
    {sheet === 'delay' && <DelaySheet desk={desk} coming={coming} onClose={close} send={minutes => desk.send(`${path}/delay`, { minutes }, t('التأخير اتسجل.'), { done: close, reload })} />}
    {sheet === 'close' && <CloseDay desk={desk} title={t('تقفل العيادة النهارده؟')} submit={t('اقفل النهارده')} coming={coming} here={line.waiting.length + (line.inside ? 1 : 0)} onClose={close} send={reason => desk.send(`${path}/days/${view.day}/closure`, reason ? { reason } : {}, coming.call ? t('العيادة اتقفلت النهارده. كلّم اللي حجزوا بالتليفون من «اتلغوا».') : t('العيادة اتقفلت النهارده.'), { done: () => { close(); if (line.coming.length) setTab('cancelled'); }, reload })} />}
  </>;
}
type Desk = ReturnType<typeof useRecovery>;

function DelaySheet({ desk, coming, onClose, send }: { desk: Desk; coming: { told: number; call: number }; onClose: () => void; send: (minutes: number) => void }) {
  const { t } = useI18n(), [minutes, setMinutes] = useState(30), locked = desk.busy || desk.uncertain;
  return <Sheet title={t('الدكتور هيتأخر قد إيه؟')} onClose={onClose}>
    <div className="choice-cards three" role="group" aria-label={t('مدة التأخير')}>{delays.map(value => <button type="button" key={value} aria-pressed={minutes === value} disabled={locked} onClick={() => setMinutes(value)}><strong>{value}</strong><span>{t('دقيقة')}</span></button>)}</div>
    {coming.told + coming.call > 0 && <ul className="plain-list"><WhoIsTold {...coming} /></ul>}
    <RecoveryStatus {...desk} done="" />
    <button type="button" className="primary wide" disabled={locked} onClick={() => send(minutes)}>{t('سجّل التأخير')}</button></Sheet>;
}
