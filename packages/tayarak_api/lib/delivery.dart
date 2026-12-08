part of 'tayarak_api.dart';

Never _badDelivery() =>
    throw ApiException(502, tr('بيانات التسليم التجريبي غير صالحة.'));

class DeliveryCapabilities {
  DeliveryCapabilities.fromJson(Json v, String role) {
    if (v['protocolVersion'] != 1 ||
        v['isSandboxOnly'] != true ||
        v['role'] != role ||
        !['CUSTOMER', 'RIDER'].contains(role)) {
      _badDelivery();
    }
    for (final key in [
      'physicalDeliveryVerified',
      'realDeliveryEnabled',
      'financialMovement',
      'providerRequestSent',
    ]) {
      if (v[key] != false) _badDelivery();
    }
    historyEnabled = _custodyBool(v['historyEnabled']);
    completionHistoryEnabled = _custodyBool(v['completionHistoryEnabled']);
    riderDeclarationEnabled = _custodyBool(v['riderDeclarationEnabled']);
    customerCompletionEnabled = _custodyBool(v['customerCompletionEnabled']);
    if (completionHistoryEnabled && !historyEnabled ||
        riderDeclarationEnabled && (!historyEnabled || role != 'RIDER') ||
        customerCompletionEnabled &&
            (!completionHistoryEnabled || role != 'CUSTOMER')) {
      _badDelivery();
    }
  }
  late final bool historyEnabled,
      completionHistoryEnabled,
      riderDeclarationEnabled,
      customerCompletionEnabled;
}

class DeliveryTarget {
  DeliveryTarget.fromJson(Json v) {
    orderId = _custodyId(v['orderId'], 64);
    vendorCount = integer(v['vendorCount']);
    if (vendorCount < 1 ||
        !['DECLARED', 'ACKNOWLEDGED', 'COMPLETED'].contains(v['phase'])) {
      _badDelivery();
    }
    phase = v['phase'] as String;
    recordedAt = _custodyTime(v['recordedAt']);
    cairo = serverMoment(v['recordedAt'], _custodyLabel(v['recordedAtCairo']));
  }
  late final String orderId, phase, cairo;
  late final int vendorCount;
  late final DateTime recordedAt;
}

class DeliveryTargets {
  DeliveryTargets.fromJson(Json v) {
    if (v['protocolVersion'] != 1 ||
        v['isSandbox'] != true ||
        v['historyOnly'] != true) {
      _badDelivery();
    }
    for (final key in [
      'physicalDeliveryVerified',
      'realDeliveryEnabled',
      'financialMovement',
      'providerRequestSent',
    ]) {
      if (v[key] != false) _badDelivery();
    }
    final raw = objects(v['items']);
    if (raw.length > 20) _badDelivery();
    items = List<DeliveryTarget>.unmodifiable(raw.map(DeliveryTarget.fromJson));
    if (items.map((v) => v.orderId).toSet().length != items.length) {
      _badDelivery();
    }
    nextBefore = v['nextBefore'] == null
        ? null
        : _custodyId(v['nextBefore'], 64);
    if (nextBefore != null &&
        (items.length != 20 || nextBefore != items.last.orderId)) {
      _badDelivery();
    }
  }
  late final List<DeliveryTarget> items;
  late final String? nextBefore;
}

void _deliveryMarkers(Json v) {
  if (v['isSandbox'] != true) _badDelivery();
  for (final key in [
    'physicalDeliveryVerified',
    'realDeliveryEnabled',
    'financialMovement',
    'verifiedPayment',
    'refundGranted',
    'deliveryFeeRecognized',
    'commissionRecognized',
    'financiallyComplete',
    'providerRequestSent',
  ]) {
    if (v[key] != false) _badDelivery();
  }
}

List<String> _deliveryHolds(dynamic raw) {
  const allowed = {
    'WHOLE_ORDER_FROZEN',
    'MASTER_NOT_DELIVERY_OPEN',
    'ORIGINAL_RIDER_NOT_ELIGIBLE',
    'ROUTE_FROZEN',
    'ALL_MASTER_PICKUPS_REQUIRED',
    'NOT_NEXT_PLANNED_DROPOFF',
    'FINANCIAL_REVIEW_HOLD',
    'ALREADY_ACKNOWLEDGED',
    'ALREADY_DECLARED',
    'RIDER_DECLARATION_REQUIRED',
    'ALREADY_COMPLETED',
    'CURRENT_POLICY_REQUIRED',
  };
  if (raw is! List ||
      raw.length > allowed.length ||
      raw.any((v) => v is! String || !allowed.contains(v)) ||
      raw.toSet().length != raw.length) {
    _badDelivery();
  }
  return List<String>.unmodifiable(raw.cast<String>());
}

