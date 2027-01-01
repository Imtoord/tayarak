'use client';
import { fill, msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useRef, useState } from 'react';
import { catalogCsv, catalogRows, type CatalogRow, type RefusedRow, rowProblems } from '../catalog-csv.mjs';
import { usePortalTask } from '../portal-task';
import { Badge } from '../ui';
import { ApiError, type WebSession } from '../web-session.mjs';

/**
 * Import a branch's products from a CSV with a preview first, and export them (Phase 3). Nothing is written until the
 * preview is clean and the person gives a reason. A shop's products show at once; only a pharmacy's wait for staff.
 */
type Planned = { line: number; action: 'CREATE' | 'UPDATE' | 'UNCHANGED'; name: string; changes: string[]; needsReview: boolean };
type Preview = { counts: { create: number; update: number; unchanged: number; refused: number; needsReview: number }; planned: Planned[]; refused: RefusedRow[] };
const actions = { CREATE: msg('جديد'), UPDATE: msg('تعديل'), UNCHANGED: msg('زي ما هو') };
/** The server names what changes by field; the file's own column names read better. */
const changeLabels: Record<string, string> = { new: msg('جديد'), name: msg('اسم المنتج'), section: msg('القسم'), description: msg('الوصف'), pricePiasters: msg('السعر بالجنيه'), stockQuantity: msg('الكمية'), isAvailable: msg('متاح') };

export default function ImportPanel({ session, expired, branch, onDone }: { session: WebSession; expired: () => void; branch: string; onDone: () => void }) {
  const t = useT();
  const { busy, error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<CatalogRow[] | null>(null), [preview, setPreview] = useState<Preview | null>(null), [reason, setReason] = useState(''), [note, setNote] = useState(''), [fileError, setFileError] = useState('');
  const base = `branches/${encodeURIComponent(branch)}/catalog`;
  /** One key per file and reason: «احفظ الملف» pressed again after a lost answer gets that answer, not a second import. */
  const key = useRef('');
  /** The service takes 1 MB at once (http.ts): 500 products with very long descriptions are more. */
  const send = (path: string, body: unknown, key?: string) => session.request<Preview>(`${base}/${path}`, { method: 'POST', body, key }).catch(e => { throw e instanceof ApiError && e.status === 413 ? new ApiError(413, msg('الملف كبير على مرة واحدة. قسّمه على ملفين وارفع كل ملف لوحده.')) : e; });
  const download = () => run(async () => {
    const exported = await session.request<Parameters<typeof catalogCsv>[0]>(`${base}/export`);
    const url = URL.createObjectURL(new Blob([catalogCsv(exported)], { type: 'text/csv;charset=utf-8' })), link = document.createElement('a');
    link.href = url; link.download = `tayarak-catalog-${branch}.csv`; link.click(); URL.revokeObjectURL(url);
  });
  const read = async (file: File | undefined) => {
    setPreview(null); setRows(null); setNote(''); setFileError(''); key.current = crypto.randomUUID();
    if (!file) return;
    if (file.size > 2_000_000) { setFileError(msg('الملف أكبر من 2 ميجا.')); return; }
    try { const parsed = catalogRows(await file.text()); setRows(parsed); await run(async () => setPreview(await send('import/preview', { rows: parsed }))); }
    catch (e) { setFileError(e instanceof Error ? fill('الملف مش مقروء: {message}', { message: e.message }) : msg('الملف مش مقروء.')); }
  };
  const apply = () => run(async () => {
    const done = await send('import', { rows, reason: reason.trim() }, key.current);
    const counts = { create: done.counts.create, update: done.counts.update, review: done.counts.needsReview };
    setNote(done.counts.needsReview ? fill('اتحفظ: {create} جديد و{update} تعديل. {review} منهم مستنيين مراجعة الإدارة قبل ما يظهروا للعملاء.', counts) : counts.create && session.actor?.role === 'MERCHANT' ? fill('اتحفظ: {create} جديد و{update} تعديل. الجديد محسوب «خفيف» في التوصيل: لو فيه منتج تقيل، عدّل وزنه.', counts) : fill('اتحفظ: {create} جديد و{update} تعديل.', counts));
    setPreview(null); setRows(null); setReason(''); onDone();
  });
  const clean = preview && !preview.counts.refused && preview.counts.create + preview.counts.update > 0;
  return <details className="panel"><summary>{t('ملف المنتجات (CSV)')}</summary>
    <p className="hint">{t('نزّل منتجات الفرع، عدّل السعر أو الكمية أو الأقسام في Excel، وارفع الملف. هتشوف كل اللي هيتغير قبل ما يتحفظ. سطر من غير «رقم المنتج» بيعمل منتج جديد. أقصى 500 منتج في الملف.')}</p>
    <div className="portal-controls"><button disabled={busy || !branch} onClick={() => void download()}>{t('نزّل منتجات الفرع (CSV)')}</button>
      {/* Emptied on a click: a browser says nothing when the same file is chosen again, which is what a shop does after correcting it. */}
      <label>{t('ارفع ملف')}<input type="file" accept=".csv,text/csv" disabled={busy || !branch} onClick={e => { e.currentTarget.value = ''; }} onChange={e => void read(e.target.files?.[0])} /></label></div>
    {(error || fileError) && <p role="alert" className="portal-error">{t(fileError || error)}</p>}
    {note && <p role="status">{t(note)}</p>}
    {preview && <>
      <p><Badge tone="success">{t('{count} جديد', { count: preview.counts.create })}</Badge> <Badge tone="warning">{t('{count} تعديل', { count: preview.counts.update })}</Badge> <Badge>{t('{count} زي ما هو', { count: preview.counts.unchanged })}</Badge> {preview.counts.refused > 0 && <Badge tone="danger">{t('{count} مرفوض', { count: preview.counts.refused })}</Badge>}</p>
      {preview.refused.length > 0 && <><h4>{t('صلّح السطور دي الأول')}</h4><ul className="line-items">{preview.refused.map(r => <li key={r.line}><span>{t('سطر {line}', { line: r.line + 1 })}</span><span>{rowProblems(r).map(problem => t(problem)).join(' ')}</span></li>)}</ul></>}
      <ul className="line-items">{preview.planned.filter(p => p.action !== 'UNCHANGED').slice(0, 200).map(p => <li key={p.line}><span>{t(actions[p.action])} • {p.name}{p.needsReview && <> <Badge tone="warning">{t('محتاج مراجعة')}</Badge></>}</span><span>{p.changes.map(c => changeLabels[c] ? t(changeLabels[c]) : c).join(t('، '))}</span></li>)}</ul>
      {clean && <div className="portal-controls"><label>{t('سبب التعديل')}<input value={reason} onChange={e => { setReason(e.target.value); key.current = crypto.randomUUID(); }} maxLength={500} /></label><button className="primary" disabled={busy || !reason.trim()} onClick={() => void apply()}>{t('احفظ الملف')}</button></div>}
    </>}
  </details>;
}
