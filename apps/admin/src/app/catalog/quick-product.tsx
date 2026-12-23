'use client';
/**
 * Add one product at a time (owner, 17 December 2026): name, price, details and, if wanted, a picture. A size band
 * stands in for weight and volume; quantity is under «تفاصيل أكتر». No file, no reason to type, no approval box: staff
 * products show at once, a shop's waits for review. Each save keeps its idempotency keys until it succeeds, so pressing
 * «حفظ» again after a lost answer never makes a second product. If only the picture did not arrive, the same keys send
 * it again until something else is typed: that is the next product (menu.mjs). Nothing can be typed while it saves, or a
 * picture that fails would look like a product that was not saved.
 */
import { useT } from '../../l10n/provider';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { type FormValues, productSizes, quickProduct } from '../management.mjs';
import { keysAfterChange, type QuickKeys } from '../menu.mjs';
import { preparePicture } from '../picture.mjs';
import { Segments } from '../ui';
import { ApiError, type WebSession } from '../web-session.mjs';

type Size = keyof typeof productSizes;

export default function QuickProduct({ session, branch, staff, sections, onSaved, onClose }: { session: WebSession; branch: string; staff: boolean; sections: string[]; onSaved: () => void; onClose: () => void }) {
  const t = useT();
  const [size, setSize] = useState<Size>('SMALL'), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [preview, setPreview] = useState(''), [done, setDone] = useState('');
  const form = useRef<HTMLFormElement>(null), keys = useRef<QuickKeys | null>(null), sent = useRef<File>(undefined), held = useRef<HTMLElement | null>(null), list = useId(), file = useId();

  const show = (chosen?: File) => setPreview(old => { if (old) URL.revokeObjectURL(old); return chosen ? URL.createObjectURL(chosen) : ''; });
  const changed = (field: string) => {
    const saved = keys.current?.id;
    keys.current = keysAfterChange(keys.current, field, () => crypto.randomUUID());
    if (!saved || keys.current) return;
    // The next product starts here, so the picture that did not arrive must not go with it.
    setProblem('');
    const picture = form.current?.elements.namedItem('picture') as HTMLInputElement | null;
    if (picture?.files?.[0] && picture.files[0] === sent.current) { picture.value = ''; show(); }
  };
  // The locked form drops the focus: it goes to the name of the next product, or after a refusal back to where it was.
  useEffect(() => {
    if (busy || !held.current) return;
    (done ? form.current?.querySelector<HTMLElement>('input[name=name]') : held.current)?.focus(); held.current = null;
  }, [busy, done]);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setProblem(''); setDone('');
    const element = event.currentTarget, values: FormValues = { ...Object.fromEntries(new FormData(element)), size };
    let body: Record<string, unknown>;
    try { body = quickProduct(values, staff); } catch (error) { setProblem(error instanceof ApiError ? error.message : t('راجع البيانات.')); return; }
    const picture = (element.elements.namedItem('picture') as HTMLInputElement).files?.[0];
    keys.current ??= { product: crypto.randomUUID(), picture: crypto.randomUUID() }; sent.current = picture; held.current = document.activeElement as HTMLElement | null;
    setBusy(true);
    try {
      if (!keys.current.id) keys.current.id = (await session.request<{ id: string }>(`branches/${encodeURIComponent(branch)}/products`, { method: 'POST', body, key: keys.current.product })).id;
      if (picture) await session.request(`products/${encodeURIComponent(keys.current.id)}/image`, { method: 'POST', picture: await preparePicture(picture), key: keys.current.picture });
      const message = staff ? t('{name} ظهر للعملاء.', { name: String(body.name) }) : t('{name} اتحفظ، وهيظهر للعملاء بعد مراجعة الإدارة.', { name: String(body.name) });
      keys.current = null; element.reset(); setSize('SMALL'); show(); setDone(message);
      onSaved();
    } catch (error) {
      if (keys.current?.id) onSaved();
      setProblem(keys.current?.id ? t('المنتج اتحفظ، بس الصورة ماوصلتش. دوس «حفظ المنتج» تاني علشان تبعت الصورة، أو ضيفها من كارت المنتج.') : error instanceof ApiError ? error.message : t('المنتج مااتحفظش. جرّب تاني.'));
      // A refusal means nothing was kept: the next try is a new request. Anything else may have been kept: reuse the keys.
      if (error instanceof ApiError && [400, 403, 404, 409, 413, 415].includes(error.status) && !keys.current?.id) keys.current = null;
    } finally { setBusy(false); }
  };

  return <section className="panel quick-product"><h3>{t('منتج جديد')}</h3>
    <form ref={form} className="edit-form" inert={busy} onSubmit={save} onChange={event => changed((event.target as unknown as HTMLInputElement).name)}>
      <div className="quick-grid">
        <label>{t('اسم المنتج')}<input name="name" required minLength={2} maxLength={200} autoComplete="off" autoFocus placeholder={t('مثلًا: كشري وسط')} /></label>
        <label>{t('السعر بالجنيه')}<input name="price" required inputMode="decimal" dir="ltr" maxLength={12} autoComplete="off" placeholder="30" /></label>
        <label className="wide">{t('التفاصيل (اختياري)')}<textarea name="description" maxLength={1000} rows={2} placeholder={t('اللي العميل محتاج يعرفه عن المنتج')} /></label>
        <label>{t('القسم (اختياري)')}<input name="section" list={list} maxLength={60} autoComplete="off" placeholder={t('مثلًا: مشروبات')} /><datalist id={list}>{sections.map(name => <option key={name} value={name} />)}</datalist></label>
        <div className="quick-picture"><span>{t('صورة (اختياري)')}</span>
          <div className="quick-picture-row">{preview && /* eslint-disable-next-line @next/next/no-img-element */ <img src={preview} alt="" width={56} height={56} />}
            <label className="button" htmlFor={file}>{preview ? t('غيّر الصورة') : t('اختار صورة')}</label>
            <input id={file} className="visually-hidden" name="picture" type="file" accept="image/*" aria-label={t('صورة المنتج')} onChange={event => show(event.target.files?.[0])} /></div></div>
      </div>
      <div className="quick-size"><Segments label={t('حجم المنتج في التوصيل')} value={size} onChange={value => { setSize(value); changed('size'); }} options={(Object.keys(productSizes) as Size[]).map(key => ({ value: key, label: t(productSizes[key].label) }))} />
        <small>{t(productSizes[size].hint)}</small></div>
      <details><summary>{t('تفاصيل أكتر')}</summary><label>{t('الكمية المتاحة')}<input name="stock" inputMode="numeric" dir="ltr" maxLength={7} placeholder="100" autoComplete="off" /><small>{t('لو سبتها فاضية: 100')}</small></label></details>
      {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
      {done && <p role="status" className="quick-done">{done}</p>}
      <div className="button-row"><button className="primary" disabled={busy}>{busy ? t('بيتحفظ…') : t('حفظ المنتج')}</button><button type="button" disabled={busy} onClick={onClose}>{t('قفل')}</button></div>
    </form></section>;
}
