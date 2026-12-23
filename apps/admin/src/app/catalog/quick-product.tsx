'use client';
/**
 * Add products the easy way (owner, 17 and 23 December 2026): the picture first, then name and price; details and the
 * section if wanted; the size for delivery and the quantity wait under «تفاصيل أكتر» with their usual answers. No file, no
 * reason to type, no approval box: staff products show at once, a shop's waits for review. «ضيف كذا منتج» does the same
 * for several pictures at once (quick-many.tsx). Each save keeps its idempotency keys until it succeeds. If only the
 * picture did not arrive, the same keys send it again until something else is typed: that is the next product (menu.mjs).
 */
import { useT } from '../../l10n/provider';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { quickProduct } from '../management.mjs';
import { keysAfterChange, type QuickKeys } from '../menu.mjs';
import { preparePicture } from '../picture.mjs';
import { newKeys, refused, saveQuick, starterSections } from '../quick-save.mjs';
import { Icon } from '../ui';
import { ApiError, type WebSession } from '../web-session.mjs';
import QuickMany from './quick-many';
import { MoreFields, PictureButtons, SectionChips, type Size } from './quick-parts';

type Picture = { blob: Blob; url: string };
const empty = { name: '', price: '', description: '' };

export default function QuickProduct({ session, expired, branch, staff, category, sections, onSaved, onClose }: { session: WebSession; expired: () => void; branch: string; staff: boolean; category?: string; sections: string[]; onSaved: () => void; onClose: () => void }) {
  const t = useT(), box = useRef<HTMLElement>(null);
  const [many, setMany] = useState(false), [section, setSection] = useState(''), names = sections.length ? sections : starterSections(category);
  useEffect(() => { box.current?.scrollIntoView({ block: 'start' }); }, []);
  const shared = { session, expired, branch, staff, sections: names, section, onSection: setSection, onSaved, onClose };
  return <section ref={box} className="panel quick-product"><header><h3>{many ? t('كذا منتج مرة واحدة') : t('منتج جديد')}</h3><button type="button" className="link-button" onClick={() => setMany(!many)}>{many ? t('منتج واحد بس') : t('ضيف كذا منتج مرة واحدة')}</button></header>
    {many ? <QuickMany {...shared} /> : <OneProduct {...shared} />}</section>;
}
export type QuickProps = { session: WebSession; expired: () => void; branch: string; staff: boolean; sections: string[]; section: string; onSection: (section: string) => void; onSaved: () => void; onClose: () => void };

