import 'l10n.dart';

/// Arabic says a number in four ways: one thing and two things have their own words, 3 to 10 (and 103 to 110 …) take
/// the plural, everything else the singular. Each sentence is passed ready (already through tr()).
String counted(
  int n, {
  required String one,
  required String two,
  required String few,
  required String many,
}) => switch (n) {
  1 => one,
  2 => two,
  _ when n % 100 >= 3 && n % 100 <= 10 => few,
  _ => many,
};

String ordersText(int n) => counted(
  n,
  one: tr('طلب واحد'),
  two: tr('طلبين'),
  few: tr('{n} طلبات', {'n': n}),
  many: tr('{n} طلب', {'n': n}),
);
String shopsText(int n) => counted(
  n,
  one: tr('محل واحد'),
  two: tr('محلين'),
  few: tr('{n} محلات', {'n': n}),
  many: tr('{n} محل', {'n': n}),
);
String restaurantsText(int n) => counted(
  n,
  one: tr('مطعم واحد'),
  two: tr('مطعمين'),
  few: tr('{n} مطاعم', {'n': n}),
  many: tr('{n} مطعم', {'n': n}),
);
String productsText(int n) => counted(
  n,
  one: tr('منتج واحد'),
  two: tr('منتجين'),
  few: tr('{n} منتجات', {'n': n}),
  many: tr('{n} منتج', {'n': n}),
);
String offersText(int n) => counted(
  n,
  one: tr('عرض واحد'),
  two: tr('عرضين'),
  few: tr('{n} عروض', {'n': n}),
  many: tr('{n} عرض', {'n': n}),
);
