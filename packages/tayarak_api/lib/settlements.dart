part of 'tayarak_api.dart';

Never _badSettlement() =>
    throw ApiException(502, tr('بيانات الحساب غير صالحة من الخدمة.'));

/// Statements only record money. A payload that claims a payout is refused.
void _settlementMarkers(Json v) {
  if (v['isSandbox'] != true ||
      v['realMoneyMoved'] != false ||
      v['payoutCreated'] != false ||
      v['providerRequestSent'] != false) {
    _badSettlement();
  }
}

int _signed(dynamic v) =>
    v is int && v.abs() <= 9007199254740991 ? v : _badSettlement();
int _total(dynamic v) => _signed(v) < 0 ? _badSettlement() : v as int;
String _settlementKnown(dynamic v, Map<String, String> labels) =>
    v is String && labels.containsKey(v) ? v : _badSettlement();

Map<String, String> get settlementStateLabels => {
  'DUE': tr('عليك عمولة'),
  'PARTIALLY_PAID': tr('سددت جزء'),
  'IN_REVIEW': tr('تحت المراجعة'),
  'DISPUTED': tr('اعتراضك بيتراجع'),
  'RIDER_CREDIT': tr('ليك رصيد'),
  'SETTLED': tr('متسوي'),
};
Map<String, String> get settlementReasonLabels => {
  'CASH': tr('كاش'),
  'INSTAPAY': tr('إنستا باي'),
  'VODAFONE_CASH': tr('فودافون كاش'),
  'CANCELLED_AFTER_DELIVERY': tr('طلب اتلغى بعد التسليم'),
  'DELIVERY_PROBLEM': tr('مشكلة في التوصيل'),
  'WRONG_FEE': tr('رسوم محسوبة غلط'),
  'COMPENSATION': tr('تعويض'),
  'OTHER': tr('سبب تاني'),
};
const settlementPaymentMethods = ['CASH', 'INSTAPAY', 'VODAFONE_CASH'];
Map<String, String> get settlementEventLabels => {
  'CLOSED': tr('الكشف اتقفل'),
  'RIDER_DECLARED_PAYMENT': tr('سجّلت إنك سددت'),
  'PAYMENT_CONFIRMED': tr('السداد اتأكد'),
  'PAYMENT_REJECTED': tr('السداد اترفض'),
  'ADJUSTMENT_PROPOSED': tr('اقتراح تعديل على العمولة'),
  'ADJUSTMENT_APPROVED': tr('التعديل اتوافق عليه'),
  'ADJUSTMENT_REJECTED': tr('التعديل اترفض'),
  'RIDER_DISPUTED': tr('اعترضت على الكشف'),
  'DISPUTE_ANSWERED': tr('الرد على اعتراضك'),
};
String ordersText(int n) => switch (n) {
  1 => tr('طلب واحد'),
  2 => tr('طلبين'),
  _ when _few(n) => tr('{n} طلبات', {'n': n}),
  _ => tr('{n} طلب', {'n': n}),
};
String shopsText(int n) => switch (n) {
  1 => tr('محل واحد'),
  2 => tr('محلين'),
  _ when _few(n) => tr('{n} محلات', {'n': n}),
  _ => tr('{n} محل', {'n': n}),
};

/// Arabic counts 3 to 10 (and 103 to 110 …) take the plural form.
bool _few(int n) => n % 100 >= 3 && n % 100 <= 10;
Map<String, String> get settlementCycleLabels => {
  'WEEKLY': tr('أسبوعي'),
  'MONTHLY': tr('شهري'),
};

/// The Rider's share of delivery fees. Goods money is never part of it.
class RiderEarnings {
  RiderEarnings.fromJson(Json v)
    : fee = _total(v['deliveryFeePiasters']),
      commission = _total(v['commissionPiasters']),
      earnings = _total(v['riderEarningsPiasters']),
      goods = _total(v['goodsPiasters']) {
    if (earnings != fee - commission) _badSettlement();
  }
  final int fee, commission, earnings, goods;
}

class SettlementLine {
  SettlementLine.fromJson(Json v)
    : id = _custodyId(v['deliveryId']),
      money = RiderEarnings.fromJson(v),
      vendors = integer(v['vendorCount']),
      commissionBps = integer(v['commissionBps']),
      cairo = serverMoment(v['deliveredAt'], text(v['deliveredAtCairo']));
  final String id, cairo;
  final RiderEarnings money;
  final int vendors, commissionBps;
}

class SettlementEvent {
  SettlementEvent.fromJson(Json v)
    : version = integer(v['version']),
      kind = _settlementKnown(v['kind'], settlementEventLabels),
      amount = v['amountPiasters'] == null
          ? null
          : _signed(v['amountPiasters']),
      reason = v['reason'] == null
          ? null
          : _settlementKnown(v['reason'], settlementReasonLabels),
      note = v['note'] is String ? v['note'] as String : null,
      cairo = serverMoment(v['occurredAt'], text(v['occurredAtCairo']));
  final int version;
  final String kind, cairo;
  final int? amount;
  final String? reason, note;
}

