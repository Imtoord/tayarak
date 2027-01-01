part of 'tayarak_api.dart';

// Personal rides (مشوار شخصي, docs/production/PERSONAL_RIDE.md). The service opens them region by region
// (LIVE_RIDE_REGIONS); everywhere else the status says closed and the apps show the service as not available yet.

Never _badRide() =>
    throw ApiException(502, tr('بيانات المشوار غير صالحة من الخدمة.'));

DateTime? _rideTime(Object? value) =>
    value is String ? DateTime.tryParse(value) : null;

/// A place of a ride: what the person wrote and the point on the map.
class RidePoint implements DeliveryPlace {
  const RidePoint(this.text, this.latitude, this.longitude);
  factory RidePoint.fromJson(Object? value) {
    if (value is! Map) _badRide();
    final label = value['text'], lat = value['lat'], lng = value['lng'];
    if (label is! String || lat is! num || lng is! num) _badRide();
    if (lat.abs() > 90 || lng.abs() > 180) _badRide();
    return RidePoint(label, lat.toDouble(), lng.toDouble());
  }

  /// Sent as the words of a place that was only marked on the map.
  static final pinOnly = keepArabic('المكان المحدد على الخريطة');

  @override
  final String text;
  @override
  final double latitude, longitude;

  /// [text] as a screen shows it: each person reads [pinOnly] in their own language.
  String get shown => text == pinOnly ? tr('المكان المحدد على الخريطة') : text;
}

/// Whether rides are open in a region, and for which vehicles a fare is set.
class RideRegionStatus {
  const RideRegionStatus({
    required this.open,
    required this.paused,
    required this.vehicles,
    this.online,
  });
  static const closed = RideRegionStatus(
    open: false,
    paused: false,
    vehicles: [],
  );
  factory RideRegionStatus.fromJson(Json v) => RideRegionStatus(
    open: v['personalRide'] == true,
    paused: v['paused'] == true,
    vehicles: [
      for (final kind in v['vehicles'] is List ? v['vehicles'] as List : [])
        if (kind is String) kind,
    ],
    online: vehiclesOnline(v),
  );
  final bool open, paused;
  final List<String> vehicles;

  /// The kinds with a Rider online now; null when the service did not say.
  final Set<String>? online;
}

/// The fare the service suggests, for a short time, and how far from it the customer may go.
class RideQuote {
  RideQuote.fromJson(Json v)
    : id = text(v['id']),
      vehicleType = text(v['vehicleType']),
      farePiasters = _piasters(v['farePiasters']),
      minFarePiasters = _maybeFare(v['minFarePiasters']),
      maxFarePiasters = _maybeFare(v['maxFarePiasters']),
      routeMeters = integer(v['routeMeters']),
      routeSeconds = integer(v['routeSeconds']),
      expiresAt = _rideTime(v['expiresAt']) ?? _badRide(),
      pickup = RidePoint.fromJson(v['pickup']),
      destination = RidePoint.fromJson(v['destination']);
  final String id, vehicleType;
  final int farePiasters, routeMeters, routeSeconds;

  /// Null from a service that does not take a price from the customer.
  final int? minFarePiasters, maxFarePiasters;
  final DateTime expiresAt;
  final RidePoint pickup, destination;
  bool get expired => !serviceNow().isBefore(expiresAt);
}

/// One vehicle for a trip: its time on the road, and the fare the service suggests for it.
class RideWay {
  RideWay.fromJson(Json v)
    : vehicleType = text(v['vehicleType']),
      farePiasters = _piasters(v['farePiasters']),
      minFarePiasters = _piasters(v['minFarePiasters']),
      maxFarePiasters = _piasters(v['maxFarePiasters']),
      routeMeters = integer(v['routeMeters']),
      routeSeconds = integer(v['routeSeconds']);

