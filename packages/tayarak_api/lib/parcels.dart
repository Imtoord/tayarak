part of 'tayarak_api.dart';

// Parcel delivery (docs/production/PARCELS.md). The service opens it region by region (PARCEL_REGIONS); everywhere
// else availability says no and the home tile keeps its "not available yet" sheet.

Never _badParcel() =>
    throw ApiException(502, tr('بيانات الطرد غير صالحة من الخدمة.'));
int _parcelPiasters(dynamic v) =>
    v is int && v >= 0 && v <= 9007199254740991 ? v : _badParcel();
double _parcelPoint(dynamic v) =>
    v is num && v.isFinite ? v.toDouble() : _badParcel();
DateTime? _parcelMoment(dynamic v) => v is String ? DateTime.tryParse(v) : null;

const parcelSizeOrder = ['SMALL', 'MEDIUM', 'LARGE'];
Map<String, String> get parcelSizeLabels => {
  'SMALL': tr('صغير'),
  'MEDIUM': tr('متوسط'),
  'LARGE': tr('كبير'),
};
Map<String, String> get parcelSizeHints => {
  'SMALL': tr('ورق، موبايل، علبة صغيرة • لحد 3 كيلو'),
  'MEDIUM': tr('شنطة هدوم أو كرتونة متوسطة • لحد 10 كيلو'),
  'LARGE': tr('كرتونة كبيرة • لحد 20 كيلو • عربية بس'),
};

/// What may not be sent (owner decision D17, as Uber, DiDi and inDrive publish). The API sends the keys in force.
Map<String, String> get parcelProhibitedLabels => {
  'PEOPLE_ANIMALS': tr('أشخاص أو حيوانات حية'),
  'WEAPONS': tr('سلاح، ذخيرة، سكاكين أو معدات عسكرية'),
  'HAZARDOUS': tr(
    'مواد خطرة: متفجرات، شماريخ، غاز، مواد قابلة للاشتعال أو سامة',
  ),
  'DRUGS': tr('مخدرات أو مواد مخدّرة'),
  'ALCOHOL_TOBACCO': tr('خمور، سجاير أو سجاير إلكترونية'),
  'MEDICINES': tr('أدوية'),
  'MONEY': tr('فلوس، عملة أجنبية، شيكات، كروت بنك أو كروت هدايا'),
  'VALUABLES': tr('دهب، مجوهرات، أحجار أو معادن ثمينة'),
  'OFFICIAL_DOCUMENTS': tr('أصول ورق رسمي: باسبور، بطاقة، رخصة'),
  'PERISHABLE_FOOD': tr('أكل بيبوظ بسرعة: لحمة نيّة أو ألبان'),
  'FRAGILE': tr('حاجة بتتكسر بسهولة زي الإزاز'),
  'ILLEGAL': tr('أي حاجة مخالفة للقانون أو مسروقة أو مقلدة'),
  'OBSCENE': tr('مواد خادشة'),
  'ANIMAL_PRODUCTS': tr('أجزاء أو منتجات حيوانات محمية'),
};

/// Why a Rider refused a parcel at pickup.
Map<String, String> get parcelRefusalLabels => {
  'PROHIBITED': tr('فيه حاجة ممنوعة'),
  'NOT_SEALED': tr('الطرد مش مقفول كويس'),
  'TOO_BIG': tr('أكبر أو أتقل من الحجم المختار'),
  'SENDER_ABSENT': tr('الراسل مش موجود'),
};

/// What the sender may report after the trip.
Map<String, String> get parcelClaimLabels => {
  'DAMAGED': tr('الطرد وصل بايظ'),
  'MISSING_ITEMS': tr('حاجة ناقصة من الطرد'),
  'NOT_RECEIVED': tr('المستلم بيقول ماستلمش'),
};

/// When a parcel photo was taken: the Rider's at each step, or the sender's with a report.
Map<String, String> get parcelPhotoStageLabels => {
  'PICKUP': tr('وقت الاستلام'),
  'HANDOVER': tr('وقت التسليم'),
  'RETURN': tr('وقت الرجوع'),
  'CLAIM': tr('صورتك للمشكلة'),
};

/// One photo of a parcel. The picture itself is private and loaded on demand ([ParcelCalls.parcelPhoto]).
class ParcelPhoto {
  ParcelPhoto.fromJson(Json v)
    : id = text(v['id']),
      stage = text(v['stage']),
      uploadedAt = DateTime.parse(text(v['uploadedAt'])),
      deletedAt = _parcelMoment(v['deletedAt']) {
    if (!parcelPhotoStageLabels.containsKey(stage)) _badParcel();
  }
  final String id, stage;
  final DateTime uploadedAt;

