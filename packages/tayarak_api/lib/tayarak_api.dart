import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform;

import 'package:http/http.dart' as http;

import 'basemap.dart' show configuredApiBase;
import 'counts.dart';
import 'l10n.dart';
import 'ui.dart' show cairoClock, cairoDay, serverDay, serverMoment, Tone;

export 'counts.dart';

part 'accounts.dart';
part 'customer_quote.dart';
part 'customer_checkout.dart';
part 'custody.dart';
part 'delivery.dart';
part 'discovery.dart';
part 'favorites.dart';
part 'returns.dart';
part 'settlements.dart';
part 'support.dart';
part 'live.dart';
part 'reviews.dart';
part 'promotions.dart';
part 'substitutions.dart';
part 'rider_performance.dart';
part 'scheduled.dart';
part 'referrals.dart';
part 'devices.dart';
part 'anything.dart';
part 'parcels.dart';
part 'rides.dart';
part 'places.dart';
part 'funnel.dart';
part 'options.dart';
part 'pharmacy_chat.dart';
part 'clinics.dart';
part 'pharmacy_invoice.dart';

typedef Json = Map<String, dynamic>;

/// Shown when the service refuses an address, quote or order because the point is outside the delivery area.
String get outsideDeliveryAreaMessage => tr('العنوان ده برّه منطقة التوصيل');

/// Shown when the customer already has as many open orders as the service allows.
String get openOrdersLimitMessage => tr(
  'عندك طلبات لسه مفتوحة ووصلت للحد المسموح. استنى طلب منهم يخلص، أو الغيه من «طلباتي»، وبعدين أكّد تاني.',
);

/// The clear text for a refusal (400, 401, 404, 409, 429 or 503) whose reason the person can act on, or null. The service's own words
/// are only compared with the known ones and never shown.
String? _knownRefusal(http.Response response) {
  if (!const [400, 401, 404, 409, 429, 503].contains(response.statusCode)) {
    return null;
  }
  try {
    final body = jsonDecode(utf8.decode(response.bodyBytes));
    final message = body is Map ? body['message'] : null;
    if (message is! String) return null;
    if (message.toLowerCase().contains('outside the delivery area')) {
      return outsideDeliveryAreaMessage;
    }
    // The hour it opens again may follow (hours.ts).
    if (message.startsWith('This shop is closed now')) {
      return tr('المحل مقفول دلوقتي');
    }
    return switch (message) {
      'Finish your open orders first' ||
      'Too many open requests' => openOrdersLimitMessage,
      'Product unavailable or insufficient stock' ||
      'Stock changed; reload the cart' => tr(
        'في منتج في السلة خلص أو كميته مش كفاية. ارجع للسلة وعدّلها.',
      ),
      'Product price changed; update the cart to acknowledge it' => tr(
        'سعر منتج في السلة اتغيّر. ارجع للسلة وراجعه قبل ما تأكّد.',
      ),
      'Order total is above the cash-on-delivery limit' => tr(
        'الطلب أكبر من الحد المسموح للدفع عند الاستلام. قلّل الكمية وجرّب تاني.',
      ),
      'Order is already cancelled' ||
      'This order is already finished' => tr('الطلب ده خلص أو اتلغى بالفعل.'),
      'Delivered order: ask for a return instead' => tr(
        'الطلب اتسلّم، فمينفعش يتلغى. لو فيه مشكلة اطلب مرتجع من صفحة الطلب.',
      ),
      'This order is being cancelled or disputed' => tr(
        'الطلب ده بيتلغى أو فيه مشكلة بتتراجع، فمينفعش يكمّل.',
      ),
      // The customer removing an item from a placed order (item-removal.ts).
      'This shop order is ready or finished; its products cannot change now' =>
        tr('المحل جهّز الطلب خلاص، فمينفعش تشيل منه حاجة دلوقتي.'),
      'This order is being cancelled or is finished' => tr(
        'الطلب ده بيتلغى أو خلص، فمينفعش يتغيّر.',
      ),
      'Cash is already recorded for this shop order' => tr(
        'المندوب دفع للمحل خلاص، فمينفعش تشيل حاجة من الطلب.',
      ),
      'This is the last item and the shop already accepted the order; contact the shop or support to cancel' =>
        tr(
          'ده آخر منتج والمحل قبل الطلب. لو عايز تلغي، كلّم المحل أو خدمة العملاء.',
        ),
      'A discounted order keeps its products; contact support' => tr(
        'الطلب ده عليه خصم، فمينفعش تشيل منه. كلّم خدمة العملاء.',
      ),
      'This item is already out of the order' => tr(
        'المنتج ده اتشال من الطلب بالفعل.',
      ),
      'This shop order changed; reload' => tr(
        'الطلب اتغيّر. حدّث الصفحة وجرّب تاني.',
      ),
      'The shop has not marked these goods ready' => tr(
        'المحل لسه مجهّزش البضاعة دي. متدفعش قبل ما تبقى جاهزة.',
      ),
      'Offer expired or closed' ||
      'Offer no longer open' => tr('العرض ده خلص وقته أو الطلب اتلغى.'),
      'Another Rider already took this order' => tr(
        'الطلب ده اتقبل من مندوب تاني.',
      ),
      // A customer paused after a refused purchase (owner decision D19).
      'New orders are paused on this account; contact support' => tr(
        'الطلبات الجديدة موقوفة على حسابك. كلّم خدمة العملاء.',
      ),
      'The sending rules changed; read them again' => tr(
        'شروط الإرسال اتغيّرت. اقفل الصفحة وافتحها تاني علشان تقراها.',
      ),
      // «اطلب أي حاجة» (anything-orders.ts): each refusal says its own reason.
      'Nothing to answer' => tr('مفيش حاجة مستنية ردّك دلوقتي. حدّث الصفحة.'),
      'Another Rider took this request, or it changed' => tr(
        'مندوب تاني سبقك، أو الطلب اتغيّر. حدّث الصفحة.',
      ),
      'Go online to take requests' => tr('اتصل الأول علشان تقدر تاخد طلبات.'),
      'This request needs another region or vehicle' => tr(
        'الطلب ده لمنطقة أو مركبة تانية.',
      ),
      'Finish your current order-anything request first' => tr(
        'معاك طلب «اطلب أي حاجة» شغال. خلّصه الأول.',
      ),
      'Finish the ride you are on first' => tr('معاك مشوار شغال. خلّصه الأول.'),
      'Commission overdue' => tr(
        'عليك عمولة متأخرة. سددها علشان تقدر تاخد طلبات.',
      ),
      'Cash exposure limit' => tr(
        'الطلب ده محتاج كاش أكتر من المسموح ليك دلوقتي.',
      ),
      "The receipt is above the customer's limit; ask the customer first" => tr(
        'الفاتورة أكبر من حد العميل. اطلب منه يزوّد الحد الأول.',
      ),
      'This request is cancelled' => tr(
        'الطلب ده اتلغى. لو كنت اشتريت حاجة، كلّم الدعم.',
      ),
      // The road server is down, or no road plan fits the orders in hand (logistics/routing.ts).
      'No safe route meets precedence, capacity, readiness and deadlines' ||
      'Reliable road routing is unavailable for this vehicle' ||
      'Reliable road routing unavailable' ||
      'Incomplete road matrix' => tr(
        'مش قادرين نحسب الطريق دلوقتي. جرّب تاني بعد شوية.',
      ),
      // The price of a personal ride (ride_price.dart).
      'The price changed; look at it again' => tr(
        'السعر اتغيّر. بص عليه تاني واختار.',
      ),
      'This Rider is no longer free; choose another' => tr(
        'المندوب ده بقى مشغول. اختار مندوب تاني.',
      ),
      'A Rider is coming already' => tr('في مندوب قبل مشوارك وجايلك خلاص.'),
      'The price is agreed already' => tr('السعر اتفقتوا عليه خلاص.'),
      'The customer already pays this much; take the ride' => tr(
        'العميل بقى يدفع المبلغ ده. اقبل المشوار على طول.',
      ),
      'This price is too far from the suggested fare' => tr(
        'السعر ده بعيد عن السعر المقترح للمشوار.',
      ),
      // A pharmacy's invoice (pharmacy_invoice.dart).
      'This invoice was already ordered' => tr('الفاتورة دي اتطلبت قبل كده.'),
      'The pharmacy cancelled this invoice' => tr(
        'الصيدلية لغت الفاتورة دي. شوف المحادثة، ممكن تكون بعتت واحدة جديدة.',
      ),
      'This pharmacy is not available in this region' => tr(
        'سلتك فيها منتجات من منطقة تانية. خلّصها أو فضّيها الأول.',
      ),
      'A pharmacy invoice in the cart is not available now; remove it' => tr(
        'في فاتورة صيدلية في السلة مش متاحة دلوقتي. شيلها من السلة وكمّل.',
      ),
      // The service had no room for the request and saved nothing (identity/password.ts, management/mutations.ts).
      'Busy; try again' ||
      'Too many people are ordering this now; retry shortly' ||
      'The server is busy and nothing was saved; try again with the same idempotency key' =>
        tr('السيرفر مشغول دلوقتي ومفيش حاجة اتسجلت. جرّب تاني بعد شوية.'),
      _ => _accountRefusal(message) ?? _clinicRefusal(message),
    };
  } catch (_) {
    return null;
  }
}

