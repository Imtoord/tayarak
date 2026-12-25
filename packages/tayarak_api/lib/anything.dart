part of 'tayarak_api.dart';

// "اطلب أي حاجة" (order anything), docs/production/ANYTHING_ORDERS.md. The service opens it region by region
// (ANYTHING_ORDERS_REGIONS); everywhere else these calls answer 503 and the app keeps the shop list.

Never _badAnything() =>
    throw ApiException(502, tr('بيانات الطلب غير صالحة من الخدمة.'));
int _money(dynamic v) =>
    v is int && v >= 0 && v <= 9007199254740991 ? v : _badAnything();
int? _maybeMoney(dynamic v) => v == null ? null : _money(v);
double? _maybePoint(dynamic v) => v is num ? v.toDouble() : null;
DateTime? _maybeAt(dynamic v) => v is String ? DateTime.tryParse(v) : null;

/// The channel name the chat screens use for a request's customer ↔ Rider
/// conversation (`/api/anything/orders/:id/chat`).
const anythingChatChannel = 'anything';

/// What the customer reads for each step.
Map<String, String> get anythingStatusLabels => {
  'QUOTED': tr('لسه متأكدش'),
  'OPEN': tr('بندوّر على مندوب'),
  'ACCEPTED': tr('المندوب بيشتري طلبك'),
  'PURCHASED': tr('اتشرى وفي الطريق ليك'),
  'DELIVERED': tr('اتسلم'),
  'CANCELLED': tr('اتلغى'),
  'DISPUTED': tr('فيه مشكلة بتتراجع'),
};

/// What the Rider reads for each step.
Map<String, String> get anythingRiderStatusLabels => {
  'OPEN': tr('متاح'),
  'ACCEPTED': tr('اشتري الطلب'),
  'PURCHASED': tr('وصّل وحصّل'),
  'DELIVERED': tr('اتسلم'),
  'CANCELLED': tr('اتلغى'),
};

class AnythingRegion {
  AnythingRegion.fromJson(Json v)
    : available = v['available'] == true,
      paused = v['paused'] == true,
      pinRequired = v['pinRequired'] != false,
      maxGoodsPiasters = _maybeMoney(v['maxGoodsPiasters']),
      vehicles = v['vehicles'] is List
          ? objects(v['vehicles'])
                .map(
                  (o) =>
                      (text(o['vehicleType']), _money(o['maxGoodsPiasters'])),
                )
                .toList()
          : const [],
      online = vehiclesOnline(v);

  /// Open here, with at least one priced vehicle.
  final bool available, paused, pinRequired;
  final int? maxGoodsPiasters;

  /// Each vehicle with the most a request on it may spend.
  final List<(String, int)> vehicles;

  /// The kinds with a Rider online now; null when the service did not say.
  final Set<String>? online;
  bool get usable => available && !paused && vehicles.isNotEmpty;
}

class AnythingLine {
  const AnythingLine(this.text, [this.qty = 1, this.unavailable = false]);
  AnythingLine.fromJson(Json v)
    : text = _anythingText(v['text']),
      qty = v['qty'] is int && v['qty'] as int > 0 ? v['qty'] as int : 1,
      unavailable = v['unavailable'] == true;
  final String text;
  final int qty;

  /// The Rider could not find it.
  final bool unavailable;
  Json toJson() => {'text': text, 'qty': qty};
}

String _anythingText(dynamic v) =>
    v is String && v.trim().isNotEmpty ? v : _badAnything();

