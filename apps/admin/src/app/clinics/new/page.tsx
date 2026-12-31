'use client';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { msg } from '../../../l10n/text.mjs';
import { useT } from '../../../l10n/provider';
import { clinicBody, doctorBody } from '../../clinics.mjs';
import Invitation from '../../invitation';
import { accepted } from '../../management.mjs';
import PlacePicker from '../../place-picker';
import RecoveryStatus from '../../recovery-status';
import RegionScope from '../../region-scope';
import SessionGate from '../../session-gate';
import { Icon } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';
import { ClinicFields, DoctorFields, PictureField } from '../clinic-fields';

/** «عيادة جديدة»: the clinic and its doctor's account in one form. It stays closed until staff switch it on. */
export default function Page() {
  return <SessionGate title={msg('عيادة جديدة')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <NewClinic session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>;
}
type Made = { id: string; doctorId: string; needsCode: boolean };
type Saved = { name: string; code: string | null; emailed: boolean; codeFailed: boolean; pictureFailed: boolean };

function NewClinic({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT(), desk = useRecovery(session, expired, accepted), locked = desk.busy || desk.uncertain;
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null), [problem, setProblem] = useState(''), [asked, setAsked] = useState(false), [saved, setSaved] = useState<Saved | null>(null), [shown, setShown] = useState(false), url = useRef('');
  useEffect(() => () => { if (url.current) URL.revokeObjectURL(url.current); }, []);
  const choose = async (prepare: () => Promise<Blob>) => { setProblem(''); try { const blob = await prepare(); if (url.current) URL.revokeObjectURL(url.current); url.current = URL.createObjectURL(blob); setPicture({ blob, url: url.current }); } catch (error) { setProblem(error instanceof Error ? error.message : msg('الصورة مااتفتحتش.')); } };
  // The clinic is saved by now: a picture or a code that fails is said, and is one press away on the clinic's own row.
  const finish = async (made: Made, name: string) => {
    const result: Saved = { name, code: null, emailed: false, codeFailed: false, pictureFailed: false };
    if (made.needsCode) try { const code = await session.request<{ emailed: boolean; setupCode?: string }>(`admin/clinics/${made.id}/doctors/${made.doctorId}/code`, { method: 'POST', body: {} }); result.code = code.setupCode ?? null; result.emailed = code.emailed; } catch { result.codeFailed = true; }
    if (picture) try { await session.request(`admin/clinics/${made.id}/image`, { method: 'POST', key: crypto.randomUUID(), picture: picture.blob }); } catch { result.pictureFailed = true; }
    setSaved(result);
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setProblem('');
    const form = event.currentTarget, values: Record<string, unknown> = { ...Object.fromEntries(new FormData(form)), existingAccount: form.querySelector<HTMLInputElement>('[name=existingAccount]')?.checked === true };
    let body; try { body = { ...clinicBody(values), ...doctorBody(values) }; } catch (error) { setProblem(error instanceof Error ? error.message : msg('راجع البيانات.')); return; }
    // A phone that has an account already is refused once; then the form asks whether the doctor signs in with it.
    desk.send(`admin/regions/${encodeURIComponent(region)}/clinics`, body, '', { done: answer => finish(answer as Made, String(body.doctorName)), reload: async () => setAsked(true) });
  };
  if (saved) return <><section className="panel clinic-saved" role="status"><Icon name="check" /><h2>{t('عيادة {name} اتحفظت', { name: saved.name })}</h2>
      <p>{t('لسه مقفولة. أول ما الدكتور يحط الأسعار والمواعيد، شغّلها من صفحة العيادات.')}</p>
      {saved.emailed && <p>{t('كود التفعيل اتبعت على إيميل الدكتور.')}</p>}
      {saved.codeFailed && <p className="warn-text">{t('كود التفعيل ما طلعش. اعمله من تفاصيل العيادة.')}</p>}
      {saved.pictureFailed && <p className="warn-text">{t('الصورة ما اترفعتش. ضيفها من تفاصيل العيادة.')}</p>}
      {(!saved.code || shown) && <div className="button-row"><Link className="button primary" href="/clinics">{t('رجوع للعيادات')}</Link></div>}</section>
    {saved.code && !shown && <Invitation name={saved.name} code={saved.code} onClose={() => setShown(true)} />}</>;
  return <><RecoveryStatus {...desk} error={problem || desk.error} />
    <form className="clinic-form" onSubmit={save}><div className="clinic-form-side">
      <section className="panel" aria-labelledby="new-clinic"><h2 id="new-clinic">{t('العيادة')}</h2><div className="field-grid"><ClinicFields /></div><PictureField src={picture?.url ?? null} name="" busy={locked} onPicture={prepare => void choose(prepare)} /></section>
      <section className="panel" aria-labelledby="new-doctor"><h2 id="new-doctor">{t('حساب الدكتور')}</h2><div className="field-grid"><DoctorFields asked={asked} /></div></section></div>
    <section className="panel" aria-labelledby="new-place"><h2 id="new-place">{t('المكان')}</h2><label>{t('العنوان')}<input name="addressText" required maxLength={200} autoComplete="off" placeholder={t('شارع الجمهورية، فوق صيدلية النور')} /></label><PlacePicker session={session} regionId={region} kind="clinic" /></section>
    <div className="clinic-form-end"><button className="primary" disabled={locked}>{t('احفظ العيادة')}</button><Link className="button" href="/clinics">{t('رجوع')}</Link><p className="small-note">{t('هتفضل مقفولة لحد ما تشغّلها')}</p></div></form></>;
}
