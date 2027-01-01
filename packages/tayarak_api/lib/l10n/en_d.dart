// English for the Arabic texts of the tayarak_api package, part D: the design-v5 shared parts, accounts,
// notifications and support (see ../l10n.dart).
// Keys are the exact Arabic strings passed to tr(); values keep the same {placeholders}.
const enD = <String, String>{
  'حصلت مشكلة': 'Something went wrong',
  'جرّب تاني': 'Try again',
  'جاري التحميل': 'Loading',
  '{stars} من 5 نجوم': '{stars} of 5 stars',
  'التقييم {average} من 5، من {count} تقييم':
      'Rated {average} of 5, from {count} ratings',
  'الإشعارات': 'Notifications',
  'قريت الكل': 'Mark all read',
  // Notice titles, as the service writes them (apps/api: order-notices.ts, dispatch-notices.ts, anything-notices.ts,
  // chat.ts and pharmacy-chat.ts); notifications_test.dart compares the two.
  'عندك تحديث في محادثة طلب': 'New message in an order chat',
  'رسالة جديدة من عميل': 'New message from a customer',
  'رسالة جديدة من المحل': 'New message from the shop',
  'رسالة جديدة من عميل للصيدلية': 'New message from a customer to the pharmacy',
  'رسالة جديدة من الصيدلية': 'New message from the pharmacy',
  'طلب جديد اتسجل': 'New order placed',
  'مندوب قبل الطلب': 'A Rider accepted the order',
  'الطلب اتلغى • راجعه لو فيه فلوس أو بضاعة لسه هترجع':
      'Order cancelled • check it if money or goods are still to come back',
  'طلب تجريبي جديد اتسجل': 'New test order placed',
  'مندوب قبل طلب تجريبي': 'A Rider accepted a test order',
  'في طلب إلغاء للطلب بالكامل • محتاج متابعة':
      'A request to cancel the whole order • needs follow-up',
  'في تحديث على مرتجع فرع • مش تأكيد استرداد فلوس':
      'Update on a return to a shop • not a refund confirmation',
  'في تغيير في منتجات طلب • راجع الطلب':
      'Products of an order changed • check the order',
  'العميل شال منتج من الطلب • راجع المنتجات والإجمالي':
      'The customer removed a product • check the products and the total',
  'في تحديث في تجهيز طلب': 'Update on preparing an order',
  'في تحديث جاهزية لمحل في طلب': 'Update on a shop getting an order ready',
  'اتسجل إعلان تسليم تجريبي من التاجر • راجع سجل الفرع':
      'The merchant declared a test handover • check the branch record',
  'اتسجل تأكيد استلام تجريبي من المندوب • مش تسليم للعميل':
      'The Rider confirmed a test pickup • not a delivery to the customer',
  'ميعاد الطلب المجدول اتغير': 'The scheduled order has a new time',
  'منتج في طلبك المجدول خلص • خدمة العملاء هتكلمك': 'A product in your scheduled order ran out • customer service will call you',
  'المندوب دفع واستلم الطلب • لو ده محصلش قولنا':
      'The Rider paid and took the order • tell us if that did not happen',
  'المندوب سجّل إنك رجّعتله فلوس بضاعة ملغية • أكّد أو اعترض':
      'The Rider recorded your refund for cancelled goods • confirm or object',
  'المندوب استلم الطلب من المحل': 'The Rider picked the order up from the shop',
  'طلبك اتسلّم • أكّد الاستلام أو قول لو في مشكلة':
      'Your order was delivered • confirm it or tell us about a problem',
  'المحل قبل طلبك وبيجهّزه • شوف هيبقى جاهز إمتى':
      'The shop accepted your order • see when it will be ready',
  'طلبك جاهز، تعالى استلمه': 'Your order is ready, come and collect it',
  'استلمت طلبك من المحل • شكرًا':
      'You collected your order from the shop • thank you',
  'المحل لغى طلبك علشان محدش جه يستلمه':
      'The shop cancelled your order because nobody came to collect it',
  'المندوب استلم الطرد وفي الطريق للمستلم':
      'The Rider has the parcel and is on the way to the recipient',
  'الطرد اتسلّم للمستلم': 'The parcel was delivered to the recipient',
  'المستلم مكانش موجود • المندوب راجعلك بالطرد':
      'The recipient was not there • the Rider is bringing the parcel back',
  'عندك طلب مشوار جديد • راجعه وقرّر':
      'New ride request • look at it and decide',
  'مندوب قبل مشوارك وجايلك': 'A Rider accepted your ride and is coming',
  'المندوب وصل ومستنيك عند نقطة الركوب':
      'The Rider is waiting for you at the pickup point',
  'مشوارك بدأ • لو مركبتش كلّم الدعم':
      'Your ride started • if you are not in it, contact support',
  'مشوارك خلص • قيّم المندوب': 'Your ride is over • rate the Rider',
  'المشوار اتلغى': 'Ride cancelled',
  'المندوب اعتذر عن المشوار • بندوّرلك على مندوب تاني':
      'The Rider dropped the ride • we are finding you another one',
  'المشوار ده اتقبل من مندوب تاني': 'Another Rider took this ride',
  'طلب محتاج مساعدة الإدارة في التوزيع': 'An order needs help with dispatch',
  'عندك عرض طلب جديد • راجعه وقرّر': 'New order offer • look at it and decide',
  'اتسجل قبولك للعرض': 'You accepted the offer',
  'اتسجل رفضك للعرض': 'You declined the offer',
  'وقت العرض خلص': 'The offer ran out of time',
  'العرض اتقفل أو اتسحب': 'The offer was closed or withdrawn',
  'طلب تجريبي محتاج مساعدة الإدارة في التوزيع':
      'A test order needs help with dispatch',
  'عندك عرض طلب تجريبي • راجع المتاح قبل القبول':
      'New test order offer • check it before you accept',
  'اتسجل قبول عرض تجريبي': 'Test offer accepted',
  'اتسجل رفض عرض تجريبي': 'Test offer declined',
  'انتهت مدة عرض تجريبي': 'A test offer ran out of time',
  'عرض تجريبي اتقفل أو اتسحب': 'A test offer was closed or withdrawn',
  'مندوب قبل طلبك وهيشتريه': 'A Rider accepted your request and will buy it',
  'طلب «اطلب أي حاجة» جديد قريب منك • راجعه وقرّر':
      'New "Order anything" request near you • look at it and decide',
  'اتعيّن عليك طلب «اطلب أي حاجة» جديد':
      'You were assigned a new "Order anything" request',
  'المندوب ساب طلبك • بندوّر على مندوب تاني':
      'The Rider gave your request back • we are finding another one',
  'المندوب محتاج يزوّد حد المشتريات • ردّ عليه':
      'The Rider needs a higher spending limit • answer them',
  'العميل ردّ على طلب زيادة حد المشتريات':
      'The customer answered about the spending limit',
  'المندوب اشترى طلبك وجاي في الطريق':
      'The Rider bought your items and is on the way',
  'طلب «اطلب أي حاجة» اتلغى': 'An "Order anything" request was cancelled',
  'عندك رسالة جديدة في طلب «اطلب أي حاجة»':
      'New message in an "Order anything" request',
  'الخطوة {step} من {total}': 'Step {step} of {total}',
  'اكتب الكود': 'Enter the code',
  'كود التفعيل': 'Activation code',
  'رقم موبايلك': 'Your mobile number',
  'إيميلك': 'Your email',
  'بعتنا الكود على {phone}.': 'We sent the code to {phone}.',
  'اسمك وكلمة المرور': 'Your name and password',
  'الكود 6 أرقام.': 'The code is 6 digits.',
  'الاسم': 'Name',
  'تغيير': 'Change',
  'بعد تغيير كلمة المرور، الأجهزة التانية بتخرج من حسابك.':
      'After you change the password, your other devices are signed out.',
};
