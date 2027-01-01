'use client';
import { useEffect, useRef, useState } from 'react';
import { msg } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { ageText, appointmentBody, followUpReasons, localPhone, type Lookup, parseLookup, type QueueMode, type Sex, sexLabels, type VisitType, visitLabels } from '../clinic.mjs';
import RecoveryStatus from '../recovery-status';
import { Select } from '../select';
import Sheet from '../sheet';
import { Switch } from '../ui';
import type { useRecovery } from '../use-recovery';
import { ApiError, phoneNumber, type WebSession } from '../web-session.mjs';

const clock = { hour: 'numeric', minute: '2-digit' } as const, shortDay = { day: 'numeric', month: 'long' } as const, longDay = { weekday: 'long', day: 'numeric', month: 'long' } as const;
/** The number once it is a whole one; people here type 11 digits. */
const whole = (typed: string) => { try { const phone = phoneNumber(typed); return /^\+20\d{9}$/.test(phone) ? null : phone; } catch { return null; } };

/**
 * «ضيف مريض»: the phone finds who came before, the follow-up is worked out, and the turn is shown before it is taken.
 * [days]: the days to choose from, for a patient the doctor books later; without it the day is the one on the screen.
 * [start]: a patient who is chosen already. [full]: the day has its number, so the doctor adds one more, and the desk only somebody urgent.
 */
