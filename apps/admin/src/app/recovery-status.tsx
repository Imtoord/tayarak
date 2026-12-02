'use client';
export default function RecoveryStatus({ busy, error, uncertain, done, retry }: { busy: boolean; error: string; uncertain: boolean; done: string; retry: () => void }) {
  return <div className="status-area"><p className="visually-hidden" role="status">{busy ? 'جاري التحديث…' : done}</p>{busy && <div className="progress" aria-hidden="true" />}
    {error && <p role="alert" className="portal-error">{error}</p>}
    {uncertain && <div className="portal-error"><p>مش متأكدين إن الخطوة الأخيرة اتسجلت. إعادة التأكيد بتبعت نفس الخطوة بالظبط ومش بتكررها.</p><button disabled={busy} onClick={retry}>تأكيد نفس الخطوة</button></div>}
    {done && !busy && !error && <p className="portal-success">{done}</p>}</div>;
}
