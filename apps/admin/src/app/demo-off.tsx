'use client';
import Link from 'next/link';
import { useT } from '../l10n/provider';
import { Empty } from './ui';

/** A demo-only money screen on a server without the demo: where the real money is, instead of an error. */
export default function DemoOff() {
  const t = useT();
  return <Empty icon="wallet" title={t('الصفحة دي للطلبات التجريبية بس')} action={<Link className="button primary" href="/finance/live">{t('افتح عمولات الطلبات الحقيقية')}</Link>}>{t('التجريبي مقفول هنا. فلوس الطلبات الحقيقية وعمولاتها في صفحتها.')}</Empty>;
}
