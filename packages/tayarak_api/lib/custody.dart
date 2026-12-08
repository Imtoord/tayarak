part of 'tayarak_api.dart';

Never _badCustody() =>
    throw ApiException(502, tr('بيانات الاستلام غير صالحة من الخدمة.'));
String _custodyId(dynamic v, [int max = 128]) {
  if (v is! String ||
      v.isEmpty ||
      v.length > max ||
      !RegExp(r'^[A-Za-z0-9_-]+$').hasMatch(v)) {
    _badCustody();
  }
  return v;
}

bool _custodyBool(dynamic v) {
  if (v is! bool) _badCustody();
  return v;
}

String _custodyLabel(dynamic v) {
  if (v is! String || v.trim().isEmpty || v.length > 200) _badCustody();
  return v;
}

DateTime _custodyTime(dynamic v) {
  final d = v is String ? DateTime.tryParse(v) : null;
  if (d == null || !d.isUtc || d.toIso8601String() != v) _badCustody();
  return d;
}

void _custodyMarkers(Json v) {
  if (v['isSandbox'] != true ||
      v['realCustodyEnabled'] != false ||
      v['financialMovement'] != false ||
      v['providerRequestSent'] != false) {
    _badCustody();
  }
}

class CustodyCapabilities {
  CustodyCapabilities.fromJson(Json v, String expectedRole) {
    if (v['protocolVersion'] != 1 ||
        v['isSandboxOnly'] != true ||
        v['role'] != expectedRole ||
        !['RIDER', 'MERCHANT'].contains(expectedRole) ||
        v['realCustodyEnabled'] != false ||
        v['financialMovement'] != false ||
        v['providerRequestSent'] != false) {
      _badCustody();
    }
    historyEnabled = _custodyBool(v['historyEnabled']);
    merchantDeclarationEnabled = _custodyBool(v['merchantDeclarationEnabled']);
    riderAcknowledgementEnabled = _custodyBool(
      v['riderAcknowledgementEnabled'],
    );
    if (!historyEnabled &&
            (merchantDeclarationEnabled || riderAcknowledgementEnabled) ||
        expectedRole == 'RIDER' && merchantDeclarationEnabled ||
        expectedRole == 'MERCHANT' && riderAcknowledgementEnabled) {
      _badCustody();
    }
  }
  late final bool historyEnabled,
      merchantDeclarationEnabled,
      riderAcknowledgementEnabled;
}

class CustodyHistoryEvent {
  CustodyHistoryEvent.fromJson(Json v, int expectedVersion) {
    id = _custodyId(v['id']);
    version = integer(v['version']);
    kind = text(v['kind']);
    occurredAt = _custodyTime(v['occurredAt']);
    occurredAtCairo = serverMoment(
      v['occurredAt'],
      _custodyLabel(v['occurredAtCairo']),
    );
    authoredByMe = _custodyBool(v['authoredByMe']);
    if (version != expectedVersion ||
        kind != (version == 1 ? 'MERCHANT_DECLARED' : 'RIDER_ACKNOWLEDGED')) {
      _badCustody();
    }
  }
  late final String id, kind, occurredAtCairo;
  late final int version;
  late final DateTime occurredAt;
  late final bool authoredByMe;
}