/// Why a new password or an account step was refused. A step's general text never hides these: "check the new
/// password" left people guessing which rule they broke (staging, 21 December 2026).
String? _accountRefusal(String message) => switch (message) {
  'Password is too easy to guess' ||
  'Password is too easy to guess: use more different characters' => tr(
    'كلمة المرور دي سهلة التخمين. اختار كلمة أصعب، زي جملة من كام كلمة.',
  ),
  'Password must not contain your phone number' => tr(
    'كلمة المرور مينفعش يكون فيها رقم موبايلك.',
  ),
  'Password must not contain invisible characters' => tr(
    'كلمة المرور فيها حرف مش ظاهر. اكتبها بإيدك من غير نسخ.',
  ),
  'Password must not start or end with a space' => passwordSpaceMessage,
  'Too many codes this hour; try again later' => tr(
    'طلبت أكواد كتير. جرّب بعد ساعة.',
  ),
  // Counted for everybody on one Wi-Fi or one address of a mobile company, not for this person.
  'Too many codes from this address; try again later' => tr(
    'فيه أكواد كتير اتطلبت من نفس الشبكة. جرّب من بيانات الموبايل، أو بعد ساعة.',
  ),
  // A new password starts the day's count again.
  'Too many login attempts for this number today; try again tomorrow or reset the password' =>
    tr('محاولات كتير النهارده. جرّب بكرة، أو اختار «نسيت كلمة المرور».'),
  'This password opens your account in the other app' => tr(
    'كلمة المرور دي بتاعة حسابك في التطبيق التاني. كل حساب ليه كلمة مرور لوحده، ولو نسيتها اختار «نسيت كلمة المرور».',
  ),
  'This account belongs to the other app' => _otherAppOnly,
  'Unknown field' => _olderService,
  'This step expired; start again' => tr(
    'الخطوة دي خلص وقتها أو اتحفظت قبل كده. جرّب تسجّل دخولك، ولو منفعش ابدأ من الأول.',
  ),
  _ => null,
};
String get passwordSpaceMessage =>
    tr('كلمة المرور فيها مسافة في الأول أو الآخر. امسحها.');

/// The password is right, but the number's only account is on the other side; [TayarakApi.login] says which app.
String get _wrongSignIn => tr('رقم الموبايل أو كلمة المرور غلط.');
String get _otherAppOnly => tr('الرقم ده حسابه في تطبيق طيارك التاني.');

/// The app is newer than the service, or the reverse; normally handled before anybody reads it ([_requestNew]).
String get _olderService => tr('حدّث التطبيق وجرّب تاني.');

class ApiException implements Exception {
  const ApiException(this.status, this.message, {this.known = false});
  final int status;
  final String message;

  /// The service gave a reason this app has words for, and [message] already says it: a screen shows it as it is.
  final bool known;

  /// The service answered that this is closed here, or not there for this account. Any other failure, such as a lost
  /// connection, says nothing about it.
  bool get closed => const [403, 404, 503].contains(status);
  @override
  String toString() => message; // Never include URL, token or raw response.
}

Json jsonObject(dynamic value) {
  if (value is! Map<String, dynamic>) {
    throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
  }
  return value;
}

int integer(dynamic value) {
  if (value is! int || value < 0 || value > 2147483647) {
    throw ApiException(502, tr('قيمة غير صالحة من الخدمة.'));
  }
  return value;
}

String text(dynamic value) {
  if (value is! String || value.isEmpty) {
    throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
  }
  return value;
}

List<Json> objects(dynamic value) {
  if (value is! List) {
    throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
  }
  return value.map(jsonObject).toList();
}

/// Sessions, short offers and quotes expire by the service's clock, not the phone's.
Duration _clockOffset = Duration.zero;
DateTime serviceNow() => DateTime.now().toUtc().add(_clockOffset);
void _readClock(String? header) {
  final parts = RegExp(
    r'^\w{3}, (\d{2}) (\w{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$',
  ).firstMatch(header ?? '');
  if (parts == null) return;
  const months = 'JanFebMarAprMayJunJulAugSepOctNovDec';
  final at = DateTime.utc(
    int.parse(parts[3]!),
    months.indexOf(parts[2]!) ~/ 3 + 1,
    int.parse(parts[1]!),
    int.parse(parts[4]!),
    int.parse(parts[5]!),
    int.parse(parts[6]!),
  );
  final offset = at.difference(DateTime.now().toUtc());
  // The header has whole seconds, so a small difference means nothing.
  _clockOffset = offset.inSeconds.abs() < 3 ? Duration.zero : offset;
}

/// Invisible direction marks are refused by the service, and copied amounts carry them.
String plainMessage(String value) =>
    value.replaceAll(RegExp('[\u202a-\u202e\u2066-\u2069]'), '').trim();

/// Pounds and piasters with thousands separators, kept left-to-right inside Arabic text: `-1,234.50 ج.م`.
String egp(int piasters) =>
    tr('{amount} ج.م', {'amount': '\u2066${_pounds(piasters)}\u2069'});

/// The same amount without «.00» when it is whole pounds («194 ج.م», «22.50 ج.م»). For the cart page, where many
/// amounts stand together; a receipt keeps [egp].
String egpShort(int piasters) => egp(piasters).replaceFirst('.00', '');

String _pounds(int piasters) {
  final whole = (piasters.abs() ~/ 100).toString().replaceAllMapped(
    RegExp(r'\B(?=(\d{3})+$)'),
    (_) => ',',
  );
  final cents = (piasters.abs() % 100).toString().padLeft(2, '0');
  return '${piasters < 0 ? '-' : ''}$whole.$cents';
}

String mutationKey() => base64Url
    .encode(List.generate(24, (_) => Random.secure().nextInt(256)))
    .replaceAll('=', '');

class Identity {
  const Identity({required this.id, required this.name, required this.role});
  Identity.fromJson(Json value)
    : id = text(value['id']),
      name = text(value['displayName']),
      role = text(value['role']);
  final String id, name, role;
}

class Region {
  Region.fromJson(Json value)
    : id = text(value['id']),
      name = text(value['name']),
      centerLat = _centerPart(value['center'], 'lat'),
      centerLng = _centerPart(value['center'], 'lng');
  final String id, name;

  /// The middle of the region's boundary; null while the region has none.
  final double? centerLat, centerLng;

  static double? _centerPart(Object? center, String key) =>
      center is Map && center[key] is num
      ? (center[key] as num).toDouble()
      : null;
}

/// Where an approved picture loads from: the bucket's https address, or a path on the service meanwhile.
class PictureLinks {
  PictureLinks.fromJson(Json value)
    : imageId = text(value['imageId']),
      imageUrl = value['imageUrl'] as String?,
      thumbUrl = value['thumbUrl'] as String?;
  final String imageId;
  final String? imageUrl, thumbUrl;
  static PictureLinks? of(Object? value) =>
      value is Map<String, dynamic> ? PictureLinks.fromJson(value) : null;
}

/// A picture at the top of the customer home, made by the region's staff; it may open a shop.
/// Where a Rider's own photo stands (rider/photo/status).
class RiderPhotoStatus {
  RiderPhotoStatus.fromJson(Json value)
    : inUse = value['inUse'] == true,
      waitingSince = value['waitingSince'] is String
          ? DateTime.tryParse(value['waitingSince'] as String)
          : null,
      refusedBecause = value['refusedBecause'] as String?;

  /// Customers see a photo of this Rider.
  final bool inUse;

  /// When the photo that waits for staff was sent; null when none waits.
  final DateTime? waitingSince;

  /// Why staff refused the last photo; null unless the last one was refused.
  final String? refusedBecause;
}

class HomeBanner {
  HomeBanner.fromJson(Json value)
    : id = text(value['id']),
      title = text(value['title']),
      caption = value['caption'] as String?,
      badge = value['badge'] as String?,
      imageUrl = value['imageUrl'] as String?,
      thumbUrl = value['thumbUrl'] as String?,
      shop = value['shop'] is Map
          ? Branch.fromJson(jsonObject(value['shop']))
          : null;
  final String id, title;

  /// Words drawn on the picture: a headline and a small red label; null when staff wrote none or from an older
  /// service.
  final String? caption, badge;
  final String? imageUrl, thumbUrl;
  final Branch? shop;
}

class Branch {
  Branch.fromJson(Json value)
    : id = text(value['id']),
      label = text(value['label']),
      vendorName = text(jsonObject(value['vendor'])['name']),
      category = text(jsonObject(value['vendor'])['category']),
      logo = PictureLinks.of(jsonObject(value['vendor'])['logo']),
      cover = PictureLinks.of(jsonObject(value['vendor'])['cover']),
      rating = value['rating'] == null
          ? null
          : RatingSummary.fromJson(jsonObject(value['rating'])),
      cuisines = [
        for (final c
            in (jsonObject(value['vendor'])['cuisines'] as List?) ?? const [])
          if (c is String) c,
      ],
      readyInSeconds = value['readyInSeconds'] is int
          ? value['readyInSeconds'] as int
          : null,
      deliveryFromPiasters = value['deliveryFromPiasters'] is int
          ? value['deliveryFromPiasters'] as int
          : null,
      // A server without opening hours says nothing: the shop is open as before.
      openNow = value['openNow'] != false,
      nextOpensAt = value['nextOpensAt'] is String
          ? DateTime.tryParse(value['nextOpensAt'] as String)
          : null;
  final String id, label, vendorName, category;

  /// The shop's approved logo and cover; null while it has none, or from an older service.
  final PictureLinks? logo, cover;
  final RatingSummary? rating;

  /// What the shop cooks («أنواع الأكل»), names from [Cuisine.all]; empty for a shop that has not chosen.
  final List<String> cuisines;

  /// How long the shop says it takes to prepare an order; null when it has not said.
  final int? readyInSeconds;

  /// The lowest delivery fee the area's prices allow («توصيل من …»); the real fee is the quote at checkout.
  final int? deliveryFromPiasters;

  /// False while the shop's weekly hours or a closure keep it shut.
  final bool openNow;
  final DateTime? nextOpensAt;

  /// "مقفول دلوقتي – بيفتح بكرة 10:00" for a shut shop, nothing for an open one.
  String? closedLine([DateTime? now]) => openNow
      ? null
      : nextOpensAt == null
      ? tr('مقفول دلوقتي')
      : tr('مقفول دلوقتي – {opens}', {
          'opens': opensText(nextOpensAt!, now ?? serviceNow()),
        });
}