function OneProduct({ session, expired, branch, staff, sections, section, onSection, onSaved, onClose }: QuickProps) {
  const t = useT();
  const [values, setValues] = useState(empty), [size, setSize] = useState<Size>('SMALL'), [stock, setStock] = useState(''), [picture, setPicture] = useState<Picture | null>(null), [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [done, setDone] = useState<{ message: string; url: string } | null>(null);
  const keys = useRef<QuickKeys | null>(null), sent = useRef<Blob | null>(null), held = useRef<HTMLElement | null>(null), start = useRef<HTMLInputElement>(null), turn = useRef(0);
  const urls = useRef<string[]>([]);
  useEffect(() => { const made = urls.current; start.current?.focus({ preventScroll: true }); return () => { made.forEach(url => URL.revokeObjectURL(url)); }; }, []);

  const changed = (field: string) => {
    const saved = keys.current?.id;
    keys.current = keysAfterChange(keys.current, field, () => crypto.randomUUID());
    if (!saved || keys.current) return;
    // The next product starts here, so the picture that did not arrive must not go with it.
    setProblem(''); setPicture(old => old && old.blob === sent.current ? null : old);
  };
  const choose = async ([file]: File[]) => {
    const mine = ++turn.current; setProblem(''); setDrawing(true);
    try {
      const blob = await preparePicture(file); if (mine !== turn.current) return;
      const url = URL.createObjectURL(blob); urls.current.push(url); setPicture({ blob, url }); changed('picture');
    } catch (error) { if (mine === turn.current) setProblem(error instanceof ApiError ? error.message : t('الصورة مااتفتحتش.')); } finally { if (mine === turn.current) setDrawing(false); }
  };
  // The locked form drops the focus: it goes to the picture of the next product, or after a refusal back to where it was.
  useEffect(() => {
    if (busy || !held.current) return;
    (done ? start.current : held.current)?.focus(); held.current = null;
  }, [busy, done]);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setProblem(''); setDone(null);
    let body: ReturnType<typeof quickProduct>;
    try { body = quickProduct({ ...values, section, size, stock }, staff); } catch (error) { setProblem(error instanceof ApiError ? error.message : t('راجع البيانات.')); return; }
    keys.current ??= newKeys(() => crypto.randomUUID()); sent.current = picture?.blob ?? null; held.current = document.activeElement as HTMLElement | null;
    setBusy(true);
    try {
      await saveQuick(session, branch, keys.current, body, picture?.blob);
      setDone({ message: staff ? t('{name} ظهر للعملاء.', { name: body.name }) : t('{name} اتحفظ، وهيظهر للعملاء بعد مراجعة الإدارة.', { name: body.name }), url: picture?.url ?? '' });
      keys.current = null; setValues(empty); setSize('SMALL'); setStock(''); setPicture(null);
      onSaved();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { expired(); return; }
      const kept = !!keys.current?.id; if (kept) onSaved();
      setProblem(kept ? t('المنتج اتحفظ، بس الصورة ماوصلتش. دوس «احفظ المنتج» تاني علشان تبعت الصورة، أو ضيفها من كارت المنتج.') : error instanceof ApiError ? error.message : t('المنتج مااتحفظش. جرّب تاني.'));
      if (refused(error) && !kept) keys.current = null;
    } finally { setBusy(false); }
  };
  const type = (field: keyof typeof empty, value: string) => { setValues(old => ({ ...old, [field]: value })); changed(field); };

  return <form className="edit-form" inert={busy} onSubmit={save}>
    {done && <div role="status" className="quick-done">{done.url ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={done.url} alt="" width={44} height={44} /> : <Icon name="check" />}<div><strong>{t('اتحفظ — ضيف منتج تاني')}</strong><span>{done.message}</span></div></div>}
    <div className="quick-photo" data-empty={!picture || undefined} aria-busy={drawing}>
      {picture ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={picture.url} alt={t('الصورة اللي اخترتها')} /> : <p><Icon name="camera" />{drawing ? t('بنجهّز الصورة…') : t('ابدأ بصورة المنتج')}<small>{t('صورة واضحة للمنتج لوحده.')}</small></p>}
      <PictureButtons chosen={!!picture} disabled={drawing || busy} onFiles={files => void choose(files)} first={start} />
      {picture && <button type="button" className="icon-button" aria-label={t('شيل الصورة')} onClick={() => { setPicture(null); changed('picture'); start.current?.focus(); }}><Icon name="close" /></button>}</div>
    <div className="quick-fields">
      <div className="quick-grid">
        <label>{t('اسم المنتج')}<input name="name" required minLength={2} maxLength={200} autoComplete="off" value={values.name} onChange={event => type('name', event.target.value)} placeholder={t('مثلًا: كشري وسط')} /></label>
        <label>{t('السعر بالجنيه')}<input name="price" required inputMode="decimal" dir="ltr" maxLength={12} autoComplete="off" value={values.price} onChange={event => type('price', event.target.value)} placeholder="30" /></label></div>
      <SectionChips value={section} sections={sections} onChange={name => { onSection(name); changed('section'); }} />
      <label>{t('التفاصيل (اختياري)')}<textarea name="description" maxLength={1000} rows={2} value={values.description} onChange={event => type('description', event.target.value)} placeholder={t('اللي العميل محتاج يعرفه عن المنتج')} /></label>
      <MoreFields size={size} onSize={value => { setSize(value); changed('size'); }} stock={stock} onStock={value => { setStock(value); changed('stock'); }} />
      {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
      <div className="button-row"><button className="primary" disabled={busy || drawing}>{busy ? t('بيتحفظ…') : t('احفظ المنتج')}</button><button type="button" disabled={busy} onClick={onClose}>{t('قفل')}</button></div></div>
  </form>;
}
