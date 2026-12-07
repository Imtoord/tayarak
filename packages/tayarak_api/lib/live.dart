part of 'tayarak_api.dart';

// Real cash-on-delivery orders (roadmap F3i). The service opens them region by region (LIVE_COD_REGIONS); everywhere
// else these calls answer 503 and the apps keep showing the sandbox screens.

Never _badLive() =>
    throw const ApiException(502, 'بيانات الطلب غير صالحة من الخدمة.');
int _piasters(dynamic v) =>
    v is int && v >= 0 && v <= 9007199254740991 ? v : _badLive();

const liveKindLabels = {
  'MERCHANT_GOODS_PAYMENT': 'دفعت للمحل',
  'MERCHANT_GOODS_REFUND': 'المحل رجّعلك',
  'CUSTOMER_GOODS_COLLECTION': 'حصّلت البضاعة',
  'CUSTOMER_FEE_COLLECTION': 'حصّلت التوصيل',
  'RIDER_COMMISSION_ACCRUAL': 'عمولة مستحقة',
  'RIDER_COMMISSION_PAYMENT': 'سددت عمولة',
  'REVERSAL': 'قيد اتلغى',
};
const liveStatusLabels = {
  'PENDING_CONFIRMATION': 'مستني المحلات',
  'CONFIRMED': 'المحلات قبلت',
  'PICKING_UP': 'المندوب بيستلم',
  'OUT_FOR_DELIVERY': 'في الطريق ليك',
  'DELIVERED': 'اتسلم',
  'CANCELLATION_REQUESTED': 'بيتلغى',
  'CANCELLED': 'اتلغى',
  'DISPUTED': 'فيه مشكلة بتتراجع',
};
const liveShopStatusLabels = {
  'PENDING': 'مستني المحل',
  'ACCEPTED': 'المحل قبل',
  'PREPARING': 'بيتجهز',
  'READY': 'جاهز',
  'PICKED_UP': 'استلمته',
  'DELIVERED': 'اتسلم',
  'RETURN_REQUESTED': 'هيرجع للمحل',
  'RETURNED': 'رجع للمحل',
  'CANCELLED': 'اتلغى',
  'DISPUTED': 'فيه مشكلة',
};

class LiveEntry {
  LiveEntry.fromJson(Json v)
    : id = text(v['id']),
      kind = text(v['kind']),
      vendorOrderId = v['vendorOrderId'] as String?,
      amountPiasters = _piasters(v['amountPiasters']),
      answer = v['acknowledgement'] is Map
          ? (v['acknowledgement'] as Map)['answer'] as String?
          : null;
  final String id, kind;
  final String? vendorOrderId, answer;
  final int amountPiasters;
}

class LiveShop {
  LiveShop.fromJson(Json v)
    : id = text(v['id']),
      status = text(v['status']),
      version = v['version'] is int ? v['version'] as int : _badLive(),
      goodsPiasters = _piasters(v['itemTotalPiasters']),
      name = v['branch'] is Map
          ? '${((v['branch'] as Map)['vendor'] as Map?)?['name'] ?? ''} • ${(v['branch'] as Map)['label'] ?? ''}'
          : '',
      address = v['branch'] is Map
          ? ((v['branch'] as Map)['addressText'] as String? ?? '')
          : '',
      lines = v['items'] == null
          ? const []
          : objects(v['items']).map(OrderLine.fromJson).toList();
  final String id, status, name, address;
  final int version, goodsPiasters;

  /// The lines with what is left on each after a substitution (F10.9). Empty from an older service.
  final List<OrderLine> lines;
}