class DeliveryStatementEvent {
  DeliveryStatementEvent.fromJson(
    Json v,
    String order,
    int expectedVersion,
    String role,
  ) {
    _deliveryMarkers(v);
    if (v['statementOnly'] != true ||
        v['orderCompletionEnabled'] != false ||
        v['orderId'] != order ||
        v['version'] != expectedVersion ||
        v['kind'] !=
            (expectedVersion == 1
                ? 'RIDER_DELIVERY_DECLARED'
                : 'CUSTOMER_DELIVERY_ACKNOWLEDGED')) {
      _badDelivery();
    }
    id = _custodyId(v['id']);
    version = integer(v['version']);
    occurredAt = _custodyTime(v['occurredAt']);
    cairo = serverMoment(v['occurredAt'], _custodyLabel(v['occurredAtCairo']));
    authoredByMe = _custodyBool(v['authoredByMe']);
    if (authoredByMe !=
        (expectedVersion == 1 ? role == 'RIDER' : role == 'CUSTOMER')) {
      _badDelivery();
    }
  }
  late final String id, cairo;
  late final int version;
  late final DateTime occurredAt;
  late final bool authoredByMe;
}

class DeliveryStatementsView {
  DeliveryStatementsView.fromJson(Json v, this.orderId, String role) {
    _deliveryMarkers(v);
    if (v['protocolVersion'] != 1 ||
        v['statementOnly'] != true ||
        v['orderCompletionEnabled'] != false ||
        v['orderId'] != orderId) {
      _badDelivery();
    }
    version = integer(v['version']);
    if (version > 2 ||
        v['phase'] != ['EMPTY', 'DECLARED', 'ACKNOWLEDGED'][version]) {
      _badDelivery();
    }
    declaration = version > 0
        ? DeliveryStatementEvent.fromJson(
            jsonObject(v['riderDeclaration']),
            orderId,
            1,
            role,
          )
        : null;
    acknowledgement = version == 2
        ? DeliveryStatementEvent.fromJson(
            jsonObject(v['customerAcknowledgement']),
            orderId,
            2,
            role,
          )
        : null;
    if (version == 0 && v['riderDeclaration'] != null ||
        version < 2 && v['customerAcknowledgement'] != null ||
        acknowledgement != null &&
            (acknowledgement!.id == declaration!.id ||
                acknowledgement!.occurredAt.isBefore(
                  declaration!.occurredAt,
                ))) {
      _badDelivery();
    }
    final s = jsonObject(v['snapshot']);
    if (s['deliveryVersion'] != version) _badDelivery();
    snapshot = Map<String, int>.unmodifiable({
      for (final key in [
        'deliveryVersion',
        'orderVersion',
        'routeVersion',
        'riderOperationVersion',
      ])
        key: integer(s[key]),
    });
    holds = _deliveryHolds(v['holds']);
    canDeclareHint = _custodyBool(v['canDeclareHint']);
    canAcknowledgeHint = _custodyBool(v['canAcknowledgeHint']);
    if (canDeclareHint &&
            (role != 'RIDER' || version != 0 || holds.isNotEmpty) ||
        canAcknowledgeHint &&
            (role != 'CUSTOMER' || version != 1 || holds.isNotEmpty)) {
      _badDelivery();
    }
  }
  final String orderId;
  late final int version;
  late final DeliveryStatementEvent? declaration, acknowledgement;
  late final Map<String, int> snapshot;
  late final List<String> holds;
  late final bool canDeclareHint, canAcknowledgeHint;
}

class DeliveryCompletionReceipt {
  DeliveryCompletionReceipt.fromJson(Json v, this.orderId, String role) {
    _deliveryMarkers(v);
    if (v['protocolVersion'] != 1 ||
        v['version'] != 1 ||
        v['kind'] != 'SYNTHETIC_DELIVERY_COMPLETED' ||
        v['orderId'] != orderId ||
        v['syntheticOperationallyComplete'] != true ||
        v['historicalReceipt'] != true) {
      _badDelivery();
    }
    id = _custodyId(v['id']);
    acknowledgementId = _custodyId(v['acknowledgementId']);
    if (id == acknowledgementId) _badDelivery();
    occurredAt = _custodyTime(v['occurredAt']);
    cairo = serverMoment(v['occurredAt'], _custodyLabel(v['occurredAtCairo']));
    authoredByMe = _custodyBool(v['authoredByMe']);
    if (authoredByMe != (role == 'CUSTOMER')) _badDelivery();
  }
  final String orderId;
  late final String id, acknowledgementId, cairo;
  late final DateTime occurredAt;
  late final bool authoredByMe;
}

