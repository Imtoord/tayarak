'use client';
import { useState } from 'react';
import { useI18n } from '../../l10n/provider';
import RecoveryStatus from '../recovery-status';
import Sheet from '../sheet';
import type { useRecovery } from '../use-recovery';

/** Whom Tayarak tells by itself, and whom the desk has to call. */
export function WhoIsTold({ told, call }: { told: number; call: number }) {
  const { t } = useI18n();
  return <>{told > 0 && <li>{t('حجزوا من طيارك: {count}. هيوصلهم إشعار.', { count: told })}</li>}{call > 0 && <li>{t('حجزوا بالتليفون: {count}. كلّمهم إنت.', { count: call })}</li>}</>;
}
/** «تقفل العيادة؟»: what happens to everybody of that day, before it happens. */
export default function CloseDay({ desk, title, submit, coming, here = 0, onClose, send }: { desk: ReturnType<typeof useRecovery>; title: string; submit: string; coming: { told: number; call: number }; here?: number; onClose: () => void; send: (reason: string) => void }) {
  const { t } = useI18n(), [reason, setReason] = useState(''), locked = desk.busy || desk.uncertain, booked = coming.told + coming.call;
  return <Sheet title={title} onClose={onClose}><form onSubmit={event => { event.preventDefault(); send(reason.trim()); }}>
    <ul className="plain-list">{booked > 0 && <li>{t('حجوزات هتتلغي: {count}.', { count: booked })}</li>}<WhoIsTold {...coming} />{here > 0 && <li>{t('في العيادة: {count}. هيفضلوا في الدور لحد ما يخلصوا.', { count: here })}</li>}<li>{t('محدش هيتنقل ليوم تاني لوحده.')}</li></ul>
    <label>{t('السبب (اختياري)')}<input value={reason} maxLength={100} disabled={locked} onChange={event => setReason(event.target.value)} /></label>
    <RecoveryStatus {...desk} done="" />
    <div className="sheet-buttons"><button className="primary" disabled={locked}>{submit}</button><button type="button" disabled={locked} onClick={onClose}>{t('رجوع')}</button></div></form></Sheet>;
}