class AnythingOrder {
  AnythingOrder.fromJson(Json v)
    : id = text(v['id']),
      code = text(v['code']),
      status = text(v['status']),
      version = v['version'] is int ? v['version'] as int : _badAnything(),
      lines = objects(v['items']).map(AnythingLine.fromJson).toList(),
      storeName = v['storeName'] as String?,
      storeLat = _maybePoint(v['storeLat']),
      storeLng = _maybePoint(v['storeLng']),
      notes = v['notes'] as String?,
      destination = v['destinationText'] as String? ?? '',
      destinationLat = _maybePoint(v['destinationLat']),
      destinationLng = _maybePoint(v['destinationLng']),
      vehicle = v['vehicleType'] as String? ?? '',
      routeMeters = _money(v['routeMeters']),
      feePiasters = _money(v['feePiasters']),
      maxGoodsPiasters = _money(v['maxGoodsPiasters']),
      requestedGoodsPiasters = _maybeMoney(v['requestedGoodsPiasters']),
      requestedNote = v['requestedNote'] as String?,
      receiptPiasters = _maybeMoney(v['receiptPiasters']),
      hasReceiptImage = v['hasReceiptImage'] == true,
      receiptImageDeletedAt = _maybeAt(v['receiptImageDeletedAt']),
      quoteExpiresAt = _maybeAt(v['quoteExpiresAt']),
      createdAt = _maybeAt(v['createdAt']),
      cancelReason = v['cancelReason'] as String?,
      cancelledBy = v['cancelledBy'] as String?,
      receiptAnswer = v['receiptAnswer'] as String?,
      riderName = v['rider'] is Map
          ? (v['rider'] as Map)['name'] as String?
          : null,
      customerName = v['customerName'] as String?,
      earningsPiasters = _maybeMoney(v['earningsPiasters']),
      distanceMeters = v['distanceMeters'] is int
          ? v['distanceMeters'] as int
          : null,
      canCancel = v['canCancel'] == true,
      needsSupportToCancel = v['needsSupportToCancel'] == true,
      canAnswerBudget = v['canAnswerBudget'] == true,
      canAnswerReceipt = v['canAnswerReceipt'] == true,
      canChat = v['canChat'] == true;
  final String id, code, status, destination, vehicle;
  final int version, routeMeters, feePiasters, maxGoodsPiasters;
  final List<AnythingLine> lines;
  final String? storeName, notes, requestedNote, cancelReason, cancelledBy;
  final String? receiptAnswer, riderName, customerName;
  final double? storeLat, storeLng, destinationLat, destinationLng;
  final int? requestedGoodsPiasters, receiptPiasters, earningsPiasters;
  final int? distanceMeters;
  final bool hasReceiptImage;
  final DateTime? quoteExpiresAt, createdAt;

  /// When the receipt photo was deleted because its keeping period ended. The amount stays.
  final DateTime? receiptImageDeletedAt;

  /// Customer actions the service allows now.
  final bool canCancel, needsSupportToCancel, canAnswerBudget;
  final bool canAnswerReceipt;

  /// The customer ↔ Rider conversation is open to read now (an older
  /// service never sends it).
  final bool canChat;
  bool get storePinned => storeLat != null && storeLng != null;
  int get maxToPayPiasters => maxGoodsPiasters + feePiasters;
  int? get toPayPiasters =>
      receiptPiasters == null ? null : receiptPiasters! + feePiasters;
  bool get finished => ['DELIVERED', 'CANCELLED', 'DISPUTED'].contains(status);
  String get statusLabel => anythingStatusLabels[status] ?? status;
}

/// The Rider's list: requests to take now, and the Rider's own.
class AnythingBoard {
  AnythingBoard.fromJson(Json v)
    : reason = v['reason'] as String?,
      mine = objects(v['mine']).map(AnythingOrder.fromJson).toList(),
      open = objects(v['open']).map(AnythingOrder.fromJson).toList();

  /// CLOSED (not open in the region) or OFFLINE (go online first); null when the list is live.
  final String? reason;
  final List<AnythingOrder> mine, open;
}

/// A refusal that names forbidden goods (HTTP 422).
String get anythingForbiddenMessage => tr(
  'الطلب فيه حاجة مش بنشتريها، زي الأدوية أو السجاير أو الكحوليات. عدّل الطلب وجرّب تاني.',
);

extension AnythingCalls on TayarakApi {
  /// Whether order-anything is open in a region. Any failure means no.
  Future<AnythingRegion> anythingRegion(String regionId) async {
    try {
      return AnythingRegion.fromJson(
        jsonObject(
          await _request(
            'GET',
            'anything/regions/${Uri.encodeComponent(regionId)}/status',
          ),
        ),
      );
    } on ApiException {
      return AnythingRegion.fromJson(const {});
    }
  }

  Future<AnythingOrder> anythingQuote({
    required String regionId,
    required List<AnythingLine> lines,
    String? storeName,
    double? storeLat,
    double? storeLng,
    String? notes,
    required DeliveryPlace destination,
    required String vehicle,
    required int maxGoodsPiasters,
    required String key,
  }) => _explain(
    _request(
      'POST',
      'anything/quotes',
      key: key,
      body: {
        'regionId': regionId,
        'items': [for (final l in lines) l.toJson()],
        'storeName': ?storeName,
        'storeLat': ?storeLat,
        'storeLng': ?storeLng,
        'notes': ?notes,
        'destinationText': destination.text,
        'destinationLat': destination.latitude,
        'destinationLng': destination.longitude,
        'vehicleType': vehicle,
        'maxGoodsPiasters': maxGoodsPiasters,
        'locationConsent': true,
      },
    ).then((v) => AnythingOrder.fromJson(jsonObject(v))),
    {
      400: tr(
        'راجع البيانات: كل سطر محتاج كلام، والمحل لازم يتحدد على الخريطة.',
      ),
      409: tr(
        'حد المشتريات مع التوصيل أكبر من المسموح للطلب الواحد. قلّل الحد.',
      ),
      422: anythingForbiddenMessage,
    },
  );

