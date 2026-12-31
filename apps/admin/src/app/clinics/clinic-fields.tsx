'use client';
import { useId, useState } from 'react';
import { useT } from '../../l10n/provider';
import { type AdminClinic, specialties, specialtyOf } from '../clinics.mjs';
import { localPhone } from '../clinic.mjs';
import { preparePicture } from '../picture.mjs';
import { Icon } from '../ui';
import { Select } from '../select';

/** The specialty's picture in a soft square, beside the clinic's name everywhere in the portal. */
export function Mark({ specialty }: { specialty: string }) {
  const { mark, tone } = specialtyOf(specialty);
  return <span className="clinic-mark" data-tone={tone} aria-hidden="true">{mark}</span>;
}
/** What patients read about the clinic. The prices and the hours are the doctor's own. */
export function ClinicFields({ clinic }: { clinic?: AdminClinic }) {
  const t = useT();
  return <><label>{t('اسم الدكتور')}<input name="doctorName" defaultValue={clinic?.doctorName} required maxLength={80} autoComplete="off" placeholder={t('د. سامح منصور')} /></label>
    <label>{t('التخصص')}<Select name="specialty" required defaultValue={clinic?.specialty ?? ''}><option value="" disabled>{t('اختار التخصص')}</option>{Object.entries(specialties).map(([value, row]) => <option key={value} value={value}>{t(row.label)}</option>)}</Select></label>
    <label>{t('اللقب (اختياري)')}<input name="title" defaultValue={clinic?.title ?? ''} maxLength={80} autoComplete="off" placeholder={t('أخصائي الباطنة والسكر')} /></label>
    <label>{t('تليفون العيادة')}<input name="phone" type="tel" dir="ltr" defaultValue={clinic?.phone ? localPhone(clinic.phone) : undefined} required maxLength={20} autoComplete="off" placeholder="01…" /></label></>;
}
/** The clinic's picture: a square of what is there now, and one button to choose another. */
export function PictureField({ src, name, busy, onPicture, onRemove }: { src: string | null; name: string; busy: boolean; onPicture: (prepare: () => Promise<Blob>) => void; onRemove?: () => void }) {
  const t = useT(), input = useId();
  return <div className="clinic-picture">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {src ? <img src={src} alt={name ? t('صورة عيادة {name}', { name }) : t('صورة العيادة')} width={72} height={72} /> : <span className="no-picture"><Icon name="camera" /></span>}
    <input id={input} type="file" accept="image/*" className="visually-hidden" disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onPicture(() => preparePicture(file, 'square')); }} />
    <label htmlFor={input} className="file-button outline" aria-disabled={busy}><Icon name="camera" />{src ? t('غيّر الصورة') : t('صورة العيادة')}</label>
    {src && onRemove && <button type="button" className="link-button" disabled={busy} onClick={onRemove}>{t('شيل الصورة')}</button>}</div>;
}
/** The doctor's sign-in: a new account with a code, or the account the doctor already has. */
export function DoctorFields({ asked }: { asked: boolean }) {
  const t = useT(), [known, setKnown] = useState(false);
  return <><label>{t('موبايل الدكتور')}<input name="doctorPhone" type="tel" dir="ltr" required maxLength={20} autoComplete="off" placeholder="01…" /></label>
    {!known && <label>{t('الإيميل (اختياري)')}<input name="doctorEmail" type="email" dir="ltr" maxLength={254} autoComplete="off" placeholder="name@example.com" /></label>}
    {(asked || known) && <label className="check"><input type="checkbox" name="existingAccount" checked={known} onChange={event => setKnown(event.target.checked)} />{t('الدكتور عنده حساب محل أو عيادة على البوابة، ويدخل بيه')}</label>}
    <p className="quiet-note">{known ? t('هيدخل بنفس الموبايل وكلمة المرور بتاعته، وبعدها يحط الأسعار والمواعيد.') : t('هيوصله كود يعمل بيه كلمة المرور، وبعدها يحط الأسعار والمواعيد بنفسه.')}</p></>;
}
