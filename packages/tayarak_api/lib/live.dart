part of 'tayarak_api.dart';

// Real cash-on-delivery orders (roadmap F3i). The service opens them region by region (LIVE_COD_REGIONS); everywhere
// else these calls answer 503 and the apps keep showing the sandbox screens.

/// A photo kept on a real shop order: the goods at the door, or what is wrong with a return.
class OrderPhoto {
  OrderPhoto.fromJson(Json v)
    : id = text(v['id']),
      deleted = v['deletedAt'] != null;
  static List<OrderPhoto> list(Object? v) =>
      v is List ? objects(v).map(OrderPhoto.fromJson).toList() : const [];
  final String id;

  /// The keeping period ended and the picture is gone; only the record stays.
  final bool deleted;
}

/// How many photos the service keeps for each step.
const orderPhotosPerStep = 3;

extension OrderPhotoCalls on TayarakApi {
  Future<List<int>> orderPhoto(String id) =>
      _bytes('order-photos/${Uri.encodeComponent(id)}');

  /// The goods at the customer's door, by the Rider who carries them.
  Future<void> addDeliveryPhoto(String orderId, List<int> jpeg, String key) =>
      _bytes(
        'live/rider/orders/${Uri.encodeComponent(orderId)}/photos',
        upload: jpeg,
        key: key,
      );

  /// What is wrong with goods the customer asks to send back, until support answers.
  Future<void> addReturnPhoto(String caseId, List<int> jpeg, String key) =>
      _bytes(
        'live/returns/${Uri.encodeComponent(caseId)}/photos',
        upload: jpeg,
        key: key,
      );
}

Never _badLive() =>
    throw ApiException(502, tr('بيانات الطلب غير صالحة من الخدمة.'));
int _piasters(dynamic v) =>
    v is int && v >= 0 && v <= 9007199254740991 ? v : _badLive();

Map<String, String> get liveKindLabels => {
  'MERCHANT_GOODS_PAYMENT': tr('دفعت للمحل'),
  'MERCHANT_GOODS_REFUND': tr('المحل رجّعلك'),
  'CUSTOMER_GOODS_COLLECTION': tr('حصّلت البضاعة'),
  'CUSTOMER_FEE_COLLECTION': tr('حصّلت التوصيل'),
  'RIDER_COMMISSION_ACCRUAL': tr('عمولة مستحقة'),
  'RIDER_COMMISSION_PAYMENT': tr('سددت عمولة'),
  'REVERSAL': tr('قيد اتلغى'),
  'ANYTHING_GOODS_PURCHASE': tr('اشتريت طلب «اطلب أي حاجة»'),
  'ANYTHING_GOODS_COLLECTION': tr('حصّلت فاتورة «اطلب أي حاجة»'),
  // Owner decisions D4 and D19 (docs/production/LEDGER.md).
  'RIDER_FAULT_CHARGE': tr('غرامة خطأ (رسوم توصيل)'),
  'RIDER_CHARGE_PAYMENT': tr('سددت غرامة'),
  'ANYTHING_REFUSAL_REIMBURSEMENT': tr(
    'المنصة رجّعتلك فلوس مشتريات العميل رفضها',
  ),
};

/// Where the customer's money stands on one return (owner decision D4): the shop refunds the goods once it has them
/// back, and the customer confirms. The delivery fee is kept unless the Rider was at fault.
Map<String, String> get liveRefundStates => {
  'AFTER_GOODS_BACK': tr('فلوس البضاعة بترجعلك من المحل بعد ما يستلمها'),
  'SHOP_TO_REFUND': tr('المحل استلم البضاعة وهيرجّعلك فلوسها'),
  'AWAITING_CUSTOMER': tr('المحل سجّل إنه رجّعلك الفلوس • أكّد لو استلمتها'),
  'CONFIRMED': tr('فلوسك رجعت'),
  'DISPUTED': tr('قلت إن الفلوس مرجعتش • خدمة العملاء هتتابع'),
};
Map<String, String> get liveStatusLabels => {
  'PENDING_CONFIRMATION': tr('مستني المحلات'),
  'CONFIRMED': tr('المحلات قبلت'),
  'PICKING_UP': tr('المندوب بيستلم'),
  'OUT_FOR_DELIVERY': tr('في الطريق ليك'),
  'DELIVERED': tr('اتسلم'),
  'CANCELLATION_REQUESTED': tr('بيتلغى'),
  'CANCELLED': tr('اتلغى'),
  'DISPUTED': tr('فيه مشكلة بتتراجع'),
};

