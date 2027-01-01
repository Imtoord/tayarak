'use client';
import { useState } from 'react';
import { msg } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { fullPrice, loweredPrice, type QueueRow, visitText } from '../clinic.mjs';
import RecoveryStatus from '../recovery-status';
import Sheet from '../sheet';
import type { useRecovery } from '../use-recovery';
import { ApiError } from '../web-session.mjs';

/** «نزّل السعر»: what one patient pays this time. Only down from what the visit costs; the doctor sees who did it. */
export default function LowerPrice({ desk, row, onClose, send }: { desk: ReturnType<typeof useRecovery>; row: QueueRow; onClose: () => void; send: (piasters: number) => void }) {
  const { t, money } = useI18n(), full = fullPrice(row), lowered = row.pricePiasters !== full, locked = desk.busy || desk.uncertain, [typed, setTyped] = useState(''), [problem, setProblem] = useState('');
  const save = () => { let piasters; try { piasters = loweredPrice(typed, row); } catch (error) { setProblem(error instanceof ApiError ? error.message : msg('البيانات مش صحيحة.')); return; } setProblem(''); send(piasters); };
  return <Sheet title={t('سعر زيارة {name}', { name: row.name })} onClose={onClose}><form noValidate onSubmit={event => { event.preventDefault(); save(); }}>
    <p className="quiet-note">{t(visitText(row))} • {money(full)}{lowered && <> • {t('دلوقتي يدفع {price}', { price: row.pricePiasters ? money(row.pricePiasters) : t('مجانًا') })}</>}</p>
    <label>{t('هيدفع كام؟')}<span className="unit-field"><input value={typed} inputMode="decimal" maxLength={9} autoFocus disabled={locked} onChange={event => { setProblem(''); setTyped(event.target.value); }} /><span aria-hidden="true">{t('ج.م')}</span></span></label>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <RecoveryStatus {...desk} done="" />
    <button className="primary wide" disabled={locked || !typed.trim()}>{t('احفظ السعر')}</button>
    <div className="sheet-buttons">{row.pricePiasters > 0 && <button type="button" disabled={locked} onClick={() => send(0)}>{t('اعفيه، مجانًا')}</button>}{lowered && <button type="button" disabled={locked} onClick={() => send(full)}>{t('رجّع السعر الأصلي')}</button>}</div></form></Sheet>;
}
