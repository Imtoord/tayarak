// English for the Arabic texts of the tayarak_api package, part A (see ../l10n.dart).
// Keys are the exact Arabic strings passed to tr(); values keep the same {placeholders}.
const enA = <String, String>{
  // accounts.dart
  'كلمة المرور الحالية غلط.': 'Your current password is wrong.',
  'اتبعت كود قريب. استنى دقيقة وجرّب تاني.':
      'A code was sent recently. Wait a minute and try again.',
  'رسايل الموبايل مش مفعّلة حاليًا.':
      'Text messages are not turned on right now.',
  'الكود غلط أو خلص وقته.': 'The code is wrong or has expired.',
  'الخطوة خلص وقتها. ابدأ من الأول.':
      'This step has expired. Start again from the beginning.',
  'الرقم ده عليه حساب. سجّل دخولك أو استرجع كلمة المرور.':
      'This number already has an account. Sign in or recover your password.',
  'مفيش حساب بالرقم ده يترجع من هنا.':
      'There is no account with this number that can be recovered here.',
  'الكود أو الرقم غلط، أو الكود خلص وقته. يمكن حسابك اتفعّل خلاص، فجرّب تسجّل دخولك بكلمة المرور اللي اخترتها دلوقتي. لو منفعش، اطلب كود جديد من الإدارة.': 'The code or number is wrong, or the code has expired. Your account may already be active, so try signing in with the password you just chose. If that fails, ask the admin for a new code.',
  'كلمة المرور الحالية غلط، أو الجديدة زي القديمة.': 'Your current password is wrong, or the new one is the same as the old one.',
  'الرقم ده عليه حساب تاني.': 'This number already belongs to another account.',
  'كلمة المرور غلط.': 'The password is wrong.',
  'الحساب ده بيتقفل من الإدارة. كلّم الدعم.':
      'This account can only be closed by the admin. Contact support.',
  'لسه عندك طلبات مفتوحة أو فلوس مع طيارك. خلّصها الأول.':
      'You still have open orders or money with Tayarak. Settle them first.',
  // chat_screen.dart
  'تعذّر تحميل الرسائل. جرّب التحديث.':
      'Could not load the messages. Try refreshing.',
  'إيه المشكلة في الرسالة؟': 'What is wrong with this message?',
  'كلام مسيء أو تهديد': 'Abusive language or a threat',
  'طلب فلوس أو بيانات خاصة': 'Asking for money or private data',
  'إزعاج أو رسايل مكررة': 'Spam or repeated messages',
  'سبب تاني': 'Another reason',
  'تعذّر تأكيد الإرسال. إعادة المحاولة بنفس الرسالة مش هتكررها.': 'Could not confirm sending. Retrying with the same message will not send it twice.',
  'تعذّر تأكيد الخطوة. حدّث البيانات قبل المحاولة.':
      'Could not confirm the step. Refresh the data before trying again.',
  'تحديث الرسائل': 'Refresh messages',
  'متبعتش بيانات طبية أو أرقام بطاقات. الرسايل مش إثبات دفع أو تسليم.': 'Do not send medical details or card numbers. Messages are not proof of payment or delivery.',
  'وقّف الرسايل': 'Block messages',
  'رجّع الرسايل': 'Unblock messages',
  'رسائل أقدم': 'Older messages',
  'لسه مفيش رسايل.': 'No messages yet.',
  'أنت': 'You',
  'المحل': 'Shop',
  'المندوب': 'Rider',
  'العميل': 'Customer',
  'الإبلاغ عن الرسالة': 'Report message',
  'المحادثة مقفولة دلوقتي. لو محتاج حاجة، كلّم المساعدة.':
      'The chat is closed now. If you need anything, contact support.',
  'رسالتك': 'Your message',
  'إرسال': 'Send',
  'ابعت نفس الرسالة تاني': 'Send the same message again',
  'مش متأكدين إن الرسالة وصلت. ابعتها تاني ومش هتتكرر.': 'We are not sure the message arrived. Send it again and it will not be duplicated.',
  // custody.dart
  'بيانات الاستلام غير صالحة من الخدمة.':
      'Invalid pickup data from the service.',
  'سجّل دخولك من جديد.': 'Sign in again.',
  'استخدم حساب المندوب صاحب الطلب المقبول.':
      'Use the account of the Rider who accepted the order.',
  'الجلسة اتغيّرت.': 'The session changed.',
  'الجلسة أو صفحة الاستلام اتغيّرت.': 'The session or the pickup page changed.',
  'صفحة الاستلام اتغيّرت.': 'The pickup page changed.',
  'استنى نتيجة الخطوة الحالية.': 'Wait for the result of the current step.',
  'النتيجة لسه مش مؤكدة. راجع السجل أو أعد نفس الطلب.': 'The result is not confirmed yet. Check the record or repeat the same request.',
  'عرض تاريخي فقط • أي إجراء جديد له مراجعة منفصلة.':
      'History view only • any new action has a separate review.',
  'التأكيد متوقف لحين مراجعة الإلغاء أو المسار أو تجهيز الفرع.': 'Confirmation is on hold until the cancellation, route or branch preparation is reviewed.',
  'التأكيد متوقف. راجع السجل وحالة التجهيز مع الفرع.': 'Confirmation is on hold. Check the record and the preparation status with the branch.',
  'حدّث البيانات وراجع خطوة الفرع ووافق عليها أولًا.':
      'Refresh the data, review the branch step and agree to it first.',
  'مفيش طلب معلّق. حدّث السجل.':
      'There is no pending request. Refresh the record.',
  'التأكيد اتسجّل. حدّث السجل لما الخدمة ترجع.': 'The confirmation was recorded. Refresh the record when the service is back.',
  // customer_checkout.dart
  'المندوب يدفع للمحل • تعويضه عند التسليم':
      'The Rider pays the shop • repaid on delivery',
  'العميل يدفع للمحل مباشرة': 'The customer pays the shop directly',
  'العميل للمنصة • المنصة تدفع للمحل':
      'Customer pays the platform • the platform pays the shop',
  'تدفع لطيارك، وطيارك ترد للمندوب':
      'You pay Tayarak, and Tayarak repays the Rider',
  'المندوب يدفع للمحل': 'The Rider pays the shop',
  'دفع مباشر للمحل': 'Direct payment to the shop',
  'المنصة تدفع للمحل': 'The platform pays the shop',
  'المنصة تعوض المندوب': 'The platform repays the Rider',
  'طريقة تمويل غير صالحة.': 'Invalid funding method.',
  'بيانات طلب تجريبي غير صالحة.': 'Invalid test order data.',
  'بيانات مراجعة غير صالحة.': 'Invalid review data.',
  'وقت طلب تجريبي غير صالح.': 'Invalid test order time.',
  'الطلب التجريبي غير متاح.': 'The test order is not available.',
  'مراجعة الطلب مش مطابقة لعرض السعر.':
      'The order review does not match the price quote.',
  'مبالغ المحلات مش مطابقة للمراجعة.':
      'The shop amounts do not match the review.',
  'اتجاهات تمويل غير مطابقة.': 'The funding directions do not match.',
  'اتجاهات التمويل مش مكتملة.': 'The funding directions are incomplete.',
  'اختار هنعمل إيه لو منتج ناقص.':
      'Choose what we should do if a product is missing.',
  'راجع السعر وطريقة الدفع لكل محل.':
      'Review the price and payment method for each shop.',
  'إيصال الطلب التجريبي غير صالح.': 'The test order receipt is not valid.',
  'مبالغ الإيصال مش مطابقة للموافقة.':
      'The receipt amounts do not match the approval.',
  'موافقة كل المحلات مطلوبة.': 'Approval for every shop is required.',
  'محلات الإيصال مش مطابقة للموافقة.':
      'The receipt shops do not match the approval.',
  'موافقة الإيصال مش مطابقة لكل محل.':
      'The receipt approval does not match each shop.',
  'خصم مش مطلوب في الإيصال.':
      'The receipt has a discount that was not requested.',
  'خصم الإيصال مش مظبوط.': 'The receipt discount is not correct.',
  // customer_quote.dart
  'عجلة': 'Bicycle',
  'موتوسيكل': 'Motorcycle',
  'توك توك': 'Tuk-tuk',
  'عربية': 'Car',
  'وسيلة توصيل غير صالحة.': 'Invalid delivery vehicle.',
  'المعاينة التجريبية غير متاحة.': 'The test preview is not available.',
  'إعدادات معاينة غير صالحة.': 'Invalid preview settings.',
  'إعدادات الطلب التجريبي غير صالحة.': 'Invalid test order settings.',
  'نقطة تجريبية أ': 'Test point A',
  'نقطة تجريبية ب': 'Test point B',
  '{label} • عنوان مصطنع للتجربة فقط':
      '{label} • made-up address for testing only',
  'السلة فاضية.': 'The basket is empty.',
  'عرض السعر مش معاينة تجريبية صالحة.':
      'The price quote is not a valid test preview.',
  'معرّف معاينة غير صالح.': 'Invalid preview ID.',
  'عرض السعر مش مطابق للسلة والاختيار.':
      'The price quote does not match the basket and your choice.',
  'وقت صلاحية غير صالح.': 'Invalid expiry time.',
  // delivery_screen.dart
  'العميل طلب الإلغاء، والإدارة بتراجعه.':
      'The customer asked to cancel, and the admin is reviewing it.',
  'الطلب مش في مرحلة التسليم.': 'The order is not at the delivery stage.',
  'حساب المندوب محتاج مراجعة من الإدارة.':
      'The Rider\'s account needs a review by the admin.',
  'المسار متوقف للمراجعة.': 'The route is on hold for review.',
  'لسه فيه محلات في الطلب ماستلمتش منها.':
      'There are still shops in the order you have not picked up from.',
  'في محطة قبل الطلب ده في مسارك.':
      'There is a stop before this order on your route.',
  'فلوس الطلب محتاجة مراجعة قبل التسليم.':
      'The order\'s money needs a review before delivery.',
  'العميل أكّد إنه استلم.': 'The customer confirmed receiving it.',
  'المندوب سجّل إنه سلّم. مستنيين العميل يأكد.':
      'The Rider recorded the delivery. Waiting for the customer to confirm.',
  'المندوب لسه ماسجّلش إنه سلّم.':
      'The Rider has not recorded the delivery yet.',
  'الطلب خلص والسجل محفوظ.': 'The order is complete and the record is saved.',
  'إعدادات الخدمة محتاجة مراجعة.': 'The service settings need a review.',
  'الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.':
      'The session changed. Go back and sign in again.',
  'الرد ماوصلش. اسأل عن النتيجة ومتأكدش من جديد.':
      'The reply did not arrive. Ask for the result and do not confirm again.',
  'الجلسة اتغيّرت. ارجع وسجّل دخولك.':
      'The session changed. Go back and sign in.',
  'السجل مش متاح للحساب الحالي.':
      'The record is not available for the current account.',
  'حالة الطلب اتغيّرت. حدّث السجل.':
      'The order status changed. Refresh the record.',
  'التسجيل مش متاح دلوقتي.': 'Recording is not available right now.',
  'تعذّر تحميل بيانات سليمة. حاول تحديث.':
      'Could not load valid data. Try refreshing.',
  'تعذّر إكمال الطلب. حاول تاني.': 'Could not complete the request. Try again.',
  'متسجل': 'Recorded',
  'لسه مش متسجل': 'Not recorded yet',
  'إنت اللي سجّلتها': 'You recorded it',
  'الطرف التاني سجّلها': 'The other side recorded it',
  'متابعة التسليم': 'Delivery tracking',
  'سجّل الدخول بحساب العميل أو مندوب الطلب.':
      'Sign in with the customer\'s account or the order\'s Rider account.',
  'تسليم الطلب': 'Order handover',
  'المندوب بيسجّل إنه سلّم، والعميل بيأكد إنه استلم.':
      'The Rider records the delivery, and the customer confirms receiving it.',
  'نسخة تجريبية. التأكيد هنا مالوش علاقة بالدفع، وتقدر تبلّغ عن مشكلة بعده.': 'Test version. Confirming here has nothing to do with payment, and you can report a problem afterwards.',
  'جاري تحديث متابعة التسليم': 'Refreshing delivery tracking',
  'خطوات التسليم': 'Delivery steps',
  'المندوب سلّم': 'Rider delivered',
  'العميل استلم': 'Customer received',
  'الطلب خلص': 'Order complete',
  'الطلب خلص. بالهنا والشفا!': 'The order is complete. Enjoy!',
  'اتسجل. مستنيين العميل يأكد إنه استلم.':
      'Recorded. Waiting for the customer to confirm receiving it.',
  'التأكيد مش متاح دلوقتي.': 'Confirmation is not available right now.',
  'لسه مش وقت التأكيد.': 'It is not time to confirm yet.',
  'الرد ماوصلش. لازم نعرف النتيجة الأول.':
      'The reply did not arrive. We need to know the result first.',
  'اعرف النتيجة': 'Check the result',
  'سلّمت الطلب كله للعميل في إيده.':
      'I handed the whole order to the customer in person.',
  'استلمت الطلب كله من المندوب.': 'I received the whole order from the Rider.',
  'سلّمت الطلب للعميل': 'I delivered the order to the customer',
  'استلمت طلبي كله': 'I received my whole order',
  'تحديث': 'Refresh',
  'ماقدرناش نفتح خطوة التسليم. اتأكد من النت وجرّب تاني.':
      'We could not open the delivery step. Check your internet and try again.',
  'إعادة المحاولة': 'Try again',
  'توصيلات سابقة': 'Past deliveries',
  'سلّم الطلب للعميل': 'Deliver the order to the customer',
  'الجلسة اتغيّرت. ارجع وسجّل الدخول.':
      'The session changed. Go back and sign in.',
  'تسجيل التسليم مش متاح دلوقتي.':
      'Recording delivery is not available right now.',
  'صفحات السجل غير متسقة. حدّث السجل.':
      'The record pages are inconsistent. Refresh the record.',
  'السجل مش متاح للجلسة الحالية.':
      'The record is not available for the current session.',
  'تعذّر تحميل متابعة التسليم التجريبي. حدّث السجل.':
      'Could not load the test delivery tracking. Refresh the record.',
  'تعذّر تحميل السجل. حاول تحديثه.':
      'Could not load the record. Try refreshing it.',
  'الجلسة اتغيّرت. ارجع وافتح السجل من جديد.':
      'The session changed. Go back and open the record again.',
  'الطلبات اللي وصّلتها.': 'Orders you delivered.',
  'جاري تحميل سجلات التسليم': 'Loading delivery records',
  'ارجع وسجّل دخولك بحساب المندوب.':
      'Go back and sign in with the Rider account.',
  'لسه مفيش توصيلات سابقة.': 'No past deliveries yet.',
  'المعروض: {n}': 'Shown: {n}',
  'خلص': 'Complete',
  'العميل أكّد': 'Customer confirmed',
  'مستنيين العميل يأكد': 'Waiting for the customer to confirm',
  'تفاصيل': 'Details',
  'أقدم': 'Older',
  // favorites.dart
  'استجابة غير صالحة من الخدمة.': 'Invalid response from the service.',
  'عنصر مش متاح': 'Item not available',
  'المنتج ده اتشال': 'This product was removed',
  'المنتج ده مش متاح دلوقتي': 'This product is not available right now',
  'خلص من المحل': 'Sold out at the shop',
  'المحل مقفول دلوقتي': 'The shop is closed right now',
  'مش بيوصل لمنطقة السلة': 'Does not deliver to the basket\'s area',
  'السعر اتغيّر': 'The price changed',
  // funding_money.dart
  'اكتب جنيه وقروش لحد رقمين بعد العلامة، بدون فواصل آلاف.': 'Write pounds and piasters, up to two digits after the decimal point, with no thousands separators.',
  'المبلغ أكبر من الحد المدعوم.':
      'The amount is larger than the supported limit.',
  // notifications_screen.dart
  'تعذّر تحديث الإشعارات. حاول تاني.':
      'Could not refresh notifications. Try again.',
  'محادثة الإشعار': 'Notification chat',
  'إشعارات الطلبات': 'Order notifications',
  'تحديث الإشعارات': 'Refresh notifications',
  'جاري التحديث': 'Refreshing',
  'قريت كل الإشعارات': 'You have read all notifications',
  'إشعارات جديدة: {count}': 'New notifications: {count}',
  'مفيش إشعارات دلوقتي': 'No notifications right now',
  'أي تحديث على طلباتك هيظهر هنا.':
      'Any update on your orders will show up here.',
  'إشعارات أقدم': 'Older notifications',
  'الإيميل': 'Email',
  'اكتب إيميل زي name@gmail.com': 'Enter an email like name@gmail.com',
  'الإيميل مش مظبوط. راجعه.': 'This email is not right. Check it.',
  'التسجيل بالإيميل مش متاح دلوقتي. كلّم الإدارة.':
      'Email sign-up is not available right now. Contact the admin team.',
  'راجع البيانات. لو كلمة المرور سهلة غيّرها، ولو عدّى وقت طويل ابدأ من الأول.': 'Check your details. Change the password if it is an easy one, or start again if it has been a while.',
  'الرقم أو الإيميل ده عليه حساب. سجّل دخولك.':
      'This number or email already has an account. Sign in.',
  'راجع كلمة المرور الجديدة. لو عدّى وقت طويل ابدأ من الأول.':
      'Check the new password, or start again if it has been a while.',
  'مفيش حساب بالإيميل ده يترجع من هنا. كلّم الإدارة.': 'No account with this email can be recovered here. Contact the admin team.',
  'هنبعت كود على الإيميل المسجل في حسابك. لو الإدارة هي اللي عملت حسابك، كلّمها تبعتلك كود تفعيل.': 'We will send a code to the email on your account. If the admin team made your account, ask them for a setup code.',
  'هنبعت كود على الإيميل المسجل في حسابك. لو حسابك معلهوش إيميل، كلّم الإدارة.': 'We will send a code to the email on your account. If your account has no email, contact the admin team.',
  'هنبعت كود على إيميلك علشان نتأكد إنه بتاعك.':
      'We will send a code to your email to make sure it is yours.',
  'هتسجّل دخولك بالرقم ده، فراجعه كويس.':
      'You will sign in with this number, so check it.',
  'هنتواصل معاك خلال 24 ساعة': 'We will contact you within 24 hours',
  'لسه مش معانا؟': 'Not with us yet?',
  'سجّل كمندوب': 'Join as a Rider',
  'نسيتها؟': 'Forgot it?',
  'إيميلك اتأكد من جوجل': 'Google confirmed your email',
  'هنكلمك عليه': 'We will call it',
  'هتوصّل بإيه؟': 'What will you deliver with?',
  '8 حروف أو أكتر': '8 characters or more',
  '15 حرف أو أكتر': '15 characters or more',
  'اختياري، لو نسيت كلمة المرور': 'Optional, if you forget the password',
  'أسرع: من غير كلمة مرور': 'Faster: no password needed',
  'أو اكتب بياناتك': 'or type your details',
  'زرار جوجل بيشتغل على موبايل أندرويد بس.':
      'The Google button works on an Android phone only.',
  'الإيميل (اختياري)': 'Email (optional)',
  'إيميل جوجل ده مش بيفتح حساب لوحده. كمّل بياناتك هنا.': 'This Google email cannot open an account on its own. Fill in your details here.',
  'راجع البيانات. لو كلمة المرور سهلة غيّرها.':
      'Check your details. Change the password if it is an easy one.',
  'الرقم ده عليه حساب. سجّل دخولك.':
      'This number already has an account. Sign in.',
  'محاولات كتير من هنا. استنى شوية وجرّب تاني.':
      'Too many tries from here. Wait a while and try again.',
  'بعتنا كود من 6 أرقام على {email}. لو مش لاقيه، بص في الرسايل غير المرغوبة (Spam).':
      'We sent a 6-digit code to {email}. If you cannot find it, look in Spam.',
  'تغيير الإيميل': 'Change the email',
  'إيميلك اتأكد. بعد الحفظ هتخرج من كل الأجهزة.':
      'Your email is confirmed. Saving signs you out on every device.',
  'إيميلك اتأكد. كمّل بياناتك.':
      'Your email is confirmed. Fill in your details.',
  'اسمك بالكامل': 'Your full name',
  'هتسجّل دخولك بالرقم ده، والإدارة هتكلمك عليه.':
      'You will sign in with this number, and the admin team will call it.',
  'حمّل المناطق': 'Load the areas',
  'المنطقة': 'Area',
  'المركبة': 'Vehicle',
  'بإنشاء الحساب بتوافق على الشروط وسياسة الخصوصية.':
      'By creating the account you agree to the terms and the privacy policy.',
  'اختار المنطقة.': 'Choose the area.',
  'ابعت صورة': 'Send a photo',
  'صورة': 'Photo',
  'صورة في المحادثة': 'Photo in the chat',
  'الصورة اتمسحت': 'The photo was deleted',
  'الصورة محمّلتش. اضغط تجرّب تاني.':
      'The photo did not load. Tap to try again.',
  'تعذّر فتح الكاميرا أو الصور. جرّب تاني.':
      'Could not open the camera or your photos. Try again.',
  'صور التسليم': 'Delivery photos',
  'صور التسليم من المندوب': "The Rider's delivery photos",
  'صوّر الطلب عند العميل (اختياري)':
      "Photograph the order at the customer's (optional)",
  'ابعت نفس الصورة تاني': 'Send the same photo again',
  'صور المشكلة': 'Photos of the problem',
  'ضيف صورة للمشكلة': 'Add a photo of the problem',
  'ضيف صورة للمشكلة (اختياري)': 'Add a photo of the problem (optional)',
  'شيل الصورة': 'Remove the photo',
  'الإشعارات مقفولة من إعدادات الموبايل، فمش هيوصلك تنبيه لو حد بعتلك رسالة.': 'Notifications are blocked in the phone settings, so you will not be alerted when someone messages you.',
  'افتح إعدادات الإشعارات': 'Open notification settings',
  'اتقرا': 'Read',
  'جديد': 'New',
  'قريته': 'Mark as read',
  'افتح المحادثة': 'Open chat',
  'افتح': 'Open',
  // referrals.dart
  'رد الرصيد مش مظبوط.': 'The credit response is not valid.',
  'كود الدعوة مش مظبوط.': 'The invite code is not valid.',
  'الكود ده مش مظبوط. هو 10 حروف وأرقام.':
      'This code is not valid. It is 10 letters and digits.',
  'الكود ده مش موجود.': 'This code does not exist.',
  'مينفعش تستخدم الكود ده: يمكن ده كودك، أو حسابك عليه كود قبل كده، أو عملت أول طلب.': 'You cannot use this code: it may be your own code, your account may already have a code, or you have already placed your first order.',
  'أكواد الدعوة مش متاحة دلوقتي.': 'Invite codes are not available right now.',
  // returns.dart
  'بيانات المرتجع غير صالحة من الخدمة.':
      'Invalid return data from the service.',
  'البضاعة مع المندوب': 'Goods are with the Rider',
  'مستنية رد الفرع': 'Waiting for the branch to reply',
  'الفرع وافق • رجّع المنتج': 'Branch agreed • return the product',
  'الفرع رفض': 'Branch refused',
  'نزاع عند الإدارة': 'Dispute with the admin',
  'رجعت للفرع': 'Returned to the branch',
  'الشكوى اتقبلت': 'Complaint accepted',
  'اتقفلت من غير رجوع البضاعة': 'Closed without the goods returned',
  'الطلب اتسحب': 'Request withdrawn',
  'إلغاء الطلب بالكامل': 'Whole order cancelled',
  'منتج تالف': 'Damaged product',
  'منتج غلط': 'Wrong product',
  'منتج ناقص': 'Missing product',
  'غيّرت رأيي': 'I changed my mind',
  'البضاعة ضاعت': 'Goods lost',
  'البضاعة اتضررت': 'Goods damaged',
  'الفرع مقفول': 'Branch closed',
  'الفرع رفض الاستلام': 'Branch refused to receive',
  'البضاعة ناقصة': 'Goods incomplete',
  'منتج مينفعش يرجع': 'Product cannot be returned',
  'مفيش اللي يثبت الشكوى': 'Nothing supports the complaint',
  'اتفتح سجل المرتجع': 'Return record opened',
  'المندوب سجّل تسليم البضاعة للفرع':
      'The Rider recorded handing the goods to the branch',
  'المندوب بلّغ عن مشكلة': 'The Rider reported a problem',
  'الفرع وافق على الشكوى': 'The branch accepted the complaint',
  'الفرع أكد استلام البضاعة': 'The branch confirmed receiving the goods',
  'العميل اعترض على الرفض': 'The customer objected to the refusal',
  'العميل سحب الطلب': 'The customer withdrew the request',
  'الإدارة حولته لنزاع': 'The admin turned it into a dispute',
  'الإدارة طلبت محاولة إرجاع تانية':
      'The admin asked for another return attempt',
  'قرار الإدارة: البضاعة رجعت': 'Admin decision: the goods were returned',
  'قرار الإدارة: الشكوى مقبولة': 'Admin decision: the complaint is accepted',
  'قرار الإدارة: البضاعة مرجعتش': 'Admin decision: the goods were not returned',
  'الحساب ده مش مسموح له بالخطوة دي.':
      'This account is not allowed to take this step.',
  // returns_screen.dart
  'تعذّر تحميل البيانات. حاول تاني.': 'Could not load the data. Try again.',
  'الجلسة انتهت': 'Session ended',
  'ارجع لحسابك وسجّل دخولك من جديد.':
      'Go back to your account and sign in again.',
  'الخطوة اتسجلت في سجل المرتجع.':
      'The step was recorded in the return record.',
  'بضاعة لازم ترجع': 'Goods to return',
  'المرتجعات والبلاغات': 'Returns and reports',
  'تحديث المرتجعات': 'Refresh returns',
  'مفتوحة': 'Open',
  'مقفولة': 'Closed',
  'جاري تحديث المرتجعات': 'Refreshing returns',
  'مش متأكدين إن الخطوة الأخيرة اتسجلت. التأكيد بيبعت نفس الخطوة ومش بيكررها.': 'We are not sure the last step was recorded. Confirming sends the same step and does not repeat it.',
  'تأكيد نفس الخطوة': 'Confirm the same step',
  'العميل لغى الطلب. رجّع البضاعة للفرع وسجّلها هنا، وبعدها تقدر تستلم طلبات جديدة.': 'The customer cancelled the order. Return the goods to the branch and record it here, then you can take new orders.',
  'مفيش مرتجعات مقفولة': 'No closed returns',
  'مفيش بضاعة معاك محتاجة ترجع': 'You have no goods that need returning',
  'مفيش بلاغات مفتوحة': 'No open reports',
  'لو في مشكلة في طلب اتسلم، افتح الطلب واختار «رجّع منتجات».': 'If there is a problem with a delivered order, open the order and choose “Return products”.',
  'مرتجعات أقدم': 'Older returns',
  'سلّمت البضاعة للفرع': 'I handed the goods to the branch',
  'في مشكلة': 'There is a problem',
  'الاعتراض على الرد': 'Object to the reply',
  'سحب البلاغ': 'Withdraw the report',
  'أكد بس لو البضاعة المكتوبة في السجل بقت في الفرع فعلًا. الفرع هيأكد استلامها من ناحيته.': 'Confirm only if the goods listed in the record are really at the branch now. The branch will confirm receiving them on its side.',
  'الإدارة هتراجع البلاغ وتقرر الخطوة الجاية. البلاغ مش بيحدد مين يتحمل قيمة البضاعة.': 'The admin will review the report and decide the next step. The report does not decide who bears the value of the goods.',
  'الإدارة هتراجع السجل وتاخد قرار.':
      'The admin will review the record and make a decision.',
  'البلاغ هيتقفل ومش هتقدر تفتحه تاني لنفس المحل.': 'The report will be closed and you will not be able to open it again for the same shop.',
  'قيمة المنتجات: {amount}': 'Product value: {amount}',
  'القيمة للتعريف بس، ومش وعد باسترداد.':
      'The value is for reference only and is not a promise of a refund.',
  'سجل الخطوات': 'Step history',
  '{event} • أنت': '{event} • you',
  'ملاحظة (اختياري)': 'Note (optional)',
  'من غير أرقام أو بيانات شخصية': 'No numbers or personal data',
  'راجعت السجل وموافق أسجّل الخطوة دي باسمي.':
      'I have reviewed the record and agree to record this step in my name.',
  'تسجيل الخطوة': 'Record the step',
  'البلاغ بيتفتح بعد ما الطلب يتسلم كله.':
      'A report can be opened after the whole order is delivered.',
  'البلاغات بعد التسليم لسه مش متاحة في منطقتك.':
      'Reports after delivery are not available in your area yet.',
  'مدة البلاغ بعد التسليم خلصت.':
      'The time to report after delivery has ended.',
  'البلاغات متوقفة مؤقتًا.': 'Reports are paused for now.',
  'بلّغ عن مشكلة': 'Report a problem',
  'جاري مراجعة الطلب': 'Checking the order',
  'مش متأكدين إن البلاغ اتسجل. التأكيد بيبعت نفس البلاغ ومش بيكرره.': 'We are not sure the report was recorded. Confirming sends the same report and does not repeat it.',
  'تأكيد نفس البلاغ': 'Confirm the same report',
  'مش متاح دلوقتي': 'Not available right now',
  'البلاغ مش متاح للطلب ده.': 'Reporting is not available for this order.',
  'كل محلات الطلب ليها بلاغ بالفعل':
      'Every shop in the order already has a report',
  'تقدر تبلّغ لحد {time}': 'You can report until {time}',
  'المشكلة من أنهي محل؟': 'Which shop is the problem with?',
  'اختار المنتجات والكمية': 'Choose the products and quantity',
  'إيه المشكلة؟': 'What is the problem?',
  'تفاصيل تساعد المراجعة (اختياري)': 'Details that help the review (optional)',
  'فاهم إن البلاغ بيوصل للفرع للمراجعة، ومش وعد باسترداد فلوس.': 'I understand the report goes to the branch for review and is not a promise of a refund.',
  'إرسال البلاغ للفرع': 'Send the report to the branch',
  '{name} (من {qty})': '{name} (of {qty})',
  'تقليل {name}': 'Decrease {name}',
  'الكمية {qty}': 'Quantity {qty}',
  'زيادة {name}': 'Increase {name}',
  // reviews.dart
  'لسه مفيش تقييمات': 'No reviews yet',
  '{average} • {count} تقييم': '{average} • {count} reviews',
  'مش قادرين نلاقي الحاجة دي في طلبك.': 'We cannot find this in your order.',
  'التقييم مش متاح دلوقتي: يا إما الوقت خلص، يا إما اتعدّل قبل كده. حدّث الصفحة.': 'Rating is not available right now: either the time is up or it was already changed. Refresh the page.',
  'حاولت كتير. استنى دقيقة وجرّب تاني.':
      'Too many tries. Wait a minute and try again.',
  // rider_funding_screen.dart
  'إنت تدفع للمحل، والعميل يرد لك':
      'You pay the shop, and the customer pays you back',
  'إنت تدفع للمحل، وطيارك ترد لك':
      'You pay the shop, and Tayarak pays you back',
  'العميل بيدفع للمحل بنفسه': 'The customer pays the shop directly',
  'طيارك بتدفع للمحل': 'Tayarak pays the shop',
  'مستنية تأكيد اللي استلم': 'Waiting for the receiver to confirm',
  'عند المراجعة المالية': 'With finance review',
  'مرفوضة': 'Rejected',
  'اتسحبت': 'Withdrawn',
  'اتأكدت': 'Confirmed',
  'التحديث مااشتغلش. جرّب تاني.': 'Refreshing did not work. Try again.',
  'عرض تجريبي فقط، مش تعليمات دفع.':
      'Test view only, not payment instructions.',
  'بيانات تمويل غير صالحة.': 'Invalid funding data.',
  'اتسجل.': 'Recorded.',
  'المبلغ لازم يكون موجب.': 'The amount must be positive.',
  'فلوس بضاعة طلباتك': 'Goods money for your orders',
  'سجّل اللي دفعته للمحل، وأكّد اللي استلمته من العميل. ده تمن البضاعة بس، وأجرتك في «حسابي مع طيارك».': 'Record what you paid the shop, and confirm what you received from the customer. This is only the price of the goods; your pay is in “My account with Tayarak”.',
  'الرد ماوصلش. أكّد نفس الخطوة تاني ومش هتتكرر.': 'The reply did not arrive. Confirm the same step again and it will not be repeated.',
  'أكّد نفس الخطوة تاني': 'Confirm the same step again',
  'مفيش طلبات معاك محتاجة دفع بضاعة.':
      'You have no orders that need goods payment.',
  'خطة محتاجة مراجعة': 'Plan needs review',
  'تمن البضاعة: {amount}': 'Price of goods: {amount}',
  'تسجيل الدفع ومتابعته': 'Record and track the payment',
  'المبلغ اللي دفعته بالجنيه': 'Amount you paid, in EGP',
  'دفعت للمحل': 'I paid the shop',
  'مش مطلوب منك تدفع للمحل ده.': 'You do not need to pay this shop.',
  'حدّث الحالة': 'Refresh the status',
  'القاهرة: {time}': 'Cairo: {time}',
  'اللي استلم أكّد. فاضل المراجعة المالية.':
      'The receiver confirmed. Finance review is left.',
  'استلمت تمن البضاعة ده من العميل. رسوم التوصيل مش منه.': 'I received this price of goods from the customer. The delivery fee is not part of it.',
  'استلمت من العميل': 'I received it from the customer',
  'سجّلتها غلط، اسحبها': 'I recorded it wrongly, withdraw it',
  // rider_performance_screen.dart
  'أقل من دقيقة': 'Less than a minute',
  '{n} دقيقة': '{n} min',
  'ساعة': '1 hour',
  '{n} ساعات': '{n} hours',
  'حصلت مشكلة. جرّب تاني.': 'Something went wrong. Try again.',
  'طلبات اتسلّمت': 'Orders delivered',
  'عدد الطلبات الحقيقية اللي سلّمتها للعميل في الفترة دي.':
      'The number of real orders you delivered to customers in this period.',
  'العروض اللي جاتلك': 'Offers you received',
  'اتقبل {accepted} • اترفض {rejected} • خلص وقتها {expired}. اتلغى من النظام {revoked} (زي لما مندوب تاني يقبل الطلب).': 'Accepted {accepted} • rejected {rejected} • expired {expired}. Withdrawn by the system {revoked} (such as when another Rider accepts the order).',
  'نسبة قبول العروض': 'Offer acceptance rate',
  'مش متاح': 'Not available',
  'العروض المقبولة ÷ (المقبولة + المرفوضة + اللي خلص وقتها). العروض اللي النظام لغاها مش محسوبة.': 'Accepted offers ÷ (accepted + rejected + expired). Offers the system withdrew are not counted.',
  'مفيش عروض اتردّ عليها في الفترة دي.':
      'No offers were answered in this period.',
  'التسليم في الميعاد': 'On-time delivery',
  'الطلبات اللي اتسلّمت في ميعاد التسليم اللي اتعرض على العميل أو قبله. محسوبة على الطلبات اللي ليها ميعاد بس.': 'Orders delivered by the delivery time shown to the customer, or earlier. Counted only for orders that have a delivery time.',
  'مفيش طلب في الفترة دي ليه ميعاد تسليم متسجّل.':
      'No order in this period has a recorded delivery time.',
  'متوسط وقت التوصيل': 'Average delivery time',
  'من آخر استلام من المحل لحد تسليم العميل، على الطلبات اللي الوقتين متسجّلين فيها.': 'From the last pickup at the shop until delivery to the customer, for orders where both times are recorded.',
  'مفيش طلب في الفترة دي وقت الاستلام والتسليم متسجّلين فيه.':
      'No order in this period has both pickup and delivery times recorded.',
  'التسليمات الفاشلة': 'Failed deliveries',
  'النظام مش بيسجّل التسليم الفاشل، فمفيش نسبة. إلغاء الطلب غالبًا من العميل أو المحل، ومش بيتحسب عليك.': 'The system does not record failed deliveries, so there is no rate. A cancelled order usually comes from the customer or the shop, and is not counted against you.',
  'تقييمك': 'Your rating',
  'لسه مفيش تقييمات. بتظهر بعد ما العملاء يقيّموا.':
      'No ratings yet. They show up after customers rate you.',
  'متوسط {count} تقييم من العملاء على كل الفترات، مش الفترة دي بس.': 'Average of {count} customer ratings across all periods, not only this one.',
  'أدائي': 'My performance',
  'الأرقام دي للعلم بس. مش بتغيّر العروض اللي بتوصلك ولا فلوسك ولا حسابك، ومش بتتقارن بمناديب تانيين.': 'These figures are for your information only. They do not change the offers you get, your money or your account, and they are not compared with other Riders.',
  'آخر 7 أيام': 'Last 7 days',
  'آخر 30 يوم': 'Last 30 days',
  'جاري التحميل': 'Loading',
  'جرّب تاني': 'Try again',
  'من {from} إلى {to} (بتوقيت القاهرة)': 'From {from} to {to} (Cairo time)',
  'مفيش نشاط في الفترة دي': 'No activity in this period',
  'أول ما تستلم عروض وتسلّم طلبات هتلاقي أرقامك هنا.': 'As soon as you get offers and deliver orders, your figures will show up here.',
  'طلباتك وعروضك وتقييمك في آخر أيام':
      'Your orders, offers and rating over recent days',
  // settlements.dart
  'بيانات الحساب غير صالحة من الخدمة.':
      'Invalid account data from the service.',
  'عليك عمولة': 'Commission due',
  'سددت جزء': 'Partly paid',
  'تحت المراجعة': 'Under review',
  'اعتراضك بيتراجع': 'Your objection is being reviewed',
  'ليك رصيد': 'You have credit',
  'متسوي': 'Settled',
  'كاش': 'Cash',
  'إنستا باي': 'InstaPay',
  'فودافون كاش': 'Vodafone Cash',
  'طلب اتلغى بعد التسليم': 'Order cancelled after delivery',
  'مشكلة في التوصيل': 'Delivery problem',
  'رسوم محسوبة غلط': 'Fee calculated wrongly',
  'تعويض': 'Compensation',
  'الكشف اتقفل': 'Statement closed',
  'سجّلت إنك سددت': 'You recorded that you paid',
  'السداد اتأكد': 'Payment confirmed',
  'السداد اترفض': 'Payment rejected',
  'اقتراح تعديل على العمولة': 'Commission adjustment proposed',
  'التعديل اتوافق عليه': 'Adjustment approved',
  'التعديل اترفض': 'Adjustment rejected',
  'اعترضت على الكشف': 'You objected to the statement',
  'الرد على اعتراضك': 'Reply to your objection',
  'طلب واحد': '1 order',
  'طلبين': '2 orders',
  '{n} طلبات': '{n} orders',
  '{n} طلب': '{n} orders',
  'محل واحد': '1 shop',
  'محلين': '2 shops',
  '{n} محلات': '{n} shops',
  '{n} محل': '{n} shops',
  'أسبوعي': 'Weekly',
  'شهري': 'Monthly',
  'راجع المبلغ وطريقة السداد.': 'Check the amount and the payment method.',
  // settlements_screen.dart
  'رصيدك عند طيارك': 'Your credit with Tayarak',
  'باقي عليك': 'You still owe',
  'نصيبك': 'Your share',
  'رسوم {fee} • عمولة {commission} ({rate}%)':
      'Fee {fee} • commission {commission} ({rate}%)',
  'حسابي مع طيارك': 'My account with Tayarak',
  'تحديث الحساب': 'Refresh account',
  'حساب تجريبي. التطبيق بيسجل بس، ومش بيحوّل ولا بيستلم فلوس.':
      'Test account. The app only records; it does not send or receive money.',
  'جاري تحديث الحساب': 'Refreshing account',
  'الحساب الجاري': 'Current account',
  'مفيش توصيلات جديدة في الحساب': 'No new deliveries in the account',
  'أول ما العميل يأكد الاستلام، نصيبك هيظهر هنا.': 'As soon as the customer confirms receiving, your share will show up here.',
  'الكشوف المقفولة': 'Closed statements',
  'لسه مفيش كشوف': 'No statements yet',
  'المالية بتقفل الكشف في آخر كل فترة.':
      'Finance closes the statement at the end of each period.',
  'كشوف أقدم': 'Older statements',
  'نصيبك من رسوم التوصيل': 'Your share of delivery fees',
  'حساب {cycle} • من {from} لحد {to}': '{cycle} account • from {from} to {to}',
  'رسوم توصيل {orders}': 'Delivery fees for {orders}',
  'عمولة طيارك': 'Tayarak commission',
  'الفترة خلصت، والكشف مستني الإقفال.':
      'The period has ended, and the statement is waiting to be closed.',
  'الأرقام بتزيد مع كل تسليم لحد ما الفترة تخلص.':
      'The figures grow with every delivery until the period ends.',
  'آخر التوصيلات': 'Latest deliveries',
  'كشف {cycle} • {orders}': '{cycle} statement • {orders}',
  'من {from} لحد {to}': 'From {from} to {to}',
  'تفاصيل الكشف': 'Statement details',
  'الخطوة اتسجلت في الكشف.': 'The step was recorded in the statement.',
  'تحديث الكشف': 'Refresh statement',
  'جاري تحديث الكشف': 'Refreshing statement',
  'تعديل قلل العمولة': 'Adjustment lowered the commission',
  'تعديل زوّد العمولة': 'Adjustment raised the commission',
  'سداد اتأكد': 'Confirmed payment',
  'منهم {amount} قلت إنك سددتهم ومستنيين التأكيد.':
      'Of which {amount} you said you paid and is waiting for confirmation.',
  'الرصيد مسجل بس. مفيش تحويل بيتعمل من التطبيق.':
      'The credit is only recorded. No transfer is made from the app.',
  'سجّل إنك سددت': 'Record that you paid',
  'في رقم غلط؟ اعترض': 'A wrong number? Object',
  'سجل الكشف': 'Statement history',
  'توصيلات الكشف': 'Statement deliveries',
  'باقي التوصيلات': 'More deliveries',
  'أقل بـ {amount}': 'Less by {amount}',
  'أقصى مبلغ {amount}. التسجيل مش تحويل، والمالية هتأكد لما المبلغ يوصل.': 'Maximum amount {amount}. Recording is not a transfer; finance will confirm when the amount arrives.',
  'المبلغ بالجنيه': 'Amount in EGP',
  'سددت المبلغ ده فعلًا بره التطبيق.':
      'I really paid this amount outside the app.',
  'تسجيل السداد': 'Record payment',
  'الاعتراض على الكشف': 'Object to the statement',
  'اكتب أنهي توصيلة أو رقم غلط. المالية هترد عليك في سجل الكشف.': 'Write which delivery or number is wrong. Finance will reply to you in the statement history.',
  'إيه الغلط؟': 'What is wrong?',
  'من غير أرقام حسابات أو بيانات شخصية': 'No account numbers or personal data',
  'إرسال الاعتراض': 'Send objection',
  // slot_picker.dart
  'مفيش مواعيد متاحة للمحلات دي في الأيام الجاية.':
      'No times are available for these shops in the coming days.',
  '{day} من {from} لـ {to}': '{day} from {from} to {to}',
  '{day} من {from} لـ {to}، مليان': '{day} from {from} to {to}, full',
  '{from} • مليان': '{from} • full',
  'عايزه يوصل إمتى؟': 'When do you want it delivered?',
  'دلوقتي': 'Now',
  'حدد ميعاد': 'Pick a time',
  'بنجيب المواعيد': 'Loading times',
  'تحديد ميعاد مش متاح دلوقتي. تقدر تطلب للتوصيل دلوقتي.': 'Picking a time is not available right now. You can order for delivery now.',
  // support_screen.dart
  'مستني رد طيارك': 'Waiting for Tayarak to reply',
  'طيارك رد عليك': 'Tayarak replied to you',
  'اتقفل': 'Closed',
  'المساعدة': 'Support',
  'اطلب مساعدة': 'Ask for help',
  'لسه ماطلبتش مساعدة': 'You have not asked for help yet',
  'لو في مشكلة اكتبها، ورد طيارك هيظهر هنا.': 'If there is a problem, write it down, and Tayarak\'s reply will show up here.',
  'طلبات أقدم': 'Older requests',
  'رد جديد': 'New reply',
  'عن طلب رقم {code}': 'About order number {code}',
  'المشكلة في إيه؟': 'What is the problem?',
  'منطقتك': 'Your area',
  'اختار منطقتك': 'Choose your area',
  'احكيلنا اللي حصل': 'Tell us what happened',
  'متكتبش كلمة مرور أو رقم بطاقة.': 'Do not write a password or a card number.',
  'اكتب المشكلة في سطر على الأقل': 'Describe the problem in at least one line',
  'ثواني…': 'One moment…',
  'طلب مساعدة {code}': 'Help request {code}',
  'تحديث الرسايل': 'Refresh messages',
  'لسه في مشكلة؟ اكتب هنا': 'Still a problem? Write here',
  'ردك': 'Your reply',
  'المشكلة اتحلت، اقفل الطلب': 'The problem is solved, close the request',
  'طيارك': 'Tayarak',
  'أنا مستني تحت': 'I am waiting downstairs',
  'كلّمني لما توصل': 'Call me when you arrive',
  'العنوان مظبوط في الطلب': 'The address in the order is right',
  'أنا في الطريق': 'I am on my way',
  'أنا قدام الباب': 'I am at the door',
  'هتأخر 5 دقايق': 'I will be 5 minutes late',
  'أنا وصلت الفرع': 'I have arrived at the branch',
  'الطلب جاهز؟': 'Is the order ready?',
  'هوصل كمان 5 دقايق': 'I will arrive in 5 minutes',
  'ممكن أعدّل الطلب؟': 'Can I change the order?',
  'الطلب هيجهز إمتى؟': 'When will the order be ready?',
  'خيارات المحادثة': 'Chat options',
  'الدعم وقّف المحادثة دي مؤقتًا. هيرجعوا يفتحوها أو يكلموك هنا.': 'Support paused this chat for now. They will open it again or write to you here.',
  'المحادثة متوقفة لحد ما الدعم يراجع بلاغ.':
      'This chat is paused until support reviews a report.',
  'الرسايل متوقفة في المحادثة دي.': 'Messages are blocked in this chat.',
  'الطرف التاني وقّف الرسايل في المحادثة دي.':
      'The other person blocked messages in this chat.',
  'دعم طيارك ممكن يراجع المحادثة للأمان والجودة.':
      'Tayarak support may review this chat for safety and quality.',
  'دعم طيارك': 'Tayarak support',
  'محادثة بينك وبين {peer} • طلب {code}':
      'Chat between you and the {peer} • Order {code}',
  'اتقرت': 'Read',
  'اتبعتت': 'Sent',
  'ابدأ برسالة قصيرة، أو اختار رد جاهز من تحت.':
      'Start with a short message, or pick a ready reply below.',
  'اكتب رسالتك': 'Write your message',
  'المحادثات مش مفعّلة دلوقتي.': 'Chat is not turned on right now.',
  'تعذّر تحميل المحادثات.': 'Could not load chats.',
  '{shop} • طلب {code}': '{shop} • Order {code}',
  '{peer} • طلب {code}': '{peer} • Order {code}',
  'محادثاتي': 'My chats',
  'مفيش محادثات مفتوحة دلوقتي.': 'No open chats right now.',
  'المحادثة بتظهر هنا لما يكون عندك طلب شغال.':
      'A chat shows here while you have an order in progress.',
  'كلّم المحل': 'Message the shop',
  'كلّم العميل': 'Message the customer',
  'طلب {code}': 'Order {code}',
  'اضغط علشان ترد على الرسالة أو تنسخها':
      'Tap to reply to this message or copy it',
  'الدعم هيراجعها، والطرف التاني مش هيعرف مين بلّغ.':
      'Support will review it; the other side will not know who reported it.',
  'اضغط على أي رسالة علشان ترد عليها أو تنسخها أو تبلّغ عنها.':
      'Tap any message to reply to it, copy it or report it.',
  'رد على الرسالة': 'Reply',
  'رد على {author}: {words}': 'Reply to {author}: {words}',
  'إلغاء الرد': 'Cancel reply',
  'تفاعل {emoji}': 'Reaction {emoji}',
  'التفاعل متسجلش. جرّب تاني.': 'Your reaction was not saved. Try again.',
  'اتصل بـ {phone}': 'Call {phone}',
  'انسخ الرقم {phone}': 'Copy the number {phone}',
  'انسخ الرسالة': 'Copy message',
  'شارك الرسالة': 'Share message',
  'الرسالة اتنسخت.': 'Message copied.',
  'الرقم اتنسخ.': 'Number copied.',
  'المشاركة مش متاحة هنا، فالرسالة اتنسخت.':
      'Sharing is not available here, so the message was copied.',
  'عندك طلبات لسه مفتوحة ووصلت للحد المسموح. استنى طلب منهم يخلص، أو الغيه من «طلباتي»، وبعدين أكّد تاني.': "You have reached the limit of open orders. Wait for one to finish, or cancel it in “My orders”, then confirm again.",
  'في منتج في السلة خلص أو كميته مش كفاية. ارجع للسلة وعدّلها.': "Something in your cart ran out or there is not enough of it. Go back to the cart and change it.",
  'سعر منتج في السلة اتغيّر. ارجع للسلة وراجعه قبل ما تأكّد.': "The price of something in your cart changed. Go back to the cart and check it before you confirm.",
  'الطلب أكبر من الحد المسموح للدفع عند الاستلام. قلّل الكمية وجرّب تاني.': "The order is above the limit for cash on delivery. Order less and try again.",
  'الطلب ده خلص أو اتلغى بالفعل.':
      "This order is already finished or cancelled.",
  'الطلب اتسلّم، فمينفعش يتلغى. لو فيه مشكلة اطلب مرتجع من صفحة الطلب.': "The order was delivered, so it cannot be cancelled. If something is wrong, ask for a return from the order page.",
  'الطلب ده بيتلغى أو فيه مشكلة بتتراجع، فمينفعش يكمّل.': "This order is being cancelled or a problem is being reviewed, so it cannot go on.",
  'المحل لسه مجهّزش البضاعة دي. متدفعش قبل ما تبقى جاهزة.': "The shop has not finished these goods yet. Do not pay before they are ready.",
  'الطلب ده اتقبل من مندوب تاني.': 'Another Rider already took this order.',
  'العرض ده خلص وقته أو الطلب اتلغى.':
      "This offer expired or the order was cancelled.",
  'مقدرناش نفتح الاتصال على الموبايل ده.':
      "Couldn't open a call on this phone.",
};