/// The order's status for its own number of shops: one shop reads in the singular.
String liveStatusLabel(String status, int shops) => shops == 1
    ? switch (status) {
        'PENDING_CONFIRMATION' => tr('مستني المحل'),
        'CONFIRMED' => tr('المحل قبل'),
        _ => liveStatusLabels[status] ?? status,
      }
    : liveStatusLabels[status] ?? status;

/// What comes before a Rider: the order's shops answer it, however many they are.
String shopsAnswerFirst(int shops) => shops > 1
    ? tr('المحلات هتأكّد الطلب الأول، وبعدها المندوب يتحرك.')
    : tr('المحل هيأكّد الطلب الأول، وبعدها المندوب يتحرك.');

/// The order as its customer reads it: once the shops accepted, what they are doing now, the same as the step under it.
String customerOrderState(LiveCustomerOrder order) {
  final shops = order.shops.where((shop) => shop.status != 'CANCELLED');
  if (order.status == 'CONFIRMED' && shops.isNotEmpty) {
    if (shops.every((shop) => shop.status == 'READY')) return tr('طلبك جاهز');
    if (shops.any(
      (shop) => const ['PREPARING', 'READY'].contains(shop.status),
    )) {
      return tr('طلبك بيتجهز');
    }
  }
  return liveStatusLabel(order.status, order.shops.length);
}

/// The same order as its Rider reads it: the goods are on the way to the customer, not to them.
String riderLiveStatusLabel(String status, int shops) => switch (status) {
  'PICKING_UP' => tr('بتستلم الطلب'),
  'OUT_FOR_DELIVERY' => tr('في الطريق للعميل'),
  _ => liveStatusLabel(status, shops),
};

Map<String, String> get liveShopStatusLabels => {
  'PENDING': tr('مستني المحل'),
  'ACCEPTED': tr('المحل قبل'),
  'PREPARING': tr('بيتجهز'),
  'READY': tr('جاهز'),
  'PICKED_UP': tr('استلمته'),
  'DELIVERED': tr('اتسلم'),
  'RETURN_REQUESTED': tr('هيرجع للمحل'),
  'RETURNED': tr('رجع للمحل'),
  'CANCELLED': tr('اتلغى'),
  'DISPUTED': tr('فيه مشكلة'),
};

class LiveEntry {
  LiveEntry.fromJson(Json v)
    : id = text(v['id']),
      kind = text(v['kind']),
      vendorOrderId = v['vendorOrderId'] as String?,
      orderId = (v['orderId'] ?? v['anythingOrderId']) as String?,
      evidence = v['evidenceReference'] as String? ?? '',
      recordedAt = DateTime.tryParse(v['recordedAt'] as String? ?? ''),
      reversed = v['reversedBy'] is Map,
      amountPiasters = _piasters(v['amountPiasters']),
      answer = v['acknowledgement'] is Map
          ? (v['acknowledgement'] as Map)['answer'] as String?
          : null;
  final String id, kind, evidence;
  final String? vendorOrderId, orderId, answer;
  final DateTime? recordedAt;

  /// A later reversal cancelled this row: it is listed but no longer counted.
  final bool reversed;
  final int amountPiasters;
}

/// The period's totals the statement screen and its file show (F11.6): rows that still count, neither a reversal nor
/// reversed. Computed by the service (`summary`), so the app, the portal and the file agree.
class LiveStatementSummary {
  LiveStatementSummary.fromJson(Json v)
    : trips = _piasters(v['trips']),
      goodsCollected = _piasters(v['goodsCollectedPiasters']),
      feesCollected = _piasters(v['feesCollectedPiasters']),
      cashCollected = _piasters(v['cashCollectedPiasters']),
      paidToShops = _piasters(v['goodsPaidToShopsPiasters']),
      refundedByShops = _piasters(v['goodsRefundedByShopsPiasters']),
      commissionAccrued = _piasters(v['commissionAccruedPiasters']),
      commissionPaid = _piasters(v['commissionPaidPiasters']),
      // D4 / D19 lines; an older service without them counts as zero.
      refusalsReimbursed = _piasters(v['refusalsReimbursedPiasters'] ?? 0),
      faultCharges = _piasters(v['faultChargesPiasters'] ?? 0),
      chargesPaid = _piasters(v['chargesPaidPiasters'] ?? 0);
  final int trips,
      refusalsReimbursed,
      faultCharges,
      chargesPaid,
      goodsCollected,
      feesCollected,
      cashCollected,
      paidToShops,
      refundedByShops,
      commissionAccrued,
      commissionPaid;
}

