import { msg } from '../l10n/text.mjs';

/** Clear words for a refusal (409) whose reason the person can act on. The service's own text is only compared, never shown. */
const texts = {
  'Order is frozen or not ready for merchant preparation': msg('الطلب ده بيتلغى أو اتلغى، فمفيش تجهيز عليه.'),
  'This order is being cancelled or disputed': msg('الطلب ده بيتلغى أو فيه مشكلة بتتراجع، فمينفعش يكمّل.'),
  'Give the Rider the money back and confirm it first': msg('رجّع للمندوب فلوسه وأكّد إنها رجعت الأول، وبعدها سجّل إن البضاعة رجعت.'),
  'The Rider already paid for these goods; record a refund first': msg('المندوب دفع تمن البضاعة دي. كلّم خدمة العملاء يلغوا الطلب، وبعدها رجّعله فلوسه.'),
  'Confirm the Rider\'s payment first': msg('أكّد إنك استلمت فلوس المندوب الأول.'),
  'Only a cancelled or returned shop part comes back': msg('الطلب ده مش ملغي، فمفيش بضاعة راجعة.'),
  'A product change is waiting for the customer; it must be answered first': msg('في تغيير في المنتجات مستني رد العميل. استنى رده قبل ما تخلّص التجهيز.'),
  'Finish an open request first': msg('عندك 5 طلبات مساعدة مفتوحة. كمّل في واحد منهم أو اقفله الأول.'),
  'Open a new request': msg('طلب المساعدة ده قديم. افتح طلب جديد.'),
  // Forms for something new: an account, a shop, a branch, a region, a promotion.
  'Resource already exists': msg('البيانات دي متسجلة قبل كده، زي رقم الموبايل أو الاسم المختصر. راجعها.'),
  'This email is already on another account': msg('الإيميل ده على حساب تاني.'),
  'Branch location is outside the region boundary': msg('مكان الفرع بره حدود المنطقة. راجع خط العرض وخط الطول.'),
  'This code already exists in this region': msg('الكود ده مستخدم في المنطقة. اختار كود تاني.'),
  'This order is already finished': msg('الطلب ده خلص أو اتلغى بالفعل.'),
  'The cuisines changed; refresh': msg('حد تاني غيّر أنواع الأكل قبلك. جبنا اللي اتحفظ، راجعه واحفظ تاني.'),
};
/** The clear text of a refused answer, or null for the usual one. */
export async function refusalText(response) {
  if (response.status !== 409) return null;
  try { const { message } = await response.json(); return typeof message === 'string' && Object.hasOwn(texts, message) ? texts[message] : null; } catch { return null; }
}
