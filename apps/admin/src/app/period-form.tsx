'use client';
import { useT } from '../l10n/provider';
import { useState } from 'react';
import { cairoRange } from './settlements.mjs';

/** Both days are included. The API accepts up to 92 days at once. */
export default function PeriodForm({ busy, onShow }: { busy: boolean; onShow: (from: string, to: string) => void }) {
  const t = useT();
  const [range, setRange] = useState(() => cairoRange(29)), days = (Date.parse(range.to) - Date.parse(range.from)) / 86400000 + 1, valid = days >= 1 && days <= 92;
  return <form className="portal-controls period-form" onSubmit={event => { event.preventDefault(); if (valid) onShow(range.from, range.to); }}>
    <label>{t('من يوم')}<input type="date" required value={range.from} aria-describedby="period-help" onChange={event => setRange({ ...range, from: event.target.value })} /></label>
    <label>{t('لحد يوم')}<input type="date" required value={range.to} aria-describedby="period-help" onChange={event => setRange({ ...range, to: event.target.value })} /></label>
    <button className="primary" disabled={busy || !valid}>{t('عرض الفترة')}</button>
    <p id="period-help" className={valid ? 'small-note' : 'portal-error'}>{valid ? t('اليومين داخلين في الحساب بتوقيت القاهرة.') : t('اختار من يوم لـ 92 يوم، والبداية قبل النهاية.')}</p></form>;
}
