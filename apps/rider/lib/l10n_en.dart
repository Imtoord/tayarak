// English for the Arabic texts of the rider app (see package:tayarak_api/l10n.dart).
// Keys are the exact Arabic strings passed to tr(); values keep the same {placeholders}.
const riderEnglish = <String, String>{
  'طيارك • المندوب': "Tayarak • Rider",
  'كل مشوار، في أمان': "Every trip, safely",
  // connected_rider.dart
  'تعذّر تحديث الرحلة. البيانات الظاهرة ممكن تكون قديمة.':
      "Couldn't update the trip. What you see may be out of date.",
  'سجّل الدخول بحساب المندوب الحالي.':
      "Sign in with the current Rider account.",
  'جلسة المندوب اتغيّرت. حدّث الرحلة من جديد.':
      "The Rider session changed. Refresh the trip again.",
  'مفيش رحلة مقبولة حاليًا': "No accepted trip right now",
  'المسار متوقف للمراجعة • متبدأش استلام جديد':
      "Route paused for review • Don't start a new pickup",
  'الموقع أو خطة المسار قديمة • محتاجة تحديث من الخدمة': "Location or route plan is out of date • Needs an update from the service",
  'عرض خط الطرق لسه غير مفعّل': "Road line display isn't turned on yet",
  'مزوّد الطرق مش متاح • مفيش مسافة أو وقت تقديري بديل':
      "Routing provider unavailable • No substitute distance or time estimate",
  'خط الطرق من الخدمة • السعر الأصلي محفوظ':
      "Road line from the service • Original price kept",
  'رحلتك': "Your trip",
  'فلوسك': "Your money",
  'حسابك': "Your account",
  'إشعارات الطلبات': "Order notifications",
  'جرّب محاكاة': "Try a simulation",
  'رحلتي': "My trip",
  'فلوسي': "My money",
  'حسابي': "My account",
  'جاري التحديث': "Updating",
  'أهلاً بيك يا كابتن': "Welcome, Captain",
  'سجّل دخولك علشان تشوف رحلتك والعروض المتاحة.':
      "Sign in to see your trip and available offers.",
  'الحساب بتجهزه الإدارة. التطبيق مش بيطلب موقع جهازك في المرحلة دي.': "Your account is set up by the admin team. The app doesn't ask for your device location at this step.",
  'المسار ماتحدثش: {problem} العروض شغالة عادي.':
      "The route didn't update: {problem} Offers still work as usual.",
  'العروض المتاحة': "Available offers",
  'مفيش عروض متاحة دلوقتي.': "No offers available right now.",
  'اتصل علشان تستقبل عروض.': "Go online to receive offers.",
  'الطلبات الحقيقية': "Real orders",
  'ادفع للمحل، وحصّل من العميل، وشوف عمولتك':
      "Pay the shop, collect from the customer, and see your commission",
  'حسابي مع طيارك': "My account with Tayarak",
  'نصيبك من التوصيل، العمولة، والكشوف':
      "Your share of delivery, commission, and statements",
  'فلوس بضاعة طلباتك': "Goods money for your orders",
  'اللي دفعته للمحلات واستلمته من العملاء':
      "What you paid shops and collected from customers",
  'فلوس بضاعة راجعة لك من طيارك': "Goods money Tayarak owes you back",
  'نسخة تجريبية • التطبيق بيسجّل بس، ومش بيحوّل فلوس':
      "Test version • The app only records; it doesn't transfer money",
  'الاسم والموبايل وكلمة المرور': "Name, mobile and password",
  'المساعدة': "Help",
  'اكتب لطيارك وتابع الرد': "Write to Tayarak and follow the reply",
  'مرتجعات معاك': "Returns you're carrying",
  'بضاعة لازم ترجع للمحل بعد إلغاء الطلب':
      "Goods that must go back to the shop after an order is cancelled",
  'استلامات سابقة': "Past pickups",
  'تسجيل الخروج': "Sign out",
  'رجوع': "Back",
  'تقفل استقبال العروض؟': "Stop receiving offers?",
  'الطلبات اللي معاك هتفضل معاك لحد ما تسلّمها. مش هتجيلك عروض جديدة.': "The orders you're carrying stay with you until you deliver them. You won't get new offers.",
  'مش هتجيلك عروض لحد ما تتصل تاني.':
      "You won't get offers until you go online again.",
  'قفل الاستقبال': "Stop receiving",
  'نشارك موقعك وانت بتستقبل عروض؟':
      "Share your location while you receive offers?",
  'علشان نرشّحلك الطلبات القريبة ونحسب الطريق، طيارك هياخد موقع موبايلك الدقيق طول ما الاستقبال شغّال بس، وهتشوف إشعار طول الوقت ده. أول ما تقفل الاستقبال أو تخرج من حسابك، بنبطّل ناخد الموقع. مش بناخد موقعك وانت قافل الاستقبال، ولا بنبيعه لحد.': "To suggest nearby orders and work out the route, Tayarak collects your phone's precise location only while receiving is on, and you'll see a notification the whole time. As soon as you stop receiving or sign out, we stop collecting your location. We don't collect your location while receiving is off, and we never sell it to anyone.",
  'موافق، اتصل': "Agree and go online",
  'مش قادرين نوصل لموقع الموبايل. جرّب تاني.':
      "We can't get the phone's location. Try again.",
  'تستقبل عروض؟': "Receive offers?",
  'علشان نرشّحلك الطلبات القريبة، التطبيق هيبعت موقع تجريبي ثابت، مش موقع موبايلك. بيقف أول ما تقفل الاستقبال.': "To suggest nearby orders, the app sends a fixed test location, not your phone's location. It stops as soon as you stop receiving.",
  'الاستقبال شغّال بس موقعك مش بيتبعت، فمش هتجيلك عروض.': "Receiving is on but your location isn't being sent, so you won't get offers.",
  'ابعت موقعي': "Send my location",
  'أهلاً {name}': "Hi {name}",
  'مفيش طلبات معاك': "No orders with you",
  'طلبات معاك: {count}': "Orders with you: {count}",
  'متصل وبتستقبل عروض': "Online and receiving offers",
  'مش متصل': "Offline",
  'الإدارة موقفة حسابك عن استقبال العروض. كلّمهم.': "The admin team has stopped your account from receiving offers. Contact them.",
  'تحديث الرحلة والعروض': "Refresh trip and offers",
  'طلب من {count} محلات': "Order from {count} shops",
  'عرض طلب جديد': "New order offer",
  'متبقي {seconds} ثانية': "{seconds} seconds left",
  'العرض انتهى • حدّث القائمة': "Offer expired • Refresh the list",
  'نصيبك': "Your share",
  'من أول محل للعميل': "From the first shop to the customer",
  '{km} كم': "{km} km",
  'كاش تدفعه للمحلات': "Cash you pay the shops",
  'مفيش': "None",
  'هتستلم من:': "You'll pick up from:",
  'و{count} محلات تانية': "and {count} more shops",
  'عنوان العميل بيظهر بعد القبول.':
      "The customer's address shows after you accept.",
  'قبول العرض': "Accept offer",
  'رفض العرض': "Decline offer",
  'مفيش تطبيق خرايط على الموبايل.': "There's no maps app on this phone.",
  'لما تقبل عرض، محطاتك هتظهر هنا بالترتيب.':
      "When you accept an offer, your stops will show here in order.",
  'استلام البضاعة من المحل': "Pick up goods from the shop",
  'الخطوة الجاية': "Next step",
  'استلم من {shop}': "Pick up from {shop}",
  'المحل': "the shop",
  'سلّم للعميل': "Deliver to the customer",
  'دي آخر محطة في الرحلة': "This is the last stop on the trip",
  'باقي محطتين في الرحلة': "2 stops left on the trip",
  'باقي {count} محطات في الرحلة': "{count} stops left on the trip",
  'باقي {count} محطة في الرحلة': "{count} stops left on the trip",
  'افتح الطريق في تطبيق الخرايط': "Open the route in a maps app",
  'دفع تمن البضاعة للمحل': "Pay the shop for the goods",
  'سلّم الطلب وحصّل الفلوس': "Hand over and collect the cash",
  'طلبات تجريبية': "Test orders",
  'آخر بيانات محفوظة • ممكن تكون قديمة': "Last saved data • May be out of date",
  'استلام {number}': "Pickup {number}",
  'تسليم {number}': "Drop-off {number}",
  'الخريطة من غير شوارع لحد ما خادم الخرايط يتفعّل':
      "The map has no streets until the map server is turned on",
  'كل محطات المسار': "All route stops",
  'تثبيت الخريطة': "Lock the map",
  'تحريك الخريطة': "Move the map",
  'مسافة الطريق: {meters} متر • زمن الحركة فقط: {seconds} ثانية، من غير انتظار المحلات.': "Road distance: {meters} m • Travel time only: {seconds} seconds, not counting waiting at shops.",
  'الخط تقريبي، مش طريق حقيقي': "The line is approximate, not a real road",
  'محطات الرحلة': "Trip stops",
  'استلام': "Pickup",
  'تسليم': "Drop-off",
  'محطة {number}': "Stop {number}",
  'طلب رقم {code}': "Order {code}",
  'محادثة العميل • طلب {code}': "Customer chat • Order {code}",
  'مشكلة في طلب {code}؟ كلّم طيارك':
      "Problem with order {code}? Contact Tayarak",
  // device_position.dart
  'تحديد الموقع متاح على أندرويد بس.': "Location is only available on Android.",
  'شغّل الـ GPS من إعدادات الموبايل الأول.':
      "Turn on GPS in your phone settings first.",
  'من غير إذن الموقع مش هتجيلك عروض. تقدر تديه من إعدادات التطبيق.': "Without location permission you won't get offers. You can allow it in the app settings.",
  'طيارك المندوب • بتستقبل عروض': "Tayarak Rider • Receiving offers",
  'بنشارك موقعك لحد ما تقفل الاستقبال.':
      "We share your location until you stop receiving.",
  'مشاركة الموقع': "Location sharing",
  // legal_links.dart
  'سياسة الخصوصية': "Privacy policy",
  'الشروط': "Terms",
  // main.dart (offline simulation)
  'تعذّر تحميل السيناريو. اقفل وافتح المعاينة.':
      "Couldn't load the scenario. Close and reopen the preview.",
  'طيارك • رحلة تجريبية': "Tayarak • Test trip",
  'إعادة التجربة': "Restart the test",
  'DEMO • محاكاة فقط — مفيش تتبع GPS أو طلبات حقيقية':
      "DEMO • Simulation only — no GPS tracking or real orders",
  '{count} طلبات تجريبية • دراجة نارية • بدون أموال':
      "{count} test orders • Motorbike • No money",
  'Tayarak synthetic map • CC0 • ليست طرقًا حقيقية':
      "Tayarak synthetic map • CC0 • Not real roads",
  'المسار متوقف للمراجعة بعد طلب الإلغاء • باقي الطلبات محفوظة': "Route paused for review after the cancellation request • Other orders are kept",
  'غير متصل • آخر موقع تجريبي من {seconds} ث':
      "Offline • Last test location {seconds} s ago",
  'الموقع قديم • الحركة متوقفة ({seconds} ث)':
      "Location out of date • Movement paused ({seconds} s)",
  'موقع تجريبي • لا يتم جمع موقع جهازك':
      "Test location • Your device location isn't collected",
  'إيقاف الحركة': "Pause movement",
  'تشغيل المحاكاة': "Start simulation",
  'إيقاف المتابعة': "Stop following",
  'تابع المندوب': "Follow the Rider",
  'كل المحطات': "All stops",
  'عرض طلب إضافي • DEMO-C': "Extra order offer • DEMO-C",
  'قبول محلي للتجربة فقط. فحص السعة والمسار والنقد الفعلي مسؤولية الخادم.': "Local acceptance for testing only. The server is responsible for checking capacity, route and actual cash.",
  'تم القبول التجريبي وإضافة المحطات': "Test acceptance done and stops added",
  'انتهى العرض • أعد التجربة': "Offer expired • Restart the test",
  'قبول صريح ({seconds} ث)': "Accept explicitly ({seconds} s)",
  'استلام وتسليم • DEMO-C': "Pickup and drop-off • DEMO-C",
  'استعادة الاتصال': "Reconnect",
  'اختبار انقطاع الاتصال': "Test a lost connection",
  'تحديث الموقع التجريبي': "Refresh the test location",
  'اختبار موقع قديم': "Test an out-of-date location",
  'محاكاة طلب إلغاء أ': "Simulate cancellation request A",
  'لا سعر أو ETA حقيقي. الخط مسار مخترع داخل شبكة مخترعة، وليس ناتج مزوّد طرق. المتبقي هو خطوات محاكاة فقط.': "No real price or ETA. The line is a made-up route in a made-up network, not output from a routing provider. What remains is simulation steps only.",
  'آخر موقع وصل من {n} دقيقة. لو فضل كده مش هتجيلك عروض: اتأكد من النت والـ GPS.': "Your last position arrived {n} min ago. If this goes on you will get no offers: check the internet and the GPS.",
  'كلّم المحل • طلب {code}': "Message the shop • Order {code}",
  'استلم من الراسل، وسلّم بكود المستلم':
      "Pick up from the sender, deliver with the recipient's code",
  'مقدرناش نفتح الاتصال على الموبايل ده.':
      "Couldn't open a call on this phone.",
  'عرض طرد {size}': '{size} parcel offer',
  'من الراسل للمستلم': 'Sender to recipient',
  'كاش تدفعه': 'Cash you pay',
  'عنوان الاستلام والتسليم بيظهروا بعد القبول.':
      'The pickup and delivery addresses show after you accept.',
  'استلم الطرد من الراسل': 'Pick up the parcel from the sender',
  'سلّم الطرد بالكود': 'Deliver the parcel with the code',
};
