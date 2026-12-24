'use client';
import { msg } from '../l10n/text.mjs';
import { useT } from '../l10n/provider';
import { useEffect, useState } from 'react';
import { cairoRange } from './settlements.mjs';
import { Segments } from './ui';

/** The service answers for 1 to 92 days at once, both dates included. Forms that ask for a period check it here and say `periodRule`. */
export const validPeriod = (from: string, to: string) => { const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1; return days >= 1 && days <= 92; };
export const periodRule = msg('اختار من يوم لـ 92 يوم، والبداية قبل النهاية.');

type Range = 'WEEK' | 'MONTH' | 'CUSTOM';
const back = { WEEK: 6, MONTH: 29 };
/** The last 30 days are on the page as it opens; another period is one press, or two dates. */
export default function PeriodForm({ busy, onShow }: { busy: boolean; onShow: (from: string, to: string) => void }) {
  const t = useT();
  const [choice, setChoice] = useState<Range>('MONTH'), [range, setRange] = useState(() => cairoRange(back.MONTH)), valid = validPeriod(range.from, range.to);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onShow(range.from, range.to); }, []);
  const pick = (next: Range) => { setChoice(next); if (next === 'CUSTOM') return; const chosen = cairoRange(back[next]); setRange(chosen); onShow(chosen.from, chosen.to); };
  return <><div className="filter-row"><Segments<Range> label={t('الفترة')} value={choice} disabled={busy} onChange={pick} options={[{ value: 'WEEK', label: t('آخر 7 أيام') }, { value: 'MONTH', label: t('آخر 30 يوم') }, { value: 'CUSTOM', label: t('فترة تانية') }]} /></div>
    {choice === 'CUSTOM' && <form className="portal-controls period-form" onSubmit={event => { event.preventDefault(); if (valid) onShow(range.from, range.to); }}>
      <label>{t('من يوم')}<input type="date" required value={range.from} aria-describedby="period-help" onChange={event => setRange({ ...range, from: event.target.value })} /></label>
      <label>{t('لحد يوم')}<input type="date" required value={range.to} aria-describedby="period-help" onChange={event => setRange({ ...range, to: event.target.value })} /></label>
      <button className="primary" disabled={busy || !valid}>{t('عرض الفترة')}</button>
      <p id="period-help" className={valid ? 'small-note' : 'portal-error'}>{valid ? t('اليومين داخلين في الحساب بتوقيت القاهرة.') : t(periodRule)}</p></form>}</>;
}
