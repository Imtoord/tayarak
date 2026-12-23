'use client';
import { useT } from '../../l10n/provider';
import { type FormEvent, useState } from 'react';
import type { Branch } from '../management.mjs';
import { placeFields } from '../place.mjs';
import PlacePicker from '../place-picker';
import type { useRecovery } from '../use-recovery';
import { ApiError, type WebSession } from '../web-session.mjs';

/** The shop puts its own pin: one press in the shop, a look at the map, and save. Riders and delivery prices follow it. */
export default function ShopPlace({ session, branch, desk, reload }: { session: WebSession; branch: Branch; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void> }) {
  const t = useT(), [open, setOpen] = useState(false), [problem, setProblem] = useState(''), locked = desk.busy || desk.uncertain;
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setProblem('');
    try {
      const place = placeFields(new FormData(event.currentTarget).get('place'));
      if (!place) { setProblem(t('حدد المكان الجديد الأول: دوس «خد مكاني الحالي» أو حرّك العلامة.')); return; }
      desk.send(`branches/${branch.id}/place`, place, t('مكان المحل اتحفظ. المندوبين وأسعار التوصيل هيمشوا عليه.'), { done: async () => { setOpen(false); await reload(); } }, 'PATCH');
    } catch (error) { setProblem(error instanceof ApiError ? t(error.message) : t('راجع البيانات.')); }
  };
  if (!open) return <button type="button" disabled={locked} onClick={() => { setProblem(''); setOpen(true); }}>{t('مكان المحل على الخريطة')}<span className="visually-hidden"> • {branch.label}</span></button>;
  return <form className="shop-place" onSubmit={save}><PlacePicker session={session} regionId={branch.regionId} saved={{ lat: Number(branch.latitude), lng: Number(branch.longitude) }} opened />
    {problem && <p role="alert" className="portal-error">{problem}</p>}
    <div className="button-row"><button className="primary" disabled={locked}>{t('احفظ المكان')}</button><button type="button" disabled={locked} onClick={() => setOpen(false)}>{t('رجوع')}</button></div></form>;
}
