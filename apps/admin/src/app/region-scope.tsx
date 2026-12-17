'use client';
import { useT } from '../l10n/provider';
import { type ReactNode, useEffect, useState } from 'react';
import RecoveryStatus from './recovery-status';
import { Empty } from './ui';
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
    {regions && regions.length > 1 && <div className="portal-controls"><label>{t('المنطقة')}<Select value={region} onChange={event => setRegion(event.target.value)}><option value="">{t('اختار المنطقة')}</option>{regions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</Select></label></div>}
    {regions && !region && <Empty title={regions.length ? t('اختار المنطقة الأول') : t('مفيش مناطق مربوطة بحسابك')} />}
    {region && <div className="screen" key={region}>{children(region)}</div>}</>;
}
