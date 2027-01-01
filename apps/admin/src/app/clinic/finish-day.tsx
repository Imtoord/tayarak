'use client';
import { useState } from 'react';
import { useI18n } from '../../l10n/provider';
import { likelySeen, type Unfinished, visitLabels } from '../clinic.mjs';
import RecoveryStatus from '../recovery-status';
import Sheet from '../sheet';
import type { useRecovery } from '../use-recovery';

const longDay = { weekday: 'long', day: 'numeric', month: 'long' } as const;
/** «مين كشف؟»: a day that ended with people still in its queue. Without an answer it has no revenue, and its patients no follow-up. */
export default function FinishDay({ desk, old, onClose, send }: { desk: ReturnType<typeof useRecovery>; old: Unfinished; onClose: () => void; send: (came: string[], absent: string[]) => void }) {
  const { t, money, date } = useI18n(), [came, setCame] = useState(() => likelySeen(old.items)), locked = desk.busy || desk.uncertain;
  return <Sheet title={t('مين كشف {day}؟', { day: date(`${old.day}T12:00:00Z`, longDay) })} onClose={onClose}><form onSubmit={event => { event.preventDefault(); send(came, old.items.map(row => row.id).filter(id => !came.includes(id))); }}>
    <p className="quiet-note">{t('علّم على اللي كشف. الباقي هيتسجل ماحضرش.')}</p>
    <fieldset className="pick-list"><legend className="visually-hidden">{t('المرضى')}</legend>{old.items.map(row => <label key={row.id} className="pick-card"><input type="checkbox" checked={came.includes(row.id)} disabled={locked} onChange={event => setCame(event.target.checked ? [...came, row.id] : came.filter(id => id !== row.id))} /><span><strong>{row.turnNumber} • {row.name}</strong><small>{t(visitLabels[row.visitType])} • {money(row.pricePiasters)}</small></span></label>)}</fieldset>
    <RecoveryStatus {...desk} done="" />
    <div className="sheet-buttons"><button className="primary" disabled={locked}>{t('احفظ')}</button><button type="button" disabled={locked} onClick={onClose}>{t('رجوع')}</button></div></form></Sheet>;
}