class LiveRiderOrder {
  LiveRiderOrder.fromJson(Json v)
    : id = text(v['id']),
      status = text(v['status']),
      destination = v['destinationText'] as String? ?? '',
      feePiasters = _piasters(v['deliveryFeePiasters']),
      toCollectPiasters = _piasters(v['toCollectPiasters']),
      shops = objects(v['vendorOrders']).map(LiveShop.fromJson).toList(),
      entries = objects(v['cashLedgerEntries'])
          .map(LiveEntry.fromJson)
          .toList();
  final String id, status, destination;
  final int feePiasters, toCollectPiasters;
  final List<LiveShop> shops;
  final List<LiveEntry> entries;
  LiveEntry? paymentFor(String shop) => entries
      .where(
        (e) => e.kind == 'MERCHANT_GOODS_PAYMENT' && e.vendorOrderId == shop,
      )
      .firstOrNull;
  LiveEntry? refundFor(String shop) => entries
      .where(
        (e) => e.kind == 'MERCHANT_GOODS_REFUND' && e.vendorOrderId == shop,
      )
      .firstOrNull;
  List<LiveShop> get open => shops
      .where((s) => !['CANCELLED', 'RETURNED'].contains(s.status))
      .toList();
  int get goodsToCollect => open
      .where((s) => s.status == 'PICKED_UP')
      .fold(0, (sum, s) => sum + s.goodsPiasters);
  bool get readyToDeliver =>
      open.isNotEmpty && open.every((s) => s.status == 'PICKED_UP');
}

class LiveCustomerOrder {
  LiveCustomerOrder.fromJson(Json v)
    : id = text(v['id']),
      status = text(v['status']),
      version = v['version'] is int ? v['version'] as int : 0,
      scheduledDay = v['scheduledLocal'] is Map
          ? (v['scheduledLocal'] as Map)['day'] as String?
          : null,
      scheduledTime = v['scheduledLocal'] is Map
          ? (v['scheduledLocal'] as Map)['time'] as String?
          : null,
      dispatchAt = v['dispatchAt'] is String
          ? DateTime.tryParse(v['dispatchAt'] as String)
          : null,
      scheduleIssue = v['scheduleIssue'] as String?,
      createdAt = DateTime.parse(text(v['createdAt'])),
      destination = v['destinationText'] as String? ?? '',
      feePiasters = _piasters(v['deliveryFeePiasters']),
      toPayPiasters = _piasters(v['toPayPiasters']),
      shops = objects(v['vendorOrders']).map(LiveShop.fromJson).toList(),
      preference = v['substitutionPreference'] as String? ?? 'CONTACT_ME',
      substitutions = v['substitutions'] == null
          ? const []
          : objects(v['substitutions']).map(Substitution.fromJson).toList();
  final String id, status, destination, preference;
  final DateTime createdAt;
  final int feePiasters, toPayPiasters, version;
  final List<LiveShop> shops;
  final List<Substitution> substitutions;
  List<Substitution> get waiting =>
      substitutions.where((s) => s.needsCustomer).toList();

  /// Scheduled orders (F10.7): the slot in Cairo time, or null for an order delivered now.
  final String? scheduledDay, scheduledTime, scheduleIssue;
  final DateTime? dispatchAt;
  bool get isScheduled => scheduledDay != null && scheduledTime != null;

  /// The time can change until a shop accepts or the preparation starts.
  bool get canReschedule =>
      isScheduled &&
      status == 'PENDING_CONFIRMATION' &&
      shops.every((s) => s.status == 'PENDING') &&
      dispatchAt != null &&
      dispatchAt!.isAfter(serviceNow());
}

class LiveStatement {
  LiveStatement.fromJson(Json v)
    : periodStart = DateTime.parse(text(v['periodStart'])),
      periodEnd = DateTime.parse(text(v['periodEnd'])),
      rows = objects(v['rows']).map(LiveEntry.fromJson).toList(),
      position = {
        for (final e in jsonObject(v['position']).entries)
          e.key: e.value is int ? e.value as int : _badLive(),
      };
  final DateTime periodStart, periodEnd;
  final List<LiveEntry> rows;
  final Map<String, int> position;
  int get netCash => position['net_cash_piasters'] ?? 0;
  int get commissionOutstanding =>
      position['commission_outstanding_piasters'] ?? 0;
}

/// A real delivery price. A mock price is refused here: it can never become a real order.
class LiveQuote {
  LiveQuote.fromJson(Json v)
    : id = text(v['id']),
      goodsPiasters = _piasters(v['productsTotalPiasters']),
      feePiasters = _piasters(v['deliveryFeePiasters']),
      expiresAt = DateTime.parse(text(v['expiresAt'])) {
    if (v['isMock'] != false || v['currency'] != 'EGP') _badLive();
  }
  final String id;
  final int goodsPiasters, feePiasters;
  final DateTime expiresAt;
  int get totalPiasters => goodsPiasters + feePiasters;
}

