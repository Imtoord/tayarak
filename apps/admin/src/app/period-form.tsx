'use client';
import { useT } from '../l10n/provider';
import { useEffect, useState } from 'react';
import { cairoRange } from './settlements.mjs';
import { Segments } from './ui';

type Range = 'WEEK' | 'MONTH' | 'CUSTOM';
const back = { WEEK: 6, MONTH: 29 };
/** The last 30 days are on the page as it opens; another period is one press, or two dates. Both days are included, up to 92 at once. */
export default function PeriodForm({ busy, onShow }: { busy: boolean; onShow: (from: string, to: string) => void }) {
  const t = useT();
  const [choice, setChoice] = useState<Range>('MONTH'), [range, setRange] = useState(() => cairoRange(back.MONTH)), days = (Date.parse(range.to) - Date.parse(range.from)) / 86400000 + 1, valid = days >= 1 && days <= 92;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onShow(range.from, range.to); }, []);
  const pick = (next: Range) => { setChoice(next); if (next === 'CUSTOM') return; const chosen = cairoRange(back[next]); setRange(chosen); onShow(chosen.from, chosen.to); };
  return <><div className="filter-row"><Segments<Range> label={t('الفترة')} value={choice} disabled={busy} onChange={pick} options={[{ value: 'WEEK', label: t('آخر 7 أيام') }, { value: 'MONTH', label: t('آخر 30 يوم') }, { value: 'CUSTOM', label: t('فترة تانية') }]} /></div>
    {choice === 'CUSTOM' && <form className="portal-controls period-form" onSubmit={event => { event.preventDefault(); if (valid) onShow(range.from, range.to); }}>
      <label>{t('من يوم')}<input type="date" required value={range.from} aria-describedby="period-help" onChange={event => setRange({ ...range, from: event.target.value })} /></label>
      <label>{t('لحد يوم')}<input type="date" required value={range.to} aria-describedby="period-help" onChange={event => setRange({ ...range, to: event.target.value })} /></label>
      <button className="primary" disabled={busy || !valid}>{t('عرض الفترة')}</button>
      <p id="period-help" className={valid ? 'small-note' : 'portal-error'}>{valid ? t('اليومين داخلين في الحساب بتوقيت القاهرة.') : t('اختار من يوم لـ 92 يوم، والبداية قبل النهاية.')}</p></form>}</>;
}
