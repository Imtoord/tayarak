import { msg } from '../l10n/text.mjs';

/** Clear words for a refusal whose reason the person can act on. The service's own text is only compared, never shown. */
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
  'This payment is already recorded with the same receipt and amount': msg('الدفعة دي متسجلة قبل كده بنفس الإيصال والمبلغ. لو دي دفعة تانية، اكتب رقم إيصالها هي.'),
  'The shop owes less than this': msg('المبلغ أكتر من اللي على المحل.'),
  'The shop owes less than this now': msg('المحل دفع من ساعة ما الإعفاء اتطلب، والمبلغ بقى أكتر من اللي عليه. ارفضه واطلب إعفاء جديد.'),
  'This is the current percentage already': msg('دي النسبة الشغالة دلوقتي بالفعل.'),
  'The percentage changed; refresh': msg('حد تاني غيّر النسبة قبلك. راجع الجديدة وغيّرها لو لسه محتاج.'),
  'The price changed; refresh': msg('حد تاني غيّر سعر المركبة دي قبلك. راجع الجديد وغيّره لو لسه محتاج.'),
  'Branch location is outside the region boundary': msg('المكان ده بره حدود المنطقة. حرّك العلامة لمكان المحل. لو المكان صح، الإدارة تراجع حدود المنطقة.'),
  'Finish the open orders before moving the shop': msg('الفرع عنده طلبات شغالة. خلّصها الأول وبعدها غيّر المكان.'),
  'This code already exists in this region': msg('الكود ده مستخدم في المنطقة. اختار كود تاني.'),
  'Finish the ride you are on first': msg('المندوب ده معاه مشوار شغال. اختار مندوب تاني.'),
  'This order is already finished': msg('الطلب ده خلص أو اتلغى بالفعل.'),
  // The queue of a clinic (docs/production/CLINICS.md).
  'The queue changed; refresh': msg('الدور اتغيّر من جهاز تاني. جبنا الجديد، راجعه وكمّل.'),
  'The day is full': msg('العدد كمل في اليوم ده.'),
  'The clinic is closed on this day': msg('العيادة مقفولة اليوم ده.'),
  'The clinic does not work on this day': msg('اليوم ده مش يوم شغل في مواعيد العيادة.'),
  'The clinic is done for today': msg('مواعيد النهارده خلصت.'),
  'This day has not come yet': msg('اليوم ده لسه ماجاش.'),
  'This day is over': msg('اليوم ده خلص.'),
  'This day is not over yet': msg('اليوم ده لسه ماخلصش.'),
  'Only the doctor adds past the full number, and only today': msg('العدد كمل. الدكتور بس يقدر يضيف حد زيادة، والنهارده بس.'),
  'This day is closed already': msg('اليوم ده متسجل إجازة بالفعل.'),
  'This day is open already': msg('اليوم ده مفتوح بالفعل.'),
  'This patient is already registered on this phone': msg('الاسم ده متسجل على الرقم ده. اختاره من القايمة.'),
  'Too many patients on this phone': msg('الرقم ده عليه مرضى كتير. اكتب رقم تاني.'),
  'This patient is already in the queue': msg('المريض ده في الدور بالفعل.'),
  'This visit is an examination, not a follow-up': msg('الزيارة دي كشف مش إعادة. مدة الإعادة خلصت أو اتاخدت.'),
  'The price changed; refresh the clinic': msg('الدكتور غيّر السعر. راجع السعر الجديد وضيفه تاني.'),
  'This clinic has no urgent examination': msg('العيادة دي مفيهاش كشف مستعجل. الدكتور يحط سعره من «الأسعار والمواعيد».'),
  'Urgent is for today only': msg('المستعجل للنهارده بس.'),
  'The price can only be lowered': msg('السعر ده أعلى من سعر الزيارة. تقدر تنزّله بس.'),
  'This clinic takes bookings only': msg('العيادة بالحجز بس. ضيفه كحجز وبعدها سجّل إنه وصل.'),
  'This clinic takes people in the order they come': msg('العيادة بأسبقية الحضور، فالمريض بيتضاف لما ييجي.'),
  'The settings changed; refresh': msg('الإعدادات اتغيّرت من جهاز تاني. اللي كتبته لسه هنا، راجعه واحفظ تاني.'),
  // Clinics as staff see them, and a clinic's own people.
  'The clinic is outside the region boundary': msg('المكان ده بره حدود المنطقة. حرّك العلامة لمكان العيادة، أو راجع حدود المنطقة.'),
  'This phone already has a portal account': msg('الرقم ده عليه حساب على البوابة بالفعل. لو ده حساب الدكتور، علّم على «الدكتور عنده حساب» واحفظ تاني.'),
  'No portal account has this phone': msg('مفيش حساب على البوابة بالرقم ده. شيل العلامة من «الدكتور عنده حساب»، أو راجع الرقم.'),
  'This phone already has an account': msg('الرقم ده عليه حساب بالفعل. اكتب رقم تاني.'),
  'Enable the account first': msg('الحساب ده مقفول. افتحه من صفحة الحسابات الأول.'),
  'The clinic changed; refresh': msg('حد تاني غيّر بيانات العيادة قبلك. جبنا الجديد، راجعه واحفظ تاني.'),
  'The doctor has not set prices and hours yet': msg('الدكتور لسه ما حطش الأسعار والمواعيد.'),
  'The clinic has no picture': msg('الصورة اتشالت بالفعل.'),
  'This complaint was answered already': msg('حد تاني رد على الشكوى دي.'),
  'Too many people at this clinic': msg('العيادة عليها موظفين كتير. اقفل حساب حد الأول.'),
  // A pharmacy's invoice (docs/production/PHARMACY_INVOICES.md).
  'The invoice is above the cash-on-delivery limit': msg('إجمالي الفاتورة أعلى من حد الدفع كاش للطلب الواحد.'),
  'The customer already ordered this invoice': msg('العميل طلب الفاتورة دي خلاص، فهي زي ما هي.'),
  'This invoice is already closed': msg('الفاتورة دي اتلغت قبل كده.'),
  'A pharmacy invoice cannot be changed after it was ordered': msg('الفاتورة مينفعش تتغير بعد ما اتطلبت. لو مش هتقدر تجهّزها كلها، ارفض الطلب وابعت فاتورة جديدة.'),
  // «الأقسام والأنواع» (docs/production/SHOP_KINDS.md).
  'There is already a kind of shop of this name': msg('النوع ده موجود قبل كده. اختار اسم تاني.'),
  'This kind of shop was taken down; refresh': msg('النوع ده اتشال. اختار نوع تاني.'),
  'The kind of shop changed; refresh': msg('حد تاني عدّل النوع ده قبلك. راجعه وعدّل تاني.'),
  'The kind of this shop changed; refresh': msg('حد تاني غيّر نوع المحل ده قبلك. راجعه واختار تاني.'),
  'The products of this shop changed; refresh': msg('منتجات المحل اتغيرت. راجعها واختار تاني.'),
  'This section has no products now; refresh': msg('القسم ده مبقاش فيه منتجات.'),
  'The cuisines changed; refresh': msg('حد تاني غيّر أنواع الأكل قبلك. جبنا اللي اتحفظ، راجعه واحفظ تاني.'),
};
/**
 * The same for a 400. An activation checks these password rules before it reads the code, so naming them tells a stranger
 * nothing; a recovery or a password change checks the phone number later, when the person already proved who they are.
 * The length a role needs is not here on purpose: with a guessed setup code it would tell that the code is right
 * (accounts.ts, activationRefused).
 */
