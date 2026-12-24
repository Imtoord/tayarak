'use client';
/** The pieces the two quick forms share: the picture buttons, the section chips, what is under «تفاصيل أكتر», and what keeps them on the page. */
import { useT } from '../../l10n/provider';
import { type RefObject, useCallback, useId, useRef, useState } from 'react';
import { useAsk } from '../inline-ask';
import { productSizes } from '../management.mjs';
import { Icon, Segments } from '../ui';

export type Size = keyof typeof productSizes;
export type QuickHold = ReturnType<typeof useQuickHold>;
/** What one of the forms holds: nothing, only pictures of products that are saved already, or something that is not saved. */
export type Held = 'NOTHING' | 'PICTURE' | 'UNSAVED';
/**
 * Whatever would take the quick forms away asks here first. While they save, everything that could is locked (`saving`).
 * What was typed or chosen and is not saved goes only after a question, on top of the forms or at their end, beside the
 * button that was pressed.
 */
export function useQuickHold() {
  const t = useT(), asking = useAsk(), { setAsk } = asking, [saving, setSaving] = useState(false), held = useRef<Record<'one' | 'many', Held>>({ one: 'NOTHING', many: 'NOTHING' });
  const all = () => Object.values(held.current);
  /** Each form says what it holds. A question about something else than what is there now goes away. */
  const onTyped = useCallback((form: 'one' | 'many', now: Held) => { if (held.current[form] !== now) setAsk(null); held.current[form] = now; }, [setAsk]);
  const leave = (at: 'quick-top' | 'quick-end', go: () => void) => all().every(now => now === 'NOTHING') ? go()
    : all().includes('UNSAVED') ? asking.open({ id: at, label: t('اللي ضفته هنا لسه مااتحفظش، ولو سبته هيضيع.'), submit: t('سيبه من غير حفظ'), danger: true, send: go })
      : asking.open({ id: at, label: t('اتحفظ من غير صورة. تقدر تضيف الصورة بعدين من كارت المنتج.'), submit: t('اقفل'), send: go });
  return { asking, saving, setSaving, onTyped, leave };
}
/** Camera or photos. A phone gets both; the camera button is hidden where the pointer is a mouse. The file never leaves as it is: preparePicture redraws it. */
export function PictureButtons({ many = false, chosen, disabled, onFiles, first }: { many?: boolean; chosen: boolean; disabled: boolean; onFiles: (files: File[]) => void; first?: RefObject<HTMLInputElement | null> }) {
  const t = useT(), camera = useId(), photos = useId();
  const take = (input: HTMLInputElement) => { const files = [...input.files ?? []]; input.value = ''; if (files.length) onFiles(files); };
  return <div className="photo-buttons">
    <input id={photos} ref={first} className="visually-hidden" type="file" accept="image/*" multiple={many} disabled={disabled} aria-label={many ? t('صور المنتجات') : t('صورة المنتج')} onChange={event => { take(event.currentTarget); }} />
    <label className={chosen ? 'file-button' : 'file-button photo-main'} htmlFor={photos} aria-disabled={disabled}><Icon name="picture" />{many ? chosen ? t('ضيف صور تانية') : t('اختار الصور') : chosen ? t('غيّر الصورة') : t('اختار صورة')}</label>
    <input id={camera} className="visually-hidden touch-only" type="file" accept="image/*" capture="environment" disabled={disabled} aria-label={t('صوّر المنتج بالكاميرا')} onChange={event => { take(event.currentTarget); }} />
    <label className={chosen ? 'file-button touch-only' : 'file-button photo-main touch-only'} htmlFor={camera} aria-disabled={disabled}><Icon name="camera" />{many ? t('صوّر منتج') : t('صوّر بالكاميرا')}</label></div>;
}
/** The shop's own sections as chips, and one for a new name. */
export function SectionChips({ value, sections, onChange }: { value: string; sections: string[]; onChange: (section: string) => void }) {
  const t = useT(), [typing, setTyping] = useState(false), [all, setAll] = useState(false), title = useId();
  const names = value && !typing && !sections.includes(value) ? [value, ...sections] : sections, shown = all ? names : names.slice(0, 8);
  return <div className="section-chips" role="group" aria-labelledby={title}><span id={title}>{t('القسم (اختياري)')}</span>
    <div>{shown.map(name => <button type="button" className="chip" key={name} aria-pressed={!typing && value === name} onClick={() => { setTyping(false); onChange(value === name && !typing ? '' : name); }}>{name}</button>)}
      {names.length > shown.length && <button type="button" className="chip" onClick={() => setAll(true)}>{t('كل الأقسام ({count})', { count: names.length })}</button>}
      <button type="button" className="chip" aria-pressed={typing} onClick={() => { setTyping(!typing); onChange(''); }}><Icon name="plus" />{t('قسم جديد')}</button></div>
    {typing && <input autoFocus maxLength={60} autoComplete="off" value={value} aria-label={t('اسم القسم الجديد')} placeholder={t('مثلًا: مشروبات')} onChange={event => { onChange(event.target.value); }} />}</div>;
}
/** What a shop rarely changes, with its usual answer: how heavy it is for delivery, and how many there are. */
export function MoreFields({ size, onSize, stock, onStock }: { size: Size; onSize: (size: Size) => void; stock: string; onStock: (stock: string) => void }) {
  const t = useT();
  return <details><summary>{t('تفاصيل أكتر')}</summary><div className="quick-more"><div className="quick-size"><span>{t('حجم المنتج في التوصيل')}</span><Segments label={t('حجم المنتج في التوصيل')} value={size} onChange={onSize} options={(Object.keys(productSizes) as Size[]).map(key => ({ value: key, label: t(productSizes[key].label) }))} />
    <small>{t(productSizes[size].hint)}</small></div>
    <label>{t('الكمية المتاحة')}<input name="stock" inputMode="numeric" dir="ltr" maxLength={7} placeholder="100" autoComplete="off" value={stock} onChange={event => { onStock(event.target.value); }} /><small>{t('لو سبتها فاضية: 100')}</small></label></div></details>;
}