class CustodyHistory {
  CustodyHistory.fromJson(Json v, String expectedVendor, String role) {
    _custodyMarkers(v);
    if (v['protocolVersion'] != 1 ||
        v['historyOnly'] != true ||
        v['acknowledgementEnabled'] != false ||
        v['refundGranted'] != false ||
        v['financiallyComplete'] != false ||
        v['vendorOrderId'] != expectedVendor) {
      _badCustody();
    }
    vendorOrderId = _custodyId(v['vendorOrderId'], 64);
    orderId = _custodyId(v['orderId'], 64);
    snapshotAt = _custodyTime(v['snapshotAt']);
    snapshotAtCairo = serverMoment(
      v['snapshotAt'],
      _custodyLabel(v['snapshotAtCairo']),
    );
    final c = jsonObject(v['custody']), ops = jsonObject(v['operations']);
    version = integer(c['version']);
    phase = text(c['phase']);
    reportedCustodian = text(c['reportedCustodian']);
    syntheticPickupRecorded = _custodyBool(c['syntheticPickupRecorded']);
    if (version > 2 || !['EMPTY', 'DECLARED', 'ACKNOWLEDGED'].contains(phase)) {
      _badCustody();
    }
    final rows = objects(c['events']);
    if (rows.length != version) _badCustody();
    events = List.unmodifiable([
      for (var i = 0; i < rows.length; i++)
        CustodyHistoryEvent.fromJson(rows[i], i + 1),
    ]);
    if (events.map((event) => event.id).toSet().length != events.length) {
      _badCustody();
    }
    declarationId = c['declarationId'] == null
        ? null
        : _custodyId(c['declarationId']);
    acknowledgementId = c['acknowledgementId'] == null
        ? null
        : _custodyId(c['acknowledgementId']);
    if (version == 0 &&
            (phase != 'EMPTY' ||
                declarationId != null ||
                acknowledgementId != null) ||
        version == 1 &&
            (phase != 'DECLARED' ||
                declarationId != events.first.id ||
                acknowledgementId != null) ||
        version == 2 &&
            (phase != 'ACKNOWLEDGED' ||
                declarationId != events.first.id ||
                acknowledgementId != events.last.id) ||
        reportedCustodian != (version == 2 ? 'RIDER' : 'UNKNOWN') ||
        syntheticPickupRecorded != (version == 2)) {
      _badCustody();
    }
    if (events.length == 2 &&
            events.last.occurredAt.isBefore(events.first.occurredAt) ||
        role == 'RIDER' &&
            events.isNotEmpty &&
            (events.first.authoredByMe ||
                version == 2 && !events.last.authoredByMe)) {
      _badCustody();
    }
    vendorStatus = text(ops['vendorStatus']);
    masterStatus = text(ops['masterStatus']);
    wholeCancellationRequested = _custodyBool(
      ops['wholeCancellationRequested'],
    );
    routeFrozen = _custodyBool(ops['routeFrozen']);
    if (![
          'PENDING',
          'ACCEPTED',
          'PREPARING',
          'READY',
          'PICKED_UP',
          'DELIVERED',
          'RETURN_REQUESTED',
          'RETURNED',
          'CANCELLED',
          'DISPUTED',
        ].contains(vendorStatus) ||
        ![
          'DRAFT',
          'PENDING_CONFIRMATION',
          'CONFIRMED',
          'PICKING_UP',
          'OUT_FOR_DELIVERY',
          'DELIVERED',
          'CANCELLATION_REQUESTED',
          'CANCELLED',
          'DISPUTED',
        ].contains(masterStatus)) {
      _badCustody();
    }
  }
  late final String vendorOrderId,
      orderId,
      phase,
      reportedCustodian,
      vendorStatus,
      masterStatus,
      snapshotAtCairo;
  late final String? declarationId, acknowledgementId;
  late final int version;
  late final DateTime snapshotAt;
  late final List<CustodyHistoryEvent> events;
  late final bool syntheticPickupRecorded,
      wholeCancellationRequested,
      routeFrozen;
}

class RiderPickupSnapshot {
  RiderPickupSnapshot.fromJson(Json v, String vendor) {
    _custodyMarkers(v);
    if (v['protocolVersion'] != 1 ||
        v['vendorOrderId'] != vendor ||
        v['freshServerRouteProjectionRequired'] != true ||
        v['refundGranted'] != false ||
        v['financiallyComplete'] != false) {
      _badCustody();
    }
    canAcknowledgeHint = _custodyBool(v['canAcknowledgeHint']);
    final s = jsonObject(v['snapshot']);
    if (s['expectedCustodyVersion'] != 1) _badCustody();
    vendorVersion = integer(s['expectedVendorVersion']);
    routeVersion = integer(s['expectedRouteVersion']);
    policyVersion = integer(s['expectedPolicyVersion']);
    riderOperationVersion = integer(s['expectedRiderOperationVersion']);
    if (policyVersion < 1) _badCustody();
  }
  late final int vendorVersion,
      routeVersion,
      policyVersion,
      riderOperationVersion;
  late final bool canAcknowledgeHint;
  Json command() => Map.unmodifiable({
    'protocolVersion': 1,
    'expectedCustodyVersion': 1,
    'expectedVendorVersion': vendorVersion,
    'expectedRouteVersion': routeVersion,
    'expectedPolicyVersion': policyVersion,
    'expectedRiderOperationVersion': riderOperationVersion,
    'confirm': true,
  });
}