class DeliveryCompletionView {
  DeliveryCompletionView.fromJson(Json v, this.orderId, String role) {
    _deliveryMarkers(v);
    if (v['protocolVersion'] != 1 ||
        v['orderId'] != orderId ||
        !['PENDING', 'COMPLETED'].contains(v['phase'])) {
      _badDelivery();
    }
    completed = v['phase'] == 'COMPLETED';
    holds = _deliveryHolds(v['holds']);
    canCompleteHint = _custodyBool(v['canCompleteHint']);
    completion = completed
        ? DeliveryCompletionReceipt.fromJson(
            jsonObject(v['completion']),
            orderId,
            role,
          )
        : null;
    if (completed) {
      if (v['snapshot'] != null ||
          canCompleteHint ||
          !holds.contains('ALREADY_COMPLETED')) {
        _badDelivery();
      }
      snapshot = null;
    } else {
      if (v['completion'] != null) _badDelivery();
      final s = jsonObject(v['snapshot']);
      final values = {
        for (final key in [
          'expectedCompletionVersion',
          'expectedDeliveryVersion',
          'expectedOrderVersion',
          'expectedRouteVersion',
          'expectedRiderOperationVersion',
          'expectedPolicyVersion',
        ])
          key: integer(s[key]),
      };
      if (values['expectedCompletionVersion'] != 0 ||
          values['expectedDeliveryVersion']! > 2 ||
          canCompleteHint &&
              (role != 'CUSTOMER' ||
                  values['expectedDeliveryVersion']! < 1 ||
                  values['expectedPolicyVersion']! < 1 ||
                  holds.isNotEmpty)) {
        _badDelivery();
      }
      snapshot = Map<String, int>.unmodifiable(values);
    }
  }
  final String orderId;
  late final bool completed, canCompleteHint;
  late final List<String> holds;
  late final Map<String, int>? snapshot;
  late final DeliveryCompletionReceipt? completion;
}

class _DeliveryCommand {
  _DeliveryCommand({
    required this.actor,
    required this.role,
    required this.revision,
    required this.order,
    required this.completes,
    required Map<String, dynamic> input,
  }) : key = mutationKey(),
       body = Map<String, dynamic>.unmodifiable(input);
  final String actor, role, order, key;
  final int revision;
  final bool completes;
  final Json body;
}

extension DeliveryClient on TayarakApi {
  Future<DeliveryCapabilities> deliveryCapabilities() async {
    final role = _deliveryRole();
    return DeliveryCapabilities.fromJson(
      jsonObject(await _request('GET', 'delivery-capabilities')),
      role,
    );
  }

  Future<DeliveryTargets> deliveryHistoryTargets({String? before}) async {
    if (_deliveryRole() != 'RIDER') {
      throw ApiException(403, tr('السجل خاص بالمندوب الأصلي.'));
    }
    if (before != null) _custodyId(before, 64);
    return DeliveryTargets.fromJson(
      jsonObject(
        await _request(
          'GET',
          'rider/delivery-history-targets${before == null ? '' : '?before=${Uri.encodeQueryComponent(before)}'}',
        ),
      ),
    );
  }

  String _deliveryRole() {
    if (!authenticated || identity == null) {
      throw ApiException(401, tr('سجّل الدخول من جديد.'));
    }
    final role = identity!.role;
    if (!['RIDER', 'CUSTOMER'].contains(role)) {
      throw ApiException(403, tr('السجل خاص بصاحب الطلب والمندوب الأصلي.'));
    }
    return role;
  }

  String _deliveryPath(String order, bool completion) {
    final role = _deliveryRole();
    _custodyId(order, 64);
    return '${role == 'RIDER' ? 'rider' : 'customer'}/orders/${Uri.encodeComponent(order)}/sandbox-delivery${completion ? '-completion' : ''}';
  }

  Future<DeliveryStatementsView> deliveryStatements(String order) async {
    final role = _deliveryRole();
    return DeliveryStatementsView.fromJson(
      jsonObject(await _request('GET', _deliveryPath(order, false))),
      order,
      role,
    );
  }

