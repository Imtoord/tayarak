'use client';
import { useState } from 'react';
import { catalogCsv, catalogRows, type CatalogRow } from '../catalog-csv.mjs';
import { usePortalTask } from '../portal-task';
import { Badge } from '../ui';
import type { WebSession } from '../web-session.mjs';

/**
 * Import a branch's products from a CSV with a preview first, and export them (Phase 3). Nothing is written until the
 * preview is clean and the person gives a reason. A merchant's new products and text changes wait for review again.
 */
type Planned = { line: number; action: 'CREATE' | 'UPDATE' | 'UNCHANGED'; name: string; changes: string[]; needsReview: boolean };
type Preview = { counts: { create: number; update: number; unchanged: number; refused: number; needsReview: number }; planned: Planned[]; refused: { line: number; problems: string[] }[] };
const actions = { CREATE: 'جديد', UPDATE: 'تعديل', UNCHANGED: 'زي ما هو' };

export default function ImportPanel({ session, expired, branch, onDone }: { session: WebSession; expired: () => void; branch: string; onDone: () => void }) {
  const { busy, error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<CatalogRow[] | null>(null), [preview, setPreview] = useState<Preview | null>(null), [reason, setReason] = useState(''), [note, setNote] = useState(''), [fileError, setFileError] = useState('');
  const base = `branches/${encodeURIComponent(branch)}/catalog`;
  const download = () => run(async () => {
    const exported = await session.request<Parameters<typeof catalogCsv>[0]>(`${base}/export`);
    const url = URL.createObjectURL(new Blob([catalogCsv(exported)], { type: 'text/csv;charset=utf-8' })), link = document.createElement('a');
    link.href = url; link.download = `tayarak-catalog-${branch}.csv`; link.click(); URL.revokeObjectURL(url);
  });
  const read = async (file: File | undefined) => {
    setPreview(null); setRows(null); setNote(''); setFileError('');
    if (!file) return;
    if (file.size > 2_000_000) { setFileError('الملف أكبر من 2 ميجا.'); return; }
    try { const parsed = catalogRows(await file.text()); setRows(parsed); await run(async () => setPreview(await session.request<Preview>(`${base}/import/preview`, { method: 'POST', body: { rows: parsed } }))); }
    catch (e) { setFileError(e instanceof Error ? `الملف مش مقروء: ${e.message}` : 'الملف مش مقروء.'); }
  };
  const apply = () => run(async () => {
    const done = await session.request<Preview>(`${base}/import`, { method: 'POST', key: crypto.randomUUID(), body: { rows, reason: reason.trim() } });
    setNote(`اتحفظ: ${done.counts.create} جديد و${done.counts.update} تعديل.${done.counts.needsReview ? ` ${done.counts.needsReview} منهم مستنيين مراجعة الإدارة قبل ما يظهروا للعملاء.` : ''}`);
    setPreview(null); setRows(null); setReason(''); onDone();
  });
  const clean = preview && !preview.counts.refused && preview.counts.create + preview.counts.update > 0;
  return <section className="panel" aria-labelledby="catalog-import"><h3 id="catalog-import">ملف المنتجات (CSV)</h3>
    <p className="hint">نزّل منتجات الفرع، عدّل السعر أو الكمية أو الأقسام في Excel، وارفع الملف. هتشوف كل اللي هيتغير قبل ما يتحفظ. سطر من غير «رقم المنتج» بيعمل منتج جديد. أقصى 500 منتج في الملف.</p>
    <div className="portal-controls"><button disabled={busy || !branch} onClick={() => void download()}>نزّل منتجات الفرع (CSV)</button>
      <label>ارفع ملف<input type="file" accept=".csv,text/csv" disabled={busy || !branch} onChange={e => void read(e.target.files?.[0])} /></label></div>
    {(error || fileError) && <p role="alert" className="portal-error">{fileError || error}</p>}
    {note && <p role="status">{note}</p>}
    {preview && <>
      <p><Badge tone="success">{preview.counts.create} جديد</Badge> <Badge tone="warning">{preview.counts.update} تعديل</Badge> <Badge>{preview.counts.unchanged} زي ما هو</Badge> {preview.counts.refused > 0 && <Badge tone="danger">{preview.counts.refused} مرفوض</Badge>}</p>
      {preview.refused.length > 0 && <><h4>صلّح السطور دي الأول</h4><ul className="line-items">{preview.refused.map(r => <li key={r.line}><span>سطر {r.line + 1}</span><span>{r.problems.join('، ')}</span></li>)}</ul></>}
      <ul className="line-items">{preview.planned.filter(p => p.action !== 'UNCHANGED').slice(0, 200).map(p => <li key={p.line}><span>{actions[p.action]} • {p.name}{p.needsReview && <> <Badge tone="warning">محتاج مراجعة</Badge></>}</span><span>{p.changes.join('، ')}</span></li>)}</ul>
      {clean && <div className="portal-controls"><label>سبب التعديل<input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} /></label><button className="primary" disabled={busy || !reason.trim()} onClick={() => void apply()}>احفظ الملف</button></div>}
    </>}
  </section>;
}