  /// When the picture was deleted because its keeping period ended; the photo is then listed but not loaded.
  final DateTime? deletedAt;
  bool get deleted => deletedAt != null;
}

List<ParcelPhoto> _parcelPhotos(dynamic v) =>
    objects(v ?? <Object>[]).map(ParcelPhoto.fromJson).toList();

/// At most this many photos at each step (the API refuses more).
const parcelPhotosPerStage = 3;

/// Takes or picks one JPEG for a parcel photo; null when the person gave up. The apps provide it (camera or
/// gallery), tests their own.
typedef ParcelPhotoSource = Future<List<int>?> Function();

/// The sending rules in force, as the API sends them. The sender accepts this version when placing a parcel.
class ParcelPolicy {
  ParcelPolicy.fromJson(Json v)
    : version = text(v['version']),
      maxValuePiasters = _parcelPiasters(v['maxValuePiasters']),
      maxWeightGrams = _parcelPiasters(v['maxWeightGrams']),
      twoWheelMaxWeightGrams = _parcelPiasters(v['twoWheelMaxWeightGrams']),
      claimHours = _parcelPiasters(v['claimHours']),
      prohibited = (v['prohibited'] as List? ?? [])
          .whereType<String>()
          .where(parcelProhibitedLabels.containsKey)
          .toList();
  final String version;
  final int maxValuePiasters, maxWeightGrams, twoWheelMaxWeightGrams;
  final int claimHours;
  final List<String> prohibited;
}

Map<String, String> get parcelStageLabels => {
  'AWAITING_RIDER': tr('بندوّر على مندوب'),
  'RIDER_ASSIGNED': tr('المندوب جاي يستلم'),
  'PICKED_UP': tr('في الطريق للمستلم'),
  'DELIVERED': tr('اتسلّم'),
  'RETURNING': tr('راجع ليك'),
  'RETURNED': tr('رجعلك'),
  'CANCELLED': tr('اتلغى'),
};

/// A parcel's order status in a list of orders, where the stage is not loaded: never a shop's or "to you" wording.
String parcelOrderStatusLabel(String status) => switch (status) {
  'OUT_FOR_DELIVERY' => tr('مع المندوب'),
  'DELIVERED' => tr('اتسلّم'),
  'CANCELLED' => tr('اتقفل'),
  _ => tr('شغال'),
};

/// The stage's tone: done is green, coming back is a warning, cancelled is neutral, the rest are in progress.
Tone parcelStageTone(String stage) => switch (stage) {
  'DELIVERED' => Tone.success,
  'RETURNING' || 'RETURNED' => Tone.warning,
  'CANCELLED' => Tone.neutral,
  _ => Tone.info,
};

/// The steps the sender sees in order; a return replaces the last one.
List<String> parcelSteps(String stage) =>
    stage == 'RETURNING' || stage == 'RETURNED'
    ? ['AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKED_UP', 'RETURNING', 'RETURNED']
    : ['AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKED_UP', 'DELIVERED'];

class ParcelPlace {
  ParcelPlace.fromJson(Json v)
    : text = _receiptLabel(v['text']),
      latitude = _parcelPoint(v['lat']),
      longitude = _parcelPoint(v['lng']),
      note = v['note'] as String?;
  final String text;
  final double latitude, longitude;
  final String? note;
}

class ParcelVehicle {
  ParcelVehicle.fromJson(Json v)
    : type = text(v['vehicleType']),
      sizes = (v['sizes'] as List? ?? [])
          .whereType<String>()
          .where(parcelSizeOrder.contains)
          .toList();
  final String type;
  final List<String> sizes;
}

/// Whether the parcel screens open in a region, and on which vehicles each size may travel.
class ParcelAvailability {
  ParcelAvailability.fromJson(Json v)
    : regionId = text(v['regionId']),
      available = v['available'] == true,
      paused = v['paused'] == true,
      vehicles = objects(v['vehicles'] ?? <Object>[])
          .map(ParcelVehicle.fromJson)
          .toList(),
      online = vehiclesOnline(v),
      policy = v['policy'] is Map
          ? ParcelPolicy.fromJson(jsonObject(v['policy']))
          : null;
  ParcelAvailability.closed(this.regionId)
    : available = false,
      paused = false,
      vehicles = const [],
      online = null,
      policy = null;
  final String regionId;
  final bool available, paused;
  final List<ParcelVehicle> vehicles;