List<String> get _weekdays => [
  tr('الاتنين'),
  tr('التلات'),
  tr('الأربع'),
  tr('الخميس'),
  tr('الجمعة'),
  tr('السبت'),
  tr('الأحد'),
];

/// "بيفتح النهاردة 18:00", "بيفتح بكرة 10:00" or "بيفتح الجمعة 10:00", in the phone's own clock.
String opensText(DateTime opensAt, DateTime now) {
  final at = opensAt.toLocal(), today = now.toLocal();
  final days = DateTime(
    at.year,
    at.month,
    at.day,
  ).difference(DateTime(today.year, today.month, today.day)).inDays;
  final time =
      '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
  final day = days <= 0
      ? tr('النهاردة')
      : days == 1
      ? tr('بكرة')
      : _weekdays[at.weekday - 1];
  return tr('بيفتح {day} {time}', {'day': day, 'time': time});
}

class Product {
  Product.fromJson(Json value)
    : id = text(value['id']),
      name = text(value['name']),
      piasters = integer(value['pricePiasters']),
      // Sent only while the product is on offer (docs/production/OFFERS.md); never at or under the price.
      wasPiasters =
          value['wasPricePiasters'] is int &&
              (value['wasPricePiasters'] as int) >
                  integer(value['pricePiasters'])
          ? value['wasPricePiasters'] as int
          : null,
      offerEndsAt = value['offerEndsAt'] is String
          ? DateTime.tryParse(value['offerEndsAt'] as String)
          : null,
      imageId = value['imageId'] as String?,
      imageUrl = value['imageUrl'] as String?,
      thumbUrl = value['thumbUrl'] as String?,
      section = (value['section'] as String?)?.trim().isEmpty ?? true
          ? null
          : (value['section'] as String).trim(),
      description = (value['description'] as String?)?.trim().isEmpty ?? true
          ? null
          : (value['description'] as String).trim(),
      optionGroups = value['optionGroups'] == null
          ? const []
          : objects(value['optionGroups']).map(OptionGroup.fromJson).toList();
  final String id, name;

  /// Sizes and add-ons (options.dart); empty for a product sold as it is, and from an older service.
  final List<OptionGroup> optionGroups;
  bool get hasOptions => optionGroups.isNotEmpty;

  /// The lowest price a customer can pay for one: the cheapest available size, or the product price.
  int get fromPiasters {
    final sizes = optionGroups
        .where((g) => g.size)
        .expand((g) => g.options.where((o) => o.available))
        .map((o) => o.piasters);
    return sizes.isEmpty ? piasters : sizes.reduce(min);
  }

  final String? imageId;

  /// Where the picture loads from (see [TayarakApi.pictureUrl]); null from an older service.
  final String? imageUrl, thumbUrl;
  final int piasters;

  /// «عروض»: the price before the offer, shown struck out, and when the offer ends (null: until the shop ends it).
  /// Display only: the customer pays [piasters]. Null when the product is not on offer, or from an older service.
  final int? wasPiasters;
  final DateTime? offerEndsAt;
  bool get onOffer => wasPiasters != null;

  /// What the offer saves on one, or 0.
  int get savingPiasters => wasPiasters == null ? 0 : wasPiasters! - piasters;

  /// The shop's own menu section and description (Phase 3); null from an older service or when the shop left them out.
  final String? section, description;
}

/// Products in the shop's sections, in the order each section first appears; products without one come last.
List<({String? section, List<Product> products})> productSections(
  List<Product> products,
) {
  final groups = <String?, List<Product>>{};
  for (final p in products.where((p) => p.section != null)) {
    (groups[p.section] ??= []).add(p);
  }
  final rest = products.where((p) => p.section == null).toList();
  return [
    for (final e in groups.entries) (section: e.key, products: e.value),
    if (rest.isNotEmpty) (section: null, products: rest),
  ];
}

class CartLine {
  CartLine.fromJson(Json value)
    : id = text(value['productId']),
      optionIds = value['optionIds'] == null
          ? const []
          : (value['optionIds'] as List).map(text).toList(),
      options = value['options'] == null
          ? const []
          : objects(value['options']).map(ChosenOption.fromJson).toList(),
      optionsProblem = value['optionsProblem'] as String?,
      branchId = text(value['branchId']),
      branchLabel = value['branchLabel'] is String
          ? text(value['branchLabel'])
          : tr('محل'),
      vendorName = value['vendorName'] is String
          ? text(value['vendorName'])
          : null,
      name = text(value['name']),
      qty = integer(value['qty']),
      observedPiasters = integer(value['observedUnitPricePiasters']),
      // Null when the chosen options are no longer valid (the line cannot be ordered as it is).
      currentPiasters = value['currentUnitPricePiasters'] == null
          ? integer(value['observedUnitPricePiasters'])
          : integer(value['currentUnitPricePiasters']),
      available = value['available'] == true,
      priceChanged = value['priceChanged'] == true,
      branchOpenNow = value['branchOpenNow'] != false,
      imageId = value['imageId'] as String?,
      imageUrl = value['imageUrl'] as String?,
      thumbUrl = value['thumbUrl'] as String?;
  final String? imageId, imageUrl, thumbUrl;
  final String id, branchId, branchLabel, name;

  /// The shop's own name; an older service leaves it out.
  final String? vendorName;

  /// What the customer calls the shop: its name, else the branch label.
  String get shopTitle => vendorName == null || vendorName!.trim().isEmpty
      ? branchLabel
      : vendorName!;
  final int qty, observedPiasters, currentPiasters;
  final bool available, priceChanged;

  /// The chosen sizes and add-ons (options.dart). The same product with other choices is another line.
  final List<String> optionIds;
  final List<ChosenOption> options;

  /// Why the chosen options cannot be ordered now (an option was switched off or removed), from the service.
  final String? optionsProblem;

  /// This line's key in the cart store: [cartLineKey] of the product and its choices.
  String get key => cartLineKey(id, optionIds);

  /// False when the shop is shut now; the line cannot be ordered until it opens.
  final bool branchOpenNow;
}

class Cart {
  Cart.fromJson(Json value)
    : id = value['id'] as String?,
      regionId = value['regionId'] as String?,
      version = integer(value['version']),
      totalPiasters = value['productsTotalPiasters'] == null
          ? 0
          : integer(value['productsTotalPiasters']),
      lines = objects(value['items']).map(CartLine.fromJson).toList(),
      // An older service has none.
      invoices = value['invoices'] == null
          ? const []
          : objects(value['invoices']).map(CartInvoice.fromJson).toList() {
    var sum = 0;
    final seen = <String>{};
    for (final line in lines) {
      if (line.qty < 1 || !seen.add(line.key)) {
        throw ApiException(502, tr('بيانات سلة غير صالحة من الخدمة.'));
      }
      sum = integer(sum + integer(line.qty * line.observedPiasters));
    }
    for (final invoice in invoices) {
      sum = integer(sum + invoice.totalPiasters);
    }
    if (sum != totalPiasters) {
      throw ApiException(502, tr('إجمالي السلة غير مطابق للمنتجات.'));
    }
  }
  final String? id, regionId;
  final int version, totalPiasters;
  final List<CartLine> lines;

  /// Pharmacy invoices in the cart, each whole (pharmacy_invoice.dart).
  final List<CartInvoice> invoices;
  bool get isEmpty => lines.isEmpty && invoices.isEmpty;

  /// Something in it must be answered before it can be ordered: a line or an invoice that is gone, or a new price.
  bool get needsReview =>
      lines.any((l) => !l.available || l.priceChanged) ||
      invoices.any((i) => !i.available);

  /// The cart shop by shop, in the order things were added; [show] leaves lines out.
  List<CartShop> shops([bool Function(CartLine line)? show]) {
    final all = <String, CartShop>{};
    for (final line in lines) {
      if (show != null && !show(line)) continue;
      (all[line.branchId] ??= CartShop(
        line.shopTitle,
        openNow: line.branchOpenNow,
      )).lines.add(line);
    }
    for (final invoice in invoices) {
      (all[invoice.branchId] ??= CartShop(
        invoice.shopTitle,
        openNow: invoice.branchOpenNow,
      )).invoices.add(invoice);
    }
    return all.values.toList();
  }
}

/// What the cart has from one shop branch.
class CartShop {
  CartShop(this.title, {required this.openNow});
  final String title;
  final bool openNow;
  final List<CartLine> lines = [];
  final List<CartInvoice> invoices = [];
}

String orderCode(String id) =>
    id.substring(max(0, id.length - 6)).toUpperCase();

class OrderSummary {
  OrderSummary.fromJson(Json value)
    : id = text(value['id']),
      status = text(value['status']),
      sandbox = value['isSandbox'] == true,
      kind = value['kind'] == 'PARCEL' ? 'PARCEL' : 'STORE',
      isPickup = value['fulfilment'] == 'PICKUP',
      goodsPiasters = integer(
        value['goodsPiasters'] ?? value['productsTotalPiasters'],
      ),
      vendors = integer(value['vendorOrderCount']),
      shops = _names(value['shops']),
      totalPiasters = value['totalPiasters'] is int
          ? value['totalPiasters'] as int
          : null,
      itemsLine = _items(value['items'], value['moreItems']),
      createdAt = DateTime.parse(text(value['createdAt'])),
      cancellation = value['latestCancellation'] == null
          ? null
          : text(jsonObject(value['latestCancellation'])['status']),
      _canCancel = value['canRequestCancellation'] is bool
          ? value['canRequestCancellation'] as bool
          : value['cancellable'] is bool
          ? value['cancellable'] as bool
          : null;
  final String id, status;
  final bool? _canCancel;