/// One CSV cell a spreadsheet keeps as text: quoted, and a leading = + - @ tab or return gets a `'` (CSV injection).
String csvCell(Object? value) {
  var t = value?.toString() ?? '';
  if (RegExp('^[=+\\-@\t\r]').hasMatch(t)) t = "'$t";
  return '"${t.replaceAll('"', '""')}"';
}

/// Whole piasters as pounds with two decimals and no separators, for files.
String plainPounds(int piasters) {
  final cents = (piasters.abs() % 100).toString().padLeft(2, '0');
  return '${piasters < 0 ? '-' : ''}${piasters.abs() ~/ 100}.$cents';
}

String _clock(DateTime at) {
  final l = cairoClock(at);
  String two(int n) => n.toString().padLeft(2, '0');
  return '${l.year}-${two(l.month)}-${two(l.day)} ${two(l.hour)}:${two(l.minute)}';
}

/// One line of the statement. [overall]: it counts every period, not this one alone. [empty]: a movement most Riders
/// never have, and this one has not either; the screen leaves it out, the file keeps it.
typedef StatementLine = ({
  String label,
  String value,
  bool overall,
  bool empty,
});

/// The statement's lines, in the order the file shows them.
List<StatementLine> liveStatementLines(LiveStatement s) {
  final m = s.summary!;
  StatementLine money(
    String label,
    int piasters, {
    bool overall = false,
    bool rare = false,
  }) => (
    label: label,
    value: plainPounds(piasters),
    overall: overall,
    empty: rare && piasters == 0,
  );
  return [
    (
      label: tr('عدد المشاوير'),
      value: '${m.trips}',
      overall: false,
      empty: false,
    ),
    money(tr('كاش البضاعة من العملاء'), m.goodsCollected),
    money(tr('رسوم التوصيل من العملاء'), m.feesCollected),
    money(tr('إجمالي الكاش اللي اتحصّل'), m.cashCollected),
    money(tr('دفعته للمحلات'), m.paidToShops),
    money(tr('المحلات رجّعته'), m.refundedByShops, rare: true),
    money(tr('عمولة اتحسبت عليك'), m.commissionAccrued),
    money(tr('عمولة دفعتها'), m.commissionPaid, rare: true),
    money(tr('صافي الكاش معاك (كل الفترات)'), s.netCash, overall: true),
    money(
      tr('عمولة لسه عليك (كل الفترات)'),
      s.commissionOutstanding,
      overall: true,
    ),
    money(
      tr('المنصة رجّعتلك مشتريات العميل رفضها'),
      m.refusalsReimbursed,
      rare: true,
    ),
    money(tr('غرامات خطأ اتحسبت عليك'), m.faultCharges, rare: true),
    money(tr('غرامات دفعتها'), m.chargesPaid, rare: true),
    money(
      tr('غرامات لسه عليك (كل الفترات)'),
      s.chargesOutstanding,
      overall: true,
      rare: true,
    ),
  ];
}

/// The statement as a CSV file (UTF-8 with a byte-order mark, so Excel reads the Arabic), in Cairo time.
String liveStatementCsv(LiveStatement s) {
  String line(List<Object?> cells) => cells.map(csvCell).join(',');
  return '\uFEFF${[
    line([
      tr('كشف حساب مندوب'),
      s.monthly ? tr('شهر') : tr('أسبوع'),
      tr('من {day}', {'day': _clock(s.periodStart)}),
      tr('لـ {day}', {'day': _clock(s.periodEnd)}),
      tr('توقيت القاهرة'),
    ]),
    line([tr('المبالغ بالجنيه. البضاعة والتوصيل والعمولة منفصلين. القيود الملغية مش محسوبة في الملخص.')]),
    '',
    for (final l in liveStatementLines(s)) line([l.label, l.value]),
    '',
    line([tr('الوقت'), tr('النوع'), tr('المبلغ (ج.م)'), tr('الطلب'), tr('المرجع'), tr('ملغي')]),
    for (final r in s.rows) line([r.recordedAt == null ? '' : _clock(r.recordedAt!), liveKindLabels[r.kind] ?? r.kind, plainPounds(r.amountPiasters), r.orderId ?? '', r.evidence, r.reversed ? tr('نعم') : '']),
  ].join('\r\n')}\r\n';
}

