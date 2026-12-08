part of 'tayarak_api.dart';

Never _badReturn() =>
    throw ApiException(502, tr('بيانات المرتجع غير صالحة من الخدمة.'));

/// Refuses any payload that claims money moved: this flow cannot move any.
void _returnMarkers(Json v) {
  if (v['isSandbox'] != true ||
      v['financialMovement'] != false ||
      v['refundRecorded'] != false ||
      v['refundPromised'] != false) {
    _badReturn();
  }
}

String _returnKnown(dynamic v, Map<String, String> labels) {
  if (v is! String || !labels.containsKey(v)) _badReturn();
  return v;
}

Map<String, String> get returnStateLabels => {
  'WITH_RIDER': tr('البضاعة مع المندوب'),
  'AWAITING_MERCHANT': tr('مستنية رد الفرع'),
  'AWAITING_GOODS': tr('الفرع وافق • رجّع المنتج'),
  'REFUSED': tr('الفرع رفض'),
  'DISPUTED': tr('نزاع عند الإدارة'),
  'CLOSED_RETURNED': tr('رجعت للفرع'),
  'CLOSED_ACCEPTED': tr('الشكوى اتقبلت'),
  'CLOSED_NOT_RETURNED': tr('اتقفلت من غير رجوع البضاعة'),
  'CLOSED_WITHDRAWN': tr('الطلب اتسحب'),
};
Map<String, String> get returnReasonLabels => {
  'ORDER_CANCELLED': tr('إلغاء الطلب بالكامل'),
  'DAMAGED_ITEM': tr('منتج تالف'),
  'WRONG_ITEM': tr('منتج غلط'),
  'MISSING_ITEM': tr('منتج ناقص'),
  'CHANGED_MIND': tr('غيّرت رأيي'),
  'GOODS_LOST': tr('البضاعة ضاعت'),
  'GOODS_DAMAGED': tr('البضاعة اتضررت'),
  'BRANCH_CLOSED': tr('الفرع مقفول'),
  'BRANCH_REFUSED': tr('الفرع رفض الاستلام'),
  'GOODS_INCOMPLETE': tr('البضاعة ناقصة'),
  'NOT_RETURNABLE': tr('منتج مينفعش يرجع'),
  'CLAIM_NOT_SUPPORTED': tr('مفيش اللي يثبت الشكوى'),
};
Map<String, String> get returnEventLabels => {
  'OPENED': tr('اتفتح سجل المرتجع'),
  'RIDER_HANDED_BACK': tr('المندوب سجّل تسليم البضاعة للفرع'),
  'RIDER_REPORTED_PROBLEM': tr('المندوب بلّغ عن مشكلة'),
  'MERCHANT_APPROVED': tr('الفرع وافق على الشكوى'),
  'MERCHANT_RECEIVED': tr('الفرع أكد استلام البضاعة'),
  'MERCHANT_REFUSED': tr('الفرع رفض'),
  'CUSTOMER_DISPUTED': tr('العميل اعترض على الرفض'),
  'CUSTOMER_WITHDREW': tr('العميل سحب الطلب'),
  'ADMIN_ESCALATED': tr('الإدارة حولته لنزاع'),
  'ADMIN_RETRY_RETURN': tr('الإدارة طلبت محاولة إرجاع تانية'),
  'ADMIN_RESOLVED_RETURNED': tr('قرار الإدارة: البضاعة رجعت'),
  'ADMIN_RESOLVED_ACCEPTED': tr('قرار الإدارة: الشكوى مقبولة'),
  'ADMIN_RESOLVED_NOT_RETURNED': tr('قرار الإدارة: البضاعة مرجعتش'),
};
const riderReturnProblems = [
  'GOODS_LOST',
  'GOODS_DAMAGED',
  'BRANCH_CLOSED',
  'BRANCH_REFUSED',
];

class ReturnEvent {
  ReturnEvent.fromJson(Json v)
    : version = integer(v['version']),
      kind = _returnKnown(v['kind'], returnEventLabels),
      state = _returnKnown(v['state'], returnStateLabels),
      reason = v['reason'] == null
          ? null
          : _returnKnown(v['reason'], returnReasonLabels),
      note = v['note'] is String ? v['note'] as String : null,
      byMe = v['byMe'] == true,
      cairo = serverMoment(v['occurredAt'], text(v['occurredAtCairo']));
  final int version;
  final String kind, state, cairo;
  final String? reason, note;
  final bool byMe;
}