  /// What a quote says about its vehicle. Without limits in it the suggested fare is the only price.
  RideWay.of(RideQuote quote)
    : vehicleType = quote.vehicleType,
      farePiasters = quote.farePiasters,
      minFarePiasters = quote.minFarePiasters ?? quote.farePiasters,
      maxFarePiasters = quote.maxFarePiasters ?? quote.farePiasters,
      routeMeters = quote.routeMeters,
      routeSeconds = quote.routeSeconds;
  final String vehicleType;
  final int farePiasters, minFarePiasters, maxFarePiasters;
  final int routeMeters, routeSeconds;
}

/// A line that cannot be read is no line; nothing else of a ride depends on it.
List<Coordinate>? _rideRoad(Object? value) {
  if (value is! List || value.length < 2) return null;
  final road = <Coordinate>[];
  for (final at in value) {
    if (at is! List || at.length != 2) return null;
    final [lng, lat] = at;
    if (lat is! num || lng is! num || lat.abs() > 90 || lng.abs() > 180) {
      return null;
    }
    road.add(Coordinate(lat.toDouble(), lng.toDouble()));
  }
  return road;
}

/// A trip before it is asked for: the road and every vehicle that can do it. Nothing is stored and no Rider is told. No
/// price is held either: that is a [RideQuote].
class RidePlan {
  RidePlan(this.vehicles, {this.line});
  factory RidePlan.fromJson(Json v) {
    final ways = objects(v['vehicles']).map(RideWay.fromJson).toList();
    if (ways.isEmpty) _badRide();
    return RidePlan(ways, line: _rideRoad(v['line']));
  }

  /// In the order the service sends them, the motorcycle first. Never empty.
  final List<RideWay> vehicles;

  /// The road from the pickup to the destination; null when the service has none to show.
  final List<Coordinate>? line;

  RideWay? operator [](String vehicle) =>
      vehicles.where((way) => way.vehicleType == vehicle).firstOrNull;

  /// The same trip, with what a newer [quote] says about its vehicle.
  RidePlan after(RideQuote quote) => RidePlan([
    for (final way in vehicles)
      way.vehicleType == quote.vehicleType ? RideWay.of(quote) : way,
  ], line: line);
}

/// A ride as every party may see it. The customer's and the Rider's own extras are in [CustomerRide] and
/// [RiderRide].
class RideSummary {
  RideSummary.fromJson(Json v)
    : id = text(v['id']),
      code = v['code'] is String ? v['code'] as String : '',
      stage = text(v['stage']),
      version = integer(v['version']),
      vehicleType = v['vehicleType'] is String
          ? v['vehicleType'] as String
          : '',
      farePiasters = _piasters(v['farePiasters']),
      routeMeters = v['routeMeters'] is int ? v['routeMeters'] as int : null,
      routeSeconds = v['routeSeconds'] is int ? v['routeSeconds'] as int : null,
      pickup = RidePoint.fromJson(v['pickup']),
      destination = RidePoint.fromJson(v['destination']),
      createdAt = _rideTime(v['createdAt']),
      acceptedAt = _rideTime(v['acceptedAt']),
      arrivedAt = _rideTime(v['arrivedAt']),
      startedAt = _rideTime(v['startedAt']),
      completedAt = _rideTime(v['completedAt']),
      cancelledAt = _rideTime(v['cancelledAt']),
      cancelledBy = v['cancelledBy'] as String?;
  final String id, code, stage, vehicleType;
  final int version, farePiasters;
  final int? routeMeters, routeSeconds;
  final RidePoint pickup, destination;
  final DateTime? createdAt, acceptedAt, arrivedAt;
  final DateTime? startedAt, completedAt, cancelledAt;

  /// CUSTOMER, RIDER, STAFF or SYSTEM, once cancelled.
  final String? cancelledBy;

  /// SEARCHING, ASSIGNED, ARRIVED or STARTED.
  bool get open => stage != 'COMPLETED' && stage != 'CANCELLED';
}

int? _maybeFare(Object? value) => value == null ? null : _piasters(value);