/// Labels for currently accepted sandbox suborders, never payment authority.
class CustodyTarget {
  CustodyTarget.fromJson(Json v)
    : vendor = _custodyId(v['vendorOrderId'], 64),
      merchant = _custodyLabel(v['merchantName']),
      branch = _custodyLabel(v['branchLabel']) {
    if (v['isSandbox'] != true) {
      _badCustody();
    }
  }
  final String vendor, merchant, branch;
  String? get branchDescription =>
      merchant.trim() == branch.trim() ? null : branch.trim();
  String get label => [merchant.trim(), ?branchDescription].join(' • ');
}

class CustodyTargets {
  CustodyTargets.fromJson(Json v) {
    if (v['isSandbox'] != true || v['paymentInstructions'] != false) {
      _badCustody();
    }
    final values = objects(v['items']);
    if (values.length > 20) {
      _badCustody();
    }
    items = List.unmodifiable(values.map(CustodyTarget.fromJson));
    if (items.map((item) => item.vendor).toSet().length != items.length) {
      _badCustody();
    }
    nextBefore = v['nextBefore'] == null
        ? null
        : _custodyId(v['nextBefore'], 64);
    if (nextBefore != null && items.length != 20) {
      _badCustody();
    }
  }
  late final List<CustodyTarget> items;
  late final String? nextBefore;
}

class CustodyWriteReceipt {
  CustodyWriteReceipt._fromJson(Json v, _CustodyCommand c) {
    _custodyMarkers(v);
    if (v['vendorOrderId'] != c.vendor) {
      _badCustody();
    }
    id = _custodyId(v['id']);
    kind = text(v['kind']);
    version = integer(v['version']);
    occurredAt = _custodyTime(v['occurredAt']);
    occurredAtCairo = serverMoment(
      v['occurredAt'],
      _custodyLabel(v['occurredAtCairo']),
    );
    if (v['protocolVersion'] != 1 ||
        kind != 'RIDER_ACKNOWLEDGED' ||
        version != 2 ||
        id == c.declarationId ||
        v['syntheticPickupRecorded'] != true ||
        v['reportedCustodian'] != 'RIDER' ||
        v['historicalReceipt'] != true ||
        v['refundGranted'] != false ||
        v['financiallyComplete'] != false ||
        _custodyId(v['declarationId']) != c.declarationId ||
        integer(v['vendorVersionAfter']) !=
            c.body['expectedVendorVersion'] + 1 ||
        integer(v['routeVersionAfter']) != c.body['expectedRouteVersion'] + 1) {
      _badCustody();
    }
  }
  late final String id, kind, occurredAtCairo;
  late final int version;
  late final DateTime occurredAt;
}

class _CustodyCommand {
  _CustodyCommand(
    this.vendor,
    this.actor,
    this.revision,
    this.body,
    this.declarationId,
  ) : key = mutationKey();
  final String vendor, actor, key, declarationId;
  final int revision;
  final Json body;
}

extension CustodyApi on TayarakApi {
  Future<CustodyTargets> recordedCustodyTargets({String? before}) async {
    _custodyRole();
    if (before != null) {
      _custodyId(before, 64);
    }
    final value = jsonObject(
      await _request(
        'GET',
        'rider/custody-history-targets${before == null ? '' : '?before=${Uri.encodeQueryComponent(before)}'}',
      ),
    );
    _custodyMarkers(value);
    if (value['protocolVersion'] != 1 ||
        value['historyOnly'] != true ||
        value['acknowledgementEnabled'] != false) {
      _badCustody();
    }
    return CustodyTargets.fromJson(value);
  }

  Future<CustodyTargets> custodyTargets({String? before}) async {
    _custodyRole();
    if (before != null) {
      _custodyId(before, 64);
    }
    return CustodyTargets.fromJson(await riderFunding(before: before));
  }

  String _custodyRole() {
    if (!authenticated) {
      _clear();
      throw ApiException(401, tr('سجّل دخولك من جديد.'));
    }
    if (identity!.role != 'RIDER') {
      throw ApiException(403, tr('استخدم حساب المندوب صاحب الطلب المقبول.'));
    }
    return 'RIDER';
  }