  /// Whether a whole-order cancellation request may still be sent. The service's flag when it gives one; otherwise
  /// never after delivery or cancellation (QA 1.0.0 B9: a delivered order still offered it).
  bool get cancellable =>
      _canCancel ?? !const ['DELIVERED', 'CANCELLED'].contains(status);

  /// STORE (shops) or PARCEL (a package the customer sent; it opens on its own page).
  final String kind;
  final DateTime createdAt;
  final bool sandbox;

  /// «استلام من المحل»: collected at the shop, without a delivery.
  final bool isPickup;

  /// Enough to tell two similar orders apart on the phone or with support.
  String get code => orderCode(id);

  /// The goods the order comes to, without a shop that refused its part; an older service only knows the whole.
  final int goodsPiasters;
  final int vendors;

  /// What the customer pays in all, delivery included; for a cancelled order, what it was for. Null from an older
  /// service, which only knows the goods.
  final int? totalPiasters;

  /// What was ordered, in one line («5× كشري كبير»); empty from an older service.
  final String itemsLine;
  static String _items(Object? items, Object? more) => itemsText([
    for (final item in items is List ? items : const [])
      if (item case {'name': final String name, 'qty': final int qty})
        (
          qty: qty,
          label: switch (item['options']) {
            final List<Object?> chosen when chosen.isNotEmpty =>
              '$name (${chosen.join(' + ')})',
            _ => name,
          },
        ),
  ], more: more is int ? more : 0);

  /// Whose goods they are, as the customer knows it («كشري أبو علي + فرن الأمل»); empty from an older service, which
  /// only counts the shops.
  final String shops;
  static String _names(Object? shops) {
    if (shops is! List) return '';
    final named = [
      for (final shop in shops)
        if (shop case {'name': final String name}) (name, shop['billed']),
    ];
    final billed = named.where((shop) => shop.$2 != false);
    return shopNames((billed.isEmpty ? named : billed).map((s) => s.$1));
  }

  final String? cancellation;
}

class Page<T> {
  Page(this.items, this.cursor);
  final List<T> items;
  final String? cursor;
}

class Coordinate {
  Coordinate(this.latitude, this.longitude) {
    if (!latitude.isFinite ||
        !longitude.isFinite ||
        latitude.abs() > 90 ||
        longitude.abs() > 180) {
      throw ApiException(502, tr('إحداثيات غير صالحة من الخدمة.'));
    }
  }
  final double latitude, longitude;
  factory Coordinate.fromObject(Json value) {
    if (value['lat'] is! num || value['lng'] is! num) {
      throw ApiException(502, tr('إحداثيات غير صالحة من الخدمة.'));
    }
    return Coordinate(
      (value['lat'] as num).toDouble(),
      (value['lng'] as num).toDouble(),
    );
  }
}

/// A stop's title in the app's language. The service writes a few fixed titles in Arabic (route-views.ts and
/// order-tracking.ts); any other title is a name someone typed and stays as it is.
String? stopTitle(String? title) {
  if (title == null) return null;
  final handOver = keepArabic('تسليم الطرد • ');
  if (title.startsWith(handOver)) {
    return tr('تسليم الطرد • {name}', {
      'name': isolate(title.substring(handOver.length)),
    });
  }
  return {
        keepArabic('العميل'): tr('العميل'),
        keepArabic('استلام الطرد'): tr('استلام الطرد'),
        _parcelReturn: tr('رجوع الطرد للراسل'),
        keepArabic('مكان استلام الطرد'): tr('مكان استلام الطرد'),
        keepArabic('نقطة الركوب'): tr('نقطة الركوب'),
        keepArabic('المحل'): tr('المحل'),
      }[title] ??
      title;
}

/// The title of a parcel's last stop once the parcel goes back to its sender.
final _parcelReturn = keepArabic('رجوع الطرد للراسل');

class RouteStop {
  RouteStop.fromJson(Json value)
    : id = text(value['key']),
      kind = text(value['kind']),
      orderId = text(value['orderId']),
      title = value['title'] as String?,
      address = value['address'] as String?,
      parcel = value['parcel'] == true,
      point = Coordinate.fromObject(value) {
    if (!['PICKUP', 'DROPOFF'].contains(kind)) {
      throw ApiException(502, tr('محطة غير صالحة من الخدمة.'));
    }
  }
  final String id, kind, orderId;
  final String? title, address;

  /// A parcel's stop: its steps are on the parcels screen, not the real-orders screen.
  final bool parcel;
  final Coordinate point;

  /// Nobody took the parcel: this stop is its sender again, not the recipient.
  bool get returning => parcel && title == _parcelReturn;
}

class RouteSnapshot {
  RouteSnapshot.fromJson(Json response)
    : state = text(response['geometryState']) {
    if (![
      'AVAILABLE',
      'NO_ROUTE',
      'DISABLED',
      'STALE',
      'FROZEN',
      'UNAVAILABLE',
    ].contains(state)) {
      throw ApiException(502, tr('حالة مسار غير صالحة من الخدمة.'));
    }
    if (response['route'] == null) {
      return;
    }
    final route = jsonObject(response['route']);
    id = text(route['id']);
    version = integer(route['version']);
    activeOrders = integer(route['activeMasterOrderCount']);
    maxOrders = route['maxOrders'] == null ? null : integer(route['maxOrders']);
    frozen = route['isFrozen'] == true;
    if (!['SANDBOX', 'LIVE'].contains(route['mode']) ||
        route['isFrozen'] is! bool ||
        (state == 'AVAILABLE' && route['geometry'] == null)) {
      throw ApiException(502, tr('حالة مسار غير صالحة من الخدمة.'));
    }
    sandbox = route['mode'] == 'SANDBOX';
    stops = objects(route['stops']).map(RouteStop.fromJson).toList();
    if (route['riderLocation'] != null) {
      location = Coordinate.fromObject(jsonObject(route['riderLocation']));
    }
    if (route['geometry'] != null) {
      final road = jsonObject(route['geometry']);
      if (road['isMock'] is! bool) {
        throw ApiException(502, tr('مصدر مسار غير صالح من الخدمة.'));
      }
      final raw = road['coordinates'];
      if (state != 'AVAILABLE' ||
          raw is! List ||
          raw.length < 2 ||
          raw.length > 100000) {
        throw ApiException(502, tr('مسار غير صالح من الخدمة.'));
      }
      geometry = raw.map((point) {
        if (point is! List || point.length != 2) {
          throw ApiException(502, tr('مسار غير صالح من الخدمة.'));
        }
        return Coordinate.fromObject({'lat': point[1], 'lng': point[0]});
      }).toList();
      roadMeters = integer(road['meters']);
      roadSeconds = integer(road['seconds']);
      mockGeometry = road['isMock'] == true;
    }
  }
  final String state;
  String? id;
  int version = 0, activeOrders = 0;
  int? maxOrders, roadMeters, roadSeconds;
  bool frozen = false, sandbox = false, mockGeometry = false;
  Coordinate? location;
  List<RouteStop> stops = [];
  List<Coordinate> geometry = [];
}

class RiderOffer {
  RiderOffer.fromJson(Json value)
    : id = text(value['id']),
      orderId = text(jsonObject(value['job'])['orderId']),
      shops = (value['shops'] as List? ?? []).whereType<String>().toList(),
      shopCount = integer(value['shopCount'] ?? 0),
      routeMeters = value['routeMeters'] as int?,
      earningsPiasters = integer(value['earningsPiasters'] ?? 0),
      cashPiasters = integer(value['cashNeededPiasters'] ?? 0),
      customerCashPiasters = value['customerCashPiasters'] is int
          ? value['customerCashPiasters'] as int
          : null,
      kind = value['kind'] == 'PARCEL' ? 'PARCEL' : 'STORE',
      parcelSize = value['parcelSize'] as String?,
      expiresAt = DateTime.parse(text(value['expiresAt']));

  /// Shop names only. The customer stays unknown until the offer is accepted.
  final List<String> shops;

  /// STORE, or PARCEL: a package from one address to another, with its size band and no shop.
  final String kind;
  final String? parcelSize;
  final int shopCount, earningsPiasters, cashPiasters;
  final int? routeMeters;

  /// What the customer pays the Rider in cash for a real shop order (goods after discounts plus the fee); null for
  /// practice orders, parcels and older services.
  final int? customerCashPiasters;
  final String id, orderId;
  final DateTime expiresAt;
  int get remainingSeconds =>
      max(0, expiresAt.difference(serviceNow()).inSeconds);

  /// An automatic offer stays until somebody accepts it (the server sets its end years ahead); staff's own offer to
  /// one Rider has a short time.
  bool get untilAnswered => expiresAt.difference(serviceNow()).inDays >= 1;
}

class RiderSelf {
  RiderSelf.fromJson(Json value)
    : activeOrders = integer(value['activeMasterOrderCount']),
      offers = objects(value['offers']).map(RiderOffer.fromJson).toList(),
      status = text(jsonObject(value['rider'])['status']),
      awaitingApproval = value['awaitingApproval'] == true,
      vehicleType = jsonObject(value['rider'])['vehicleType'] as String?,
      online = jsonObject(value['rider'])['online'] == true;
  final int activeOrders;

  /// MOTORCYCLE, TUKTUK, CAR or BICYCLE; null from an older service.
  final String? vehicleType;
  final List<RiderOffer> offers;
  final String status;
  final bool online;

  /// Made their own account and staff have not answered yet.
  final bool awaitingApproval;
}

/// Tokens live only in this instance. No disk, analytics, cookies or URL tokens.
/// There are no automatic mutation retries: retain a command's key on retry.
String _receiptId(dynamic value) {
  if (value is! String || !RegExp(r'^[A-Za-z0-9_-]{1,64}$').hasMatch(value)) {
    throw ApiException(502, tr('بيانات استلام المستحقات غير صالحة.'));
  }
  return value;
}