export default function AddPatient({ session, clinicId, mode, today, day: first, days, start, full = false, doctor = false, desk, reload, onClose, onExpired }: { session: WebSession; clinicId: string; mode: QueueMode; today: string; day: string; days?: string[]; start?: { phone: string; patientId: string }; full?: boolean; doctor?: boolean; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void>; onClose: () => void; onExpired: () => void }) {
  const { t, money, date } = useI18n(), [day, setDay] = useState(first), ahead = day !== today, longName = (value: string) => date(`${value}T12:00:00Z`, longDay), locked = desk.busy || desk.uncertain;
  const [typed, setTyped] = useState(start ? localPhone(start.phone) : ''), [found, setFound] = useState<Lookup | null>(null), [problem, setProblem] = useState(''), [round, setRound] = useState(0);
  const [who, setWho] = useState('new'), [name, setName] = useState(''), [age, setAge] = useState(''), [sex, setSex] = useState<Sex | ''>(''), [visitType, setVisitType] = useState<VisitType | 'URGENT'>(full && !doctor ? 'URGENT' : 'EXAM'), onlyUrgent = full && !doctor, [here, setHere] = useState(mode === 'WALK_IN');
  // Somebody at the desk without a mobile is added by name; whoever is not here has to be reachable.
  const [bare, setBare] = useState(false), mayBare = mode !== 'BOOKING' && !ahead && !start, noPhone = bare && mayBare, ready = noPhone || !!whole(typed);
  const phone = noPhone ? null : whole(typed), chosen = useRef(start?.patientId ?? '');
  const choose = (list: Lookup, id: string) => { const person = list.patients.find(row => row.id === id); chosen.current = id; setWho(id); setVisitType(onlyUrgent ? 'URGENT' : person?.followUp.allowed ? 'FOLLOW_UP' : 'EXAM'); };
  useEffect(() => {
    setFound(null); setProblem('');
    if (!ready) return;
    let alive = true;
    void session.request(`clinics/${clinicId}/patients/lookup`, { method: 'POST', body: ahead ? { phone, day } : { phone } }).then(answer => {
      if (!alive) return;
      const list = parseLookup(answer), keep = chosen.current && (chosen.current === 'new' || list.patients.some(row => row.id === chosen.current && !row.inQueue));
      setFound(list); choose(list, keep ? chosen.current : list.patients.find(row => !row.inQueue)?.id ?? 'new');
    }).catch(error => { if (!alive) return; if (error instanceof ApiError && error.status === 401) onExpired(); else setProblem(error instanceof ApiError ? error.message : t('تعذّر تحديث البيانات.')); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone, ready, day, round, session, clinicId]);
  const person = found?.patients.find(row => row.id === who), follow = person?.followUp;
  const send = () => {
    setProblem('');
    if (!ready) { setProblem(msg('رقم الموبايل مش مظبوط. اكتبه زي 01012345678.')); return; }
    if (!found) return;
    let body; try { body = appointmentBody({ phone, found, who, name, age, sex, visitType, here: noPhone || (here && !ahead), over: full, year: Number(today.slice(0, 4)), day: ahead ? day : undefined }); } catch (error) { setProblem(error instanceof ApiError ? error.message : t('البيانات مش صحيحة.')); return; }
    // A refusal means something changed (the price, the last place), so the phone is looked up again beside the queue.
    let added = false;
    desk.send(`clinics/${clinicId}/appointments`, body, ahead ? t('{name} اتحجز يوم {day}.', { name: person?.name ?? name.trim(), day: longName(day) }) : t('{name} اتضاف للدور.', { name: person?.name ?? name.trim() }), { done: () => { added = true; onClose(); }, reload: async () => { if (!added) setRound(count => count + 1); await reload(); } });
  };
  return <Sheet title={days ? t('احجز دور') : ahead ? t('احجز يوم {day}', { day: longName(day) }) : t('ضيف مريض')} onClose={onClose}><form noValidate onSubmit={event => { event.preventDefault(); send(); }}>
    {days && <label>{t('اليوم')}<Select value={day} disabled={locked} onChange={event => setDay(event.target.value)}>{days.map(value => <option key={value} value={value}>{value === today ? t('النهارده') : longName(value)}</option>)}</Select></label>}
    {!noPhone && <label>{t('الموبايل')}<input value={typed} type="tel" inputMode="tel" dir="ltr" autoComplete="off" autoFocus={!start} maxLength={20} disabled={locked} placeholder="01012345678" onChange={event => { chosen.current = ''; setTyped(event.target.value); }} /></label>}
    {mayBare && <Switch on={bare} label={t('مش معاه موبايل')} disabled={locked} onChange={on => { chosen.current = ''; setBare(on); }}>{t('مش معاه موبايل')}</Switch>}
    {noPhone && <p className="quiet-note">{t('من غير رقم، المريض بيتسجل جديد كل مرة ومفيش له إعادة.')}</p>}
    {phone && !found && !problem && <p className="small-note" role="status">{t('بندوّر على الرقم…')}</p>}
    {found && <>
      {found.patients.length > 0 && <fieldset className="pick-list"><legend>{t('مين فيهم؟')}</legend>
        {found.patients.map(row => <label key={row.id} className="pick-card"><input type="radio" name="who" checked={who === row.id} disabled={locked || row.inQueue} onChange={() => choose(found, row.id)} /><span><strong>{row.name}</strong><small>{[row.age !== null && t(ageText(row.age)), row.inQueue ? t('في الدور بالفعل') : row.lastExamDay ? t('آخر كشف {date}', { date: date(`${row.lastExamDay}T12:00:00Z`, shortDay) }) : t('مفيش كشف قبل كده هنا')].filter(Boolean).join(' • ')}</small></span></label>)}
        <label className="pick-card"><input type="radio" name="who" checked={who === 'new'} disabled={locked} onChange={() => choose(found, 'new')} /><span><strong>{t('مريض تاني على نفس الرقم')}</strong><small>{t('زي ابنه أو والدته')}</small></span></label></fieldset>}
      {who === 'new' && <div className="name-age"><label>{t('اسم المريض')}<input value={name} maxLength={80} autoComplete="off" disabled={locked} onChange={event => setName(event.target.value)} /></label><label>{t('السن (اختياري)')}<input value={age} inputMode="numeric" maxLength={3} autoComplete="off" disabled={locked} onChange={event => setAge(event.target.value)} /></label>
        <div className="chip-field" role="group" aria-label={t('النوع (اختياري)')}><span>{t('النوع (اختياري)')}</span><div>{(['MALE', 'FEMALE'] as const).map(value => <button type="button" className="chip" key={value} aria-pressed={sex === value} disabled={locked} onClick={() => setSex(sex === value ? '' : value)}>{t(sexLabels[value])}</button>)}</div></div></div>}
      <fieldset className="pick-list two"><legend>{t('الزيارة')}</legend>
        <label className="pick-card"><input type="radio" name="visit" checked={visitType === 'EXAM'} disabled={locked || onlyUrgent} onChange={() => setVisitType('EXAM')} /><span><strong>{t(visitLabels.EXAM)}</strong><small>{money(found.examPricePiasters)}</small></span></label>
        <label className="pick-card"><input type="radio" name="visit" checked={visitType === 'FOLLOW_UP'} disabled={locked || onlyUrgent || !follow?.allowed} onChange={() => setVisitType('FOLLOW_UP')} /><span><strong>{t(visitLabels.FOLLOW_UP)}</strong><small>{follow?.allowed ? t('{price} • لحد {date}', { price: found.followUpPricePiasters ? money(found.followUpPricePiasters) : t('مجانًا'), date: date(`${follow.until}T12:00:00Z`, shortDay) }) : t(followUpReasons[follow?.reason ?? 'NO_EXAM'])}</small></span></label>
        {found.urgentPricePiasters !== null && !ahead && <label className="pick-card urgent"><input type="radio" name="visit" checked={visitType === 'URGENT'} disabled={locked} onChange={() => setVisitType('URGENT')} /><span><strong>{t('كشف مستعجل')}</strong><small>{t('{price} • بيدخل قبل اللي مستنيين', { price: money(found.urgentPricePiasters) })}</small></span></label>}</fieldset>
      {mode === 'MIXED' && !ahead && !noPhone && <Switch on={here} label={t('موجود في العيادة دلوقتي')} disabled={locked} onChange={setHere}>{t('موجود في العيادة دلوقتي')}</Switch>}
      {full && <p className="quiet-note">{t('العدد كمل النهارده. اللي هتضيفه هيبقى زيادة عن العدد.')}</p>}
      <p className="quiet-note">{visitType === 'URGENT' ? t('هياخد رقم {turn}، وهيدخل أول ما الدكتور يفضى', { turn: found.nextTurn }) : found.expectedAt ? t('هياخد دور رقم {turn}، حوالي {time}', { turn: found.nextTurn, time: date(found.expectedAt, clock) }) : t('هياخد دور رقم {turn}', { turn: found.nextTurn })}</p></>}
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <RecoveryStatus {...desk} done="" />
    <div className="sheet-buttons"><button className="primary" disabled={locked || !found}>{ahead ? t('احجزله') : t('ضيفه للدور')}</button><button type="button" disabled={locked} onClick={onClose}>{t('رجوع')}</button></div></form></Sheet>;
}
