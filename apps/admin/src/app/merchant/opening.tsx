'use client';
import { useCallback, useEffect, useState } from 'react';
import { accepted, type Branch, parseVendors, preparationSeconds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import { Badge } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

/** Open or close a branch for new orders, and say how long an order takes. */
export default function Opening({ session, expired }: { session: WebSession; expired: () => void }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [branches, setBranches] = useState<Branch[]>([]), [editing, setEditing] = useState(''), [minutes, setMinutes] = useState('');
  const load = useCallback(async () => {
    const all: Branch[] = [];
    for (let cursor = ''; ;) { const page = parseVendors(await session.request(`vendors${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)); all.push(...page.flatMap(vendor => vendor.branches)); if (page.length < 50) break; cursor = page[page.length - 1].id; }
    setBranches(all);
  }, [session]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const send = (branch: Branch, open: boolean, ready?: number) => desk.send(`branches/${branch.id}/opening`, { open, ...(ready === undefined ? {} : { readyInSeconds: ready }) }, ready !== undefined ? 'وقت التجهيز اتحفظ.' : open ? 'الفرع فتح وبيستقبل طلبات.' : 'الفرع قفل، ومش هتيجي طلبات جديدة.', async () => { setEditing(''); await load(); }, 'PATCH');
  // A refusal to close means that orders are still here; the general text would send people in circles.
  const error = desk.error.startsWith('البيانات اتغيّرت') && branches.some(row => row.isActive) ? 'الفرع لسه عنده طلبات. خلّصها الأول وبعدها اقفله.' : desk.error;
  return <details className="panel opening"><summary>فتح وقفل الفروع ووقت التجهيز{branches.some(row => !row.isActive) && ' • في فرع مقفول'}</summary><RecoveryStatus {...desk} error={error} />
    <ul className="branch-list">{branches.map(branch => <li key={branch.id}><div><strong>{branch.label}</strong><span>{branch.readyInSeconds === null ? 'لسه مفيش وقت تجهيز' : `بيجهز في ${Math.ceil(branch.readyInSeconds / 60)} دقيقة`}</span></div><Badge tone={branch.isActive ? 'success' : 'neutral'}>{branch.isActive ? 'فاتح' : 'مقفول'}</Badge>
      {editing === branch.id ? <form className="button-row" onSubmit={event => { event.preventDefault(); let ready: number; try { ready = preparationSeconds(minutes); } catch { return; } send(branch, branch.isActive, ready); }}><label>وقت التجهيز بالدقايق<input value={minutes} onChange={event => setMinutes(event.target.value)} inputMode="numeric" dir="ltr" maxLength={4} required /></label><button className="primary" disabled={locked}>حفظ</button><button type="button" disabled={locked} onClick={() => setEditing('')}>رجوع</button></form>
        : <div className="button-row">{branch.closedByStaff ? <span>قفلته الإدارة. كلّم المساعدة علشان يفتح.</span> : <button disabled={locked} aria-label={`${branch.isActive ? 'قفل' : 'فتح'} ${branch.label}`} onClick={() => send(branch, !branch.isActive)}>{branch.isActive ? 'اقفل الفرع' : 'افتح الفرع'}</button>}<button disabled={locked} aria-label={`وقت تجهيز ${branch.label}`} onClick={() => { setMinutes(branch.readyInSeconds === null ? '' : String(Math.ceil(branch.readyInSeconds / 60))); setEditing(branch.id); }}>وقت التجهيز</button></div>}</li>)}</ul>
    <p className="small-note">خلّص طلبات الفرع قبل ما تقفله.</p></details>;
}