String _receiptLabel(dynamic value) {
  if (value is! String || value.trim().isEmpty || value.length > 500) {
    throw ApiException(502, tr('بيانات استلام المستحقات غير صالحة.'));
  }
  return value;
}

DateTime _receiptTime(dynamic value) {
  final date = value is String ? DateTime.tryParse(value) : null;
  if (date == null || !date.isUtc || date.toIso8601String() != value) {
    throw ApiException(502, tr('وقت الاستلام غير صالح.'));
  }
  return date;
}

void _receiptMarkers(Json value) {
  if (value['isSandbox'] != true ||
      value['verifiedFunds'] != false ||
      value['financialPosting'] != false) {
    throw ApiException(502, tr('عرض استلام تجريبي فقط.'));
  }
}

class BeneficiaryAttempt {
  BeneficiaryAttempt._({
    required this.id,
    required this.beneficiaryLabel,
    required this.merchantLabel,
    required this.state,
    required this.createdAtCairo,
    required this.createdAt,
    required this.piasters,
    required this.version,
    required this.acknowledged,
    required this.canAcknowledge,
    this.acknowledgedAt,
    this.acknowledgedAtCairo,
  });
  factory BeneficiaryAttempt.fromJson(Json value) {
    _receiptMarkers(value);
    const states = {
      'EXECUTED',
      'EXECUTION_PENDING',
      'OUTCOME_UNKNOWN',
      'PROVIDER_CONFIRMED',
      'REJECTED_NO_FUNDS_MOVED',
      'HELD_PROVIDER_CONFLICT',
    };
    final money = integer(value['amountPiasters']),
        version = integer(value['version']);
    if (value['flow'] != 'PLATFORM_TO_RIDER' ||
        value['currency'] != 'EGP' ||
        money < 1 ||
        version < 3 ||
        !states.contains(value['state']) ||
        value['canAcknowledge'] is! bool ||
        value['acknowledgedByBeneficiary'] is! bool) {
      throw ApiException(502, tr('بيانات استلام المستحقات غير صالحة.'));
    }
    final acknowledged = value['acknowledgedByBeneficiary'] as bool,
        canAck = value['canAcknowledge'] as bool;
    if (value['state'] == 'EXECUTED' && (!acknowledged || version < 5) ||
        canAck &&
            (acknowledged ||
                value['state'] != 'PROVIDER_CONFIRMED' ||
                version < 4) ||
        !acknowledged &&
            (value['acknowledgedAt'] != null ||
                value['acknowledgedAtCairo'] != null)) {
      throw ApiException(502, tr('حالة الاستلام غير صالحة.'));
    }
    return BeneficiaryAttempt._(
      id: _receiptId(value['id']),
      beneficiaryLabel: _receiptLabel(value['beneficiaryLabel']),
      merchantLabel: _receiptLabel(value['merchantLabel']),
      state: text(value['state']),
      createdAtCairo: serverMoment(
        value['createdAt'],
        _receiptLabel(value['createdAtCairo']),
      ),
      createdAt: _receiptTime(value['createdAt']),
      piasters: money,
      version: version,
      acknowledged: acknowledged,
      canAcknowledge: canAck,
      acknowledgedAt: acknowledged
          ? _receiptTime(value['acknowledgedAt'])
          : null,
      acknowledgedAtCairo: acknowledged
          ? serverMoment(
              value['acknowledgedAt'],
              _receiptLabel(value['acknowledgedAtCairo']),
            )
          : null,
    );
  }
  final String id, beneficiaryLabel, merchantLabel, state, createdAtCairo;
  final DateTime createdAt;
  final DateTime? acknowledgedAt;
  final String? acknowledgedAtCairo;
  final int piasters, version;
  final bool acknowledged, canAcknowledge;
}

class BeneficiaryPage {
  BeneficiaryPage.fromJson(Json value) {
    _receiptMarkers(value);
    final raw = objects(value['items']);
    if (raw.length > 20) {
      throw ApiException(502, tr('صفحة استلام غير صالحة.'));
    }
    items = List.unmodifiable(raw.map(BeneficiaryAttempt.fromJson));
    if (items.map((row) => row.id).toSet().length != items.length) {
      throw ApiException(502, tr('سجل استلام مكرر.'));
    }
    before = value['nextBefore'] == null
        ? null
        : _receiptId(value['nextBefore']);
  }
  late final List<BeneficiaryAttempt> items;
  late final String? before;
}

/// Where a phone app keeps its refresh token between launches (roadmap F5d). Without one, nothing is kept and closing
/// the app signs out, as before. The apps use [KeystoreSessionStore] (see session_store.dart).
abstract class SessionStore {
  Future<String?> read();
  Future<void> write(String refreshToken);
  Future<void> clear();
}

/// Keeps the refresh token for this run only. For tests.
class MemorySessionStore implements SessionStore {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String refreshToken) async => value = refreshToken;
  @override
  Future<void> clear() async => value = null;
}

final _opaque = RegExp(r'^[A-Za-z0-9_-]{43}$');

class TayarakApi {
  TayarakApi({required Uri base, http.Client? transport, this.store})
    : base = validateBase(base),
      _http = transport ?? http.Client();

  /// With a store, sign-in asks to stay signed in: a 15-minute access token that is renewed with a refresh token kept
  /// in the store. The refresh token changes on every use; a stolen copy that is used ends the session for both.
  final SessionStore? store;
  String? _refresh;
  Future<bool>? _renewing;
  factory TayarakApi.configured({SessionStore? store}) =>
      TayarakApi(store: store, base: Uri.parse(configuredApiBase));
  final Uri base;
  final http.Client _http;

  /// Push registration (push.dart) listens here: [onSignedIn] after every sign-in, sign-up or restored session,
  /// [onSigningOut] before sign-out while the session still works. A failure in either never stops signing in or out.
  Future<void> Function()? onSignedIn, onSigningOut;
  final _sessions = StreamController<void>.broadcast();

  /// Somebody signed in, or the session ended (live_signals.dart opens a line for each session).
  Stream<void> get sessionChanges => _sessions.stream;
  void _signedIn() {
    _sessions.add(null);
    final hook = onSignedIn;
    if (hook != null) unawaited(Future(hook).catchError((Object _) {}));
  }

  String? _token;
  DateTime? _expires;
  Identity? identity;
  int _generation = 0;

  /// Funnel steps already reported in this run of the app (funnel.dart); never stored.
  final _funnelSent = <String>{};
  // Opaque local session revision, never a credential. Binds private views to login.
  int get sessionRevision => _generation;
  bool get _fresh =>
      _token != null &&
      _expires != null &&
      _expires!.isAfter(serviceNow().add(const Duration(seconds: 30)));

  /// Signed in: with a valid access token, or with a refresh token that renews it on the next request.
  bool get authenticated => identity != null && (_fresh || _refresh != null);

  /// A release build may talk only to a real HTTPS service: never plain HTTP, and never this machine or the
  /// emulator's host (the loopback default). Debug and profile builds may also use local HTTP.
  static const bool releaseBuild = bool.fromEnvironment('dart.vm.product');

  /// Only the offline demo sets this (`--dart-define=ALLOW_LOCAL_API=true`): its release web builds talk to a
  /// local API. Android release builds refuse it in Gradle.
  static const bool allowLocalApi = bool.fromEnvironment('ALLOW_LOCAL_API');

  /// Notes such as "test version" and the simulator: in debug and test builds and the offline demo, never in a real
  /// release build.
  static const bool showDemoNotes = !releaseBuild || allowLocalApi;
  static Uri validateBase(
    Uri base, {
    bool release = releaseBuild && !allowLocalApi,
  }) {
    final local = [
      '127.0.0.1',
      'localhost',
      '10.0.2.2',
      '::1',
    ].contains(base.host);
    if (!base.hasAuthority ||
        base.userInfo.isNotEmpty ||
        base.hasQuery ||
        base.hasFragment ||
        (base.scheme != 'https' && !(base.scheme == 'http' && local)) ||
        (release && (base.scheme != 'https' || local))) {
      throw ApiException(0, tr('عنوان الخدمة لازم يكون آمن.'));
    }
    return base.replace(
      path: base.path.endsWith('/') ? base.path : '${base.path}/',
    );
  }