class ReturnCase {
  ReturnCase.fromJson(Json v)
    : id = _custodyId(v['id']),
      orderId = _custodyId(v['orderId']),
      afterDelivery = v['origin'] == 'AFTER_DELIVERY',
      reason = _returnKnown(v['reason'], returnReasonLabels),
      state = _returnKnown(v['state'], returnStateLabels),
      version = integer(v['version']),
      branch = text(v['branchLabel']),
      vendor = text(v['vendorName']),
      address = v['branchAddress'] is String
          ? v['branchAddress'] as String
          : null,
      goodsPiasters = v['goodsPiasters'] == null
          ? null
          : integer(v['goodsPiasters']),
      items = List.unmodifiable(
        objects(v['items']).map((i) => (text(i['name']), integer(i['qty']))),
      ),
      events = List.unmodifiable(
        objects(v['events']).map(ReturnEvent.fromJson),
      ),
      actions = List.unmodifiable((v['actions'] as List).cast<String>()) {
    _returnMarkers(v);
    if (!['CANCELLATION', 'AFTER_DELIVERY'].contains(v['origin']) ||
        events.isEmpty ||
        events.length != version ||
        events.last.state != state ||
        events.indexed.any((e) => e.$2.version != e.$1 + 1)) {
      _badReturn();
    }
  }
  final String id, orderId, reason, state, branch, vendor;
  final String? address;
  final int version;
  final int? goodsPiasters;
  final bool afterDelivery;
  final List<(String, int)> items;
  final List<ReturnEvent> events;
  final List<String> actions;
  bool get closed => state.startsWith('CLOSED_');
}

class ReturnPage {
  ReturnPage.fromJson(Json v)
    : items = List.unmodifiable(objects(v['items']).map(ReturnCase.fromJson)),
      before = v['nextBefore'] == null ? null : _custodyId(v['nextBefore']) {
    _returnMarkers(v);
  }
  final List<ReturnCase> items;
  final String? before;
}

class ReturnableItem {
  ReturnableItem.fromJson(Json v)
    : id = _custodyId(v['orderItemId']),
      name = text(v['name']),
      qty = integer(v['qty']);
  final String id, name;
  final int qty;
}

class ReturnableBranch {
  ReturnableBranch.fromJson(Json v)
    : id = _custodyId(v['vendorOrderId']),
      label = text(v['label']),
      canRequest = v['canRequest'] == true,
      hasCase = v['returnCaseId'] != null,
      reasons = List.unmodifiable(
        (v['reasons'] as List).map((r) => _returnKnown(r, returnReasonLabels)),
      ),
      items = List.unmodifiable(
        objects(v['items']).map(ReturnableItem.fromJson),
      );
  final String id, label;
  final bool canRequest, hasCase;
  final List<String> reasons;
  final List<ReturnableItem> items;
}

class ReturnOptions {
  ReturnOptions.fromJson(Json v)
    : hold = v['hold'] as String?,
      policyVersion = v['policyVersion'] == null
          ? null
          : integer(v['policyVersion']),
      openUntilCairo = v['openUntilCairo'] as String?,
      branches = List.unmodifiable(
        objects(v['branches']).map(ReturnableBranch.fromJson),
      ) {
    _returnMarkers(v);
    if (hold == null && policyVersion == null) _badReturn();
  }
  final String? hold, openUntilCairo;
  final int? policyVersion;
  final List<ReturnableBranch> branches;
}

/// One frozen step. Retrying it sends the same body and key, so an unknown
/// outcome can never turn into two recorded steps.
class StepCommand {
  StepCommand._(this.path, Json body)
    : body = Map.unmodifiable(body),
      key = mutationKey();
  factory StepCommand.step(
    String audience,
    ReturnCase row,
    String action, {
    String? reason,
    String? note,
  }) => StepCommand._('$audience/return-cases/${row.id}/events', {
    'expectedVersion': row.version,
    'action': action,
    'reason': ?reason,
    'note': ?note,
    'confirm': true,
  });
  factory StepCommand.request(
    String orderId,
    ReturnOptions options,
    ReturnableBranch branch,
    String reason,
    Map<String, int> quantities, {
    String? note,
  }) => StepCommand._(
    'customer/orders/${Uri.encodeComponent(orderId)}/return-cases',
    {
      'vendorOrderId': branch.id,
      'policyVersion': options.policyVersion,
      'reason': reason,
      'note': ?note,
      'items': [
        for (final line in quantities.entries)
          if (line.value > 0) {'orderItemId': line.key, 'qty': line.value},
      ],
      'confirm': true,
    },
  );
  final String path, key;
  final Json body;
}

extension ReturnsApi on TayarakApi {
  String get _returnAudience => switch (identity?.role) {
    'RIDER' => 'rider',
    'CUSTOMER' => 'customer',
    _ => throw ApiException(403, tr('الحساب ده مش مسموح له بالخطوة دي.')),
  };
  Future<ReturnPage> returnCases({bool closed = false, String? before}) async =>
      ReturnPage.fromJson(
        jsonObject(
          await _request(
            'GET',
            '$_returnAudience/return-cases',
            query: {'view': closed ? 'CLOSED' : 'OPEN', 'before': ?before},
          ),
        ),
      );
  Future<ReturnOptions> returnOptions(String orderId) async =>
      ReturnOptions.fromJson(
        jsonObject(
          await _request(
            'GET',
            'customer/orders/${Uri.encodeComponent(orderId)}/return-options',
          ),
        ),
      );
  Future<ReturnCase> sendReturn(StepCommand command) async {
    if (!command.path.startsWith('$_returnAudience/')) _badReturn();
    return ReturnCase.fromJson(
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

  StepCommand returnStep(
    ReturnCase row,
    String action, {
    String? reason,
    String? note,
  }) => StepCommand.step(
    _returnAudience,
    row,
    action,
    reason: reason,
    note: note,
  );
}