  Future<CustodyCapabilities> custodyCapabilities() async {
    final role = _custodyRole();
    return CustodyCapabilities.fromJson(
      jsonObject(await _request('GET', 'custody-capabilities')),
      role,
    );
  }

  Future<CustodyHistory> custodyHistory(String vendor) async {
    final role = _custodyRole();
    _custodyId(vendor, 64);
    return CustodyHistory.fromJson(
      jsonObject(
        await _request(
          'GET',
          'rider/vendor-orders/${Uri.encodeComponent(vendor)}/sandbox-custody',
        ),
      ),
      vendor,
      role,
    );
  }

  Future<RiderPickupSnapshot> riderPickupSnapshot(String vendor) async {
    _custodyRole();
    _custodyId(vendor, 64);
    return RiderPickupSnapshot.fromJson(
      jsonObject(
        await _request(
          'GET',
          'rider/vendor-orders/${Uri.encodeComponent(vendor)}/sandbox-pickup-acknowledgement',
        ),
      ),
      vendor,
    );
  }

  Future<CustodyWriteReceipt> _submitCustody(_CustodyCommand c) async {
    _custodyRole();
    if (identity!.id != c.actor || sessionRevision != c.revision) {
      throw ApiException(401, tr('الجلسة اتغيّرت.'));
    }
    return CustodyWriteReceipt._fromJson(
      jsonObject(
        await _request(
          'POST',
          'rider/vendor-orders/${Uri.encodeComponent(c.vendor)}/sandbox-pickup-acknowledgement',
          key: c.key,
          body: c.body,
        ),
      ),
      c,
    );
  }
}

/// One vendor/original-Rider/session-bound, memory-only action. Historical
/// reads never authorize a write; retries retain one frozen explicit command.
class RiderCustodyBook {
  RiderCustodyBook(this.api, String vendor, {this.historyOnly = false})
    : vendor = _custodyId(vendor, 64),
      role = api._custodyRole(),
      _actor = api.identity!.id,
      _revision = api.sessionRevision;
  final TayarakApi api;
  final bool historyOnly;
  final String vendor, role, _actor;
  final int _revision;
  bool _busy = false, _disposed = false;
  int _epoch = 0, _seenVersion = 0;
  String? _knownAck, _knownDeclaration;
  CustodyCapabilities? _capabilities;
  CustodyHistory? _history;
  RiderPickupSnapshot? _rider;
  CustodyWriteReceipt? _receipt;
  _CustodyCommand? _pending;
  String? _hold;
  bool get _matches =>
      !_disposed &&
      api.authenticated &&
      api.identity?.id == _actor &&
      api.identity?.role == role &&
      api.sessionRevision == _revision;
  void _dropReads() {
    _capabilities = null;
    _history = null;
    _rider = null;
    _receipt = null;
    _hold = null;
  }