  /// [ends]: when its time is over the request is ended on the phone as well, so it cannot reach the service after a
  /// newer one. The others may still do their work, and the person asks again with the same key.
  Future<dynamic> _request(
    String method,
    String path, {
    Json? body,
    String? key,
    bool public = false,
    Map<String, String>? query,
    bool renewed = false,
    bool anySession = false,
    bool ends = false,
  }) async {
    if (path.startsWith('/') ||
        path.contains('..') ||
        Uri.parse(path).hasScheme) {
      throw ApiException(0, tr('مسار خدمة غير صالح.'));
    }
    if (!public && !_fresh) await _freshen();
    final epoch = _generation;
    final url = base.resolve(path).replace(queryParameters: query);
    http.Response response;
    Future<http.Response> send() {
      final over = Completer<void>();
      final request = ends
          ? http.AbortableRequest(method, url, abortTrigger: over.future)
          : http.Request(method, url);
      return _http
          .send(
            request
              ..followRedirects = false
              ..headers.addAll({
                'Accept': 'application/json',
                if (body != null) 'Content-Type': 'application/json',
                if (!public) 'Authorization': 'Bearer $_token',
                'Idempotency-Key': ?key,
              })
              ..body = body == null ? '' : jsonEncode(body),
          )
          .then(http.Response.fromStream)
          .timeout(
            const Duration(seconds: 12),
            onTimeout: () {
              over.complete();
              throw TimeoutException(null);
            },
          );
    }

    try {
      try {
        response = await send();
      } on http.ClientException {
        // A dropped connection (a socket the other side had just closed, a network switch) before any answer. A read
        // is sent once more (QA 2026-12-17). A write never is: an uncertain write waits for the person, who retries it
        // with the same Idempotency-Key (the rule the money and cart screens are built and tested on).
        if (method != 'GET') rethrow;
        await Future<void>.delayed(const Duration(milliseconds: 300));
        response = await send();
      }
    } on TimeoutException {
      throw ApiException(
        0,
        tr(
          'الاتصال أخد وقت طويل. لو عدّلت حاجة، حدّث البيانات قبل المحاولة تاني.',
        ),
      );
    } on Exception {
      // Not only http's own exception: a failed TLS handshake (a Wi-Fi sign-in page, a very wrong phone date) and a
      // socket cut while the answer is read arrive as they are.
      throw ApiException(0, tr('مفيش اتصال بالخدمة. جرّب تاني.'));
    }
    // [anySession]: the answer is the same for everybody, so a sign-in or sign-out meanwhile does not spoil it.
    if (epoch != _generation && !anySession) {
      throw ApiException(401, tr('الجلسة اتغيّرت. سجّل دخولك من جديد.'));
    }
    _readClock(response.headers['date']);
    if (response.statusCode == 401 && public) {
      throw ApiException(401, _knownRefusal(response) ?? _wrongSignIn);
    }
    if (response.statusCode == 401) {
      // The guard refuses before any work is done, so one retry with a renewed token is safe.
      if (!renewed && _refresh != null && await _renew()) {
        return _request(
          method,
          path,
          body: body,
          key: key,
          query: query,
          renewed: true,
          ends: ends,
        );
      }
      if (renewed || _refresh == null) _forget();
      throw _notRenewed();
    }
    if (response.statusCode >= 400) {
      final known = _knownRefusal(response);
      if (known != null) {
        throw ApiException(response.statusCode, known, known: true);
      }
      final message = switch (response.statusCode) {
        403 => tr('الحساب ده مش مسموح له بالخطوة دي.'),
        404 => tr('البيانات مش موجودة أو مش متاحة للحساب.'),
        409 => tr('البيانات اتغيّرت. حدّث الصفحة وراجعها قبل المحاولة.'),
        429 => tr('محاولات كتير. استنى شوية وجرب تاني.'),
        503 => tr('الخدمة دي مش مفعّلة حاليًا.'),
        _ => tr('تعذّر تنفيذ الخطوة. جرّب تاني.'),
      };
      throw ApiException(response.statusCode, message);
    }
    if (response.statusCode == 204) {
      return null;
    }
    try {
      return jsonDecode(response.body);
    } on FormatException {
      throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
    }
  }

  /// The lines of the open line from the service, until it ends (live_signals.dart). Cancelling closes the connection.
  Future<Stream<String>> liveSignals({bool renewed = false}) async {
    if (!_fresh) await _freshen();
    http.StreamedResponse response;
    // A line that opens too late is given up, so it does not stay open with nobody listening.
    final over = Completer<void>();
    try {
      response = await _http
          .send(
            http.AbortableRequest(
                'GET',
                base.resolve('live-signals'),
                abortTrigger: over.future,
              )
              ..followRedirects = false
              ..headers.addAll({
                'Accept': 'text/event-stream',
                'Authorization': 'Bearer $_token',
              }),
          )
          .timeout(
            const Duration(seconds: 12),
            onTimeout: () {
              over.complete();
              throw TimeoutException(null);
            },
          );
    } on Exception {
      throw ApiException(0, tr('مفيش اتصال بالخدمة. جرّب تاني.'));
    }
    if (response.statusCode == 200) {
      return response.stream
          .transform(utf8.decoder)
          .transform(const LineSplitter());
    }
    unawaited(response.stream.listen(null).cancel());
    if (response.statusCode == 401 && !renewed && _refresh != null) {
      if (await _renew()) return liveSignals(renewed: true);
      throw _notRenewed();
    }
    throw ApiException(response.statusCode, tr('الخدمة دي مش مفعّلة حاليًا.'));
  }

  /// Renews an old access token before a request is sent, or says why it cannot be sent. Called only when the token
  /// is old: a request with a good one must belong to the session of the moment it was made, without a pause first.
  Future<void> _freshen() async {
    if (_refresh == null) {
      _clear();
      throw ApiException(401, tr('سجّل دخولك من جديد.'));
    }
    if (!await _renew()) throw _notRenewed();
  }

  /// Why a request that needed a new token stops. Still holding the refresh token means the service could not be
  /// reached, not that the session ended: the next try uses it.
  ApiException _notRenewed() => _refresh == null
      ? ApiException(401, tr('الجلسة انتهت. سجّل دخولك من جديد.'))
      : ApiException(0, tr('مفيش اتصال بالخدمة. جرّب تاني.'));

  void _clear() {
    _token = null;
    _expires = null;
    _refresh = null;
    identity = null;
    _waiting = false;
    _generation++;
    _sessions.add(null);
  }

  /// Ends this session here and drops the stored refresh token.
  void _forget() {
    _clear();
    unawaited(store?.clear());
  }

  /// One renewal at a time: two at once would present the same refresh token twice, which ends the session.
  Future<bool> _renew() =>
      _renewing ??= _renewOnce().whenComplete(() => _renewing = null);
  Future<bool> _renewOnce() async {
    final value = _refresh, epoch = _generation;
    if (value == null) return false;
    http.Response response;
    try {
      response = await _http
          .send(
            http.Request('POST', base.resolve('auth/refresh'))
              ..followRedirects = false
              ..headers.addAll({
                'Accept': 'application/json',
                'Content-Type': 'application/json',
              })
              ..body = jsonEncode({'refreshToken': value}),
          )
          .then(http.Response.fromStream)
          .timeout(const Duration(seconds: 12));
    } on Exception {
      return false; // Offline: keep the refresh token and try again later.
    }
    _readClock(response.headers['date']);
    if (epoch != _generation) return false;
    if (response.statusCode == 400 || response.statusCode == 401) {
      _forget();
      return false;
    }
    if (response.statusCode != 200) return false;
    try {
      final next = jsonObject(jsonDecode(response.body));
      final token = text(next['accessToken']),
          refresh = text(next['refreshToken']);
      final expiry = DateTime.tryParse(text(next['expiresAt']));
      if (!_opaque.hasMatch(token) ||
          !_opaque.hasMatch(refresh) ||
          expiry == null) {
        return false;
      }
      _token = token;
      _expires = expiry;
      _refresh = refresh;
      await store?.write(refresh);
      return true;
    } on Object {
      return false;
    }
  }

  bool _waiting = false;
  Future<Identity?>? _restoring;

  /// This phone keeps a session from an earlier run and the service has not answered for it yet: [restore] is asking,
  /// or could not reach it. The person is still signed in, so the apps show that and never the sign-in form.
  bool get sessionWaiting => _waiting;

  /// Looks for a session kept in [store]; [sessionWaiting] says whether there is one.
  Future<void> findSession() async {
    final stored = await store?.read();
    if (stored != null && _opaque.hasMatch(stored) && !authenticated) {
      _waiting = true;
    }
  }

  /// Signs in again from the refresh token kept in [store], if there is one and it still works. Null when there is
  /// none, when the service refuses it, or when the service cannot be reached: only then [sessionWaiting] stays true,
  /// and it may be called again. One at a time, so the refresh token is never sent twice.
  Future<Identity?> restore({required String requiredRole}) =>
      _restoring ??= _restoreOnce(requiredRole)
          .whenComplete(() => _restoring = null);
  Future<Identity?> _restoreOnce(String requiredRole) async {
    final stored = await store?.read();
    if (stored == null || !_opaque.hasMatch(stored)) {
      _waiting = false;
      return null;
    }
    _clear();
    _refresh = stored;
    _waiting = true;
    final epoch = _generation;
    // Offline, or a service that has trouble: the stored token stays for the next try.
    void wait() {
      _clear();
      _waiting = true;
    }

    if (!await _renew()) {
      if (epoch == _generation) wait();
      return null;
    }
    try {
      final me = Identity.fromJson(
        jsonObject(await _request('GET', 'auth/me')),
      );
      if (me.role != requiredRole) {
        await logout();
        return null;
      }
      identity = me;
      _waiting = false;
      _signedIn();
      return me;
    } on ApiException catch (e) {
      if (epoch != _generation) return null;
      if (e.status == 0 || e.status == 429 || e.status >= 500) {
        wait();
      } else {
        _clear();
      }
      return null;
    }
  }

  /// [name] is the phone, or in the two apps the email on the account.
  Future<Identity> login(
    String name,
    String password, {
    required String requiredRole,
  }) async {
    _clear();
    final byEmail = name.contains('@');
    final Json login;
    try {
      login = jsonObject(
        await _request(
          'POST',
          'auth/login',
          public: true,
          body: {
            if (byEmail) 'email': plainEmail(name) else 'phone': name,
            'password': password,
            if (store != null) 'keepSignedIn': true,
            // One number may hold a customer and a Rider account: the app says which one it signs in to.
            if (requiredRole == 'CUSTOMER' || requiredRole == 'RIDER')
              'role': requiredRole,
          },
        ),
      );
    } on ApiException catch (e) {
      if (byEmail && e.message == _wrongSignIn) {
        throw ApiException(401, tr('الإيميل أو كلمة المرور غلط.'));
      }
      if (byEmail && e.status == 400 && !e.known) {
        throw ApiException(400, tr('الإيميل مش مظبوط. راجعه.'));
      }
      if (e.message != _otherAppOnly) rethrow;
      throw ApiException(
        e.status,
        requiredRole == 'RIDER'
            ? tr(
                'ده حساب عميل، مش حساب مندوب. اختار «سجّل كمندوب»، وينفع بنفس الرقم والإيميل.',
              )
            : tr(
                'ده حساب تاني في طيارك (مندوب أو محل)، مش حساب عميل. اختار «حساب جديد»، وينفع بنفس الرقم والإيميل.',
              ),
      );
    }
    return _open(login, requiredRole);
  }