class LiveShop {
  LiveShop.fromJson(Json v)
    : id = text(v['id']),
      status = text(v['status']),
      version = v['version'] is int ? v['version'] as int : _badLive(),
      // What the Rider pays this shop and collects for it: the goods minus a discount the shop funds. The customer's
      // list and an older service send no cashPiasters: then it is worked out here.
      goodsPiasters = v['cashPiasters'] == null
          ? _piasters(v['itemTotalPiasters']) -
                (v['shopDiscountPiasters'] == null
                    ? 0
                    : _piasters(v['shopDiscountPiasters']))
          : _piasters(v['cashPiasters']),
      discountPiasters = v['shopDiscountPiasters'] == null
          ? 0
          : _piasters(v['shopDiscountPiasters']),
      shopName = _shopOf(v),
      name = shopPlace(_shopOf(v), _branchOf(v)),
      address = v['branch'] is Map
          ? ((v['branch'] as Map)['addressText'] as String? ?? '')
          : '',
      place = _place(v['branch']),
      lines = v['items'] == null
          ? const []
          : objects(v['items']).map(OrderLine.fromJson).toList(),
      canRemoveItems = v['canRemoveItems'] == true;
  static String _shopOf(Json v) => switch (v['branch']) {
    {'vendor': {'name': final String name}} => name,
    _ => '',
  };
  static String? _branchOf(Json v) => switch (v['branch']) {
    {'label': final String label} => label,
    _ => null,
  };
  final String id, status, address;

  /// Where the shop stands; null when the service does not say. Its two numbers come as text.
  final ({double lat, double lng})? place;
  static ({double lat, double lng})? _place(Object? branch) {
    double? part(String key) =>
        branch is Map ? double.tryParse('${branch[key]}') : null;
    final lat = part('latitude'), lng = part('longitude');
    return lat == null || lng == null ? null : (lat: lat, lng: lng);
  }

  /// The shop's own name, and the same with its branch when that says something more.
  final String shopName, name;
  final int version, goodsPiasters;

  /// The shop's own discount on this part (already taken off [goodsPiasters]); 0 when none.
  final int discountPiasters;

  /// The customer may still take items out of this shop's part (while the shop prepares it). False from an older
  /// service and on the Rider's view.
  final bool canRemoveItems;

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
      chatAvailable = v['chatAvailable'] == true,
      photos = OrderPhoto.list(v['deliveryPhotos']),
      entries = objects(v['cashLedgerEntries'])
          .map(LiveEntry.fromJson)
          .toList();
  final String id, status, destination;
  final int feePiasters, toCollectPiasters;
  final List<LiveShop> shops;
  final List<LiveEntry> entries;
  final List<OrderPhoto> photos;

  /// Order chat is on for real orders (LIVE_CHAT_ENABLED). False from an older service.
  final bool chatAvailable;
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

/// «استلام من المحل» (owner, 15 December 2026): where and when the customer collects a pickup order, and pays the shop.
class LivePickup {
  LivePickup.fromJson(Json v)
    : shopName = v['shopName'] as String? ?? '',
      branchLabel = v['branchLabel'] as String? ?? '',
      address = v['addressText'] as String? ?? '',
      latitude = (v['latitude'] as num?)?.toDouble(),
      longitude = (v['longitude'] as num?)?.toDouble(),
      readyBy = v['readyBy'] is String
          ? DateTime.tryParse(v['readyBy'] as String)
          : null,
      readyAt = v['readyAt'] is String
          ? DateTime.tryParse(v['readyAt'] as String)
          : null,
      status = v['status'] as String? ?? '';

  /// Null for a delivered order (or an older service that does not say).
  static LivePickup? maybe(Object? v) =>
      v is Map<String, dynamic> ? LivePickup.fromJson(v) : null;
  final String shopName, branchLabel, address, status;
  final double? latitude, longitude;

