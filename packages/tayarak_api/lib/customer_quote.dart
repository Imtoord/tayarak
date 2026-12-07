part of 'tayarak_api.dart';

enum QuoteVehicle {
  bicycle('BICYCLE'),
  motorcycle('MOTORCYCLE'),
  tuktuk('TUKTUK'),
  car('CAR');

  const QuoteVehicle(this.code);
  final String code;
  String get label => switch (this) {
    QuoteVehicle.bicycle => tr('عجلة'),
    QuoteVehicle.motorcycle => tr('موتوسيكل'),
    QuoteVehicle.tuktuk => tr('توك توك'),
    QuoteVehicle.car => tr('عربية'),
  };
  static QuoteVehicle parse(dynamic value) => values.firstWhere(
    (v) => v.code == value,
    orElse: () => throw ApiException(502, tr('وسيلة توصيل غير صالحة.')),
  );
}

void _previewMarkers(Json value) {
  if (value['isSandbox'] != true || value['checkoutEnabled'] != false) {
    throw ApiException(502, tr('المعاينة التجريبية غير متاحة.'));
  }
}

class SandboxQuoteCapabilities {
  SandboxQuoteCapabilities.fromJson(Json value) {
    _previewMarkers(value);
    if (value['providerMode'] != 'SYNTHETIC_ONLY' ||
        value['quoteEnabled'] is! bool ||
        value['configuredVehicles'] is! List) {
      throw ApiException(502, tr('إعدادات معاينة غير صالحة.'));
    }
    enabled = value['quoteEnabled'] as bool;
    if (value.containsKey('sandboxCheckoutEnabled') &&
        value['sandboxCheckoutEnabled'] is! bool) {
      throw ApiException(502, tr('إعدادات الطلب التجريبي غير صالحة.'));
    }
    sandboxCheckoutEnabled = value['sandboxCheckoutEnabled'] == true;
    if (sandboxCheckoutEnabled && !enabled) {
      throw ApiException(502, tr('إعدادات الطلب التجريبي غير صالحة.'));
    }
    cartVersion = value['cartVersion'] == null
        ? null
        : integer(value['cartVersion']);
    vehicles = List.unmodifiable(
      (value['configuredVehicles'] as List).map(QuoteVehicle.parse),
    );
    online = List.unmodifiable(
      (value['onlineVehicles'] as List? ?? [])
          .map(QuoteVehicle.parse)
          .where(vehicles.contains),
    );
    if (vehicles.length > 4 ||
        vehicles.toSet().length != vehicles.length ||
        (enabled && (cartVersion == null || vehicles.isEmpty))) {
      throw ApiException(502, tr('إعدادات معاينة غير صالحة.'));
    }
  }
  late final bool enabled;
  late final bool sandboxCheckoutEnabled;
  late final int? cartVersion;
  late final List<QuoteVehicle> vehicles;

  /// Vehicles with a Rider on the road right now.
  late final List<QuoteVehicle> online;
}

/// Base of every synthetic demo point: `--dart-define=DEMO_MAP_ORIGIN=lat,lng` (local demo video only), else 27,31.
final List<double> demoOrigin = () {
  final parts = const String.fromEnvironment('DEMO_MAP_ORIGIN', defaultValue: '27,31')
      .split(',')
      .map(double.tryParse)
      .toList();
  return parts.length == 2 && parts.every((n) => n != null && n.isFinite)
      ? [parts[0]!, parts[1]!]
      : [27.0, 31.0];
}();

// Points on the demo map. No GPS or real service coverage.
enum SyntheticQuoteDestination implements DeliveryPlace {
  first(.008, .008),
  second(.01, .01);

  const SyntheticQuoteDestination(this._dLat, this._dLng);
  final double _dLat, _dLng;
  String get label => switch (this) {
    SyntheticQuoteDestination.first => tr('نقطة تجريبية أ'),
    SyntheticQuoteDestination.second => tr('نقطة تجريبية ب'),
  };
  @override
  double get latitude =>
      ((demoOrigin[0] + _dLat) * 1e6).roundToDouble() / 1e6;
  @override
  double get longitude =>
      ((demoOrigin[1] + _dLng) * 1e6).roundToDouble() / 1e6;
  @override
  String get text => tr('{label} • عنوان مصطنع للتجربة فقط', {'label': label});
}

class SandboxQuoteCommand {
  SandboxQuoteCommand({
    required int cartVersion,
    required this.vehicle,
    required DeliveryPlace destination,
    required this.goodsPiasters,
    required this.vendorCount,
  }) : key = mutationKey(),
       body = Map.unmodifiable({
         'cartVersion': integer(cartVersion),
         'vehicleType': vehicle.code,
         'destinationText': destination.text,
         'destinationLat': destination.latitude,
         'destinationLng': destination.longitude,
         'locationConsent': true,
       }) {
    integer(goodsPiasters);
    if (vendorCount < 1) throw ApiException(400, tr('السلة فاضية.'));
  }
  final String key;
  final Json body;
  final QuoteVehicle vehicle;
  final int goodsPiasters, vendorCount;
}

class SandboxCustomerQuote {
  SandboxCustomerQuote.fromJson(Json value, SandboxQuoteCommand command) {
    _previewMarkers(value);
    if (value['isMock'] != true ||
        value['finalCheckoutAvailable'] != false ||
        value['currency'] != 'EGP') {
      throw ApiException(502, tr('عرض السعر مش معاينة تجريبية صالحة.'));
    }
    id = text(value['id']);
    if (!RegExp(r'^[A-Za-z0-9_-]{1,128}$').hasMatch(id)) {
      throw ApiException(502, tr('معرّف معاينة غير صالح.'));
    }
    vehicle = QuoteVehicle.parse(value['vehicleType']);
    vendors = integer(value['vendorCount']);
    goodsPiasters = integer(value['productsTotalPiasters']);
    deliveryPiasters = integer(value['deliveryFeePiasters']);
    totalPiasters = integer(value['grandTotalPiasters']);
    integer(value['routeMeters']);
    integer(value['routeSeconds']);
    if (vendors != command.vendorCount ||
        goodsPiasters != command.goodsPiasters ||
        vehicle != command.vehicle ||
        totalPiasters != integer(goodsPiasters + deliveryPiasters)) {
      throw ApiException(502, tr('عرض السعر مش مطابق للسلة والاختيار.'));
    }
    final raw = text(value['expiresAt']);
    final date = DateTime.tryParse(raw);
    if (!RegExp(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$').hasMatch(raw) ||
        date == null ||
        date.toUtc().toIso8601String() != raw) {
      throw ApiException(502, tr('وقت صلاحية غير صالح.'));
    }
    expiresAt = date;
  }
  late final String id;
  late final QuoteVehicle vehicle;
  late final int vendors, goodsPiasters, deliveryPiasters, totalPiasters;
  late final DateTime expiresAt;
  bool get expired => !expiresAt.isAfter(serviceNow());
}