const liveVehicles = {
  'MOTORCYCLE': 'موتوسيكل',
  'TUKTUK': 'توك توك',
  'CAR': 'عربية',
  'BICYCLE': 'عجلة',
};

extension LiveCalls on TayarakApi {
  Future<LiveQuote> liveQuote({
    required int cartVersion,
    required String vehicle,
    required DeliveryPlace destination,
    required String key,
  }) async => LiveQuote.fromJson(
    jsonObject(
      await _request(
        'POST',
        'quotes',
        key: key,
        body: {
          'cartVersion': cartVersion,
          'vehicleType': vehicle,
          'destinationText': destination.text,
          'destinationLat': destination.latitude,
          'destinationLng': destination.longitude,
          'locationConsent': true,
        },
      ),
    ),
  );

  /// Whether real cash-on-delivery orders are open in a region. Any failure means no.
  Future<bool> liveRegion(String regionId) async {
    try {
      return jsonObject(
            await _request(
              'GET',
              'live/regions/${Uri.encodeComponent(regionId)}/status',
            ),
          )['liveCashOnDelivery'] ==
          true;
    } on ApiException {
      return false;
    }
  }

  /// [scheduledFor] is the start of a slot from [ScheduledCalls.cartSlots]; null delivers now.
  Future<String> liveCheckout({
    required int cartVersion,
    required String quoteId,
    required String key,
    String? substitutionPreference,
    String? scheduledFor,
  }) async => text(
    jsonObject(
      await _request(
        'POST',
        'live/orders',
        key: key,
        body: {
          'cartVersion': cartVersion,
          'quoteId': quoteId,
          'substitutionPreference': ?substitutionPreference,
          'scheduledFor': ?scheduledFor,
        },
      ),
    )['id'],
  );

  Future<List<LiveRiderOrder>> liveRiderOrders() async =>
      objects(await _request('GET', 'live/rider/orders'))
          .map(LiveRiderOrder.fromJson)
          .toList();

  Future<void> livePayShop(
    String vendorOrderId,
    int amountPiasters, {
    required String key,
    String? evidence,
  }) => _request(
    'POST',
    'live/rider/vendor-orders/${Uri.encodeComponent(vendorOrderId)}/payment',
    key: key,
    body: {'amountPiasters': amountPiasters, 'evidenceReference': ?evidence},
  );

  Future<void> liveShopRefund(String vendorOrderId, {required String key}) =>
      _request(
        'POST',
        'live/rider/vendor-orders/${Uri.encodeComponent(vendorOrderId)}/refund',
        key: key,
        body: {},
      );

  Future<void> liveDeliver(
    String orderId, {
    required int goodsPiasters,
    required int feePiasters,
    required String key,
  }) => _request(
    'POST',
    'live/rider/orders/${Uri.encodeComponent(orderId)}/delivery',
    key: key,
    body: {'goodsPiasters': goodsPiasters, 'feePiasters': feePiasters},
  );

  Future<LiveStatement> liveStatement({String? weekOf}) async =>
      LiveStatement.fromJson(
        jsonObject(
          await _request(
            'GET',
            'live/rider/statement',
            query: {'weekOf': ?weekOf},
          ),
        ),
      );

  Future<List<LiveCustomerOrder>> liveCustomerOrders() async =>
      objects(await _request('GET', 'live/customer/orders'))
          .map(LiveCustomerOrder.fromJson)
          .toList();

  Future<void> liveCancel(
    String orderId, {
    required String reason,
    required String key,
  }) => _request(
    'POST',
    'live/orders/${Uri.encodeComponent(orderId)}/cancel',
    key: key,
    body: {'reason': reason},
  );

  Future<void> liveReceipt(
    String orderId, {
    required bool confirmed,
    String? note,
    required String key,
  }) => _request(
    'POST',
    'live/orders/${Uri.encodeComponent(orderId)}/receipt',
    key: key,
    body: {'answer': confirmed ? 'CONFIRMED' : 'DISPUTED', 'note': ?note},
  );
}