class Settlement {
  Settlement.fromJson(Json v)
    : id = _custodyId(v['id']),
      state = _settlementKnown(v['state'], settlementStateLabels),
      cycle = _settlementKnown(v['cycle'], settlementCycleLabels),
      version = integer(v['version']),
      deliveries = integer(v['deliveries']),
      fromCairo = text(v['periodStartCairo']),
      toCairo = text(v['periodEndCairo']),
      money = RiderEarnings.fromJson(v),
      adjustments = _signed(v['adjustmentsPiasters']),
      paid = _total(v['paidPiasters']),
      waiting = _total(v['waitingPiasters']),
      balance = _signed(v['balancePiasters']),
      events = List.unmodifiable(
        objects(v['events']).map(SettlementEvent.fromJson),
      ),
      actions = List.unmodifiable((v['actions'] as List).cast<String>()) {
    _settlementMarkers(v);
    if (balance != money.commission + adjustments - paid ||
        events.isEmpty ||
        events.first.kind != 'CLOSED' ||
        events.length != version ||
        events.indexed.any((e) => e.$2.version != e.$1 + 1)) {
      _badSettlement();
    }
  }
  final String id, state, cycle, fromCairo, toCairo;
  final int version, deliveries, adjustments, paid, waiting, balance;
  final RiderEarnings money;
  final List<SettlementEvent> events;
  final List<String> actions;

  /// What is left to declare after payments still waiting for an answer.
  int get payable => balance - waiting;
}

class SettlementAccrual {
  SettlementAccrual.fromJson(Json v)
    : cycle = _settlementKnown(v['cycle'], settlementCycleLabels),
      fromCairo = text(v['periodStartCairo']),
      toCairo = text(v['periodEndCairo']),
      ended = v['periodEnded'] == true,
      deliveries = integer(v['deliveries']),
      money = RiderEarnings.fromJson(v),
      lines = List.unmodifiable(
        objects(v['lines']).map(SettlementLine.fromJson),
      );
  final String cycle, fromCairo, toCairo;
  final bool ended;
  final int deliveries;
  final RiderEarnings money;
  final List<SettlementLine> lines;
}

class SettlementPage {
  SettlementPage.fromJson(Json v)
    : items = List.unmodifiable(objects(v['items']).map(Settlement.fromJson)),
      before = v['nextBefore'] == null ? null : _custodyId(v['nextBefore']) {
    _settlementMarkers(v);
  }
  final List<Settlement> items;
  final String? before;
}

class SettlementDetail {
  SettlementDetail.fromJson(Json v)
    : settlement = Settlement.fromJson(jsonObject(v['settlement'])),
      lines = List.unmodifiable(
        objects(v['lines']).map(SettlementLine.fromJson),
      ),
      after = v['nextAfter'] == null ? null : _custodyId(v['nextAfter']) {
    _settlementMarkers(v);
  }
  final Settlement settlement;
  final List<SettlementLine> lines;
  final String? after;
}

extension SettlementsApi on TayarakApi {
  Future<Json> _settlementRead(
    String path, [
    Map<String, String>? query,
  ]) async {
    if (identity?.role != 'RIDER') {
      throw ApiException(403, tr('الحساب ده مش مسموح له بالخطوة دي.'));
    }
    return jsonObject(
      await _request('GET', 'rider/settlements$path', query: query ?? const {}),
    );
  }

  Future<SettlementAccrual?> currentAccrual() async {
    final v = await _settlementRead('/current');
    _settlementMarkers(v);
    return v['accrual'] == null
        ? null
        : SettlementAccrual.fromJson(jsonObject(v['accrual']));
  }

  Future<SettlementPage> settlements({String? before}) async =>
      SettlementPage.fromJson(await _settlementRead('', {'before': ?before}));
  Future<SettlementDetail> settlement(String id, {String? after}) async =>
      SettlementDetail.fromJson(
        await _settlementRead('/${Uri.encodeComponent(id)}', {'after': ?after}),
      );

  StepCommand declarePayment(
    Settlement row,
    int piasters,
    String method, {
    String? note,
  }) {
    if (piasters < 1 ||
        piasters > row.payable ||
        !settlementPaymentMethods.contains(method)) {
      throw ApiException(400, tr('راجع المبلغ وطريقة السداد.'));
    }
    return StepCommand._('rider/settlements/${row.id}/events', {
      'expectedVersion': row.version,
      'action': 'RIDER_DECLARED_PAYMENT',
      'amountPiasters': piasters,
      'reason': method,
      'note': ?note,
      'confirm': true,
    });
  }

  StepCommand disputeSettlement(Settlement row, String note) =>
      StepCommand._('rider/settlements/${row.id}/events', {
        'expectedVersion': row.version,
        'action': 'RIDER_DISPUTED',
        'note': note,
        'confirm': true,
      });

  Future<Settlement> sendSettlement(StepCommand command) async {
    if (identity?.role != 'RIDER' ||
        !command.path.startsWith('rider/settlements/')) {
      _badSettlement();
    }
    return Settlement.fromJson(
      jsonObject(
        await _request(
          'POST',
          command.path,
          key: command.key,
          body: command.body,
        ),
      ),
    );
  }
}
