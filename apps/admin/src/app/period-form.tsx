'use client';
import { useState } from 'react';
import { cairoRange } from './settlements.mjs';

/** Both days are included. The API accepts up to 92 days at once. */
export default function PeriodForm({ busy, onShow }: { busy: boolean; onShow: (from: string, to: string) => void }) {
  const [range, setRange] = useState(() => cairoRange(29)), days = (Date.parse(range.to) - Date.parse(range.from)) / 86400000 + 1, valid = days >= 1 && days <= 92;
  return <form className="portal-controls period-form" onSubmit={event => { event.preventDefault(); if (valid) onShow(range.from, range.to); }}>
    <label>من يوم<input type="date" required value={range.from} aria-describedby="period-help" onChange={event => setRange({ ...range, from: event.target.value })} /></label>
    <label>لحد يوم<input type="date" required value={range.to} aria-describedby="period-help" onChange={event => setRange({ ...range, to: event.target.value })} /></label>
    <button className="primary" disabled={busy || !valid}>عرض الفترة</button>
    <p id="period-help" className={valid ? 'small-note' : 'portal-error'}>{valid ? 'اليومين داخلين في الحساب بتوقيت القاهرة.' : 'اختار من يوم لـ 92 يوم، والبداية قبل النهاية.'}</p></form>;
}
