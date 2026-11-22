import DispatchDemo from './dispatch-demo';
import Link from 'next/link';
export default function Page() {
  return <main className="shell"><header className="header"><div><div className="eyebrow">TAYARAK / OPERATIONS</div><h1>طيارك<span>غرفة العمليات</span></h1></div><span className="notice">DEMO • بيانات مصطنعة بالكامل</span></header><section className="intro"><div><h2>كل رحلة، قدام عينيك.</h2><p>تابع تجربة مسار متعدد المحلات والعملاء. الحركة والعروض هنا محاكاة محلية، بدون اتصال بعملاء أو أموال.</p></div><div className="pilot">بيئة المعاينة<span>الطلبات الحقيقية غير مفعّلة</span></div></section><nav className="portal-links"><Link href="/operations">دخول الإدارة والعمليات</Link><Link href="/support">مراجعة البلاغات</Link><Link href="/merchant">دخول المحلات</Link></nav><DispatchDemo /><footer>لا يتم جمع موقع جهازك • لا توجد بيانات شخصية • لا دفع أو تعيينات حقيقية • الخريطة والشوارع مخترعة وليست مسارات طرق أو أسعارًا</footer></main>;
}
