'use client';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionBoundaryEditor from '../region-boundary-editor';
import SessionGate from '../session-gate';
import { Badge, Empty, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { ApiError, type WebSession } from '../web-session.mjs';
import LivePause from './live-pause';

type Region = { id: string; name: string; slug: string; isActive: boolean };
function Regions({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const desk = useRecovery(session, expired, accepted), { read } = desk, [rows, setRows] = useState<Region[] | null>(null), [open, setOpen] = useState(false), [editing, setEditing] = useState(''), owner = session.actor?.role === 'SUPER_ADMIN';
  const load = useCallback(async () => { setRows(await session.request<Region[]>('regions')); setOpen(false); }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  return <><PageHead title={t('مناطق الخدمة')} actions={owner && <button className="primary" aria-expanded={open} disabled={desk.busy || desk.uncertain} onClick={() => setOpen(!open)}>{t('منطقة جديدة')}</button>}>{t('كل منطقة ليها محلاتها ومندوبينها وأسعارها. بعد إضافتها، حدد أسعارها وحدودها، واعمل حساب لمديرها.')}</PageHead>
    <RecoveryStatus {...desk} />{owner && open && <section className="panel"><EditForm submit={t('إضافة المنطقة')} busy={desk.busy || desk.uncertain} onCancel={() => setOpen(false)} onSave={(values, reason) => { const slug = String(values.slug).trim().toLowerCase(); if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new ApiError(400, t('الاسم المختصر حروف إنجليزي صغيرة وأرقام، وبينهم شرطة.')); desk.send('regions', { name: String(values.name).trim(), slug, reason }, t('المنطقة اتضافت.'), load); }}><Field name="name" label={t('اسم المنطقة')} decimal={false} /><Field name="slug" label={t('اسم مختصر بالإنجليزي')} hint={t('زي minya-center')} decimal={false} /></EditForm></section>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title={t('لسه مفيش مناطق')}>{t('ابدأ بإضافة أول منطقة.')}</Empty>}
    <div className="case-grid">{rows?.map(row => <article className="case-card" key={row.id}><header><div><h3>{row.name}</h3><p><bdi dir="ltr">{row.slug}</bdi></p></div><Badge tone={row.isActive ? 'success' : 'neutral'}>{row.isActive ? t('شغالة') : t('مقفولة')}</Badge></header><LivePause session={session} expired={expired} regionId={row.id} /><button aria-expanded={editing === row.id} onClick={() => setEditing(editing === row.id ? '' : row.id)}>{t('حدود المنطقة')}</button>{editing === row.id && <RegionBoundaryEditor session={session} expired={expired} regionId={row.id} />}</article>)}</div></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('المناطق')} roles={['SUPER_ADMIN', 'ADMIN']}>{(session, expired) => <Regions session={session} expired={expired} />}</SessionGate>; }
