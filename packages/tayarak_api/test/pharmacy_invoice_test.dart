import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/pharmacy_invoice_screen.dart';
import 'package:tayarak_api/substitutions_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';

// A pharmacy's invoice in the shared package (docs/production/PHARMACY_INVOICES.md); the cart is the customer app's.

Json invoice([Json change = const {}]) => {
  'id': 'inv1',
  'number': 'RX-482913',
  'branchId': 'ph1',
  'pharmacyName': 'صيدلية تجريبية',
  'state': 'WAITING',
  'totalPiasters': 9000,
  'lines': [
    {'name': 'دوا أ', 'qty': 2, 'totalPiasters': 9000},
  ],
  ...change,
};

void main() {
  test('amounts that do not add up and unknown states are refused', () {
    expect(PharmacyInvoice.fromJson(invoice()).lines, hasLength(1));
    for (final change in <Json>[
      {'totalPiasters': 9001},
      {'state': 'PAID'},
    ]) {
      expect(
        () => PharmacyInvoice.fromJson(invoice(change)),
        throwsA(isA<ApiException>()),
      );
    }
    // The names were deleted: only the amount is left.
    expect(
      PharmacyInvoice.fromJson(
        invoice({'detailsDeleted': true, 'lines': <Object>[]}),
      ).totalPiasters,
      9000,
    );
  });

  test(
    'the cart adds its invoices to the goods, and an old service has none',
    () {
      final cart = {
        'version': 1,
        'productsTotalPiasters': 9000,
        'items': <Object>[],
        'invoices': [
          {
            'id': 'inv1',
            'number': 'RX-482913',
            'branchId': 'ph1',
            'medicineCount': 1,
            'totalPiasters': 9000,
            'available': false,
          },
        ],
      };
      final read = Cart.fromJson(cart);
      expect(
        [read.isEmpty, read.needsReview, read.shops().length],
        [false, true, 1],
      );
      expect(
        () => Cart.fromJson({...cart, 'productsTotalPiasters': 1}),
        throwsA(isA<ApiException>()),
      );
      expect(
        Cart.fromJson({'version': 0, 'items': <Object>[]}).isEmpty,
        isTrue,
      );
    },
  );

  testWidgets(
    'without the customer app around it nothing can be done with it',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: InvoiceCard(invoice: PharmacyInvoice.fromJson(invoice())),
          ),
        ),
      );
      expect(find.text('فاتورة الصيدلية'), findsOneWidget);
      expect(find.text('ضيفها للسلة'), findsNothing);
    },
  );

  testWidgets(
    'on an order an invoice is one line: its customer opens the medicines, nobody takes a part out, a Rider sees neither',
    (tester) async {
      final lines = [
        OrderLine.fromJson({
          'id': 'i1',
          'productNameSnapshot': 'طلب صيدلية RX-482913',
          'qty': 1,
          'unitPricePiasters': 9000,
          'pharmacyInvoice': {'id': 'inv1', 'number': 'RX-482913'},
        }),
      ];
      final opened = <String>[];
      Widget page(OrderLinesList list) =>
          MaterialApp(home: Scaffold(body: list));
      await tester.pumpWidget(
        page(
          OrderLinesList(lines: lines, onRemove: (_) {}, onInvoice: opened.add),
        ),
      );
      expect(find.byIcon(Icons.remove_circle_outline), findsNothing);
      await tester.tap(find.text('شوف الأدوية'));
      expect(opened, ['inv1']);
      await tester.pumpWidget(page(OrderLinesList(lines: lines)));
      expect(find.text('طلب صيدلية RX-482913'), findsOneWidget);
      expect(find.text('شوف الأدوية'), findsNothing);
    },
  );
}