/// The price one Rider asks for a searching ride; the customer may take it.
class RidePrice {
  RidePrice.fromJson(Json v)
    : offerId = text(v['offerId']),
      riderName = v['riderName'] is String ? v['riderName'] as String : '',
      vehicleType = v['vehicleType'] is String
          ? v['vehicleType'] as String
          : '',
      farePiasters = _piasters(v['farePiasters']),
      pickupMeters = integer(v['pickupMeters']),
      pickupSeconds = integer(v['pickupSeconds']),
      rating = v['rating'] is num ? (v['rating'] as num).toDouble() : null,
      ratingCount = v['ratingCount'] is int ? v['ratingCount'] as int : 0;
  final String offerId, riderName, vehicleType;
  final int farePiasters, pickupMeters, pickupSeconds, ratingCount;

  /// Out of five; null while nobody rated this Rider.
  final double? rating;
}

/// What the customer sees of their own ride.
class CustomerRide extends RideSummary {
  CustomerRide.fromJson(super.v)
    : maxFarePiasters = _maybeFare(v['maxFarePiasters']),
      prices = objects(v['prices'] ?? const [])
          .map(RidePrice.fromJson)
          .toList(),
      canCancel = v['canCancel'] == true,
      searchSlow = v['searchSlow'] == true,
      riderName = v['rider'] is Map
          ? (v['rider'] as Map)['name'] as String?
          : null,
      riderVehicle = v['rider'] is Map
          ? (v['rider'] as Map)['vehicleType'] as String?
          : null,
      riderPosition = _position(v['riderPosition']),
      riderPositionAt = _rideTime((v['riderPosition'] as Map?)?['obtainedAt']),
      etaAt = _rideTime(v['etaAt']),
      chatAvailable = v['chatAvailable'] == true,
      pollAfter = Duration(
        seconds:
            (v['pollAfterSeconds'] is int ? v['pollAfterSeconds'] as int : 5)
                .clamp(3, 60),
      ),
      super.fromJson();

  static Coordinate? _position(Object? value) {
    if (value is! Map) return null;
    final lat = value['lat'], lng = value['lng'];
    if (lat is! num || lng is! num || lat.abs() > 90 || lng.abs() > 180) {
      return null;
    }
    return Coordinate(lat.toDouble(), lng.toDouble());
  }

  /// How high the customer may raise the price now; null once it is agreed.
  final int? maxFarePiasters;

  /// What the Riders ask for, the cheapest first; empty once a Rider has the ride.
  final List<RidePrice> prices;
  final bool canCancel, searchSlow, chatAvailable;
  final String? riderName, riderVehicle;

  /// The Rider's newest position while it is fresh; never an old one.
  final Coordinate? riderPosition;
  final DateTime? riderPositionAt, etaAt;
  final Duration pollAfter;
}

/// A ride offered to a Rider: the two points, the road and what the customer pays. Nothing about the customer.
class RideOffer {
  RideOffer.fromJson(Json v)
    : id = text(v['id']),
      rideId = text(v['rideId']),
      expiresAt = _rideTime(v['expiresAt']) ?? _badRide(),
      pickupMeters = integer(v['pickupMeters']),
      pickupSeconds = integer(v['pickupSeconds']),
      routeMeters = v['routeMeters'] is int ? v['routeMeters'] as int : null,
      routeSeconds = v['routeSeconds'] is int ? v['routeSeconds'] as int : null,
      farePiasters = _piasters(v['farePiasters']),
      maxFarePiasters = _maybeFare(v['maxFarePiasters']),
      proposedPiasters = _maybeFare(v['proposedPiasters']),
      pickup = RidePoint.fromJson(v['pickup']),
      destination = RidePoint.fromJson(v['destination']);
  final String id, rideId;
  final DateTime expiresAt;
  final int pickupMeters, pickupSeconds, farePiasters;

  /// How high this Rider may ask; null while the customer's app cannot answer a price. And what they asked for.
  final int? maxFarePiasters, proposedPiasters;
  final int? routeMeters, routeSeconds;
  final RidePoint pickup, destination;
  bool get expired => !serviceNow().isBefore(expiresAt);

  /// An automatic offer stays until the Rider answers (the server sets its end years ahead); a staff offer has a time.
  bool get untilAnswered => expiresAt.difference(serviceNow()).inDays >= 1;
}

