// English for the Arabic texts of the tayarak_api package, part I: the design pass of 24 December 2026
// (see ../l10n.dart). Keys are the exact Arabic strings passed to tr().
const enI = <String, String>{
  // counts.dart
  '{n} متر': '{n} m',
  '{km} كم': '{km} km',
  'مطعم واحد': '1 restaurant',
  'مطعمين': '2 restaurants',
  '{n} مطاعم': '{n} restaurants',
  '{n} مطعم': '{n} restaurants',
  'منتج واحد': '1 item',
  'منتجين': '2 items',
  '{first} وحاجة تانية': '{first} and 1 more',
  '{first} وحاجتين تانيين': '{first} and 2 more',
  '{first} و{n} حاجات تانية': '{first} and {n} more',
  '{first} و{n} حاجة تانية': '{first} and {n} more',
  '{n} منتجات': '{n} items',
  '{n} منتج': '{n} items',
  'عرض واحد': '1 offer',
  'عرضين': '2 offers',
  '{n} عروض': '{n} offers',
  '{n} عرض': '{n} offers',
  // ui.dart
  'باقي {n} حرف': '{n} characters left',
  // rider_funding_screen.dart, beneficiary_receipts_screen.dart
  'تمن البضاعة': 'Price of the goods',
  'مفيش حاجة تدفعها': 'Nothing to pay',
  'مفيش فلوس راجعة لك': 'No money to get back',
  // rider_custody_screen.dart
  'السجل فاضي': 'The record is empty',
  'مفيش استلام دلوقتي': 'Nothing to pick up now',
  // The order between the shop's yes and the Rider (live.dart)
  'طلبك بيتجهز': 'Your order is being prepared',
  'طلبك جاهز': 'Your order is ready',
  // Signing in with the email (account_screens.dart)
  'الدخول بالإيميل': 'Sign in with email',
  'الدخول برقم الموبايل': 'Sign in with mobile number',
  'الإيميل أو كلمة المرور غلط.': 'Wrong email or password.',
  'رقم الموبايل أو كلمة المرور غلط. لو مش متأكد من الرقم اللي على حسابك، اختار «الدخول بالإيميل».': 'Wrong mobile number or password. If you are not sure which number is on your account, choose “Sign in with email”.',
};
