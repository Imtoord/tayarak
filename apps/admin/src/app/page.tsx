import Link from 'next/link';
import DispatchDemo from './dispatch-demo';
import { Brand, Icon } from './ui';

const entries = [
  { href: '/overview', icon: 'overview', title: 'الإدارة والعمليات', text: 'المحتاج تدخّل، التوزيع، والمندوبين' },
  { href: '/support', icon: 'chat', title: 'خدمة العملاء', text: 'الرد على طلبات المساعدة والبحث عن طلب' },
  { href: '/recovery', icon: 'returns', title: 'الإلغاءات والمرتجعات', text: 'البضاعة الراجعة والنزاعات' },
  { href: '/merchant', icon: 'store', title: 'بوابة المحلات', text: 'تجهيز الطلبات ومرتجعات الفروع' },
  { href: '/finance', icon: 'ledger', title: 'المراجعة المحاسبية', text: 'تأكيد المدفوعات وكشوف المندوبين' },
];
export default function Page() {
  return <main className="landing"><header className="landing-hero"><div><Brand /><h1>كل رحلة، قدام عينيك.</h1><p>محلات كتير، مندوب واحد، ومسار واحد واضح من أول استلام لآخر تسليم.</p></div><span className="notice">عرض تجريبي • بيانات مصطنعة بالكامل</span></header>
    <nav className="entry-grid" aria-label="أقسام البوابة">{entries.map(entry => <Link href={entry.href} key={entry.href}><Icon name={entry.icon} /><strong>{entry.title}</strong><span>{entry.text}</span></Link>)}</nav>
    <DispatchDemo /><footer>لا يتم جمع موقع جهازك • لا دفع أو تعيينات حقيقية • الخريطة والشوارع مصطنعة وليست مسارات طرق أو أسعارًا</footer></main>;
}
