'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useT } from '../../l10n/provider';
import { useNavCount } from '../ui';

/** The three pages about clinics, with what each holds when this page knows it. */
export default function ClinicTabs({ clinics, complaints = null }: { clinics?: number; complaints?: number | null }) {
  const t = useT(), path = usePathname();
  useNavCount('/clinics/complaints', complaints);
  const link = (href: string, label: string, count?: number | null) => <Link href={href} className="chip" aria-current={path === href ? 'page' : undefined}>{label}{!!count && <> <bdi>{count}</bdi></>}</Link>;
  return <nav className="clinic-tabs" aria-label={t('صفحات العيادات')}>{link('/clinics', t('العيادات'), clinics)}{link('/clinics/usage', t('استخدام العيادات'))}{link('/clinics/complaints', t('شكاوى'), complaints)}</nav>;
}
