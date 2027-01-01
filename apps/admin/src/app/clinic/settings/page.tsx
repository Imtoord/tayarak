'use client';
import { useCallback, useEffect, useState } from 'react';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { weekdayNames, weekdayOrder } from '../../branch-hours.mjs';
import { maxPeriods, nextMorning, parseSettings, type Period, queueModes, settingsBody, settingsForm, type SettingsForm, type SettingsView, usualPeriod, windows, windowText } from '../../clinic.mjs';
import { accepted } from '../../management.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { Empty, Icon, Switch, TopBar } from '../../ui';
import { useRecovery } from '../../use-recovery';
import { ApiError, type WebSession } from '../../web-session.mjs';
import { useClinics } from '../use-clinics';

const longDay = { weekday: 'long', day: 'numeric', month: 'long' } as const;
/** «الأسعار والمواعيد»: every number of the clinic is the doctor's own (docs/production/CLINICS.md). */
export default function Page() {
  return <SessionGate title={msg('الأسعار والمواعيد')} roles={['MERCHANT']}>{(session, expired) => <Settings session={session} expired={expired} />}</SessionGate>;
}

function Settings({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const { clinics, clinicId, find, picker } = useClinics(session, true), [view, setView] = useState<SettingsView | null>(null);
  // What the doctor typed stays with the version it started from, so settings changed elsewhere are never saved over unseen.
  const [form, setForm] = useState<SettingsForm | null>(null), [version, setVersion] = useState(0), [typed, setTyped] = useState(false), [problem, setProblem] = useState(''), [off, setOff] = useState<{ day: string; reason: string } | null>(null);
  const show = (next: SettingsView) => { setView(next); setForm(settingsForm(next)); setVersion(next.version); setTyped(false); };
  const load = useCallback(async (id: string) => parseSettings(await session.request(`clinics/${id}/settings`)), [session]);
  const first = useCallback(async () => { const id = await find(); if (id) show(await load(id)); }, [find, load]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(first); }, [first]);
  if (!clinics || (clinicId && (!form || !view))) return <RecoveryStatus {...desk} />;
  if (!form || !view) return <Empty icon="gear" title={msg('القسم ده للدكتور بس')} />;

  const edit = (change: Partial<SettingsForm>) => { setProblem(''); setTyped(true); setForm({ ...form, ...change }); };
  const setDay = (day: number, periods: Period[]) => edit({ week: { ...form.week, [day]: periods } });
  const choose = (id: string) => { setForm(null); setView(null); read(async () => show(await load(id))); };
  const save = () => {
    let body; try { body = settingsBody(form, version); } catch (error) { setProblem(error instanceof ApiError ? error.message : t('البيانات مش صحيحة.')); return; }
    setProblem(''); let saved = false;
    // Refused because someone else saved: what is typed stays, and the next save goes on from what the service holds now.
    desk.send(`clinics/${clinicId}/settings`, body, t('اتحفظ. الحجوزات اللي اتاخدت قبل كده بسعرها القديم.'), { done: () => { saved = true; setTyped(false); }, reload: async () => { const next = await load(clinicId); if (saved) show(next); else { setView(next); setVersion(next.version); } } }, 'PUT');
  };
  const daysOff = (day: string, method: 'POST' | 'DELETE', reason?: string) => { setProblem(''); desk.send(`clinics/${clinicId}/days/${day}/closure`, reason ? { reason } : {}, method === 'POST' ? t('الإجازة اتسجلت.') : t('الإجازة اتشالت.'), { done: () => setOff(null), reload: async () => setView(await load(clinicId)) }, method); };
  const saveButton = (where: string) => <button type="button" className={`primary ${where}`} disabled={locked || (!typed && view.ready)} onClick={save}>{t('احفظ')}</button>;
  const chips = <T extends string | number>(label: string, value: T, options: { value: T; label: string }[], set: (value: T) => void) => <div className="chip-field" role="group" aria-label={label}><span>{label}</span><div>{options.map(option => <button type="button" className="chip" key={option.value} aria-pressed={option.value === value} disabled={locked} onClick={() => set(option.value)}>{option.label}</button>)}</div></div>;
  const unit = (label: string, key: 'exam' | 'followUp' | 'urgent' | 'capacity' | 'minutes', word: string, mode: 'decimal' | 'numeric') => <label>{label}<span className="unit-field"><input value={form[key]} inputMode={mode} maxLength={9} disabled={locked} onChange={event => edit({ [key]: event.target.value })} /><span aria-hidden="true">{word}</span></span></label>;

  return <><TopBar>{picker(choose, typed || locked)}{saveButton('only-wide')}</TopBar>
    <RecoveryStatus {...desk} error={problem || desk.error} done={problem || typed ? '' : desk.done} />
    {!view.ready ? <p className="quiet-note">{t('حط الأسعار والمواعيد واحفظ، وبعدها طيارك تشغّل العيادة.')}</p> : !view.isActive && <p className="quiet-note">{t('العيادة جاهزة، ومستنية طيارك تشغّلها.')}</p>}
    {view.stranded.map(row => <div className="queue-notice" data-tone="danger" key={row.day}><p><strong>{date(`${row.day}T12:00:00Z`, longDay)}</strong> • {t('فيه حجوزات في يوم مابقاش يوم شغل: {count}', { count: row.count })}</p><button type="button" disabled={locked} onClick={() => daysOff(row.day, 'POST')}>{t('الغي حجوزات اليوم ده وبلّغهم')}</button></div>)}
    <div className="clinic-settings">
      <section className="panel" aria-labelledby="prices"><h2 id="prices">{t('الأسعار')}</h2>
        <div className="field-pair">{unit(t('الكشف'), 'exam', t('ج.م'), 'decimal')}{unit(t('الإعادة'), 'followUp', t('ج.م'), 'decimal')}</div>
        {unit(t('الكشف المستعجل (اختياري)'), 'urgent', t('ج.م'), 'decimal')}<p className="small-note">{t('بيدخل قبل اللي مستنيين، والاستقبال بيضيفه حتى لو العدد كمل. سيبه فاضي لو مفيش عندك.')}</p>
        {chips(t('الإعادة صالحة لحد كام يوم بعد الكشف؟'), form.window, windows.map(value => ({ value, label: t(windowText(value)) })), window => edit({ window }))}
        {chips(t('كام إعادة لكل كشف؟'), form.times, [{ value: 1, label: t('مرة') }, { value: 2, label: t('مرتين') }, { value: 3, label: t('3 مرات') }], times => edit({ times }))}</section>
      <section className="panel" aria-labelledby="queue"><h2 id="queue">{t('الدور')}</h2>
        {chips(t('العيادة بتشتغل إزاي؟'), form.mode, queueModes.map(mode => ({ value: mode.value, label: t(mode.label) })), mode => edit({ mode }))}
        <div className="field-pair">{unit(t('أقصى عدد في اليوم'), 'capacity', t('مريض'), 'numeric')}{unit(t('الكشف بياخد حوالي'), 'minutes', t('دقيقة'), 'numeric')}</div>
        <div className="switch-line"><span><strong>{t('أكّد الحجوزات لوحدها')}</strong><small>{t('لحد ما العدد يكمل')}</small></span><Switch on={form.autoConfirm} label={t('أكّد الحجوزات لوحدها')} disabled={locked} onChange={autoConfirm => edit({ autoConfirm })} /></div></section>
      <section className="panel" aria-labelledby="week"><h2 id="week">{t('مواعيد الشغل')}</h2>
        <div>{weekdayOrder.map(day => { const periods = form.week[day], name = t(weekdayNames[day]);
          return <div className="clinic-day" key={day} role="group" aria-label={name}><strong>{name}</strong>
            <div className="clinic-times">{periods.length === 0 ? <span className="muted">{t('إجازة')}</span> : periods.map((period, index) => <span className="clinic-period" key={index}>
              <input type="time" value={period.open} disabled={locked} aria-label={t('{day} من {n}', { day: name, n: index + 1 })} onChange={event => setDay(day, periods.map((row, i) => i === index ? { ...row, open: event.target.value } : row))} /><span aria-hidden="true">–</span>
              <input type="time" value={period.close} disabled={locked} aria-label={t('{day} لحد {n}', { day: name, n: index + 1 })} onChange={event => setDay(day, periods.map((row, i) => i === index ? { ...row, close: event.target.value } : row))} />
              {index > 0 && <button type="button" className="icon-button" disabled={locked} aria-label={t('شيل فترة {day} {n}', { day: name, n: index + 1 })} onClick={() => setDay(day, periods.filter((_, i) => i !== index))}><Icon name="close" /></button>}
              {nextMorning(period) && <small>{t('بعد نص الليل')}</small>}</span>)}
              {periods.length > 0 && periods.length < maxPeriods && <button type="button" className="icon-button" disabled={locked} title={t('فترة تانية')} aria-label={t('ضيف فترة {day}', { day: name })} onClick={() => setDay(day, [...periods, { open: '', close: '' }])}><Icon name="plus" /></button>}</div>
            <Switch on={periods.length > 0} label={t('شغل يوم {day}', { day: name })} disabled={locked} onChange={on => setDay(day, on ? usualPeriod(form.week, day) : [])} /></div>; })}</div></section>
      <section className="panel" aria-labelledby="off"><header className="button-row"><h2 id="off">{t('إجازات جاية')}</h2>{!off && <button type="button" className="outline" disabled={locked} onClick={() => setOff({ day: '', reason: '' })}>{t('+ إجازة')}</button>}</header>
        {off && <form className="edit-form" onSubmit={event => { event.preventDefault(); if (off.day) daysOff(off.day, 'POST', off.reason.trim()); else setProblem(msg('اختار يوم الإجازة.')); }}>
          <div className="field-pair"><label>{t('اليوم')}<input type="date" value={off.day} min={view.today} disabled={locked} onChange={event => setOff({ ...off, day: event.target.value })} /></label><label>{t('السبب (اختياري)')}<input value={off.reason} maxLength={100} disabled={locked} onChange={event => setOff({ ...off, reason: event.target.value })} /></label></div>
          <div className="button-row"><button className="primary" disabled={locked}>{t('سجّل الإجازة')}</button><button type="button" disabled={locked} onClick={() => setOff(null)}>{t('رجوع')}</button></div></form>}
        {view.daysOff.length === 0 ? !off && <p className="muted">{t('مفيش إجازات متسجلة.')}</p> : <ul className="days-off">{view.daysOff.map(row => <li key={row.day}><Icon name="calendarOff" /><span><strong>{date(`${row.day}T12:00:00Z`, longDay)}</strong>{row.reason && <small>{row.reason}</small>}</span><button type="button" className="link-button" disabled={locked} aria-label={t('شيل إجازة {day}', { day: date(`${row.day}T12:00:00Z`, longDay) })} onClick={() => daysOff(row.day, 'DELETE')}>{t('شيلها')}</button></li>)}</ul>}
        <p className="quiet-note">{t('الحجوزات اللي في يوم الإجازة هتتلغي. اللي حجز من طيارك هيوصله إشعار، والاستقبال يكلّم الباقي.')}</p></section></div>
    {saveButton('only-phone wide')}</>;
}