  void clear() {
    _epoch++;
    _dropReads();
    _pending = null;
    _seenVersion = 0;
    _knownAck = null;
    _knownDeclaration = null;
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
      throw ApiException(401, tr('الجلسة أو صفحة الاستلام اتغيّرت.'));
    }
  }

  void _current(int epoch) {
    _guard();
    if (epoch != _epoch) {
      throw ApiException(401, tr('صفحة الاستلام اتغيّرت.'));
    }
  }

  void _acceptHistory(CustodyHistory value) {
    if (_knownDeclaration != null && value.declarationId != _knownDeclaration) {
      _badCustody();
    }
    if (value.version < _seenVersion ||
        value.version == 2 &&
            _knownAck != null &&
            value.acknowledgementId != _knownAck) {
      _badCustody();
    }
    _knownDeclaration = value.declarationId;
    _seenVersion = value.version;
    if (value.version == 2) {
      _knownAck = value.acknowledgementId;
    }
    _history = value;
  }

  bool get busy => _busy;
  bool get active => _view();
  bool get hasPending => _view() && _pending != null;
  CustodyCapabilities? get capabilities => _view() ? _capabilities : null;
  CustodyHistory? get history => _view() ? _history : null;
  CustodyWriteReceipt? get receipt => _view() ? _receipt : null;
  String? get hold => _view() ? _hold : null;
  bool get _openHistory =>
      _history != null &&
      !_history!.wholeCancellationRequested &&
      !_history!.routeFrozen &&
      _history!.vendorStatus == 'READY' &&
      ['CONFIRMED', 'PICKING_UP'].contains(_history!.masterStatus);
  bool get canConfirm =>
      _view() &&
      !historyOnly &&
      !_busy &&
      _pending == null &&
      _capabilities?.riderAcknowledgementEnabled == true &&
      _history?.phase == 'DECLARED' &&
      _openHistory &&
      _rider?.canAcknowledgeHint == true;
  Future<T> _work<T>(Future<T> Function(int) action) async {
    _guard();
    if (_busy) {
      throw ApiException(409, tr('استنى نتيجة الخطوة الحالية.'));
    }
    _busy = true;
    final epoch = _epoch;
    try {
      return await action(epoch);
    } catch (e) {
      _dropReads();
      if (!_matches ||
          e is ApiException && [401, 403, 404].contains(e.status)) {
        clear();
      } else if (e is ApiException && [400, 409].contains(e.status)) {
        _pending = null;
      }
      rethrow;
    } finally {
      _busy = false;
    }
  }

  Future<void> load() async {
    _guard();
    if (_pending != null) {
      throw ApiException(
        409,
        tr('النتيجة لسه مش مؤكدة. راجع السجل أو أعد نفس الطلب.'),
      );
    }
    await _work((epoch) async {
      _dropReads();
      final caps = await api.custodyCapabilities();
      _current(epoch);
      _capabilities = caps;
      if (!caps.historyEnabled) {
        return;
      }
      final value = await api.custodyHistory(vendor);
      _current(epoch);
      _acceptHistory(value);
      if (historyOnly) {
        _hold = tr('عرض تاريخي فقط • أي إجراء جديد له مراجعة منفصلة.');
        return;
      }
      if (value.phase == 'DECLARED' &&
          caps.riderAcknowledgementEnabled &&
          !_openHistory) {
        _hold = tr(
          'التأكيد متوقف لحين مراجعة الإلغاء أو المسار أو تجهيز الفرع.',
        );
      }
      if (value.phase == 'DECLARED' &&
          caps.riderAcknowledgementEnabled &&
          _openHistory) {
        try {
          _rider = await api.riderPickupSnapshot(vendor);
          _current(epoch);
        } on ApiException catch (e) {
          if (e.status != 409) {
            rethrow;
          }
          final fresh = await api.custodyHistory(vendor);
          _current(epoch);
          _acceptHistory(fresh);
          _rider = null;
          _hold = tr('التأكيد متوقف. راجع السجل وحالة التجهيز مع الفرع.');
        }
      }
    });
  }

  Future<void> refreshHistory() async {
    await _work((epoch) async {
      final value = await api.custodyHistory(vendor);
      _current(epoch);
      _acceptHistory(value);
      _rider = null;
      if (value.phase == 'ACKNOWLEDGED') {
        _pending = null;
      }
    });
  }

  Future<CustodyWriteReceipt> confirm(bool consent) async {
    _guard();
    if (consent != true || !canConfirm) {
      throw ApiException(
        409,
        tr('حدّث البيانات وراجع خطوة الفرع ووافق عليها أولًا.'),
      );
    }
    _pending = _CustodyCommand(
      vendor,
      _actor,
      _revision,
      _rider!.command(),
      _history!.declarationId!,
    );
    return _work(_send);
  }

  Future<CustodyWriteReceipt> retry() async {
    _guard();
    if (historyOnly || _pending == null) {
      throw ApiException(409, tr('مفيش طلب معلّق. حدّث السجل.'));
    }
    return _work(_send);
  }

  Future<CustodyWriteReceipt> _send(int epoch) async {
    final value = await api._submitCustody(_pending!);
    _current(epoch);
    _pending = null;
    _receipt = value;
    _history = null;
    _rider = null;
    _seenVersion = 2;
    _knownAck = value.id;
    try {
      final fresh = await api.custodyHistory(vendor);
      _current(epoch);
      _acceptHistory(fresh);
    } on ApiException catch (e) {
      if ([401, 403, 404].contains(e.status)) {
        rethrow;
      }
      _hold = tr('التأكيد اتسجّل. حدّث السجل لما الخدمة ترجع.');
    }
    return value;
  }
}
