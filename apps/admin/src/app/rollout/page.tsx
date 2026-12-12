'use client';
import { useCallback, useEffect, useState } from 'react';
import RecoveryStatus from '../recovery-status';
import { closedReasons, parseRollout, type Rollout, type RolloutRegion, type ServiceRow, serviceLabels, stateLabel, switchAction } from '../rollout.mjs';
import SessionGate from '../session-gate';
import { Badge, Empty, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

const when = (value: string | null) => value ? new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '';

function Service({ row, canSwitch, busy, onSwitch }: { row: ServiceRow; canSwitch: boolean; busy: boolean; onSwitch: (row: ServiceRow) => void }) {
  const info = serviceLabels[row.service], state = stateLabel(row), action = switchAction(row);
  return <li className="rollout-service">
    <div><strong>{info.label}</strong> <Badge tone={state.tone}>{state.text}</Badge></div>
    {row.closedBy && <p className="small-note">{closedReasons[row.closedBy]}{row.closedBy === 'NOT_IN_SERVER_SETTINGS' && <> (<bdi dir="ltr">{info.setting}</bdi>)</>}</p>}
    {!row.switch.enabled && <p className="small-note">مقفولة من هنا: {row.switch.reason}{row.switch.updatedBy ? ` — ${row.switch.updatedBy}` : ''}{row.switch.updatedAt ? `، ${when(row.switch.updatedAt)}` : ''}</p>}
    {canSwitch && <button disabled={busy} onClick={() => onSwitch(row)}>{action.label}</button>}
  </li>;
}

function RolloutPage({ session, expired }: { session: WebSession; expired: () => void }) {
  const desk = useRecovery(session, expired), { read } = desk, [data, setData] = useState<Rollout | null>(null);
  const load = useCallback(async () => { setData(parseRollout(await session.request('admin/rollout'))); }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const flip = (region: RolloutRegion, row: ServiceRow) => {
    const action = switchAction(row), reason = window.prompt(`${serviceLabels[row.service].label} — ${region.name}\n${action.prompt}`);
    if (!reason?.trim()) return;
    desk.send(`admin/regions/${encodeURIComponent(region.id)}/services/${row.service}`, { enabled: action.enabled, reason: reason.trim(), expectedVersion: row.switch.version }, action.enabled ? 'القفل اتشال.' : 'الخدمة اتقفلت في المنطقة.', load, 'PUT');
  };
  return <><PageHead title="تشغيل الخدمات في المناطق">
    كل خدمة بتتفتح الأول من إعدادات السيرفر بقرار المالك، ومحدش يقدر يفتحها من هنا. جوه ده، المدير العام يقدر يقفل خدمة في منطقة (ويرجّعها) من غير ما السيرفر يتعاد تشغيله. الطلبات المفتوحة بتكمل عادي.
  </PageHead>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && !data.canSwitch && <p className="hint">إنت شايف مناطقك بس. القفل والفتح للمدير العام.</p>}
    {data && <p className="small-note">التغيير بيوصل لكل نسخ السيرفر في خلال {data.cacheSeconds} ثواني، وبيتسجل في سجل المراجعة بالسبب.</p>}
    {data && !data.regions.length && <Empty title="مفيش مناطق">مفيش مناطق تابعة ليك.</Empty>}
    <div className="case-grid">{data?.regions.map(region => <article className="case-card" key={region.id}>
      <header><div><h3>{region.name}</h3><p><bdi dir="ltr">{region.slug}</bdi></p></div><Badge tone={region.isActive ? 'success' : 'neutral'}>{region.isActive ? 'شغالة' : 'مقفولة'}</Badge></header>
      <ul className="rollout-services">{region.services.map(row => <Service key={row.service} row={row} canSwitch={data.canSwitch} busy={desk.busy || desk.uncertain} onSwitch={r => flip(region, r)} />)}</ul>
    </article>)}</div></>;
}
export default function Page() { return <SessionGate title="تشغيل الخدمات" roles={['SUPER_ADMIN', 'ADMIN']}>{(session, expired) => <RolloutPage session={session} expired={expired} />}</SessionGate>; }
