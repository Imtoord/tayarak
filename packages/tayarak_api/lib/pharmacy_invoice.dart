part of 'tayarak_api.dart';

// A pharmacy's numbered, priced answer to a prescription (docs/production/PHARMACY_INVOICES.md). Only its own customer
// opens it; it goes into the cart whole, next to anything from other shops, and is ordered once. Closed by default.

Never _badInvoice() =>
    throw ApiException(502, tr('بيانات الفاتورة غير صالحة من الخدمة.'));

/// Where an invoice is now, as the service says it.
enum InvoiceState { waiting, preparing, onTheWay, delivered, cancelled }

class InvoiceLine {
  InvoiceLine.fromJson(Json v)
    : name = text(v['name']),
      qty = integer(v['qty']),
      totalPiasters = integer(v['totalPiasters']),
      substitute = v['substitute'] == true,
      unavailable = v['unavailable'] == true;
  final String name;
  final int qty, totalPiasters;

  /// Another medicine in place of the one asked for; one the pharmacy does not have (and does not count).
  final bool substitute, unavailable;
}

class PharmacyInvoice {
  PharmacyInvoice.fromJson(Json v)
    : id = text(v['id']),
      number = text(v['number']),
      branchId = text(v['branchId']),
      regionId = v['regionId'] as String?,
      pharmacyName = text(v['pharmacyName']),
      state = switch (v['state']) {
        'WAITING' => InvoiceState.waiting,
        'PREPARING' => InvoiceState.preparing,
        'ON_THE_WAY' => InvoiceState.onTheWay,
        'DELIVERED' => InvoiceState.delivered,
        'CANCELLED' => InvoiceState.cancelled,
        _ => _badInvoice(),
      },
      totalPiasters = integer(v['totalPiasters']),
      note = v['note'] as String?,
      detailsDeleted = v['detailsDeleted'] == true,
      inCart = v['inCart'] == true,
      orderId = v['orderId'] as String?,
      replacedByNumber = v['replacedByNumber'] as String?,
      lines = objects(v['lines']).map(InvoiceLine.fromJson).toList() {
    // What is shown must add up, or it is not shown.
    if (!detailsDeleted &&
        lines.fold(0, (sum, l) => sum + l.totalPiasters) != totalPiasters) {
      _badInvoice();
    }
  }
  final String id, number, branchId, pharmacyName;
  final String? regionId, note, orderId, replacedByNumber;
  final InvoiceState state;
  final int totalPiasters;
  final bool detailsDeleted, inCart;
  final List<InvoiceLine> lines;
}

/// An invoice in the cart: its number and what it comes to. The medicines are read from the invoice itself.
class CartInvoice {
  CartInvoice.fromJson(Json v)
    : id = text(v['id']),
      number = text(v['number']),
      branchId = text(v['branchId']),
      branchLabel = v['branchLabel'] as String? ?? '',
      vendorName = v['vendorName'] as String? ?? '',
      medicineCount = integer(v['medicineCount']),
      totalPiasters = integer(v['totalPiasters']),
      available = v['available'] == true,
      branchOpenNow = v['branchOpenNow'] != false;
  final String id, number, branchId, branchLabel, vendorName;
  final int medicineCount, totalPiasters;

  /// False when it can no longer be ordered (its pharmacy or the service closed): it has to leave the cart.
  final bool available, branchOpenNow;
  String get shopTitle => vendorName.trim().isEmpty ? branchLabel : vendorName;
}

extension PharmacyInvoiceCalls on TayarakApi {
  Future<PharmacyInvoice> pharmacyInvoice(String id) async =>
      PharmacyInvoice.fromJson(
        jsonObject(
          await _request('GET', 'pharmacy-invoices/${Uri.encodeComponent(id)}'),
        ),
      );

  /// «معاك رقم فاتورة؟»: the customer's own invoice with this number; anybody else's is not there at all.
  Future<PharmacyInvoice> findInvoice(String number) async =>
      PharmacyInvoice.fromJson(
        jsonObject(
          await _request(
            'GET',
            'pharmacy-invoices/number/${Uri.encodeComponent(number.trim())}',
          ),
        ),
      );

  /// Puts an invoice in the cart, or takes it out. It has no quantity: the pharmacy wrote it whole.
  Future<Cart> setInvoice(
    String id,
    String key, {
    required bool inCart,
    required int version,
  }) async => Cart.fromJson(
    jsonObject(
      await _request(
        'PUT',
        'cart/invoices/${Uri.encodeComponent(id)}',
        key: key,
        body: {'inCart': inCart, 'expectedVersion': version},
      ),
    ),
  );
}
