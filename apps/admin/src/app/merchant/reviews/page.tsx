'use client';
import { useI18n, useT } from '../../../l10n/provider';
import { type FormEvent, Fragment, useCallback, useEffect, useState } from 'react';
import { accepted, type Branch, parseVendors } from '../../management.mjs';
import RecoveryStatus from '../../recovery-status';
import { appealStates, monthText, noteOf, parseShopReviews, ratingText, type ShopReviews, starsLabel, starsText } from '../../reviews.mjs';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';
import { Select } from '../../select';

function Reviews({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, locale } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [branches, setBranches] = useState<Branch[]>([]), [branch, setBranch] = useState(''), [data, setData] = useState<ShopReviews | null>(null), [appealing, setAppealing] = useState(''), [problem, setProblem] = useState('');
  const loadBranches = useCallback(async () => {
    const all: Branch[] = [];
    for (let cursor = ''; ;) { const page = parseVendors(await session.request(`vendors${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)); all.push(...page.flatMap(vendor => vendor.branches)); if (page.length < 50) break; cursor = page[page.length - 1].id; }
    setBranches(all); if (all.length === 1) setBranch(all[0].id);
  }, [session]);
  const load = useCallback(async () => { if (branch) setData(parseShopReviews(await session.request(`merchant/reviews?branchId=${encodeURIComponent(branch)}`))); }, [session, branch]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(loadBranches); }, [loadBranches]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); setAppealing(''); if (branch) read(load); }, [load, branch]);
  const appeal = (event: FormEvent<HTMLFormElement>, id: string) => {
    event.preventDefault(); setProblem('');
    let note: string; try { note = noteOf(new FormData(event.currentTarget).get('note')); } catch (e) { setProblem((e as Error).message); return; }
    desk.send(`reviews/${encodeURIComponent(id)}/appeal`, { note }, t('الاعتراض اتبعت. الفريق هيراجعه.'), async () => { setAppealing(''); await load(); });
  };
  return <><PageHead title={t('تقييمات فروعك')} actions={<button disabled={desk.busy || !branch} onClick={() => read(load)}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('العملاء بيقيّموا بعد ما الطلب يتسلم. مش بنعرض اسم العميل ولا بياناته. تقدر تعترض مرة واحدة على أي تقييم.')}</PageHead>
    <div className="portal-controls"><label>{t('الفرع')}<Select value={branch} disabled={desk.busy} onChange={event => setBranch(event.target.value)}><option value="">{t('اختار فرع')}</option>{branches.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</Select></label></div>
    <RecoveryStatus {...desk} error={problem || desk.error} />
    {!branch && !desk.busy && <Empty title={t('اختار فرع علشان تشوف تقييماته')} />}{branch && !data && desk.busy && <Skeleton />}
    {data && <><section className="kpis" aria-label={t('تقييم الفرع')}>
        <article className="kpi"><span>{t('تقييم الفرع')}</span><strong>{data.average === null ? '—' : <><span className="star" aria-hidden="true">★</span> {data.average.toFixed(1)}</>}</strong></article>
        <article className="kpi"><span>{t('عدد التقييمات')}</span><strong>{data.count}</strong></article>
        <article className="kpi" data-hot={data.items.some(row => row.appeal?.status === 'OPEN') || undefined}><span>{t('اعتراضات بتتراجع')}</span><strong>{data.items.filter(row => row.appeal?.status === 'OPEN').length}</strong></article></section>
      <p className="small-note">{t(ratingText(data, locale))} • {t('التقييمات التجريبية مش بتتحسب في المتوسط.')}</p>
      {!data.items.length && <Empty title={t('لسه مفيش تقييمات ظاهرة لفرعك')} />}
      {!!data.items.length && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('تقييمات فروعك')}</caption><thead><tr><th scope="col">{t('التقييم')}</th><th scope="col">{t('التعليق')}</th><th scope="col">{t('الشهر')}</th><th scope="col"><span className="visually-hidden">{t('اعتراض')}</span></th></tr></thead>
        <tbody>{data.items.map(row => <Fragment key={row.id}><tr><td><span className="stars" aria-label={t(starsLabel(row.rating))} role="img">{starsText(row.rating)}</span></td><td className="cell-wide">{row.comment ?? <span className="muted">{t('من غير تعليق')}</span>}</td><td className="muted">{row.synthetic ? t('{month} • تجريبي', { month: monthText(row.month, locale) }) : monthText(row.month, locale)}</td>
          <td className="cell-actions">{row.appeal ? <Badge tone={row.appeal.status === 'OPEN' ? 'info' : 'neutral'}>{t(appealStates[row.appeal.status])}</Badge> : appealing !== row.id && <button className="outline" disabled={locked} aria-label={t('اعتراض على تقييم {stars}', { stars: starsLabel(row.rating) })} onClick={() => { setProblem(''); setAppealing(row.id); }}>{t('اعتراض')}</button>}</td></tr>
          {!row.appeal && appealing === row.id && <tr className="row-detail"><td colSpan={4}><form className="edit-form" onSubmit={event => appeal(event, row.id)}><label>{t('ليه بتعترض؟')}<textarea name="note" rows={3} maxLength={300} required /></label><div className="button-row"><button className="primary" disabled={locked}>{t('ابعت الاعتراض')}</button><button type="button" disabled={locked} onClick={() => setAppealing('')}>{t('إلغاء')}</button></div></form></td></tr>}</Fragment>)}</tbody></table></div>}</>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('تقييمات الفروع')} roles={['MERCHANT']}>{(session, expired) => <Reviews session={session} expired={expired} />}</SessionGate>; }
