'use client';
/**
 * Several products at once (owner, 23 December 2026): choose the pictures, then only a name and a price beside each.
 * Every row is saved on its own and says how it went; what did not save stays, and «احفظ» sends only that.
 */
import { useT } from '../../l10n/provider';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { quickProduct } from '../management.mjs';
import { preparePicture } from '../picture.mjs';
import { newKeys, type QuickRow, saveMany, saveQuick } from '../quick-save.mjs';
import { Badge, Icon } from '../ui';
import { ApiError } from '../web-session.mjs';
import { MoreFields, PictureButtons, SectionChips, type Size } from './quick-parts';
import type { QuickProps } from './quick-product';

const most = 20, fresh = () => crypto.randomUUID();

export default function QuickMany({ session, expired, branch, staff, waits, sections, section, onSection, hidden, saving: busy, setSaving: setBusy, onTyped, onSaved, onClose }: QuickProps) {
  const t = useT();
  const [rows, setRows] = useState<QuickRow[]>([]), [size, setSize] = useState<Size>('SMALL'), [stock, setStock] = useState(''), [drawing, setDrawing] = useState(0), [problem, setProblem] = useState(''), [done, setDone] = useState('');
  const list = useRef<HTMLUListElement>(null), live = useRef(true), urls = useRef<string[]>([]);
  useEffect(() => { live.current = true; const made = urls.current; return () => { live.current = false; made.forEach(url => URL.revokeObjectURL(url)); }; }, []);
  const waiting = rows.filter(row => row.state !== 'SAVED'), held = drawing > 0 || waiting.some(row => !row.keys.id) ? 'UNSAVED' : waiting.length ? 'PICTURE' : 'NOTHING';
  useEffect(() => { onTyped('many', held); return () => onTyped('many', 'NOTHING'); }, [onTyped, held]);
  const change = (id: string, next: Partial<QuickRow>) => setRows(old => old.map(row => row.id === id ? { ...row, ...next } : row));
  // Another name or price is another request, unless the product is already saved and only its picture is missing.
  const type = (row: QuickRow, next: Partial<QuickRow>) => change(row.id, { ...next, problem: '', state: 'READY', keys: newKeys(fresh) });
  const again = () => setRows(old => old.map(row => row.keys.id || row.state === 'SAVED' ? row : { ...row, keys: newKeys(fresh) }));
  // The section is chosen for both forms, so it may change while this one is not shown.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { again(); }, [section]);

  const choose = async (files: File[]) => {
    setProblem(''); setDone(''); if (rows.length && !waiting.length) setRows([]);
    const room = most - waiting.length, taken = files.slice(0, room); let unread = 0;
    setDrawing(taken.length);
    // One at a time: a phone has no memory for twenty full photos.
    for (const file of taken) {
      try {
        const picture = await preparePicture(file); if (!live.current) return;
        const url = URL.createObjectURL(picture); urls.current.push(url);
        setRows(old => [...old, { id: fresh(), name: '', price: '', picture, url, keys: newKeys(fresh), state: 'READY', problem: '' }]);
      } catch { unread++; }
      if (!live.current) return; setDrawing(left => left - 1);
    }
    setDrawing(0);
    const notes = [unread ? t('{count} صورة مااتفتحتش أو صغيرة زيادة.', { count: unread }) : '', files.length > room ? t('أقصى حاجة {most} صورة في المرة. احفظ دول وضيف الباقي.', { most }) : ''].filter(Boolean);
    if (notes.length) setProblem(notes.join(' '));
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setProblem(''); setDone('');
    const bodies = new Map<string, Record<string, unknown>>(); let wrong = '';
    for (const row of waiting) {
      if (row.keys.id) { bodies.set(row.id, {}); continue; }
      try { bodies.set(row.id, quickProduct({ name: row.name, price: row.price, section, size, stock }, staff)); } catch (error) { wrong ||= row.id; change(row.id, { problem: error instanceof ApiError ? error.message : t('راجع البيانات.') }); }
    }
    if (wrong) { list.current?.querySelector<HTMLElement>(`[data-row="${wrong}"] input`)?.focus(); return; }
    setBusy(true); const saved = new Set<string>();
    const stopped = await saveMany(waiting, row => saveQuick(session, branch, row.keys, bodies.get(row.id)!, row.picture), (id, next) => { if (next.state === 'SAVED') saved.add(id); if (live.current) change(id, next); }, fresh);
    setBusy(false); if (!live.current) return;
    if (saved.size || waiting.some(row => row.keys.id)) onSaved();
    if (stopped instanceof ApiError && stopped.status === 401) { expired(); return; }
    if (saved.size === waiting.length) setDone(waits ? t('اتحفظ {count} منتج، وهيظهروا للعملاء بعد مراجعة الإدارة.', { count: saved.size }) : t('اتحفظ {count} منتج وظهروا للعملاء.', { count: saved.size }));
    else setProblem(t('اتحفظ {saved} من {total}. اللي مااتحفظش فاضل هنا: صلّحه ودوس «احفظ» تاني.', { saved: saved.size, total: waiting.length }));
  };
  return <form className="edit-form quick-many" hidden={hidden} inert={busy} onSubmit={save}>
    {done && <div role="status" className="quick-done"><Icon name="check" /><div><strong>{done}</strong><span>{t('اختار صور تانية علشان تكمّل.')}</span></div></div>}
    <div className="quick-photo" data-empty={!rows.length || undefined}>{!rows.length && <p><Icon name="picture" />{t('اختار صور المنتجات كلها مرة واحدة')}<small>{t('وبعدها اكتب اسم وسعر جنب كل صورة. لحد {most} صورة.', { most })}</small></p>}
      <PictureButtons many chosen={!!rows.length} disabled={busy || drawing > 0} onFiles={files => void choose(files)} /></div>
    {drawing > 0 && <p role="status" className="small-note">{t('بنجهّز الصور… باقي {count}', { count: drawing })}</p>}
    {!!rows.length && <ul className="quick-rows" ref={list} aria-label={t('المنتجات الجديدة')}>{rows.map((row, index) => { const fixed = row.state === 'SAVED' || !!row.keys.id, number = index + 1;
      return <li key={row.id} data-row={row.id} data-state={row.state}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={row.url} alt={t('صورة رقم {number}', { number })} width={72} height={72} />
        {fixed ? <div className="quick-row-saved"><strong>{row.name}</strong><span><bdi>{t('{price} ج.م', { price: row.price })}</bdi></span></div>
          : <div className="quick-row-fields"><input value={row.name} maxLength={200} autoComplete="off" aria-label={t('اسم المنتج رقم {number}', { number })} placeholder={t('اسم المنتج')} aria-invalid={!!row.problem || undefined} onChange={event => type(row, { name: event.target.value })} />
            <input value={row.price} maxLength={12} inputMode="decimal" dir="ltr" autoComplete="off" aria-label={t('سعر المنتج رقم {number} بالجنيه', { number })} placeholder={t('السعر')} aria-invalid={!!row.problem || undefined} onChange={event => type(row, { price: event.target.value })} /></div>}
        {row.state === 'SAVED' ? <Badge tone="success">{t('اتحفظ')}</Badge> : row.state === 'SAVING' ? <Badge>{t('بيتحفظ…')}</Badge> : row.keys.id ? <Badge tone="warning">{t('اتحفظ من غير صورة')}</Badge>
          : <button type="button" className="icon-button" aria-label={t('شيل المنتج رقم {number}', { number })} onClick={() => setRows(old => old.filter(other => other.id !== row.id))}><Icon name="close" /></button>}
        {row.problem && <p role="alert">{t(row.problem)}</p>}</li>; })}</ul>}
    {!!waiting.length && <><SectionChips value={section} sections={sections} onChange={onSection} />
      <MoreFields size={size} onSize={value => { setSize(value); again(); }} stock={stock} onStock={value => { setStock(value); again(); }} /></>}
    {problem && <p role="alert" className="portal-error">{problem}</p>}
    <div className="button-row">{!!waiting.length && <button className="primary" disabled={busy || drawing > 0}>{busy ? t('بيتحفظ…') : t('احفظ المنتجات ({count})', { count: waiting.length })}</button>}<button type="button" disabled={busy} onClick={onClose}>{t('قفل')}</button></div>
  </form>;
}