  /// The time the shop promised when it accepted, and when it marked the goods ready.
  final DateTime? readyBy, readyAt;

  /// The shop as people say it: its name, and the branch when it is not the same.
  String get place => shopPlace(shopName, branchLabel);

  /// A map search for the shop's point, opened by the phone's maps app or the browser.
  Uri? get mapUri => latitude == null || longitude == null
      ? null
      : Uri.https('www.google.com', '/maps/search/', {
          'api': '1',
          'query': '$latitude,$longitude',
        });
}

/// "4:15" on the phone's clock, the way a shop says a time.
String pickupClock(DateTime at) {
  final local = at.toLocal(),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  return '$hour:${local.minute.toString().padLeft(2, '0')}';
}

/// Where a region stands for real orders: open, paused, and whether «استلام من المحل» is on.
class LiveRegionStatus {
  const LiveRegionStatus({
    this.live = false,
    this.paused = false,
    this.pickup = false,
    this.promotionCodes = false,
    this.vehicles,
    this.online,
    this.known = true,
  });
  LiveRegionStatus.fromJson(Json v)
    : known = true,
      live = v['liveCashOnDelivery'] == true,
      paused = v['paused'] == true,
      pickup = v['liveCashOnDelivery'] == true && v['shopPickup'] == true,
      promotionCodes =
          v['liveCashOnDelivery'] == true && v['promotionCodes'] == true,
      vehicles = v['vehicles'] is List
          ? [
              for (final x in v['vehicles'] as List)
                if (liveVehicles.containsKey(x)) x as String,
            ]
          : null,
      online = vehiclesOnline(v);
  final bool live, paused, pickup;

  /// False when the service could not be asked. Nothing is ordered then, but a screen must not say the region is
  /// closed either: it offers to try again.
  final bool known;

  /// The real checkout takes a discount code (shop-funded product discounts only). False from an older service.
  final bool promotionCodes;

  /// The vehicles a delivery can be priced for in this region; null from an older service (then all are offered).
  final List<String>? vehicles;

  /// The kinds with a Rider online now; null when the service did not say.
  final Set<String>? online;
}

class LiveCustomerOrder {
  LiveCustomerOrder.fromJson(Json v)
    : id = text(v['id']),
      status = text(v['status']),
      pickup = LivePickup.maybe(v['pickup']),
      canCancel = v['canCancel'] != false,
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
      // A disputed order's conversations are closed (support answers it), whatever an older service says.
      chatAvailable = v['chatAvailable'] == true && v['status'] != 'DISPUTED',
      riderAssigned = v['riderAssigned'] == true,
      returnsOpen = v['returnsOpen'] == true,
      deliveryPhotos = OrderPhoto.list(v['deliveryPhotos']),
      receivedConfirmedAt = v['receivedConfirmedAt'] is String
          ? DateTime.tryParse(v['receivedConfirmedAt'] as String)
          : null,
      substitutions = v['substitutions'] == null
          ? const []
          : objects(v['substitutions']).map(Substitution.fromJson).toList();
  final String id, status, destination, preference;
  final DateTime createdAt;
  final int feePiasters, toPayPiasters, version;

  /// Set for «استلام من المحل»: the customer collects it at the shop and pays the shop; null for a delivery.
  final LivePickup? pickup;
  bool get isPickup => pickup != null;

  /// The service's answer to "may the customer cancel alone now" (a pickup order: only before the shop accepts).
  final bool canCancel;
  final List<LiveShop> shops;
  final List<Substitution> substitutions;

  /// The Rider's photos of the goods at the door, if any.
  final List<OrderPhoto> deliveryPhotos;

  /// Order chat is on and the order is still open; the Rider conversation needs an assigned Rider.
  final bool chatAvailable, riderAssigned;

  /// The owner opened returns after delivery and this order was delivered (LIVE_RETURN_WINDOW_HOURS).
  final bool returnsOpen;

  /// When the customer confirmed they received the whole order (QA 1.0.0 B8). Null from an older service, which
  /// does not say; the screen then remembers a confirmation made in this visit only.
  final DateTime? receivedConfirmedAt;
  List<Substitution> get waiting =>
      substitutions.where((s) => s.needsCustomer).toList();

