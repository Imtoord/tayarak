'use client';
import { useI18n, useT } from '../../../l10n/provider';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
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
    {data && <><p className="info-note"><strong>{t(ratingText(data, locale))}</strong> <span className="small-note">{t('التقييمات التجريبية مش بتتحسب في المتوسط.')}</span></p>
      {!data.items.length && <Empty title={t('لسه مفيش تقييمات ظاهرة لفرعك')} />}
      <div className="case-grid">{data.items.map(row => <article className="case-card" key={row.id}><header><div><h3><span aria-label={t(starsLabel(row.rating))} role="img">{starsText(row.rating)}</span></h3><p>{row.synthetic ? t('{month} • تجريبي', { month: monthText(row.month, locale) }) : monthText(row.month, locale)}</p></div>{row.appeal && <Badge tone={row.appeal.status === 'OPEN' ? 'info' : 'neutral'}>{t(appealStates[row.appeal.status])}</Badge>}</header>
        <p>{row.comment ?? t('من غير تعليق')}</p>
        {!row.appeal && (appealing === row.id
          ? <form onSubmit={event => appeal(event, row.id)}><label>{t('ليه بتعترض؟')}<textarea name="note" rows={3} maxLength={300} required /></label><div className="button-row"><button className="primary" disabled={locked}>{t('ابعت الاعتراض')}</button><button type="button" disabled={locked} onClick={() => setAppealing('')}>{t('إلغاء')}</button></div></form>
          : <button disabled={locked} aria-label={t('اعتراض على تقييم {stars}', { stars: starsLabel(row.rating) })} onClick={() => { setProblem(''); setAppealing(row.id); }}>{t('اعتراض')}</button>)}</article>)}</div></>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('تقييمات الفروع')} roles={['MERCHANT']}>{(session, expired) => <Reviews session={session} expired={expired} />}</SessionGate>; }
