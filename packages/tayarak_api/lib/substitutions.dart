part of 'tayarak_api.dart';

// Missing items and substitutions (F10.9). The customer chooses at checkout what happens when a shop is missing an
// item; the shop proposes a change per line; anything that raises a total, or that the customer asked to hear about,
// waits for the customer here.

/// The checkout choice. Absent means CONTACT_ME: nothing changes without asking.
Map<String, String> get substitutionPreferenceLabels => {
  'CONTACT_ME': tr('اسألني الأول'),
  'ACCEPT_ALTERNATIVES': tr('موافق على بديل مش أغلى'),
  'REMOVE_MISSING': tr('شيل الناقص من الطلب'),
};
Map<String, String> get substitutionPreferenceHints => {
  'CONTACT_ME': tr('أي تغيير في طلبك هيستنى موافقتك.'),
  'ACCEPT_ALTERNATIVES': tr(
    'المحل يقدر يحط بديل بنفس السعر أو أرخص على طول. لو أغلى هيسألك.',
  ),
  'REMOVE_MISSING': tr('الناقص يتشال وتدفع أقل. أي بديل هيستنى موافقتك.'),
};
Map<String, String> get substitutionStatusLabels => {
  'PENDING': tr('مستني ردك'),
  'APPLIED': tr('تم التعديل'),
  'REJECTED': tr('رفضت البديل'),
  'EXPIRED': tr('الوقت خلص'),
  'CANCELLED': tr('اتقفل مع الطلب'),
};

Never _badSubstitution() =>
    throw ApiException(502, tr('بيانات التغيير غير صالحة من الخدمة.'));
int _count(dynamic v, [int min = 0]) =>
    v is int && v >= min && v <= 2147483647 ? v : _badSubstitution();
int _signedPiasters(dynamic v) =>
    v is int && v.abs() <= 2147483647 ? v : _badSubstitution();

/// One line of a shop order: what is still on it, what was removed, and which line a replacement stands for.
class OrderLine {
  OrderLine.fromJson(Json v)
    : id = text(v['id']),
      name = text(v['productNameSnapshot']),
      options = v['optionsSnapshot'] is List
          ? [
              for (final o in v['optionsSnapshot'] as List)
                o is Map && o['name'] is String
                    ? o['name'] as String
                    : _badSubstitution(),
            ]
          : const [],
      qty = _count(v['qty'], 1),
      removedQty = _count(v['removedQty'] ?? 0),
      unitPiasters = _count(v['unitPricePiasters']),
      replacesItemId = v['replacesItemId'] as String?,
      invoiceId = v['pharmacyInvoice'] is Map
          ? text((v['pharmacyInvoice'] as Map)['id'])
          : null {
    if (removedQty > qty) _badSubstitution();
  }
  final String id, name;

  /// The chosen size and add-ons, by name (docs/production/VARIANTS.md). A replacement line has none.
  final List<String> options;
  final int qty, removedQty, unitPiasters;
  final String? replacesItemId;

  /// Set for a pharmacy's invoice: one line, whose medicines only its customer reads (pharmacy_invoice.dart).
  final String? invoiceId;

  /// The name with its choices: «بيتزا (كبير + جبنة)».
  String get label => options.isEmpty ? name : '$name (${options.join(' + ')})';
  int get remaining => qty - removedQty;
  int get totalPiasters => remaining * unitPiasters;
  bool get gone => remaining == 0;
}

/// A shop's proposal for one line, with the amounts it was shown with.
class Substitution {
  Substitution.fromJson(Json v)
    : id = text(v['id']),
      vendorOrderId = text(v['vendorOrderId']),
      kind = v['kind'] == 'REMOVE' || v['kind'] == 'REPLACE'
          ? v['kind'] as String
          : _badSubstitution(),
      status = substitutionStatusLabels.containsKey(v['status'])
          ? v['status'] as String
          : _badSubstitution(),
      version = _count(v['version']),
      oldName = text(v['oldNameSnapshot']),
      oldQty = _count(v['oldQty'], 1),
      keptQty = _count(v['keptQty']),
      oldLinePiasters = _count(v['oldLineTotalPiasters']),
      newName = v['newNameSnapshot'] as String?,
      replacementQty = v['replacementQty'] as int?,
      newUnitPiasters = v['newUnitPricePiasters'] as int?,
      newLinePiasters = _count(v['newLineTotalPiasters']),
      differencePiasters = _signedPiasters(v['differencePiasters']),
      needsCustomer = v['needsCustomer'] == true,
      canReject = v['canReject'] == true,
      expiresAt = v['expiresAt'] is String
          ? DateTime.parse(v['expiresAt'] as String)
          : null {
    if (differencePiasters != newLinePiasters - oldLinePiasters ||
        keptQty >= oldQty ||
        (kind == 'REPLACE' &&
            (newName == null ||
                replacementQty == null ||
                replacementQty! < 1 ||
                newUnitPiasters == null))) {
      _badSubstitution();
    }
  }
  final String id, vendorOrderId, kind, status, oldName;
  final int version, oldQty, keptQty, oldLinePiasters, newLinePiasters;
  final int differencePiasters;
  final String? newName;
  final int? replacementQty, newUnitPiasters;
  final bool needsCustomer, canReject;
  final DateTime? expiresAt;
  int get missingQty => oldQty - keptQty;
  bool get isIncrease => differencePiasters > 0;
}

extension SubstitutionCalls on TayarakApi {
  /// Approve or reject one proposal. Rejecting a replacement removes the missing units; a missing item cannot be refused.
  Future<void> decideSubstitution(
    Substitution s, {
    required bool approve,
    required String key,
  }) => _request(
    'POST',
    'substitutions/${Uri.encodeComponent(s.id)}/decision',
    key: key,
    body: {'approve': approve, 'expectedVersion': s.version},
  );

  /// The customer takes [qty] units (all that is left when null) of one line out of a placed real order, while the
  /// shop still prepares it (owner, 17 December 2026). [expectedVersion] is the shop part's version.
  Future<Json> removeOrderItem(
    String orderId,
    String itemId, {
    int? qty,
    required int expectedVersion,
    required String key,
  }) async => jsonObject(
    await _request(
      'POST',
      'live/orders/${Uri.encodeComponent(orderId)}/items/${Uri.encodeComponent(itemId)}/removal',
      key: key,
      body: {'expectedVersion': expectedVersion, 'qty': ?qty},
    ),
  );
}