  /// A price that ran out answers 404 and one that changed 409, without a known reason: the screen asks for a new one.
  Future<AnythingOrder> anythingConfirm(
    AnythingOrder quote,
    String key,
  ) async => AnythingOrder.fromJson(
    jsonObject(
      await _request(
        'POST',
        'anything/orders/${Uri.encodeComponent(quote.id)}/confirm',
        key: key,
        body: {'expectedVersion': quote.version, 'restrictedConsent': true},
      ),
    ),
  );

  /// The customer's requests. A price that was never confirmed is not a request, so it is left out.
  Future<List<AnythingOrder>> anythingOrders() async =>
      objects(await _request('GET', 'anything/orders'))
          .map(AnythingOrder.fromJson)
          .where((order) => order.status != 'QUOTED')
          .toList();

  Future<AnythingOrder> anythingOrder(String id) async =>
      AnythingOrder.fromJson(
        jsonObject(
          await _request('GET', 'anything/orders/${Uri.encodeComponent(id)}'),
        ),
      );

  /// The customer's cancel. After the purchase it opens a support request instead (`needsSupport`).
  /// The Rider's position while they hold the request, with the same rules as an order (TRACK-01). Customer only.
  Future<Json> anythingTracking(String id) async => jsonObject(
    await _request(
      'GET',
      'anything/orders/${Uri.encodeComponent(id)}/tracking',
    ),
  );

  Future<bool> anythingCancel(String id, String reason, String key) async {
    final v = jsonObject(
      await _request(
        'POST',
        'anything/orders/${Uri.encodeComponent(id)}/cancel',
        key: key,
        body: {'reason': reason},
      ),
    );
    return v['needsSupport'] == true;
  }

  Future<AnythingOrder> anythingAnswerBudget(
    String id, {
    required bool approve,
    required String key,
  }) => _explain(
    _request(
      'POST',
      'anything/orders/${Uri.encodeComponent(id)}/budget',
      key: key,
      body: {'approve': approve},
    ).then((v) => AnythingOrder.fromJson(jsonObject(v))),
    {409: tr('المبلغ ده أكبر من المسموح. ارفض واطلب من المندوب يشيل حاجات.')},
  );

  Future<void> anythingReceipt(
    String id, {
    required bool confirmed,
    String? note,
    required String key,
  }) => _request(
    'POST',
    'anything/orders/${Uri.encodeComponent(id)}/receipt',
    key: key,
    body: {'answer': confirmed ? 'CONFIRMED' : 'DISPUTED', 'note': ?note},
  );

  /// The receipt photo, for the customer, the Rider holding the request or staff.
  Future<List<int>> anythingReceiptImage(String id) =>
      _bytes('anything/orders/${Uri.encodeComponent(id)}/receipt-image');

  // ---- Rider ----

  Future<AnythingBoard> anythingBoard() async => AnythingBoard.fromJson(
    jsonObject(await _request('GET', 'anything/rider/board')),
  );

  Future<AnythingOrder> anythingAccept(AnythingOrder order, String key) =>
      _explain(
        _request(
          'POST',
          'anything/rider/orders/${Uri.encodeComponent(order.id)}/accept',
          key: key,
          body: {'expectedVersion': order.version},
        ).then((v) => AnythingOrder.fromJson(jsonObject(v))),
        {
          409: tr(
            'مش هينفع تاخده: مندوب تاني سبقك، أو معاك طلب تاني، أو الكاش اللي معاك وصل للحد.',
          ),
        },
      );

  /// «مش هقدر»: the request leaves this Rider's list and stays open for the others.
  Future<void> anythingDecline(String id, String key) => _request(
    'POST',
    'anything/rider/orders/${Uri.encodeComponent(id)}/decline',
    key: key,
    body: const {},
  );

  Future<void> anythingRelease(String id, String reason, String key) =>
      _request(
        'POST',
        'anything/rider/orders/${Uri.encodeComponent(id)}/release',
        key: key,
        body: {'reason': reason},
      );

