import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'basemap.dart' show configuredApiBase;
import 'l10n.dart';
import 'ui.dart' show cairoClock, serverMoment, Tone;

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
part 'funnel.dart';
part 'options.dart';

typedef Json = Map<String, dynamic>;

/// Shown when the service refuses an address, quote or order because the point is outside the delivery area.
String get outsideDeliveryAreaMessage => tr('العنوان ده برّه منطقة التوصيل');

/// Shown when the customer already has as many open orders as the service allows.
String get openOrdersLimitMessage => tr(
  'عندك طلبات لسه مفتوحة ووصلت للحد المسموح. استنى طلب منهم يخلص، أو الغيه من «طلباتي»، وبعدين أكّد تاني.',
);

/// The clear text for a refusal (409 or 400) whose reason the customer can act on, or null. The service's own words are
/// only compared with the known ones and never shown.
String? _knownRefusal(http.Response response) {
  if (response.statusCode != 409 && response.statusCode != 400) return null;
  try {
    final body = jsonDecode(utf8.decode(response.bodyBytes));
    final message = body is Map ? body['message'] : null;
    if (message is! String) return null;
    if (message.toLowerCase().contains('outside the delivery area')) {
      return outsideDeliveryAreaMessage;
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
      'The shop has not marked these goods ready' => tr(
        'المحل لسه مجهّزش البضاعة دي. متدفعش قبل ما تبقى جاهزة.',
      ),
      'Offer expired or closed' ||
      'Offer no longer open' => tr('العرض ده خلص وقته أو الطلب اتلغى.'),
      _ => null,
    };
  } catch (_) {
    return null;
  }
}

class ApiException implements Exception {
  const ApiException(this.status, this.message);
  final int status;
  final String message;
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

/// Short offers and quotes expire by the service's clock, not the phone's.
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
      imageUrl = value['imageUrl'] as String?,
      thumbUrl = value['thumbUrl'] as String?,
      shop = value['shop'] is Map
          ? Branch.fromJson(jsonObject(value['shop']))
          : null;
  final String id, title;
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
      // A server without opening hours says nothing: the shop is open as before.
      openNow = value['openNow'] != false,
      nextOpensAt = value['nextOpensAt'] is String
          ? DateTime.tryParse(value['nextOpensAt'] as String)
          : null;
  final String id, label, vendorName, category;

  /// The shop's approved logo and cover; null while it has none, or from an older service.
  final PictureLinks? logo, cover;
  final RatingSummary? rating;

  /// False while the shop's weekly hours or a closure keep it shut.
  final bool openNow;
  final DateTime? nextOpensAt;

