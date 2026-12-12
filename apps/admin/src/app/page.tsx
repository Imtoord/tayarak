import { msg } from '../l10n/text.mjs';
import Preferences from '../l10n/preferences';
import { serverI18n } from '../l10n/server';
import Link from 'next/link';
import DispatchDemo from './dispatch-demo';
import { Brand, Icon } from './ui';

const entries = [
  { href: '/overview', icon: 'overview', title: msg('الإدارة والعمليات'), text: msg('المحتاج تدخّل، التوزيع، والمندوبين') },
  { href: '/support', icon: 'chat', title: msg('خدمة العملاء'), text: msg('الرد على طلبات المساعدة والبحث عن طلب') },
  { href: '/recovery', icon: 'returns', title: msg('الإلغاءات والمرتجعات'), text: msg('البضاعة الراجعة والنزاعات') },
  { href: '/merchant', icon: 'store', title: msg('بوابة المحلات'), text: msg('تجهيز الطلبات ومرتجعات الفروع') },
  { href: '/finance', icon: 'ledger', title: msg('المراجعة المحاسبية'), text: msg('تأكيد المدفوعات وكشوف المندوبين') },
];
export default async function Page() {
  const { t } = await serverI18n();
  return <main className="landing"><header className="landing-hero"><div><Brand /><h1>{t('كل رحلة، قدام عينيك.')}</h1><p>{t('محلات كتير، مندوب واحد، ومسار واحد واضح من أول استلام لآخر تسليم.')}</p></div><span className="notice">{t('عرض تجريبي • بيانات مصطنعة بالكامل')}</span><Preferences /></header>
    <nav className="entry-grid" aria-label={t('أقسام البوابة')}>{entries.map(entry => <Link href={entry.href} key={entry.href}><Icon name={entry.icon} /><strong>{t(entry.title)}</strong><span>{t(entry.text)}</span></Link>)}</nav>
    <DispatchDemo /><footer>{t('لا يتم جمع موقع جهازك • لا دفع أو تعيينات حقيقية • الخريطة والشوارع مصطنعة وليست مسارات طرق أو أسعارًا')}</footer></main>;
}