  Future<DeliveryCompletionView> deliveryCompletion(String order) async {
    final role = _deliveryRole();
    return DeliveryCompletionView.fromJson(
      jsonObject(await _request('GET', _deliveryPath(order, true))),
      order,
      role,
    );
  }

  Future<Object> _submitDelivery(_DeliveryCommand c) async {
    if (_deliveryRole() != c.role ||
        identity!.id != c.actor ||
        sessionRevision != c.revision ||
        c.completes != (c.role == 'CUSTOMER')) {
      throw ApiException(401, tr('الجلسة اتغيّرت.'));
    }
    final path = c.completes
        ? _deliveryPath(c.order, true)
        : '${_deliveryPath(c.order, false)}-declaration';
    final value = jsonObject(
      await _request('POST', path, key: c.key, body: c.body),
    );
    return c.completes
        ? DeliveryCompletionReceipt.fromJson(value, c.order, c.role)
        : DeliveryStatementEvent.fromJson(value, c.order, 1, c.role);
  }
}

/// One memory-only original-actor/order/session command. A read never becomes
/// proof of delivery, payment, or authority to act as the other party.
class DeliveryBook {
  DeliveryBook(this.api, String order)
    : orderId = _custodyId(order, 64),
      role = api._deliveryRole(),
      _actor = api.identity!.id,
      _revision = api.sessionRevision;
  final TayarakApi api;
  final String orderId, role, _actor;
  final int _revision;
  bool _busy = false, _disposed = false;
  int _epoch = 0, _seenVersion = 0;
  String? _knownDeclaration, _knownAcknowledgement, _knownCompletion;
  DeliveryStatementsView? _statements;
  DeliveryCapabilities? _capabilities;
  DeliveryCompletionView? _completion;
  Object? _receipt;
  _DeliveryCommand? _pending;
  bool get _matches =>
      !_disposed &&
      api.authenticated &&
      api.identity?.id == _actor &&
      api.identity?.role == role &&
      api.sessionRevision == _revision;
  void _dropReads() {
    _capabilities = null;
    _statements = null;
    _completion = null;
    _receipt = null;
  }

  void clear() {
    _epoch++;
    _dropReads();
    _pending = null;
    _knownDeclaration = null;
    _knownAcknowledgement = null;
    _knownCompletion = null;
    _seenVersion = 0;
  }

  void dispose() {
    _disposed = true;
    clear();
  }

  bool _view() {
    if (!_matches) {
      clear();
      return false;
    }
    return true;
  }

  void _guard() {
    if (!_matches) {
      clear();
      throw ApiException(401, tr('الجلسة أو صفحة التسليم اتغيّرت.'));
    }
  }

  void _current(int epoch) {
    _guard();
    if (epoch != _epoch) throw ApiException(401, tr('صفحة التسليم اتغيّرت.'));
  }

  bool get busy => _busy;
  bool get active => _view();
  bool get hasPending => _view() && _pending != null;
  DeliveryStatementsView? get statements => _view() ? _statements : null;
  DeliveryCompletionView? get completion => _view() ? _completion : null;
  Object? get receipt => _view() ? _receipt : null;
  DeliveryCapabilities? get capabilities => _view() ? _capabilities : null;
  bool get readOnly =>
      _view() &&
      _capabilities != null &&
      !(role == 'RIDER'
          ? _capabilities!.riderDeclarationEnabled
          : _capabilities!.customerCompletionEnabled);
  bool get canConfirm =>
      _view() &&
      !_busy &&
      _pending == null &&
      _receipt == null &&
      (role == 'RIDER'
          ? _capabilities?.riderDeclarationEnabled == true &&
                _statements?.canDeclareHint == true &&
                _completion?.completed == false
          : _capabilities?.customerCompletionEnabled == true &&
                _completion?.canCompleteHint == true);
  void _accept(DeliveryStatementsView s, DeliveryCompletionView c) {
    if (s.version < _seenVersion ||
        _knownDeclaration != null && s.declaration?.id != _knownDeclaration ||
        _knownAcknowledgement != null &&
            s.acknowledgement?.id != _knownAcknowledgement ||
        _knownCompletion != null && c.completion?.id != _knownCompletion) {
      _badDelivery();
    }
    if (c.completed) {
      if (s.version != 2 ||
          s.acknowledgement!.id != c.completion!.acknowledgementId ||
          c.completion!.occurredAt.isBefore(s.acknowledgement!.occurredAt)) {
        _badDelivery();
      }
    } else {
      final a = s.snapshot, b = c.snapshot!;
      if (a['deliveryVersion'] != b['expectedDeliveryVersion'] ||
          a['orderVersion'] != b['expectedOrderVersion'] ||
          a['routeVersion'] != b['expectedRouteVersion'] ||
          a['riderOperationVersion'] != b['expectedRiderOperationVersion']) {
        throw ApiException(409, tr('حالة الطلب اتغيّرت. حدّث السجل.'));
      }
    }
    _seenVersion = s.version;
    _knownDeclaration = s.declaration?.id;
    _knownAcknowledgement = s.acknowledgement?.id;
    _knownCompletion = c.completion?.id;
    _statements = s;
    _completion = c;
  }