  /// The kinds with a Rider online now; null when the service did not say.
  final Set<String>? online;
  final ParcelPolicy? policy;

  /// Open only with the rules to show: a parcel is never placed without them.
  bool get open => available && vehicles.isNotEmpty && policy != null;
}

/// A real parcel price for one size on one vehicle. Cash only.
class ParcelQuote {
  ParcelQuote.fromJson(Json v)
    : id = text(v['id']),
      vehicleType = text(v['vehicleType']),
      size = text(v['size']),
      feePiasters = _parcelPiasters(v['deliveryFeePiasters']),
      returnFeePiasters = _parcelPiasters(v['returnFeePiasters']),
      routeMeters = _parcelPiasters(v['routeMeters']),
      routeSeconds = _parcelPiasters(v['routeSeconds']),
      expiresAt = DateTime.parse(text(v['expiresAt'])) {
    if (v['currency'] != 'EGP') _badParcel();
  }
  final String id, vehicleType, size;
  final int feePiasters, returnFeePiasters, routeMeters, routeSeconds;
  final DateTime expiresAt;
}

/// The sender's own parcel. [handoverCode] is present until the parcel is finished.
class Parcel {
  Parcel.fromJson(Json v)
    : id = text(v['id']),
      stage = text(v['stage']),
      version = integer(v['version'] ?? 0),
      createdAt = DateTime.parse(text(v['createdAt'])),
      pickup = ParcelPlace.fromJson(jsonObject(v['pickup'])),
      dropoff = ParcelPlace.fromJson(jsonObject(v['dropoff'])),
      recipientName = text(jsonObject(v['recipient'])['name']),
      recipientPhone = text(jsonObject(v['recipient'])['phone']),
      description = text(v['description']),
      size = text(v['size']),
      vehicleType = v['vehicleType'] as String?,
      routeMeters = v['routeMeters'] as int?,
      feePiasters = _parcelPiasters(v['deliveryFeePiasters']),
      returnFeePiasters = _parcelPiasters(v['returnFeePiasters']),
      feePayer = text(v['feePayer']),
      feeCollected = v['feeCollected'] == true,
      handoverCode = v['handoverCode'] as String?,
      codeLocked = v['codeLocked'] == true,
      riderName = v['riderName'] as String?,
      pickedUpAt = _parcelMoment(v['pickedUpAt']),
      deliveredAt = _parcelMoment(v['deliveredAt']),
      returnStartedAt = _parcelMoment(v['returnStartedAt']),
      returnedAt = _parcelMoment(v['returnedAt']),
      returnReason = v['returnReason'] as String?,
      refusedReason = v['refusedReason'] as String?,
      claimUntil = _parcelMoment(v['claimUntil']),
      photos = _parcelPhotos(v['photos']),
      canCancel = v['canCancel'] == true,
      chatAvailable = v['chatAvailable'] == true {
    if (!parcelStageLabels.containsKey(stage)) _badParcel();
    final code = handoverCode;
    if (code != null && !RegExp(r'^\d{4}$').hasMatch(code)) _badParcel();
  }
  final String id, stage, recipientName, recipientPhone, description, size;
  final String feePayer;
  final String? vehicleType, handoverCode, riderName, returnReason;
  final String? refusedReason;
  final int version, feePiasters, returnFeePiasters;
  final int? routeMeters;
  final bool feeCollected, codeLocked, canCancel, chatAvailable;
  final DateTime createdAt;
  final DateTime? pickedUpAt, deliveredAt, returnStartedAt, returnedAt;

  /// Until when the sender may report a damaged or incomplete parcel; null when that is no longer possible.
  final DateTime? claimUntil;

  /// The Rider's photos at pickup, handover and return, and the sender's own with a report.
  final List<ParcelPhoto> photos;
  final ParcelPlace pickup, dropoff;
  int get claimPhotoCount => photos.where((p) => p.stage == 'CLAIM').length;
  bool get finished =>
      const ['DELIVERED', 'RETURNED', 'CANCELLED'].contains(stage);
  bool get trackable =>
      const ['RIDER_ASSIGNED', 'PICKED_UP', 'RETURNING'].contains(stage);
  String get shortCode => id.substring(max(0, id.length - 6)).toUpperCase();
}