  /// The shops the customer pays for: one that refused its part is not paid, so its goods are not in the bill. A wholly
  /// cancelled order keeps them all; its own line says that nothing is paid.
  List<LiveShop> get billed => [
    for (final s in shops)
      if (const ['CANCELLED', 'CANCELLATION_REQUESTED'].contains(status) ||
          !const ['CANCELLED', 'RETURNED'].contains(s.status))
        s,
  ];

  /// The shops whose goods are coming, by name; all of them when none is left («كشري أبو علي + فرن الأمل»).
  String get shopsLine =>
      shopNames((billed.isEmpty ? shops : billed).map((s) => s.shopName));

  /// What was ordered from them, in one line («5× كشري كبير»).
  String get itemsLine => itemsText([
    for (final shop in billed)
      for (final line in shop.lines)
        if (!line.gone) (qty: line.remaining, label: line.label),
  ]);

  /// The goods and the delivery together: what is paid at the door, and for a cancelled order what it was for.
  int get totalPiasters => billed.fold(
    isPickup ? 0 : feePiasters,
    (sum, s) => sum + s.goodsPiasters,
  );

  /// Where [shop]'s part stands, as the customer reads it: what the Rider picked up is with the Rider, and an order
  /// collected at the shop is in the customer's hands.
  String shopState(LiveShop shop) => shop.status == 'PICKED_UP' && !isPickup
      ? tr('مع المندوب')
      : liveShopStatusLabels[shop.status] ?? shop.status;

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
    : monthly = v['period'] == 'MONTH',
      periodStart = DateTime.parse(text(v['periodStart'])),
      periodEnd = DateTime.parse(text(v['periodEnd'])),
      rows = objects(v['rows']).map(LiveEntry.fromJson).toList(),
      summary = v['summary'] is Map
          ? LiveStatementSummary.fromJson(jsonObject(v['summary']))
          : null,
      commissionOverdue =
          v['commissionDue'] is Map &&
          (v['commissionDue'] as Map)['overdue'] == true,
      commissionDueDays = v['commissionDue'] is Map
          ? (v['commissionDue'] as Map)['dueDays'] as int?
          : null,
      commissionDueBy = _dueBy(v['commissionDue']),
      position = {
        for (final e in jsonObject(v['position']).entries)
          e.key: e.value is int ? e.value as int : _badLive(),
      };
  final bool monthly;

  /// Commission older than the owner's due days is unpaid: no new offers until finance records a payment (D4).
  final bool commissionOverdue;
  final int? commissionDueDays;

  /// When the oldest unpaid commission falls due: its delivery plus the owner's due days. Null when nothing is
  /// unpaid or nothing is ever overdue.
  final DateTime? commissionDueBy;
  static DateTime? _dueBy(Object? due) {
    if (due is! Map) return null;
    final days = due['dueDays'], oldest = due['oldestUnpaidAt'];
    if (days is! int || oldest is! String) return null;
    final at = DateTime.tryParse(oldest);
    return at?.add(Duration(days: days));
  }

  final DateTime periodStart, periodEnd;
  final List<LiveEntry> rows;

  /// Missing from an older service; the statement screen then shows the position only.
  final LiveStatementSummary? summary;
  final Map<String, int> position;
  int get netCash => position['net_cash_piasters'] ?? 0;
  int get commissionOutstanding =>
      position['commission_outstanding_piasters'] ?? 0;