  Future<void> load() async {
    _guard();
    if (_busy) throw ApiException(409, tr('استنى العملية الحالية.'));
    if (_pending != null) {
      throw ApiException(409, tr('استعلم بنفس المحاولة قبل تحديث الطلب.'));
    }
    _busy = true;
    final epoch = ++_epoch;
    _dropReads();
    try {
      final caps = await api.deliveryCapabilities();
      _current(epoch);
      if (!caps.historyEnabled || !caps.completionHistoryEnabled) {
        throw ApiException(503, tr('تسجيل التسليم مش متاح دلوقتي.'));
      }
      final s = await api.deliveryStatements(orderId);
      _current(epoch);
      final c = await api.deliveryCompletion(orderId);
      _current(epoch);
      _accept(s, c);
      _capabilities = caps;
    } catch (_) {
      if (_matches && epoch == _epoch) _dropReads();
      rethrow;
    } finally {
      _busy = false;
    }
  }

  Future<Object> confirm(bool consent) async {
    _guard();
    if (consent != true) {
      throw ApiException(400, tr('الموافقة الصريحة مطلوبة.'));
    }
    if (!canConfirm) throw ApiException(409, tr('حدّث السجل قبل التأكيد.'));
    final input = role == 'RIDER'
        ? <String, dynamic>{
            'protocolVersion': 1,
            'expectedDeliveryVersion': 0,
            'expectedOrderVersion': _statements!.snapshot['orderVersion'],
            'expectedRouteVersion': _statements!.snapshot['routeVersion'],
            'expectedRiderOperationVersion':
                _statements!.snapshot['riderOperationVersion'],
            'confirm': true,
          }
        : <String, dynamic>{
            'protocolVersion': 1,
            ..._completion!.snapshot!,
            'confirm': true,
          };
    _pending = _DeliveryCommand(
      actor: _actor,
      role: role,
      revision: _revision,
      order: orderId,
      completes: role == 'CUSTOMER',
      input: input,
    );
    return _send();
  }

  Future<Object> retry() async {
    _guard();
    if (_pending == null || _busy) {
      throw ApiException(409, tr('مفيش محاولة معلّقة جاهزة.'));
    }
    return _send();
  }

  Future<Object> _send() async {
    _guard();
    if (_busy) throw ApiException(409, tr('استنى العملية الحالية.'));
    _busy = true;
    final epoch = ++_epoch;
    _dropReads();
    try {
      final value = await api._submitDelivery(_pending!);
      _current(epoch);
      if (value is DeliveryStatementEvent) {
        if (value.version != 1 ||
            _knownDeclaration != null && _knownDeclaration != value.id) {
          _badDelivery();
        }
        _knownDeclaration = value.id;
        _seenVersion = 1;
      } else if (value is DeliveryCompletionReceipt) {
        if (_knownCompletion != null && _knownCompletion != value.id ||
            _knownAcknowledgement != null &&
                _knownAcknowledgement != value.acknowledgementId) {
          _badDelivery();
        }
        _knownCompletion = value.id;
        _knownAcknowledgement = value.acknowledgementId;
        _seenVersion = 2;
      } else {
        _badDelivery();
      }
      _pending = null;
      _receipt = value;
      return value;
    } on ApiException catch (e) {
      if (_matches && epoch == _epoch) {
        _dropReads();
        if ([400, 401, 403, 404, 409, 422].contains(e.status)) _pending = null;
      } else {
        clear();
      }
      rethrow;
    } catch (_) {
      if (!_matches) clear();
      throw ApiException(
        503,
        tr('النتيجة غير مؤكدة. احتفظ بنفس المحاولة للاستعلام.'),
      );
    } finally {
      _busy = false;
    }
  }
}
