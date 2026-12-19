'use client';
import { keepArabic } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { accepted, type Branch, parseVendors, preparationSeconds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import { Badge } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import { Select } from '../select';

/**
 * Open or close a branch for new orders, and say how long an order takes. With [onBranch] it is the short bar on top of
 * the orders: which branch, and one switch.
 */
export default function Opening({ session, expired, branch: chosen = '', onBranch , expanded = false }: { session: WebSession; expired: () => void; branch?: string; onBranch?: (id: string) => void; expanded?: boolean }) {
  const t = useT();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [branches, setBranches] = useState<Branch[]>([]), [editing, setEditing] = useState(''), [minutes, setMinutes] = useState('');
  const load = useCallback(async () => {
    const all: Branch[] = [];
    for (let cursor = ''; ;) { const page = parseVendors(await session.request(`vendors${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)); all.push(...page.flatMap(vendor => vendor.branches)); if (page.length < 50) break; cursor = page[page.length - 1].id; }
    setBranches(all);
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const send = (branch: Branch, open: boolean, ready?: number) => desk.send(`branches/${branch.id}/opening`, { open, ...(ready === undefined ? {} : { readyInSeconds: ready }) }, ready !== undefined ? t('وقت التجهيز اتحفظ.') : open ? t('الفرع فتح وبيستقبل طلبات.') : t('الفرع قفل، ومش هتيجي طلبات جديدة.'), async () => { setEditing(''); await load(); }, 'PATCH');
  // A refusal to close means that orders are still here; the general text would send people in circles.
  const error = desk.error.startsWith(keepArabic('البيانات اتغيّرت')) && branches.some(row => row.isActive) ? t('الفرع لسه عنده طلبات. خلّصها الأول وبعدها اقفله.') : desk.error;
  if (onBranch) {
    const one = branches.length === 1 ? branches[0] : branches.find(row => row.id === chosen);
    return <div className="shop-bar">
      {branches.length > 1 && <label><span className="visually-hidden">{t('الفرع')}</span><Select value={chosen} onChange={event => onBranch(event.target.value)}><option value="">{t('كل الفروع')}</option>{branches.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</Select></label>}
      {one && (one.closedByStaff ? <p>{t('قفلته الإدارة. كلّم المساعدة علشان يفتح.')}</p>
        : <button type="button" role="switch" aria-checked={one.isActive} className="open-switch" disabled={locked} onClick={() => send(one, !one.isActive)}><span className="open-words">{one.isActive ? t('المحل مفتوح وبيستقبل طلبات') : t('المحل مقفول ومش بيستقبل طلبات')}<span className="visually-hidden"> • {one.label}</span></span><span className="knob" aria-hidden="true" /></button>)}
      {!one && branches.length > 1 && <p>{t('{open} مفتوح من {total}', { open: branches.filter(row => row.isActive).length, total: branches.length })}</p>}
      {(error || desk.uncertain) && <RecoveryStatus {...desk} error={error} />}
    </div>;
  }
  return <details className="panel opening" open={expanded || undefined}><summary>{t('فتح وقفل الفروع ووقت التجهيز')}{branches.some(row => !row.isActive) && <> • {t('في فرع مقفول')}</>}</summary><RecoveryStatus {...desk} error={error} />
    <ul className="branch-list">{branches.map(branch => <li key={branch.id}><div><strong>{branch.label}</strong><span>{branch.readyInSeconds === null ? t('لسه مفيش وقت تجهيز') : t('بيجهز في {minutes} دقيقة', { minutes: Math.ceil(branch.readyInSeconds / 60) })}</span></div><Badge tone={branch.isActive ? 'success' : 'neutral'}>{branch.isActive ? t('فاتح') : t('مقفول')}</Badge>
      {editing === branch.id ? <form className="button-row" onSubmit={event => { event.preventDefault(); let ready: number; try { ready = preparationSeconds(minutes); } catch { return; } send(branch, branch.isActive, ready); }}><label>{t('وقت التجهيز بالدقايق')}<input value={minutes} onChange={event => setMinutes(event.target.value)} inputMode="numeric" dir="ltr" maxLength={4} required /></label><button className="primary" disabled={locked}>{t('حفظ')}</button><button type="button" disabled={locked} onClick={() => setEditing('')}>{t('رجوع')}</button></form>
        : <div className="button-row">{branch.closedByStaff ? <span>{t('قفلته الإدارة. كلّم المساعدة علشان يفتح.')}</span> : <button disabled={locked} aria-label={branch.isActive ? t('اقفل فرع {label}', { label: branch.label }) : t('افتح فرع {label}', { label: branch.label })} onClick={() => send(branch, !branch.isActive)}>{branch.isActive ? t('اقفل الفرع') : t('افتح الفرع')}</button>}<button disabled={locked} aria-label={t('وقت تجهيز {label}', { label: branch.label })} onClick={() => { setMinutes(branch.readyInSeconds === null ? '' : String(Math.ceil(branch.readyInSeconds / 60))); setEditing(branch.id); }}>{t('وقت التجهيز')}</button></div>}</li>)}</ul>
    <p className="small-note">{t('خلّص طلبات الفرع قبل ما تقفله.')}</p></details>;
}