/// One parcel the Rider carries: both ends, both people, and the cash to take at each end. Never the code.
class RiderParcel {
  RiderParcel.fromJson(Json v)
    : id = text(v['id']),
      stage = text(v['stage']),
      pickup = ParcelPlace.fromJson(jsonObject(v['pickup'])),
      dropoff = ParcelPlace.fromJson(jsonObject(v['dropoff'])),
      senderName = text(jsonObject(v['sender'])['name']),
      senderPhone = text(jsonObject(v['sender'])['phone']),
      recipientName = text(jsonObject(v['recipient'])['name']),
      recipientPhone = text(jsonObject(v['recipient'])['phone']),
      description = text(v['description']),
      size = text(v['size']),
      feePayer = text(v['feePayer']),
      feePiasters = _parcelPiasters(v['deliveryFeePiasters']),
      collectAtPickupPiasters = _parcelPiasters(v['collectAtPickupPiasters']),
      collectAtDropoffPiasters = _parcelPiasters(v['collectAtDropoffPiasters']),
      collectAtReturnPiasters = _parcelPiasters(v['collectAtReturnPiasters']),
      earningsPiasters = _parcelPiasters(v['earningsPiasters']),
      codeLocked = v['codeLocked'] == true,
      returnReason = v['returnReason'] as String?,
      chatAvailable = v['chatAvailable'] == true,
      photoStage = v['photoStage'] as String?,
      photos = _parcelPhotos(v['photos']) {
    if (!parcelStageLabels.containsKey(stage)) _badParcel();
    final at = photoStage;
    if (at != null && !parcelPhotoStageLabels.containsKey(at)) _badParcel();
  }

  /// The step a photo taken now belongs to (pickup, handover or return); null when no photo is taken.
  final String? photoStage;
  final List<ParcelPhoto> photos;

  /// Whether the Rider may still add a photo at this step.
  bool get canAddPhoto =>
      photoStage != null &&
      photos.where((p) => p.stage == photoStage).length < parcelPhotosPerStage;
  final String id, stage, senderName, senderPhone, recipientName;
  final String recipientPhone, description, size, feePayer;
  final String? returnReason;
  final int feePiasters, collectAtPickupPiasters, collectAtDropoffPiasters;
  final int collectAtReturnPiasters, earningsPiasters;
  final bool codeLocked, chatAvailable;
  final ParcelPlace pickup, dropoff;
  String get shortCode => id.substring(max(0, id.length - 6)).toUpperCase();
}

/// The message the sender copies to the recipient. It holds the code and nothing else private.
String parcelCodeMessage(Parcel parcel) => tr(
  'جايلك طرد من طيارك. لما المندوب يوصل، قوله كود الاستلام ده: {code}',
  {'code': parcel.handoverCode ?? ''},
);

extension ParcelCalls on TayarakApi {
  /// Whether parcels are open in [regionId]; an older or a closed service means no.
  Future<ParcelAvailability> parcelAvailability(String regionId) async {
    try {
      return ParcelAvailability.fromJson(
        jsonObject(
          await _request(
            'GET',
            'parcels/availability',
            query: {'regionId': regionId},
          ),
        ),
      );
    } on ApiException catch (e) {
      if (!e.closed) rethrow;
      return ParcelAvailability.closed(regionId);
    }
  }

  Future<ParcelQuote> parcelQuote({
    required String regionId,
    required String vehicle,
    required String size,
    required DeliveryPlace pickup,
    required DeliveryPlace dropoff,
    required String key,
  }) async => ParcelQuote.fromJson(
    jsonObject(
      await _request(
        'POST',
        'parcels/quotes',
        key: key,
        body: {
          'regionId': regionId,
          'vehicleType': vehicle,
          'size': size,
          'pickupText': pickup.text,
          'pickupLat': pickup.latitude,
          'pickupLng': pickup.longitude,
          'dropoffText': dropoff.text,
          'dropoffLat': dropoff.latitude,
          'dropoffLng': dropoff.longitude,
          'locationConsent': true,
        },
      ),
    ),
  );

  /// [recipientPhone] must already be E.164 (see [phoneNumber]).
  Future<Parcel> sendParcel({
    required String quoteId,
    required String recipientName,
    required String recipientPhone,
    required String description,
    required String feePayer,
    required String policyVersion,
    String? pickupNote,
    required String key,
  }) async => Parcel.fromJson(
    jsonObject(
      await _request(
        'POST',
        'parcels',
        key: key,
        body: {
          'quoteId': quoteId,
          'recipientName': recipientName,
          'recipientPhone': recipientPhone,
          'description': description,
          'feePayer': feePayer,
          'noProhibitedItems': true,
          'policyVersion': policyVersion,
          'pickupNote': ?pickupNote,
        },
      ),
    ),
  );

