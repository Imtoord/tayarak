// English for the Arabic texts of the Rider-only screens of the tayarak_api package, design v5 (see ../l10n.dart).
// Keys are the exact Arabic strings passed to tr(); values keep the same {placeholders}.
const enR = <String, String>{
  // rider_kit.dart
  'استلم من المحل': 'Picked up from the shop',
  'الخطوة ١ من ٢: استلم من المحل': 'Step 1 of 2: pick up from the shop',
  'الخطوة ٢ من ٢: وصّل للعميل': 'Step 2 of 2: deliver to the customer',
  'باقي {count}': '{count} left',
  'باقي {seconds} ثانية على العرض': '{seconds} seconds left on the offer',
  '١ استلم من المحل': '1 Pick up from the shop',
  '٢ وصّل للعميل': '2 Deliver to the customer',
  'استلم الطرد': 'Picked up the parcel',
  '١ استلم الطرد': '1 Pick up the parcel',
  '٢ سلّم الطرد': '2 Deliver the parcel',
  '٢ رجّع الطرد للراسل': '2 Return the parcel to the sender',
  'الخطوة ١ من ٢: استلم الطرد': 'Step 1 of 2: pick up the parcel',
  'الخطوة ٢ من ٢: سلّم الطرد': 'Step 2 of 2: deliver the parcel',
  'الخطوة ٢ من ٢: رجّع الطرد للراسل':
      'Step 2 of 2: return the parcel to the sender',
  // tayarak_api.dart: the titles the service writes for a stop, and refusals the Rider meets
  'استلام الطرد': 'Parcel pickup',
  'تسليم الطرد • {name}': 'Parcel delivery • {name}',
  'رجوع الطرد للراسل': 'Return the parcel to the sender',
  'مكان استلام الطرد': 'Parcel pickup point',
  'نقطة الركوب': 'Pickup point',
  'مش قادرين نحسب الطريق دلوقتي. جرّب تاني بعد شوية.':
      "We can't work out the road right now. Try again in a little while.",
  'كود البدء غلط. اتأكد منه مع العميل واكتبه تاني.':
      'Wrong start code. Check it with the customer and type it again.',
  // live_screen.dart, rider_statement_screen.dart
  'طلباتي الشغالة': 'My active orders',
  'الحركات': 'Movements',
};
