'use client';
import { useT } from '../l10n/provider';
/** Errors and success messages may come from a helper in Arabic, so they are passed through t() here. */
export default function RecoveryStatus({ busy, error, uncertain, done, retry }: { busy: boolean; error: string; uncertain: boolean; done: string; retry: () => void }) {
  const t = useT();
  return <div className="status-area"><p className="visually-hidden" role="status">{busy ? t('جاري التحديث…') : t(done)}</p>{busy && <div className="progress" aria-hidden="true" />}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {uncertain && <div className="portal-error"><p>{t('مش متأكدين إن الخطوة الأخيرة اتسجلت. إعادة التأكيد بتبعت نفس الخطوة بالظبط ومش بتكررها.')}</p><button disabled={busy} onClick={retry}>{t('تأكيد نفس الخطوة')}</button></div>}
    {done && !busy && !error && <p className="portal-success">{t(done)}</p>}</div>;
}