/// The Rider's own ride in hand, or one from their history.
class RiderRide extends RideSummary {
  RiderRide.fromJson(super.v)
    : customerName = v['customerName'] is String
          ? v['customerName'] as String
          : null,
      canRelease = v['canRelease'] == true,
      noShowFrom = _rideTime(v['noShowFrom']),
      chatAvailable = v['chatAvailable'] == true,
      super.fromJson();
  final String? customerName;
  final bool canRelease, chatAvailable;

  /// From when the Rider may close the ride because the customer did not come; null when that is not allowed.
  final DateTime? noShowFrom;
}

class RiderRides {
  RiderRides.fromJson(Json v)
    : ride = v['ride'] is Map<String, dynamic>
          ? RiderRide.fromJson(v['ride'] as Json)
          : null,
      offers = objects(v['offers'] ?? const [])
          .map(RideOffer.fromJson)
          .toList(),
      pollAfter = Duration(
        seconds:
            (v['pollAfterSeconds'] is int ? v['pollAfterSeconds'] as int : 5)
                .clamp(3, 60),
      );
  final RiderRide? ride;
  final List<RideOffer> offers;
  final Duration pollAfter;
}

String _ridePath(String id, [String step = '']) =>
    'live/rides/${Uri.encodeComponent(id)}${step.isEmpty ? '' : '/$step'}';

extension RideCalls on TayarakApi {
  /// Whether rides are open in a region. Any failure means closed, so the home screen never breaks on it.
  Future<RideRegionStatus> rideRegion(String regionId) async {
    try {
      return RideRegionStatus.fromJson(
        jsonObject(
          await _request(
            'GET',
            'live/rides/regions/${Uri.encodeComponent(regionId)}/status',
          ),
        ),
      );
    } on ApiException catch (e) {
      if (!e.closed) rethrow;
      return RideRegionStatus.closed;
    }
  }

  /// The road, the time and the suggested fare of a trip for every vehicle, while the customer still chooses. The two
  /// places go to the service only, without words; no Rider is told.
  Future<RidePlan> ridePlan({
    required String regionId,
    required DeliveryPlace pickup,
    required DeliveryPlace destination,
  }) async => RidePlan.fromJson(
    jsonObject(
      await _request(
        'POST',
        'live/rides/plan',
        body: {
          'regionId': regionId,
          'pickupLat': pickup.latitude,
          'pickupLng': pickup.longitude,
          'destinationLat': destination.latitude,
          'destinationLng': destination.longitude,
        },
      ),
    ),
  );

  /// The fare that counts for one trip, asked for when the customer presses the button that sends the two places to the
  /// Riders nearby: that press is their agreement (`locationConsent`).
  Future<RideQuote> rideQuote({
    required String regionId,
    required String vehicle,
    required DeliveryPlace pickup,
    required DeliveryPlace destination,
    required String key,
  }) async => RideQuote.fromJson(
    jsonObject(
      await _request(
        'POST',
        'live/rides/quotes',
        key: key,
        body: {
          'regionId': regionId,
          'vehicleType': vehicle,
          'pickupText': pickup.text,
          'pickupLat': pickup.latitude,
          'pickupLng': pickup.longitude,
          'destinationText': destination.text,
          'destinationLat': destination.latitude,
          'destinationLng': destination.longitude,
          'locationConsent': true,
        },
      ),
    ),
  );

  /// [farePiasters] is what the customer offers to pay; null takes the suggested fare as it is.
  Future<CustomerRide> requestRide(
    String quoteId,
    String key, {
    int? farePiasters,
  }) async => CustomerRide.fromJson(
    jsonObject(
      await _request(
        'POST',
        'live/rides',
        key: key,
        body: {'quoteId': quoteId, 'farePiasters': ?farePiasters},
      ),
    ),
  );

  /// Offers the Riders more, while nobody took the ride.
  Future<void> raiseRideFare(String id, int farePiasters, String key) async {
    await _request(
      'POST',
      _ridePath(id, 'fare'),
      key: key,
      body: {'farePiasters': farePiasters},
    );
  }