  /// Fault charges owed to the platform (D4), apart from commission.
  int get chargesOutstanding => position['charges_outstanding_piasters'] ?? 0;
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

/// The vehicle kinds of a region with a Rider online now; null from an older service.
Set<String>? vehiclesOnline(Json region) => region['onlineVehicles'] is List
    ? {
        for (final v in region['onlineVehicles'] as List)
          if (v is String) v,
      }
    : null;

Map<String, String> get liveVehicles => {
  'MOTORCYCLE': tr('موتوسيكل'),
  'TUKTUK': tr('توك توك'),
  'CAR': tr('عربية'),
  'BICYCLE': tr('عجلة'),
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

  /// Whether real orders and «استلام من المحل» are open in a region. Any failure means closed, and
  /// [LiveRegionStatus.known] says whether the service itself answered (404: it has no such region).
  Future<LiveRegionStatus> liveRegionStatus(String regionId) async {
    try {
      return LiveRegionStatus.fromJson(
        jsonObject(
          await _request(
            'GET',
            'live/regions/${Uri.encodeComponent(regionId)}/status',
          ),
        ),
      );
    } on ApiException catch (e) {
      return LiveRegionStatus(known: e.status == 404);
    }
  }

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
  /// [pickup]: «استلام من المحل», with no [quoteId] (no delivery price) and no slot.
  Future<String> liveCheckout({
    required int cartVersion,
    String? quoteId,
    required String key,
    String? substitutionPreference,
    String? scheduledFor,
    bool pickup = false,
    String? promotionCode,
  }) async => text(
    jsonObject(
      await _request(
        'POST',
        'live/orders',
        key: key,
        body: {
          'cartVersion': cartVersion,
          'quoteId': ?quoteId,
          if (pickup) 'fulfilment': 'PICKUP',
          'substitutionPreference': ?substitutionPreference,
          'scheduledFor': ?scheduledFor,
          'promotionCode': ?promotionCode,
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

  /// The Rider's own statement for the week of [weekOf] (default this week), or for the calendar month [monthOf]
  /// (`YYYY-MM`, FIN-02). Not both.
  Future<LiveStatement> liveStatement({String? weekOf, String? monthOf}) async {
    if (weekOf != null && monthOf != null) {
      throw ArgumentError('Ask for a week or a month, not both');
    }
    return LiveStatement.fromJson(
      jsonObject(
        await _request(
          'GET',
          'live/rider/statement',
          query: {'weekOf': ?weekOf, 'monthOf': ?monthOf},
        ),
      ),
    );
  }

  Future<List<LiveCustomerOrder>> liveCustomerOrders() async =>
      objects(await _request('GET', 'live/customer/orders'))
          .map(LiveCustomerOrder.fromJson)
          .toList();

  /// One real order of the customer, however old; null when it is not one of theirs. An older service answers with its
  /// newest orders, and this one is looked for among them.
  Future<LiveCustomerOrder?> liveCustomerOrder(String id) async =>
      objects(
            await _request(
              'GET',
              'live/customer/orders',
              query: {'orderId': id},
            ),
          )
          .where((order) => order['id'] == id)
          .map(LiveCustomerOrder.fromJson)
          .firstOrNull;

  /// Cancels before any pickup. Once the Rider carries goods it opens one support request instead
  /// (`needsSupport`), and nothing is cancelled, refunded or paid (FIN-01).
  Future<Json> liveCancel(
    String orderId, {
    required String reason,
    required String key,
  }) async => jsonObject(
    await _request(
      'POST',
      'live/orders/${Uri.encodeComponent(orderId)}/cancel',
      key: key,
      body: {'reason': reason},
    ),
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

  /// What may be returned after delivery, per shop part, and the returns already asked.
  Future<Json> liveReturnOptions(String orderId) async => jsonObject(
    await _request(
      'GET',
      'live/orders/${Uri.encodeComponent(orderId)}/returns',
    ),
  );

  /// The person who received money confirms or disputes it: the customer a refund from the shop or the platform, the
  /// Rider a refused purchase paid back by the platform (owner decisions D4, D19). Never confirmed automatically.
  Future<Json> liveAnswerReceived(
    String entryId, {
    required bool confirmed,
    String? note,
    required String key,
  }) async => jsonObject(
    await _request(
      'POST',
      'live/ledger/${Uri.encodeComponent(entryId)}/receiver-answer',
      key: key,
      body: {'answer': confirmed ? 'CONFIRMED' : 'DISPUTED', 'note': ?note},
    ),
  );

  /// Asks to return some lines of one shop part. Staff decide; the shop refunds the goods once it has them back (D4).
  Future<Json> liveRequestReturn(
    String orderId, {
    required String vendorOrderId,
    required Map<String, int> quantities,
    required String reason,
    String? note,
    required String key,
  }) async => jsonObject(
    await _request(
      'POST',
      'live/orders/${Uri.encodeComponent(orderId)}/returns',
      key: key,
      body: {
        'vendorOrderId': vendorOrderId,
        'items': [
          for (final e in quantities.entries)
            if (e.value > 0) {'orderItemId': e.key, 'qty': e.value},
        ],
        'reason': reason,
        'note': ?note,
      },
    ),
  );
}
