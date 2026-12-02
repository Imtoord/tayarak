part of 'tayarak_api.dart';

Never _badReturn() =>
    throw const ApiException(502, 'بيانات المرتجع غير صالحة من الخدمة.');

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

const returnStateLabels = {
  'WITH_RIDER': 'البضاعة مع المندوب',
  'AWAITING_MERCHANT': 'مستنية رد الفرع',
  'AWAITING_GOODS': 'الفرع وافق • رجّع المنتج',
  'REFUSED': 'الفرع رفض',
  'DISPUTED': 'نزاع عند الإدارة',
  'CLOSED_RETURNED': 'رجعت للفرع',
  'CLOSED_ACCEPTED': 'الشكوى اتقبلت',
  'CLOSED_NOT_RETURNED': 'اتقفلت من غير رجوع البضاعة',
  'CLOSED_WITHDRAWN': 'الطلب اتسحب',
};
const returnReasonLabels = {
  'ORDER_CANCELLED': 'إلغاء الطلب بالكامل',
  'DAMAGED_ITEM': 'منتج تالف',
  'WRONG_ITEM': 'منتج غلط',
  'MISSING_ITEM': 'منتج ناقص',
  'CHANGED_MIND': 'غيّرت رأيي',
  'GOODS_LOST': 'البضاعة ضاعت',
  'GOODS_DAMAGED': 'البضاعة اتضررت',
  'BRANCH_CLOSED': 'الفرع مقفول',
  'BRANCH_REFUSED': 'الفرع رفض الاستلام',
  'GOODS_INCOMPLETE': 'البضاعة ناقصة',
  'NOT_RETURNABLE': 'منتج مينفعش يرجع',
  'CLAIM_NOT_SUPPORTED': 'مفيش اللي يثبت الشكوى',
};
const returnEventLabels = {
  'OPENED': 'اتفتح سجل المرتجع',
  'RIDER_HANDED_BACK': 'المندوب سجّل تسليم البضاعة للفرع',
  'RIDER_REPORTED_PROBLEM': 'المندوب بلّغ عن مشكلة',
  'MERCHANT_APPROVED': 'الفرع وافق على الشكوى',
  'MERCHANT_RECEIVED': 'الفرع أكد استلام البضاعة',
  'MERCHANT_REFUSED': 'الفرع رفض',
  'CUSTOMER_DISPUTED': 'العميل اعترض على الرفض',
  'CUSTOMER_WITHDREW': 'العميل سحب الطلب',
  'ADMIN_ESCALATED': 'الإدارة حولته لنزاع',
  'ADMIN_RETRY_RETURN': 'الإدارة طلبت محاولة إرجاع تانية',
  'ADMIN_RESOLVED_RETURNED': 'قرار الإدارة: البضاعة رجعت',
  'ADMIN_RESOLVED_ACCEPTED': 'قرار الإدارة: الشكوى مقبولة',
  'ADMIN_RESOLVED_NOT_RETURNED': 'قرار الإدارة: البضاعة مرجعتش',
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
      cairo = text(v['occurredAtCairo']);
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
class ReturnCommand {
  ReturnCommand._(this.path, Json body)
    : body = Map.unmodifiable(body),
      key = mutationKey();
  factory ReturnCommand.step(
    String audience,
    ReturnCase row,
    String action, {
    String? reason,
    String? note,
  }) => ReturnCommand._('$audience/return-cases/${row.id}/events', {
    'expectedVersion': row.version,
    'action': action,
    'reason': ?reason,
    'note': ?note,
    'confirm': true,
  });
  factory ReturnCommand.request(
    String orderId,
    ReturnOptions options,
    ReturnableBranch branch,
    String reason,
    Map<String, int> quantities, {
    String? note,
  }) => ReturnCommand._(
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
    _ => throw const ApiException(403, 'الحساب ده مش مسموح له بالخطوة دي.'),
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
  Future<ReturnCase> sendReturn(ReturnCommand command) async {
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

  ReturnCommand returnStep(
    ReturnCase row,
    String action, {
    String? reason,
    String? note,
  }) => ReturnCommand.step(
    _returnAudience,
    row,
    action,
    reason: reason,
    note: note,
  );
}