  Future<List<Parcel>> parcels() async =>
      objects(await _request('GET', 'parcels')).map(Parcel.fromJson).toList();

  Future<Parcel> parcel(String id) async => Parcel.fromJson(
    jsonObject(await _request('GET', 'parcels/${Uri.encodeComponent(id)}')),
  );

  /// Before pickup it cancels. After pickup it opens a support request instead (`needsSupport`).
  Future<Json> cancelParcel(
    String id, {
    required String reason,
    required String key,
  }) async => jsonObject(
    await _request(
      'POST',
      'parcels/${Uri.encodeComponent(id)}/cancel',
      key: key,
      body: {'reason': reason},
    ),
  );

  Future<List<RiderParcel>> riderParcels() async =>
      objects(await _request('GET', 'parcels/rider'))
          .map(RiderParcel.fromJson)
          .toList();

  Future<void> parcelPickup(
    String id, {
    int? feePiasters,
    required String key,
  }) => _request(
    'POST',
    'parcels/rider/${Uri.encodeComponent(id)}/pickup',
    key: key,
    body: {'feePiasters': ?feePiasters},
  );

  Future<void> parcelDeliver(
    String id, {
    required String code,
    int? feePiasters,
    required String key,
  }) => _request(
    'POST',
    'parcels/rider/${Uri.encodeComponent(id)}/delivery',
    key: key,
    body: {'code': code, 'feePiasters': ?feePiasters},
  );

  Future<void> parcelFailed(
    String id, {
    required String reason,
    required String key,
  }) => _request(
    'POST',
    'parcels/rider/${Uri.encodeComponent(id)}/failed',
    key: key,
    body: {'reason': reason},
  );

  /// [feePiasters] is the cash the sender hands over for the trip back ([RiderParcel.collectAtReturnPiasters]).
  Future<void> parcelReturned(
    String id, {
    required String code,
    required int feePiasters,
    required String key,
  }) => _request(
    'POST',
    'parcels/rider/${Uri.encodeComponent(id)}/returned',
    key: key,
    body: {'code': code, 'feePiasters': feePiasters},
  );

  /// The Rider refuses the parcel before pickup ([parcelRefusalLabels]); it is cancelled at no cost.
  Future<void> parcelRefuse(
    String id, {
    required String reason,
    String? note,
    required String key,
  }) => _request(
    'POST',
    'parcels/rider/${Uri.encodeComponent(id)}/refuse',
    key: key,
    body: {'reason': reason, 'note': ?note},
  );

  /// The sender reports a problem ([parcelClaimLabels]) before [Parcel.claimUntil]; it opens one support case.
  Future<Json> parcelClaim(
    String id, {
    required String problem,
    required String details,
    required String key,
  }) async => jsonObject(
    await _request(
      'POST',
      'parcels/${Uri.encodeComponent(id)}/claim',
      key: key,
      body: {'problem': problem, 'details': details},
    ),
  );

  /// The Rider's photo of the parcel at the step it is at ([RiderParcel.photoStage]). Returns the photo's id.
  Future<String> parcelRiderPhoto(String id, List<int> jpeg, String key) =>
      _parcelPhotoUpload(
        'parcels/rider/${Uri.encodeComponent(id)}/photos',
        jpeg,
        key,
      );

  /// The sender's photo of a problem, before [Parcel.claimUntil]. Returns the photo's id.
  Future<String> parcelClaimPhoto(String id, List<int> jpeg, String key) =>
      _parcelPhotoUpload(
        'parcels/${Uri.encodeComponent(id)}/photos',
        jpeg,
        key,
      );

  Future<String> _parcelPhotoUpload(
    String path,
    List<int> jpeg,
    String key,
  ) async {
    final answer = jsonObject(
      jsonDecode(utf8.decode(await _bytes(path, upload: jpeg, key: key))),
    );
    return text(answer['photoId']);
  }

  /// One photo's JPEG, for the sender, the Rider carrying the parcel or staff.
  Future<List<int>> parcelPhoto(String id, String photoId) => _bytes(
    'parcels/${Uri.encodeComponent(id)}/photos/${Uri.encodeComponent(photoId)}',
  );
}
