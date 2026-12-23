'use client';
import { Fragment, type ReactNode } from 'react';
import { useI18n } from '../../l10n/provider';
import { describeRule, fundingLabels, merchantAnswers, type Promotion, promotionKinds, promotionStates } from '../promotions.mjs';
import { placeName } from '../names.mjs';
import { Badge, RowOpen } from '../ui';

/**
 * The discount codes as a table (design v5, picture 23): code, discount, who carries it, its dates, how many times it
 * was used, and its state. With [detail] a row opens the screen's own tools under it; without it the table only reads.
 */
export default function CouponTable({ rows, caption, opened, onToggle, detail }: { rows: Promotion[]; caption: string; opened?: string; onToggle?: (id: string) => void; detail?: (row: Promotion) => ReactNode }) {
  const { t, date } = useI18n(), columns = onToggle ? 7 : 6;
  return <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{caption}</caption>
    <thead><tr><th scope="col">{t('الكود')}</th><th scope="col">{t('الخصم')}</th><th scope="col">{t('مين يتحمله')}</th><th scope="col">{t('المدة')}</th><th scope="col">{t('اتستخدم')}</th><th scope="col">{t('الحالة')}</th>{onToggle && <th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th>}</tr></thead>
    <tbody>{rows.map(row => { const state = promotionStates[row.status], open = opened === row.id; return <Fragment key={row.id}><tr data-current={open || undefined}>
      <td><strong dir="ltr">{row.code}</strong></td>
      <td className="cell-wide">{t(promotionKinds[row.kind])}<small>{t(describeRule(row))}</small></td>
      <td>{t(fundingLabels[row.funding])}{row.branchLabel && <small>{placeName(row.vendorName, row.branchLabel)}</small>}{row.funding === 'MERCHANT' && <small><Badge tone={row.merchantAnswer ? merchantAnswers[row.merchantAnswer].tone : 'warning'}>{row.merchantAnswer ? t(merchantAnswers[row.merchantAnswer].label) : t('مستني رد المحل')}</Badge></small>}</td>
      <td data-label={t('المدة')} className="muted">{date(row.startsAt, 'shortDateTime')}<small>{t('لحد {to}', { to: date(row.endsAt, 'shortDateTime') })}</small></td>
      <td data-label={t('اتستخدم')}>{t('{used} من {total}', { used: row.redeemedCount, total: row.totalLimit })}</td>
      <td><Badge tone={state.tone}>{t(state.label)}</Badge></td>
      {onToggle && <td className="cell-actions"><RowOpen open={open} label={t('تفاصيل كود {code}', { code: row.code })} onClick={() => onToggle(row.id)} /></td>}</tr>
      {open && detail && <tr className="row-detail"><td colSpan={columns}>{detail(row)}</td></tr>}</Fragment>; })}</tbody></table></div>;
}
