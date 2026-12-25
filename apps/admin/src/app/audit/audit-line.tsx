'use client';
import { Fragment } from 'react';
import { useI18n } from '../../l10n/provider';
import { roleLabels } from '../accounts.mjs';
import { type AuditRow, auditLabels, entityLabels } from '../insights.mjs';

/** One audited event as a line: who (first letter, name, role), what was done to what, the written reason, and when. */
export default function AuditLine({ row, code = false }: { row: AuditRow; code?: boolean }) {
  const { t, date } = useI18n(), who = row.actorName ?? t('النظام');
  return <li><span className="avatar" aria-hidden="true">{[...who.trim()][0] ?? ''}</span>
    <div><strong>{who}{row.actorRole && <small> ({t(roleLabels[row.actorRole] ?? row.actorRole)})</small>}</strong>
      <span>{t(auditLabels[row.action] ?? row.action)} • {t(entityLabels[row.entityKind] ?? row.entityKind)}</span>
      {row.reason && <p>{row.reason}</p>}
      {code && <span className="audit-code" dir="ltr"><bdi>{row.action.split('_').map((part, i) => <Fragment key={i}>{i > 0 && <>_<wbr /></>}{part}</Fragment>)}</bdi> · <bdi>{row.entityId}</bdi></span>}</div>
    <time dateTime={row.createdAt}>{date(row.createdAt, code ? 'dateTimeSeconds' : 'shortDateTime')}</time></li>;
}