  /// Takes one Rider's price: the ride is theirs. The service refuses when the price is no longer the one shown.
  Future<void> chooseRidePrice(String id, RidePrice price, String key) async {
    await _request(
      'POST',
      _ridePath(id, 'offers/${Uri.encodeComponent(price.offerId)}/choose'),
      key: key,
      body: {'farePiasters': price.farePiasters},
    );
  }

  /// The customer's open ride, or null. Null as well when the service is closed or unreachable: the caller only
  /// decides whether to show a "your ride" shortcut.
  Future<CustomerRide?> activeRide() async {
    try {
      final ride = jsonObject(
        await _request('GET', 'live/rides/active'),
      )['ride'];
      return ride is Map<String, dynamic> ? CustomerRide.fromJson(ride) : null;
    } on ApiException catch (e) {
      if (!e.closed) rethrow;
      return null;
    }
  }

  Future<CustomerRide> ride(String id) async =>
      CustomerRide.fromJson(jsonObject(await _request('GET', _ridePath(id))));

  /// The road still ahead of the ride, or of the whole trip once it ended; null when there is none to show. Only the map
  /// uses it, so whatever goes wrong here is no reason to tell the customer anything.
  Future<List<Coordinate>?> rideLine(String id) async {
    try {
      return _rideRoad(
        jsonObject(await _request('GET', _ridePath(id, 'line')))['line'],
      );
    } catch (_) {
      return null;
    }
  }

  Future<List<RideSummary>> rides() async =>
      objects(jsonObject(await _request('GET', 'live/rides'))['items'])
          .map(RideSummary.fromJson)
          .toList();

  Future<void> cancelRide(String id, String key, {String? reason}) async {
    await _request(
      'POST',
      _ridePath(id, 'cancel'),
      key: key,
      body: {'reason': ?reason},
    );
  }

  // ---- Rider ----

  Future<RiderRides> riderRides() async => RiderRides.fromJson(
    jsonObject(await _request('GET', 'live/rides/rider')),
  );

  Future<List<RiderRide>> riderRideHistory() async => objects(
    jsonObject(await _request('GET', 'live/rides/rider/history'))['items'],
  ).map(RiderRide.fromJson).toList();

  Future<void> acceptRideOffer(String offerId, String key) async {
    await _request(
      'POST',
      'live/rides/offers/${Uri.encodeComponent(offerId)}/accept',
      key: key,
      body: {},
    );
  }

  /// Asks the customer for a higher price. Nothing is agreed until they take it.
  Future<void> proposeRidePrice(
    String offerId,
    int farePiasters,
    String key,
  ) async {
    await _request(
      'POST',
      'live/rides/offers/${Uri.encodeComponent(offerId)}/propose',
      key: key,
      body: {'farePiasters': farePiasters},
    );
  }

  Future<void> rejectRideOffer(String offerId, String key) async {
    await _request(
      'POST',
      'live/rides/offers/${Uri.encodeComponent(offerId)}/reject',
      key: key,
      body: {},
    );
  }

  Future<void> rideArrived(String id, String key) async {
    await _request('POST', _ridePath(id, 'arrived'), key: key, body: {});
  }

  /// The customer is in and the trip starts; the service tells them so.
  Future<void> startRide(String id, String key) async {
    await _request('POST', _ridePath(id, 'start'), key: key, body: {});
  }

  /// The Rider confirms the cash fare they were paid; it must be exactly the ride's fare.
  Future<void> completeRide(String id, int farePiasters, String key) async {
    await _request(
      'POST',
      _ridePath(id, 'complete'),
      key: key,
      body: {'farePiasters': farePiasters},
    );
  }

  Future<void> releaseRide(String id, String reason, String key) async {
    await _request(
      'POST',
      _ridePath(id, 'release'),
      key: key,
      body: {'reason': reason},
    );
  }

  Future<void> rideNoShow(String id, String key) async {
    await _request('POST', _ridePath(id, 'no-show'), key: key, body: {});
  }
}
