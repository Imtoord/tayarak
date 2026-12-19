'use client';
import { useT } from '../l10n/provider';
import { type ReactNode, useEffect, useState } from 'react';
import RecoveryStatus from './recovery-status';
import { Empty, Icon, TopBar } from './ui';
import { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';
import { Select } from './select';

/** Most staff cover one region, so there is usually nothing to choose. */
export default function RegionScope({ session, expired, children }: { session: WebSession; expired: () => void; children: (regionId: string) => ReactNode }) {
  const t = useT();
  const desk = useRecovery(session, expired), { read } = desk;
  const [regions, setRegions] = useState<{ id: string; name: string }[] | null>(null), [region, setRegion] = useState('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(async () => { const rows = await session.request<{ id: string; name: string }[]>('regions'); setRegions(rows); if (rows.length === 1) setRegion(rows[0].id); }); }, [session]);
  return <>{!regions && <RecoveryStatus {...desk} />}
    {/* The region sits in the top bar (design v5): a switch when there are more, its name when there is one. */}
    {regions && regions.length > 1 && <TopBar><label className="region-switch"><Icon name="map" /><span className="visually-hidden">{t('المنطقة')}</span><Select value={region} onChange={event => setRegion(event.target.value)}><option value="">{t('اختار المنطقة')}</option>{regions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</Select></label></TopBar>}
    {regions && regions.length === 1 && <TopBar><span className="region-switch single"><Icon name="map" /><span className="visually-hidden">{t('المنطقة')}: </span>{regions[0].name}</span></TopBar>}
    {regions && !region && <Empty title={regions.length ? t('اختار المنطقة الأول') : t('مفيش مناطق مربوطة بحسابك')} />}
    {region && <div className="screen" key={region}>{children(region)}</div>}</>;
}
