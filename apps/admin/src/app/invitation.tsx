'use client';
import { useState } from 'react';
import { useT } from '../l10n/provider';
import { invitation } from './accounts.mjs';
import { showOpened } from './into-view';

/** A setup code, shown this once: the message to send to whoever owns the account. */
export default function Invitation({ name, code, onClose }: { name: string; code: string; onClose: () => void }) {
  const t = useT();
  const text = t(invitation(name, code, location.origin)), [copied, setCopied] = useState(false);
  return <section ref={showOpened} className="panel" role="status"><h3>{t('كود تفعيل {name}', { name })}</h3><p>{t('ابعته لصاحب الحساب بنفسك. مش هيظهر تاني، ولو ضاع اعمل كود جديد.')}</p><pre className="invitation">{text}</pre>
    <div className="button-row"><button className="primary" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}>{copied ? t('اتنسخت') : t('نسخ الرسالة')}</button><button onClick={onClose}>{t('خلصت')}</button></div></section>;
}