const inputs = {
  'Password is too easy to guess': msg('كلمة المرور الجديدة سهلة التخمين. اختار كلمة تانية.'),
  'Password is too easy to guess: use more different characters': msg('كلمة المرور الجديدة حروفها متكررة. استخدم حروف مختلفة أكتر.'),
  'Password must not contain your phone number': msg('كلمة المرور الجديدة فيها رقم موبايلك. اختار كلمة من غيره.'),
  'Password must not contain invisible characters': msg('كلمة المرور الجديدة فيها حروف مش ظاهرة. اكتبها بإيدك من غير نسخ.'),
  'Password must not start or end with a space': msg('كلمة المرور الجديدة في أولها أو آخرها مسافة. اكتبها من غيرها.'),
  'This medicine cannot be sold through the app': msg('في دوا في الفاتورة ممنوع بيعه عن طريق التطبيق. شيله منها.'),
  'Use the 6-character order number or the full phone': msg('اكتب رقم الطلب (6 حروف وأرقام) أو رقم الموبايل كامل.'),
};
/** Nothing was saved: the server had no time for the request (`busy` in the API's database/conflicts.ts), and it may be sent again. */
const busy = msg('السيرفر مشغول دلوقتي ومفيش حاجة اتسجلت. جرّب تاني بعد شوية.');
/** The same for a 429: which kind of waiting it is. */
const waits = {
  'Busy; try again': busy,
  'Too many people are ordering this now; retry shortly': busy,
  'The server is busy and nothing was saved; try again with the same idempotency key': busy,
  'Too many login attempts for this number today; try again tomorrow or reset the password': msg('محاولات كتير النهارده. جرّب بكرة، أو اختار «نسيت كلمة المرور».'),
  'Too many codes from this address; try again later': msg('فيه أكواد كتير اتطلبت من نفس الشبكة. جرّب من بيانات الموبايل، أو بعد ساعة.'),
};
/** The clear text of a refused answer, or null for the usual one. */
export async function refusalText(response) {
  const known = { 400: inputs, 409: texts, 429: waits }[response.status];
  if (!known) return null;
  try { const { message } = await response.json(); return typeof message === 'string' && Object.hasOwn(known, message) ? known[message] : null; } catch { return null; }
}