  Future<Identity> _open(Json login, String requiredRole) async {
    final token = text(login['accessToken']);
    final expiry = DateTime.tryParse(text(login['expiresAt']));
    if (!RegExp(r'^[A-Za-z0-9_-]{43}$').hasMatch(token) ||
        expiry == null ||
        // By the service's clock: a phone set 15 minutes ahead refused every session as soon as it was opened.
        !expiry.isAfter(serviceNow())) {
      throw ApiException(502, tr('جلسة غير صالحة من الخدمة.'));
    }
    _token = token;
    _expires = expiry;
    final refresh = login['refreshToken'];
    if (store != null && refresh is String && _opaque.hasMatch(refresh)) {
      _refresh = refresh;
      await store!.write(refresh);
    } else {
      // Never leave an earlier account's token behind this sign-in: the next launch would open that account.
      await store?.clear();
    }
    try {
      final me = Identity.fromJson(
        jsonObject(await _request('GET', 'auth/me')),
      );
      if (me.role != requiredRole) {
        await logout();
        throw ApiException(403, tr('استخدم حساب مناسب للتطبيق ده.'));
      }
      identity = me;
      _signedIn();
      return me;
    } catch (_) {
      _forget();
      rethrow;
    }
  }

  Future<void> logout() async {
    // An expired access token cannot end the session on the service, so renew it first when that is still possible.
    if (!_fresh && _refresh != null) await _renew();
    final hook = onSigningOut;
    if (hook != null && identity != null && _fresh) {
      try {
        await Future(hook).timeout(const Duration(seconds: 5));
      } on Object {
        /* Never blocks sign-out: the server drops a phone's address when FCM reports it gone. */
      }
    }
    final previousToken = _token;
    _clear();
    await store?.clear();
    if (previousToken != null) {
      try {
        await _http
            .send(
              http.Request('POST', base.resolve('auth/logout'))
                ..followRedirects = false
                ..headers['Authorization'] = 'Bearer $previousToken',
            )
            .then(http.Response.fromStream)
            .timeout(const Duration(seconds: 5));
      } on Exception {
        /* Memory cleared; server session expires naturally if offline. */
      }
    }
  }

  void close() {
    _clear();
    _http.close();
  }

  /// Approved pictures are public, like a shop window, so no token is sent.
  ///
  /// [link] is the `imageUrl` or `thumbUrl` the service gave: the picture bucket's https address, or a path on the
  /// service while the picture is still in its database. Anything else, or none (an older service), falls back to
  /// the route by id, which also redirects to the bucket. [small] asks that route for the small copy.
  Uri pictureUrl(String imageId, {String? link, bool small = false}) =>
      pictureLink(link) ??
      base.resolve(
        'product-images/${Uri.encodeComponent(imageId)}${small ? '?size=small' : ''}',
      );

  /// A shop's logo or cover, small or full, the same way as [pictureUrl].
  Uri shopPictureUrl(PictureLinks picture, {bool small = false}) =>
      pictureLink(small ? picture.thumbUrl : picture.imageUrl) ??
      base.resolve(
        'shop-images/${Uri.encodeComponent(picture.imageId)}${small ? '?size=small' : ''}',
      );

  /// [link] as the service gave it, if it is safe to load: an https address, or one of the service's own picture paths.
  Uri? pictureLink(String? link) {
    if (link == null) return null;
    final absolute = link.startsWith('https://') ? Uri.tryParse(link) : null;
    if (absolute != null &&
        absolute.userInfo.isEmpty &&
        absolute.host.isNotEmpty) {
      return absolute;
    }
    return RegExp(
          r'^(product|shop|banner|clinic)-images/[A-Za-z0-9_-]{1,64}(\?size=small)?$',
        ).hasMatch(link)
        ? base.resolve(link)
        : null;
  }

  Future<List<Region>> regions() async =>
      objects(await _request('GET', 'regions')).map(Region.fromJson).toList();

  /// A private picture read with the session, such as a Rider's photo; null when there is none to see, the session
  /// is over, or the service is unreachable. Private pictures are never cached: they are only kept in memory.
  Future<Uint8List?> privatePicture(String path) async {
    if (path.startsWith('/') ||
        path.contains('..') ||
        Uri.parse(path).hasScheme ||
        !_fresh && !await _renew()) {
      return null;
    }
    try {
      final response = await _http
          .send(
            http.Request('GET', base.resolve(path))
              ..followRedirects = false
              ..headers.addAll({
                'Accept': 'image/jpeg',
                'Authorization': 'Bearer $_token',
              }),
          )
          .then(http.Response.fromStream)
          .timeout(const Duration(seconds: 12));
      final jpeg = response.headers['content-type'] == 'image/jpeg';
      return response.statusCode == 200 && jpeg ? response.bodyBytes : null;
    } catch (_) {
      return null;
    }
  }

  /// The photo of the Rider carrying [orderId], while they carry it (customer).
  Future<Uint8List?> riderPhoto(String orderId) =>
      privatePicture('orders/${Uri.encodeComponent(orderId)}/rider-photo');

  /// The signed-in Rider's own photo, as customers see it.
  Future<Uint8List?> ownRiderPhoto() => privatePicture('rider/photo');

  /// The photo the signed-in Rider sent that waits for staff, if any.
  Future<Uint8List?> ownWaitingRiderPhoto() =>
      privatePicture('rider/photo/waiting');

  /// Where the signed-in Rider's photo stands: in use, waiting for staff, or refused and why.
  Future<RiderPhotoStatus> riderPhotoStatus() async =>
      RiderPhotoStatus.fromJson(
        jsonObject(await _request('GET', 'rider/photo/status')),
      );

  /// Sends a photo the Rider took of themselves. Staff of the Rider's region compare it with the Rider they know
  /// before customers see it; until then the photo in use stays. [key] makes a retry the same photo.
  Future<void> submitRiderPhoto(List<int> jpeg, String key) =>
      _bytes('rider/photo', upload: jpeg, key: key);

  /// The banners at the top of the home in [region], in order; empty when it has none.
  Future<List<HomeBanner>> banners(String region) async => objects(
    await _request('GET', 'catalog/banners', query: {'regionId': region}),
  ).map(HomeBanner.fromJson).toList();

  /// A banner's picture, small or full, the same way as [pictureUrl].
  Uri bannerPictureUrl(HomeBanner banner, {bool small = false}) =>
      pictureLink(small ? banner.thumbUrl : banner.imageUrl) ??
      base.resolve(
        'banner-images/${Uri.encodeComponent(banner.id)}${small ? '?size=small' : ''}',
      );

  Future<List<Branch>> branches(
    String region, {
    String? cursor,
    String? cuisine,
    String? kind,
  }) async => objects(
    await _request(
      'GET',
      'catalog/branches',
      query: {
        'regionId': region,
        'cursor': ?cursor,
        'cuisine': ?cuisine,
        'kind': ?kind,
      },
    ),
  ).map(Branch.fromJson).toList();

  /// The kinds of shop the staff added that have a shop to order from in the region.
  Future<List<ShopKind>> shopKinds(String region) async => objects(
    await _request('GET', 'catalog/shop-kinds', query: {'regionId': region}),
  ).map(ShopKind.fromJson).toList();
  Future<List<Product>> products(String branch, {String? cursor}) async =>
      objects(
        await _request(
          'GET',
          'branches/${Uri.encodeComponent(branch)}/products',
          query: {'cursor': ?cursor},
        ),
      ).map(Product.fromJson).toList();
  Future<SandboxQuoteCapabilities> sandboxQuoteCapabilities() async =>
      SandboxQuoteCapabilities.fromJson(
        jsonObject(
          await _request('GET', 'customer/sandbox-journey/capabilities'),
        ),
      );
  Future<SandboxCustomerQuote> sandboxQuote(
    SandboxQuoteCommand command,
  ) async => SandboxCustomerQuote.fromJson(
    jsonObject(
      await _request(
        'POST',
        'customer/sandbox-journey/quotes',
        key: command.key,
        body: command.body,
      ),
    ),
    command,
  );
  Future<SandboxCheckoutReview> sandboxCheckoutReview(
    SandboxCustomerQuote quote,
  ) async => SandboxCheckoutReview.fromJson(
    jsonObject(
      await _request(
        'GET',
        'customer/sandbox-journey/checkout-review',
        query: {'quoteId': quote.id},
      ),
    ),
    quote,
  );
  Future<SandboxCheckoutReceipt> sandboxCheckout(
    SandboxCheckoutCommand command,
  ) async => SandboxCheckoutReceipt.fromJson(
    jsonObject(
      await _request(
        'POST',
        'customer/sandbox-journey/checkout',
        key: command.key,
        body: command.body,
      ),
    ),
    command,
  );

  /// What a promotion code takes off the current cart. With [quoteId], a delivery discount is priced too.
  Future<PromotionPreview> promotionPreview(
    String code, {
    String? quoteId,
    bool live = false,
  }) async => PromotionPreview.fromJson(
    jsonObject(
      await _request(
        'POST',
        'customer/cart/promotion-preview',
        body: {
          'code': code.trim(),
          'quoteId': ?quoteId,
          if (live) 'live': true,
        },
      ),
    ),
  );
  Future<Cart> cart() async =>
      Cart.fromJson(jsonObject(await _request('GET', 'cart')));
  Future<Cart> createCart(String region, String key) async => Cart.fromJson(
    jsonObject(
      await _request('POST', 'cart', key: key, body: {'regionId': region}),
    ),
  );

