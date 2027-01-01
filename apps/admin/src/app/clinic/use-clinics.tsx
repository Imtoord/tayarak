'use client';
import { useCallback, useState } from 'react';
import { useI18n } from '../../l10n/provider';
import { type Mine, parseMine } from '../clinic.mjs';
import { Select } from '../select';
import type { WebSession } from '../web-session.mjs';

/** The clinic in hand stays in hand while the person moves between the pages. */
let kept = '';
/** The clinics of this account, the one in hand, and its choice when there is more than one. [doctorOnly]: those where the person is the doctor. */
export function useClinics(session: WebSession, doctorOnly = false) {
  const { t } = useI18n(), [clinics, setClinics] = useState<Mine['clinics'] | null>(null), [clinicId, setClinicId] = useState('');
  const find = useCallback(async () => {
    const all = parseMine(await session.request('clinics')).clinics.filter(row => !doctorOnly || row.role === 'DOCTOR'), id = (all.find(row => row.id === kept) ?? all[0])?.id ?? '';
    setClinics(all); setClinicId(id); return id;
  }, [session, doctorOnly]);
  const picker = (onChoose: (id: string) => void, disabled = false) => clinics && clinics.length > 1 && <Select className="topbar-select" aria-label={t('العيادة')} value={clinicId} disabled={disabled} onChange={event => { kept = event.target.value; setClinicId(kept); onChoose(kept); }}>{clinics.map(row => <option key={row.id} value={row.id}>{row.address ? `${row.name} • ${row.address}` : row.name}</option>)}</Select>;
  return { clinics, clinicId, find, picker };
}
