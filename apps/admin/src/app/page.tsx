const sections = [
  { title: 'الطلبات', detail: 'أوردر رئيسي + طلبات فرعية لكل محل' },
  { title: 'المندوبون', detail: 'حالة الحساب، نوع المركبة، الرحلات والعمولات' },
  { title: 'المحلات', detail: 'مطاعم وصيدليات وسوبر ماركت ومخابز' },
  { title: 'التسعير', detail: 'سعر مختلف لكل مركبة حسب المنطقة والمسافة' },
  { title: 'المرتجعات', detail: 'متابعة استرداد أموال المندوب من المحلات' },
  { title: 'المحاسبة', detail: 'تسوية عمولات أسبوعية أو شهرية' },
];

export default function Page() {
  return <main className="shell">
    <header className="header">
      <div><div className="eyebrow">Tayarak • Admin foundation</div><h1>لوحة إدارة طيارك</h1><p>مشروع خدمات محلية متعدد المحلات والمندوبين</p></div>
      <span className="notice">مرحلة التأسيس — بدون بيانات حية</span>
    </header>
    <section className="hero">
      <h2>جاهزين نبدأ التطوير</h2>
      <p>دي واجهة تأسيسية فقط. التحكم الحقيقي في الحسابات والطلبات والتسعير هيتنفذ ضمن المراحل المسجلة في PLANS.md.</p>
    </section>
    <section className="grid">{sections.map(section => <article className="tile" key={section.title}><h3>{section.title}</h3><p>{section.detail}</p><span>قيد التطوير</span></article>)}</section>
    <footer>بيانات تجريبية غير مستخدمة • لا يوجد اتصال بعملاء أو تجار حقيقيين</footer>
  </main>;
}
