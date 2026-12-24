'use client';
import { useEffect, useRef } from 'react';
import { useT } from '../l10n/provider';
import { showPart } from './into-view';
/**
 * Errors and success messages may come from a helper in Arabic, so they are passed through t() here. The answer of the
 * person's own step that went wrong comes into view once, because the button they pressed may be far below it and only
 * «تأكيد نفس الخطوة» opens the page again. A read that fails never moves the page. After a step that was recorded, a
 * read that fails says so beside «اتحفظ» and does not take it away.
 */
export default function RecoveryStatus({ busy, error, uncertain, done, retry, failures = 0 }: { busy: boolean; error: string; uncertain: boolean; done: string; retry: () => void; failures?: number }) {
  const t = useT(), answer = useRef<HTMLDivElement>(null), seen = useRef(0), wrong = !busy && (!!error || uncertain);
  useEffect(() => { if (failures && !wrong) return; if (failures > seen.current) showPart(answer.current); seen.current = failures; }, [failures, wrong]);
  return <div className="status-area"><p className="visually-hidden" role="status">{busy ? t('جاري التحديث…') : t(done)}</p>{busy && <div className="progress" aria-hidden="true" />}
    {done && !busy && <p className="portal-success">{t(done)}</p>}
    {(error || uncertain) && <div ref={answer} className="status-answer">{error && <p role="alert" className="portal-error">{t(error)}</p>}
      {uncertain && <div className="portal-error"><p>{t('مش متأكدين إن الخطوة الأخيرة اتسجلت. إعادة التأكيد بتبعت نفس الخطوة بالظبط ومش بتكررها.')}</p><button disabled={busy} onClick={retry}>{t('تأكيد نفس الخطوة')}</button></div>}</div>}</div>;
}
