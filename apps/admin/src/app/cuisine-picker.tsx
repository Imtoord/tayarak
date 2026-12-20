'use client';
import { msg } from '../l10n/text.mjs';
import { useT } from '../l10n/provider';
import { useEffect, useId, useMemo, useState } from 'react';
import { canAdd, chosenText, cuisines, cuisinesBody, type CuisineId, MAX_CUISINES, parseCuisines, sameCuisines, toggleCuisine } from './cuisines.mjs';
import { accepted } from './management.mjs';
import { usePortalTask } from './portal-task';
import { RecoveryCommands } from './recovery.mjs';
import { Icon } from './ui';
import { ApiError, type WebSession } from './web-session.mjs';

const changedElsewhere = msg('حد تاني غيّر أنواع الأكل قبلك. جبنا اللي اتحفظ، راجعه واحفظ تاني.');
const refused = msg('أنواع الأكل دي مااتقبلتش. اختار لحد 3 من القايمة وجرّب تاني.');

/**
 * «أنواع الأكل في محلك» (design v5): the shop, or an admin for it, picks up to three food types; customers filter the
 * home page by them. The save carries the list as it was read, so somebody else's change in between is refused (409),
 * read again and shown, never silently undone.
 */
export default function CuisinePicker({ session, expired, vendorId, saved, reload, compact = false }: { session: WebSession; expired: () => void; vendorId: string; saved: unknown; reload: () => Promise<void>; compact?: boolean }) {
  const t = useT(), heading = useId();
  const loaded = useMemo(() => parseCuisines(saved), [saved]);
  const [picked, setPicked] = useState<CuisineId[]>(loaded), [done, setDone] = useState(''), [uncertain, setUncertain] = useState(false);
  useEffect(() => { setPicked(loaded); }, [loaded]);
  const { busy, error, run } = usePortalTask(expired);
  const commands = useMemo(() => new RecoveryCommands(session, undefined, accepted), [session]);
  const attempt = (action: () => Promise<unknown>) => { setDone(''); void run(async () => {
    try { await action(); } catch (e) {
      setUncertain(!!commands.pending);
      if (e instanceof ApiError && e.status === 409 && !commands.pending) { await reload().catch(() => {}); throw new ApiError(409, changedElsewhere); }
      if (e instanceof ApiError && e.status === 400) throw new ApiError(400, refused);
      throw e;
    }
    setUncertain(false); await reload(); setDone(msg('أنواع الأكل اتحفظت. العملاء هيلاقوك بيها من الرئيسية.'));
  }); };
  const save = () => attempt(() => commands.send(`vendors/${encodeURIComponent(vendorId)}/cuisines`, cuisinesBody(picked, loaded), 'PATCH'));
  const changed = !sameCuisines(picked, loaded), locked = busy || uncertain;
  return <section className={compact ? 'cuisine-card compact' : 'panel cuisine-card'} aria-labelledby={heading}>
    <header className="cuisine-head"><div><h2 id={heading}>{t('أنواع الأكل في محلك')}</h2>{!compact && <p>{t('العميل بيلاقيك لما يختار النوع ده من الرئيسية. اختار لحد 3.')}</p>}</div><span className="cuisine-count" aria-live="polite">{t(chosenText(picked))}</span></header>
    <div className="cuisine-chips" role="group" aria-label={t('أنواع الأكل في محلك')}>{cuisines.map(row => { const on = picked.includes(row.id); return <button type="button" key={row.id} className="chip" aria-pressed={on} disabled={locked || !canAdd(picked, row.id)} onClick={() => { setDone(''); setPicked(toggleCuisine(picked, row.id)); }}><span className="chip-emoji" aria-hidden="true">{row.emoji}</span>{t(row.label)}{on && <Icon name="tick" />}</button>; })}</div>
    {picked.length >= MAX_CUISINES && changed && <p className="small-note">{t('اخترت 3. شيل نوع علشان تختار غيره.')}</p>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {uncertain && <div className="portal-error"><p>{t('مش متأكدين إن الخطوة الأخيرة اتسجلت. إعادة التأكيد بتبعت نفس الخطوة بالظبط ومش بتكررها.')}</p><button disabled={busy} onClick={() => attempt(() => commands.retry())}>{t('تأكيد نفس الخطوة')}</button></div>}
    {done && !busy && !error && <p role="status" className="portal-success">{t(done)}</p>}
    {changed && !uncertain && <div className="button-row"><button className="primary" disabled={locked} onClick={save}>{busy ? t('ثواني…') : t('حفظ أنواع الأكل')}</button><button type="button" disabled={locked} onClick={() => setPicked(loaded)}>{t('رجوع')}</button></div>}
  </section>;
}
