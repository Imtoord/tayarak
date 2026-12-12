import { msg } from '../../l10n/text.mjs';
import Preferences from '../../l10n/preferences';
import { serverI18n } from '../../l10n/server';
/** Terms of use (roadmap F6g). DRAFT for legal review before publication. */
export async function generateMetadata() { const { t } = await serverI18n(); return { title: t('الشروط • طيارك') }; }
const terms = [
  msg('الدفع كاش للمندوب عند الاستلام: قيمة المنتجات لكل محل، ورسوم التوصيل منفصلة. مفيش دفع قبل التوصيل.'),
  msg('السعر اللي بيظهر قبل التأكيد هو اللي بتدفعه. لو محل مقدرش يجهّز جزء، مش بتدفع تمنه.'),
  msg('تقدر تلغي قبل ما المندوب يستلم البضاعة. بعد الاستلام، كلّم الدعم.'),
  msg('لو في مشكلة في الطلب بعد التسليم، بلّغ من «طلباتي» وهنراجعها.'),
  msg('الأدوية والمنتجات اللي محتاجة روشتة مش متاحة.'),
  msg('ممنوع استخدام الخدمة لأي حاجة مخالفة للقانون، أو إساءة للمندوبين أو المحلات.'),
  msg('[الاسم القانوني، القانون الحاكم، وطريقة حل النزاعات — يتكمّلوا بعد المراجعة القانونية].'),
];
export default async function Terms() {
  const { t } = await serverI18n();
  return <main className="portal-main"><article className="stops-card" style={{ maxWidth: 760, margin: '32px auto' }}><Preferences />
    <h1>{t('شروط استخدام طيارك')}</h1>
    <p className="portal-error">{t('مسودة لحد المراجعة القانونية.')}</p>
    <ol>{terms.map(term => <li key={term}>{t(term)}</li>)}</ol>
  </article></main>;
}