  Future<AnythingOrder> anythingAskBudget(
    String id,
    int amountPiasters,
    String? note,
    String key,
  ) => _explain(
    _request(
      'POST',
      'anything/rider/orders/${Uri.encodeComponent(id)}/budget-request',
      key: key,
      body: {'amountPiasters': amountPiasters, 'note': ?note},
    ).then((v) => AnythingOrder.fromJson(jsonObject(v))),
    {
      400: tr('المبلغ لازم يكون أكبر من الحد الحالي وفي حدود المسموح.'),
      409: tr('مستنيين رد العميل على طلبك اللي فات.'),
    },
  );

  /// Sends one JPEG of the receipt; returns its id.
  Future<String> anythingUploadReceipt(
    String id,
    List<int> jpeg,
    String key,
  ) async => text(
    jsonObject(
      jsonDecode(
        utf8.decode(
          await _bytes(
            'anything/rider/orders/${Uri.encodeComponent(id)}/receipt-image',
            upload: jpeg,
            key: key,
          ),
        ),
      ),
    )['imageId'],
  );

  Future<AnythingOrder> anythingPurchase(
    String id, {
    required int receiptPiasters,
    required String imageId,
    required List<int> unavailable,
    required String key,
  }) => _explain(
    _request(
      'POST',
      'anything/rider/orders/${Uri.encodeComponent(id)}/purchase',
      key: key,
      body: {
        'receiptPiasters': receiptPiasters,
        'imageId': imageId,
        'unavailableItems': unavailable,
      },
    ).then((v) => AnythingOrder.fromJson(jsonObject(v))),
    {400: tr('لو ملقتش أي حاجة، سيب الطلب بدل ما تسجّل شراء.')},
  );

  Future<void> anythingDeliver(AnythingOrder order, String key) => _request(
    'POST',
    'anything/rider/orders/${Uri.encodeComponent(order.id)}/delivery',
    key: key,
    body: {
      'goodsPiasters': order.receiptPiasters,
      'feePiasters': order.feePiasters,
    },
  );

  Future<void> anythingReport(String id, String reason, String key) => _request(
    'POST',
    'anything/rider/orders/${Uri.encodeComponent(id)}/report',
    key: key,
    body: {'reason': reason},
  );

  /// A request whose body or answer is not JSON (a JPEG), with the same session rules as every other call.
  Future<List<int>> _bytes(
    String path, {
    List<int>? upload,
    String? key,
    bool renewed = false,
  }) async {
    if (!_fresh) await _freshen();
    final epoch = _generation;
    http.Response response;
    try {
      final request =
          http.Request(upload == null ? 'GET' : 'POST', base.resolve(path))
            ..followRedirects = false
            ..headers.addAll({
              'Authorization': 'Bearer $_token',
              if (upload != null) 'Content-Type': 'image/jpeg',
              'Idempotency-Key': ?key,
            });
      if (upload != null) request.bodyBytes = upload;
      response = await _http
          .send(request)
          .then(http.Response.fromStream)
          .timeout(const Duration(seconds: 30));
    } on TimeoutException {
      throw ApiException(0, tr('الاتصال أخد وقت طويل. جرّب تاني.'));
    } on Exception {
      throw ApiException(0, tr('مفيش اتصال بالخدمة. جرّب تاني.'));
    }
    if (epoch != _generation) {
      throw ApiException(401, tr('الجلسة اتغيّرت. سجّل دخولك من جديد.'));
    }
    if (response.statusCode == 401) {
      if (!renewed && _refresh != null && await _renew()) {
        return _bytes(path, upload: upload, key: key, renewed: true);
      }
      if (renewed || _refresh == null) _forget();
      throw _notRenewed();
    }
    if (response.statusCode >= 400) {
      final known = _knownRefusal(response);
      if (known != null) {
        throw ApiException(response.statusCode, known, known: true);
      }
      throw ApiException(response.statusCode, switch (response.statusCode) {
        404 => tr('الصورة مش موجودة.'),
        413 => tr('الصورة كبيرة. صوّرها تاني بدقة أقل.'),
        415 || 400 => tr('الصورة مش مقروءة. صوّرها تاني.'),
        429 => tr('محاولات كتير. استنى شوية وجرب تاني.'),
        _ => tr('تعذّر تنفيذ الخطوة. جرّب تاني.'),
      });
    }
    return response.bodyBytes;
  }
}