  /// Sets one line: the product with these [optionIds] (sizes and add-ons). The service prices it.
  Future<Cart> setLine(
    String product,
    int qty,
    int version,
    String key, {
    List<String> optionIds = const [],
  }) async => Cart.fromJson(
    jsonObject(
      await _request(
        'PUT',
        'cart/items/${Uri.encodeComponent(product)}',
        key: key,
        body: {
          'qty': qty,
          'expectedVersion': version,
          if (optionIds.isNotEmpty) 'optionIds': optionIds,
        },
      ),
    ),
  );
  Future<Page<OrderSummary>> orders({String? cursor}) async {
    final page = jsonObject(
      await _request(
        'GET',
        'orders',
        query: {'limit': '20', 'cursor': ?cursor},
      ),
    );
    return Page(
      objects(page['items']).map(OrderSummary.fromJson).toList(),
      jsonObject(page['pageInfo'])['nextCursor'] as String?,
    );
  }

  Future<Json> order(String id) async =>
      jsonObject(await _request('GET', 'orders/${Uri.encodeComponent(id)}'));

  /// The Rider's position and this order's own stops while a Rider carries it (TRACK-01). Customer only.
  Future<Json> orderTracking(String id) async => jsonObject(
    await _request('GET', 'orders/${Uri.encodeComponent(id)}/tracking'),
  );
  Future<Json> requestCancellation(
    String order,
    String reason,
    String key,
  ) async => jsonObject(
    await _request(
      'POST',
      'orders/${Uri.encodeComponent(order)}/cancellation-requests',
      key: key,
      body: {'reason': reason},
    ),
  );
  Future<RiderSelf> riderSelf() async =>
      RiderSelf.fromJson(jsonObject(await _request('GET', 'rider/self')));

  /// An order conversation, or the customer ↔ Rider conversation of an
  /// order-anything request ([anythingChatChannel]).
  String _chatPath(String order, String channel) =>
      channel == anythingChatChannel
      ? 'anything/orders/${Uri.encodeComponent(order)}/chat'
      // A pharmacy conversation (pharmacy_chat.dart): its id stands in for the order id.
      : channel == pharmacyChatChannel
      ? 'pharmacy-chats/${Uri.encodeComponent(order)}/chat'
      : 'orders/${Uri.encodeComponent(order)}/chat/${Uri.encodeComponent(channel)}';
  void _receiptRole() {
    if (!authenticated) {
      _clear();
      throw ApiException(401, tr('سجّل دخولك من جديد.'));
    }
    if (identity!.role != 'RIDER') {
      throw ApiException(403, tr('استخدم حساب المندوب صاحب المستحقات.'));
    }
  }

  Future<BeneficiaryPage> beneficiaryAttempts({String? before}) async {
    _receiptRole();
    if (before != null) {
      _receiptId(before);
    }
    return BeneficiaryPage.fromJson(
      jsonObject(
        await _request(
          'GET',
          'finance/beneficiary/attempts',
          query: {'before': ?before},
        ),
      ),
    );
  }

  Future<void> acknowledgeBeneficiaryAttempt(
    BeneficiaryAttempt row,
    String key,
  ) async {
    _receiptRole();
    if (!row.canAcknowledge ||
        row.acknowledged ||
        row.state != 'PROVIDER_CONFIRMED') {
      throw ApiException(409, tr('حدّث الحالة وراجع مبلغ الاستلام.'));
    }
    final result = jsonObject(
      await _request(
        'POST',
        'finance/beneficiary/attempts/${Uri.encodeComponent(row.id)}/acknowledgement',
        key: key,
        body: {
          'expectedVersion': row.version,
          'amountPiasters': row.piasters,
          'acknowledge': true,
        },
      ),
    );
    _receiptMarkers(result);
    if (result['id'] != row.id || result['acknowledgedByBeneficiary'] != true) {
      throw ApiException(502, tr('رد الاستلام غير مؤكد.'));
    }
    _receiptTime(result['acknowledgedAt']);
    serverMoment(
      result['acknowledgedAt'],
      _receiptLabel(result['acknowledgedAtCairo']),
    );
  }

  Future<Json> riderFunding({String? before}) async => jsonObject(
    await _request(
      'GET',
      'finance/rider/arrangements',
      query: {'before': ?before},
    ),
  );
  Future<Json> fundingSnapshot(String vendor) async => jsonObject(
    await _request(
      'GET',
      'vendor-orders/${Uri.encodeComponent(vendor)}/funding-arrangement',
    ),
  );
  Future<Json> proposeFunding(String vendor, Json body, String key) async =>
      jsonObject(
        await _request(
          'POST',
          'vendor-orders/${Uri.encodeComponent(vendor)}/funding-arrangement',
          body: body,
          key: key,
        ),
      );
  Future<Json> fundingClaims(String intent, {String? before}) async =>
      jsonObject(
        await _request(
          'GET',
          'finance/arrangements/${Uri.encodeComponent(intent)}/claims',
          query: {'before': ?before},
        ),
      );
  Future<Json> submitFundingClaim(String intent, Json body, String key) async =>
      jsonObject(
        await _request(
          'POST',
          'finance/arrangements/${Uri.encodeComponent(intent)}/claims',
          body: body,
          key: key,
        ),
      );
  Future<Json> acknowledgeFundingClaim(
    String id,
    Json body,
    String key,
  ) async => jsonObject(
    await _request(
      'POST',
      'finance/claims/${Uri.encodeComponent(id)}/acknowledgement',
      body: body,
      key: key,
    ),
  );
  Future<Json> withdrawFundingClaim(String id, int version, String key) async =>
      jsonObject(
        await _request(
          'POST',
          'finance/claims/${Uri.encodeComponent(id)}/review',
          body: {'state': 'WITHDRAWN', 'expectedVersion': version},
          key: key,
        ),
      );
  Future<Json> chatHistory(String order, String channel, {int? before}) async =>
      jsonObject(
        await _request(
          'GET',
          _chatPath(order, channel),
          query: {if (before != null) 'before': before.toString()},
        ),
      );
  Future<Json> sendChat(
    String order,
    String channel,
    String message,
    String key, {
    String? replyTo,
  }) async => jsonObject(
    await _request(
      'POST',
      _chatPath(order, channel),
      key: key,
      body: {'text': message, 'replyTo': ?replyTo},
    ),
  );

  /// This person's reaction to one message; null takes it back. Answers with the message's reactions now.
  Future<Json> reactChat(
    String order,
    String channel,
    String message,
    String? emoji,
  ) async => jsonObject(
    await _request(
      'POST',
      '${_chatPath(order, channel)}/reactions',
      body: {'messageId': message, 'emoji': emoji},
    ),
  );

  /// Sends a shrunk JPEG (photo.dart) as a message; [key] makes a retry the same message.
  Future<void> sendChatPhoto(
    String order,
    String channel,
    List<int> jpeg,
    String key, {
    String? replyTo,
  }) => _bytes(
    '${_chatPath(order, channel)}/photos'
    '${replyTo == null ? '' : '?replyTo=${Uri.encodeQueryComponent(replyTo)}'}',
    upload: jpeg,
    key: key,
  );

  /// The picture of one message.
  Future<List<int>> chatPhoto(String order, String channel, String message) =>
      _bytes(
        '${_chatPath(order, channel)}/photos/${Uri.encodeComponent(message)}',
      );
  Future<void> readChat(String order, String channel, int sequence) async {
    await _request(
      'POST',
      '${_chatPath(order, channel)}/read',
      body: {'sequence': sequence},
    );
  }

  /// This person's order conversations with unread counts (`GET /api/chats`).
  Future<Json> myChats({String? orderId}) async =>
      jsonObject(await _request('GET', 'chats', query: {'orderId': ?orderId}));

  /// `anything=1` adds the «اطلب أي حاجة» notices, which name a request instead of an order, and `clinics=1` the ones
  /// about a doctor's turn, which name a booking.
  Future<Json> notifications({String? before}) async => jsonObject(
    await _request(
      'GET',
      'notifications',
      query: {'before': ?before, 'anything': '1', 'clinics': '1'},
    ),
  );
  Future<void> readNotification(String id) async {
    await _request('POST', 'notifications/${Uri.encodeComponent(id)}/read');
  }

  Future<void> blockChat(String order, String channel, bool blocked) async {
    await _request(
      'POST',
      '${_chatPath(order, channel)}/block',
      body: {'blocked': blocked},
    );
  }

  Future<void> reportChat(
    String order,
    String channel,
    String message,
    String reason,
  ) async {
    await _request(
      'POST',
      '${_chatPath(order, channel)}/reports',
      body: {'messageId': message, 'reason': reason},
    );
  }

  Future<RouteSnapshot> riderRoute() async =>
      RouteSnapshot.fromJson(jsonObject(await _request('GET', 'rider/route')));
  Future<void> goOnline(String key) async {
    await _request(
      'POST',
      'rider/availability',
      key: key,
      body: {'online': true, 'locationConsent': true},
    );
  }

  /// The place of an online Rider who gave consent; the Rider app reads it from the phone. The service keeps the last
  /// one that reaches it, so one that took too long is ended and cannot replace a newer one.
  Future<void> sendPosition(Coordinate at) async {
    await _request(
      'POST',
      'rider/location',
      body: {'latitude': at.latitude, 'longitude': at.longitude},
      ends: true,
    );
  }

  Future<void> stopTracking(String key) async {
    await _request(
      'POST',
      'rider/availability',
      key: key,
      body: {'online': false, 'locationConsent': false},
    );
  }

  Future<Json> acceptOffer(String id, String key) async => jsonObject(
    await _request(
      'POST',
      'dispatch/offers/${Uri.encodeComponent(id)}/accept',
      key: key,
      body: {},
    ),
  );
  Future<Json> rejectOffer(String id, String reason, String key) async =>
      jsonObject(
        await _request(
          'POST',
          'dispatch/offers/${Uri.encodeComponent(id)}/reject',
          key: key,
          body: {'reason': reason},
        ),
      );
}