  /// "مقفول دلوقتي – بيفتح بكرة 10:00" for a shut shop, nothing for an open one.
  String? closedLine([DateTime? now]) => openNow
      ? null
      : nextOpensAt == null
      ? tr('مقفول دلوقتي')
      : tr('مقفول دلوقتي – {opens}', {
          'opens': opensText(nextOpensAt!, now ?? DateTime.now()),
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
          : objects(value['optionGroups']).map(OptionGroup.fromJson).toList(),
      // A service that says nothing about stock is treated as having it, as before.
      available = value['available'] != false;
  final String id, name;

  /// False when the shop has run out or has pulled the product: the card still shows it, greyed.
  final bool available;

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
      // The shop's own name; the branch label alone can read "الفرع الرئيسي" for every shop.
      vendorName = value['vendorName'] is String
          ? text(value['vendorName'])
          : (value['branchLabel'] is String
                ? text(value['branchLabel'])
                : tr('محل')),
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
  final String id, branchId, branchLabel, vendorName, name;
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

/// One pharmacy's invoice lines in the basket: the pharmacy's own words and prices, and which pharmacy they are from.
/// They are never mixed into the catalogue lines, because nothing here is a catalogue product.
class PharmacyGroup {
  PharmacyGroup.fromJson(Json value)
    : invoiceId = text(value['invoiceId']),
      pharmacyName = value['pharmacyName'] is String
          ? text(value['pharmacyName'])
          : tr('صيدلية'),
      branchId = text(value['branchId']),
      needsPrescription = value['needsPrescription'] == true,
      totalPiasters = integer(value['totalPiasters']),
      lines = objects(value['lines']).map(PharmacyLine.fromJson).toList();
  final String invoiceId, pharmacyName, branchId;
  final bool needsPrescription;
  final int totalPiasters;
  final List<PharmacyLine> lines;
}

class PharmacyLine {
  PharmacyLine.fromJson(Json value)
    : id = text(value['id']),
      name = text(value['name']),
      qty = integer(value['qty']),
      unitPiasters = integer(value['unitPricePiasters']),
      substituteFor = value['substituteFor'] as String?;
  final String id, name;
  final int qty, unitPiasters;

  /// The pharmacy's words for the item it swapped, when it made a substitution.
  final String? substituteFor;
  int get totalPiasters => qty * unitPiasters;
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
      pharmacy = value['pharmacy'] == null
          ? const <PharmacyGroup>[]
          : objects(value['pharmacy']).map(PharmacyGroup.fromJson).toList() {
    var sum = 0;
    final seen = <String>{};
    for (final line in lines) {
      if (line.qty < 1 || !seen.add(line.key)) {
        throw ApiException(502, tr('بيانات سلة غير صالحة من الخدمة.'));
      }
      sum = integer(sum + integer(line.qty * line.observedPiasters));
    }
    // The pharmacy's lines are part of the same basket total, and they are counted the same way.
    for (final group in pharmacy) {
      sum = integer(sum + group.totalPiasters);
    }
    if (sum != totalPiasters) {
      throw ApiException(502, tr('إجمالي السلة غير مطابق للمنتجات.'));
    }
  }
  final String? id, regionId;
  final int version, totalPiasters;
  final List<CartLine> lines;

  /// Pharmacy invoices the customer redeemed into this basket. Usually empty; each is its own section.
  final List<PharmacyGroup> pharmacy;
}

String orderCode(String id) =>
    id.substring(max(0, id.length - 6)).toUpperCase();

/// One standing thread with a shop. `lastBody` is the newest message, for the list.
class Conversation {
  Conversation.fromJson(Json value)
    : id = text(value['id']),
      vendorId = text(value['vendorId']),
      shopName =
          value['vendor'] is Map && (value['vendor'] as Map)['name'] is String
          ? text((value['vendor'] as Map)['name'])
          : tr('محل'),
      customerName =
          value['customer'] is Map &&
              (value['customer'] as Map)['displayName'] is String
          ? text((value['customer'] as Map)['displayName'])
          : null,
      updatedAt = DateTime.parse(text(value['updatedAt'])),
      lastBody = value['messages'] == null || objects(value['messages']).isEmpty
          ? null
          : (objects(value['messages']).first['body'] as String?);
  final String id, vendorId, shopName;
  final String? customerName, lastBody;
  final DateTime updatedAt;
}

class ConversationMessage {
  ConversationMessage.fromJson(Json value)
    : id = text(value['id']),
      body = text(value['body']),
      mine = value['mine'] == true,
      kind = value['kind'] is String ? text(value['kind']) : 'TEXT',
      createdAt = DateTime.parse(text(value['createdAt'])),
      totalPiasters =
          value['payload'] is Map &&
              (value['payload'] as Map)['totalPiasters'] is num
          ? integer((value['payload'] as Map)['totalPiasters'])
          : null;
  final String id, body, kind;
  final bool mine;
  final DateTime createdAt;

  /// The pharmacy's invoice total, when the message is an invoice.
  final int? totalPiasters;
}

/// What the service stored, and whether it hid anything in it.
class SentConversationMessage {
  const SentConversationMessage({
    required this.id,
    required this.body,
    this.hidden,
  });
  final String id, body;
  final String? hidden;
}

String text_(dynamic value) => text(value);

/// A pharmacy that serves the customer's area, and whether it is open now.
class Pharmacy {
  Pharmacy.fromJson(Json value)
    : branchId = text(value['branchId']),
      vendorId = text(value['vendorId']),
      name = text(value['name']),
      label = text(value['label']),
      addressText = value['addressText'] as String?,
      openNow = value['openNow'] == true,
      nextOpensAt = value['nextOpensAt'] == null
          ? null
          : DateTime.parse(text(value['nextOpensAt']));
  final String branchId, vendorId, name, label;
  final String? addressText;
  final bool openNow;
  final DateTime? nextOpensAt;
}

/// What a redeemed code did: the invoice, its total, and the basket version it moved to.
class PharmacyRedeem {
  const PharmacyRedeem({
    required this.invoiceId,
    required this.totalPiasters,
    required this.prescriptionAttached,
    required this.cartVersion,
    required this.lines,
  });
  final String invoiceId;
  final int totalPiasters, cartVersion, lines;
  final bool prescriptionAttached;
}

class OrderSummary {
  OrderSummary.fromJson(Json value)
    : id = text(value['id']),
      status = text(value['status']),
      sandbox = value['isSandbox'] == true,
      kind = value['kind'] == 'PARCEL' ? 'PARCEL' : 'STORE',
      productsPiasters = integer(value['productsTotalPiasters']),
      vendors = integer(value['vendorOrderCount']),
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

  /// Enough to tell two similar orders apart on the phone or with support.
  String get code => orderCode(id);
  final int productsPiasters, vendors;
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
  final String id, orderId;
  final DateTime expiresAt;
  int get remainingSeconds =>
      max(0, expiresAt.difference(serviceNow()).inSeconds);
}

class RiderSelf {
  RiderSelf.fromJson(Json value)
    : activeOrders = integer(value['activeMasterOrderCount']),
      offers = objects(value['offers']).map(RiderOffer.fromJson).toList(),
      status = text(jsonObject(value['rider'])['status']),
      online = jsonObject(value['rider'])['online'] == true;
  final int activeOrders;
  final List<RiderOffer> offers;
  final String status;
  final bool online;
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
  void _signedIn() {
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
      _expires!.isAfter(DateTime.now().add(const Duration(seconds: 30)));

  /// Signed in: with a valid access token, or with a refresh token that renews it on the next request.
  bool get authenticated => identity != null && (_fresh || _refresh != null);

  /// Whether the API answers its health check. Used by the connection gate to tell "the app is broken" apart
  /// from "there is no network", and to keep a blank screen from being the answer. Never throws.
  Future<bool> ping({Duration timeout = const Duration(seconds: 4)}) async {
    try {
      final response = await _http.get(base.resolve('health')).timeout(timeout);
      return response.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  /// A release build may talk only to a real HTTPS service: never plain HTTP, and never this machine or the
  /// emulator's host (the loopback default). Debug and profile builds may also use local HTTP.
  static const bool releaseBuild = bool.fromEnvironment('dart.vm.product');

  /// Only the offline demo sets this (`--dart-define=ALLOW_LOCAL_API=true`): its release web builds talk to a
  /// local API. Android release builds refuse it in Gradle.
  static const bool allowLocalApi = bool.fromEnvironment('ALLOW_LOCAL_API');

  /// Notes such as "test version" and the simulator: in debug and test builds and the offline demo, never in a real
  /// release build.
  static const bool showDemoNotes = !releaseBuild || allowLocalApi;

  /// The offline demo build opts in with `--dart-define=DEMO_MODE=true`. Simulation switches, fixture data and
  /// "demo only" labels are gated on this and never on a debug or local-API build, so no build that talks to a
  /// real service can show a rider or a customer something that looks like a test harness.
  static const bool demoMode =
      bool.fromEnvironment('DEMO_MODE') || !releaseBuild;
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

  Future<dynamic> _request(
    String method,
    String path, {
    Json? body,
    String? key,
    bool public = false,
    Map<String, String>? query,
    bool renewed = false,
  }) async {
    if (path.startsWith('/') ||
        path.contains('..') ||
        Uri.parse(path).hasScheme) {
      throw ApiException(0, tr('مسار خدمة غير صالح.'));
    }
    if (!public && !_fresh) {
      if (_refresh == null) {
        _clear();
        throw ApiException(401, tr('سجّل دخولك من جديد.'));
      }
      if (!await _renew()) {
        // Still holding the refresh token means the service could not be reached, not that the session ended.
        if (_refresh != null) {
          throw ApiException(0, tr('مفيش اتصال بالخدمة. جرّب تاني.'));
        }
        throw ApiException(401, tr('الجلسة انتهت. سجّل دخولك من جديد.'));
      }
    }
    final epoch = _generation;
    final url = base.resolve(path).replace(queryParameters: query);
    http.Response response;
    try {
      response = await _http
          .send(
            http.Request(method, url)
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
          .timeout(const Duration(seconds: 12));
    } on TimeoutException {
      throw ApiException(
        0,
        tr(
          'الاتصال أخد وقت طويل. لو عدّلت حاجة، حدّث البيانات قبل المحاولة تاني.',
        ),
      );
    } on http.ClientException {
      throw ApiException(0, tr('مفيش اتصال بالخدمة. جرّب تاني.'));
    }
    if (epoch != _generation) {
      throw ApiException(401, tr('الجلسة اتغيّرت. سجّل دخولك من جديد.'));
    }
    _readClock(response.headers['date']);
    if (response.statusCode == 401 && public) {
      throw ApiException(401, tr('رقم الموبايل أو كلمة المرور غلط.'));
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
        );
      }
      if (renewed || _refresh == null) {
        _forget();
        throw ApiException(401, tr('الجلسة انتهت. سجّل دخولك من جديد.'));
      }
      // The renewal could not reach the service: keep the refresh token for the next try.
      throw ApiException(0, tr('مفيش اتصال بالخدمة. جرّب تاني.'));
    }
    if (response.statusCode >= 400) {
      final known = _knownRefusal(response);
      if (known != null) throw ApiException(response.statusCode, known);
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

  void _clear() {
    _token = null;
    _expires = null;
    _refresh = null;
    identity = null;
    _generation++;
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

  /// Signs in again from the refresh token kept in [store], if there is one and it still works.
  Future<Identity?> restore({required String requiredRole}) async {
    final stored = await store?.read();
    if (stored == null || !_opaque.hasMatch(stored)) return null;
    _clear();
    _refresh = stored;
    if (!await _renew()) {
      // Offline: the stored token stays for the next launch.
      if (_refresh != null) {
        _clear();
      }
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
      _signedIn();
      return me;
    } on ApiException {
      if (identity == null && _refresh != null) _clear();
      return null;
    }
  }

  Future<Identity> login(
    String phone,
    String password, {
    required String requiredRole,
  }) async {
    _clear();
    final login = jsonObject(
      await _request(
        'POST',
        'auth/login',
        public: true,
        body: {
          'phone': phone,
          'password': password,
          if (store != null) 'keepSignedIn': true,
        },
      ),
    );
    return _open(login, requiredRole);
  }

  Future<Identity> _open(Json login, String requiredRole) async {
    final token = text(login['accessToken']);
    final expiry = DateTime.tryParse(text(login['expiresAt']));
    if (!RegExp(r'^[A-Za-z0-9_-]{43}$').hasMatch(token) ||
        expiry == null ||
        !expiry.isAfter(DateTime.now())) {
      throw ApiException(502, tr('جلسة غير صالحة من الخدمة.'));
    }
    _token = token;
    _expires = expiry;
    final refresh = login['refreshToken'];
    if (store != null && refresh is String && _opaque.hasMatch(refresh)) {
      _refresh = refresh;
      await store!.write(refresh);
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
          r'^(product|shop|banner)-images/[A-Za-z0-9_-]{1,64}(\?size=small)?$',
        ).hasMatch(link)
        ? base.resolve(link)
        : null;
  }

  Future<List<Region>> regions() async =>
      objects(await _request('GET', 'regions')).map(Region.fromJson).toList();

  /// A private picture read with the session, such as a Rider's photo; null when there is none to see, the session
  /// is not fresh, or the service is unreachable. Private pictures are never cached: they are only kept in memory.
  Future<Uint8List?> privatePicture(String path) async {
    if (path.startsWith('/') ||
        path.contains('..') ||
        Uri.parse(path).hasScheme ||
        !_fresh) {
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

  Future<List<Branch>> branches(String region, {String? cursor}) async =>
      objects(
        await _request(
          'GET',
          'catalog/branches',
          query: {'regionId': region, 'cursor': ?cursor},
        ),
      ).map(Branch.fromJson).toList();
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
  }) async => PromotionPreview.fromJson(
    jsonObject(
      await _request(
        'POST',
        'customer/cart/promotion-preview',
        body: {'code': code.trim(), 'quoteId': ?quoteId},
      ),
    ),
  );
  Future<Cart> cart() async =>
      Cart.fromJson(jsonObject(await _request('GET', 'cart')));

  /// The standing threads this customer has with shops, newest first. One thread per shop, kept across orders.
  Future<List<Conversation>> conversations() async {
    final value = jsonObject(await _request('GET', 'conversations'));
    return objects(value['conversations']).map(Conversation.fromJson).toList();
  }

  /// Opens the thread with a shop, or returns the one that already exists.
  Future<Conversation> openConversation(String vendorId, String key) async =>
      Conversation.fromJson(
        jsonObject(
          await _request(
            'POST',
            'conversations',
            key: key,
            body: {'vendorId': vendorId},
          ),
        ),
      );

  Future<List<ConversationMessage>> conversationMessages(String id) async {
    final value = jsonObject(
      await _request(
        'GET',
        'conversations/${Uri.encodeComponent(id)}/messages',
      ),
    );
    return objects(value['items']).map(ConversationMessage.fromJson).toList();
  }

  /// Sends a message in a standing thread. Contact details are hidden by the service, and it says which.
  Future<SentConversationMessage> sendConversationMessage(
    String id,
    String text,
    String key,
  ) async {
    final value = jsonObject(
      await _request(
        'POST',
        'conversations/${Uri.encodeComponent(id)}/messages',
        key: key,
        body: {'text': text},
      ),
    );
    return SentConversationMessage(
      id: text_(value['id']),
      body: text_(value['body']),
      hidden: value['notice'] == null ? null : text_(value['notice']),
    );
  }

  /// The pharmacies that serve this customer's area. They are not in the shop catalogue: their goods arrive only
  /// through the invoice code the pharmacy issues.
  Future<List<Pharmacy>> pharmacies() async {
    final value = jsonObject(await _request('GET', 'pharmacies'));
    return objects(value['pharmacies']).map(Pharmacy.fromJson).toList();
  }

  /// The customer types the code a pharmacy issued. Its lines join this basket at the pharmacy's prices, and the
  /// service refuses a code whose pharmacy cannot deliver to the basket's region.
  Future<PharmacyRedeem> redeemPharmacyCode(String code, String key) async {
    final value = jsonObject(
      await _request(
        'POST',
        'pharmacy/invoices/redeem',
        key: key,
        body: {'code': code.trim().toUpperCase()},
      ),
    );
    return PharmacyRedeem(
      invoiceId: text(value['invoiceId']),
      totalPiasters: integer(value['totalPiasters']),
      prescriptionAttached: value['prescriptionAttached'] == true,
      cartVersion: integer(value['cartVersion']),
      lines: objects(value['lines']).length,
    );
  }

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
    String key,
  ) async => jsonObject(
    await _request(
      'POST',
      _chatPath(order, channel),
      key: key,
      body: {'text': message},
    ),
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

  Future<Json> notifications({String? before}) async => jsonObject(
    await _request('GET', 'notifications', query: {'before': ?before}),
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

  /// The caller decides where this comes from. No app reads the device's GPS.
  Future<void> sendPosition(Coordinate at) async {
    await _request(
      'POST',
      'rider/location',
      body: {'latitude': at.latitude, 'longitude': at.longitude},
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
