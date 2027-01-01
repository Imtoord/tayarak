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

/// What the branch adds to the shop's own name: null when it is the same name, and only «الفرع الرئيسي» when the
/// label starts with the shop's name («مطعم أبو علي - الفرع الرئيسي»). The shop's name is already on the line above.
String? branchNote(String shop, String? label) {
  final name = shop.trim(), branch = (label ?? '').trim();
  if (branch.isEmpty || branch == name) return null;
  if (name.isEmpty || !branch.startsWith(name)) return branch;
  final rest = branch.substring(name.length);
  final note = rest.replaceFirst(RegExp(r'^\s*[-–—•|\u060c,:]\s*'), '').trim();
  // «أبو علي» is a part of «أبو عليوة»: without a sign or a space between them it is another name.
  return note.isEmpty
      ? null
      : note == rest
      ? branch
      : note;
}

/// The shop as people say it: its name, and its branch when that says something more. The service writes it the same way
/// (apps/api/src/commerce/shop-place.ts).
String shopPlace(String shop, String? label) => [
  shop.trim(),
  branchNote(shop, label) ?? '',
].where((part) => part.isNotEmpty).join(' • ');

/// A distance as people say it: under a kilometre in metres, to the nearest ten.
String distanceText(int meters) {
  final near = (meters / 10).round() * 10;
  return near == 0
      ? tr('أقل من 10 متر')
      : near < 1000
      ? tr('{n} متر', {'n': near})
      : tr('{km} كم', {'km': (meters / 1000).toStringAsFixed(1)});
}

/// The shops of an order in one line, each name once («كشري أبو علي + فرن الأمل»).
String shopNames(Iterable<String> names) => names
    .map((name) => name.trim())
    .where((name) => name.isNotEmpty)
    .toSet()
    .map(isolate)
    .join(' + ');

/// The things of an order in one line: how many of each of the first three, and how many others there are
/// («5× كشري كبير، 2× رز بلبن»). [more] are others that [lines] does not name.
String itemsText(Iterable<({int qty, String label})> lines, {int more = 0}) {
  final all = lines.toList(), left = all.skip(3).length + more;
  final items = all
      .take(3)
      .map((line) => '${line.qty}× ${isolate(line.label)}')
      .join(tr('، '));
  return left == 0
      ? items
      : counted(
          left,
          one: tr('{items} وصنف كمان', {'items': items}),
          two: tr('{items} وصنفين كمان', {'items': items}),
          few: tr('{items} و{n} أصناف كمان', {'items': items, 'n': left}),
          many: tr('{items} و{n} صنف كمان', {'items': items, 'n': left}),
        );
}

/// A length of time as people say it («دقيقتين», «5 دقايق», «12 دقيقة»), for a sentence that says how long.
String secondsText(int n) => counted(
  n,
  one: tr('ثانية'),
  two: tr('ثانيتين'),
  few: tr('{n} ثواني', {'n': n}),
  many: tr('{n} ثانية', {'n': n}),
);
String minutesText(int n) => counted(
  n,
  one: tr('دقيقة'),
  two: tr('دقيقتين'),
  few: tr('{n} دقايق', {'n': n}),
  many: tr('{n} دقيقة', {'n': n}),
);
String hoursText(int n) => counted(
  n,
  one: tr('ساعة'),
  two: tr('ساعتين'),
  few: tr('{n} ساعات', {'n': n}),
  many: tr('{n} ساعة', {'n': n}),
);
String daysText(int n) => counted(
  n,
  one: tr('يوم'),
  two: tr('يومين'),
  few: tr('{n} أيام', {'n': n}),
  many: tr('{n} يوم', {'n': n}),
);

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
String pharmaciesText(int n) => counted(
  n,
  one: tr('صيدلية واحدة'),
  two: tr('صيدليتين'),
  few: tr('{n} صيدليات', {'n': n}),
  many: tr('{n} صيدلية', {'n': n}),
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

/// Single things in the cart, whatever they are: two of one product are two pieces.
String piecesText(int n) => counted(
  n,
  one: tr('قطعة واحدة'),
  two: tr('قطعتين'),
  few: tr('{n} قطع', {'n': n}),
  many: tr('{n} قطعة', {'n': n}),
);
String medicinesText(int n) => counted(
  n,
  one: tr('دوا واحد'),
  two: tr('دوايين'),
  few: tr('{n} أدوية', {'n': n}),
  many: tr('{n} دوا', {'n': n}),
);
String offersText(int n) => counted(
  n,
  one: tr('عرض واحد'),
  two: tr('عرضين'),
  few: tr('{n} عروض', {'n': n}),
  many: tr('{n} عرض', {'n': n}),
);

/// The first thing of a list and how many more there are: «عيش وحاجتين تانيين».
String andMore(String first, int more) {
  if (more < 1) return first;
  final words = {'first': isolate(first), 'n': '$more'};
  return counted(
    more,
    one: tr('{first} وحاجة تانية', words),
    two: tr('{first} وحاجتين تانيين', words),
    few: tr('{first} و{n} حاجات تانية', words),
    many: tr('{first} و{n} حاجة تانية', words),
  );
}
