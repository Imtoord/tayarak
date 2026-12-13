import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/pharmacy_code.dart';

import 'connected_test.dart' show app, logged, response;

/// The customer types the code the pharmacy issued; the lines join the same basket at the pharmacy's prices.
void main() {
  testWidgets('a code adds the pharmacy lines and says what happened', (
    tester,
  ) async {
    var added = 0, posted = <String, dynamic>{};
    final api = await logged((request) async {
      posted = jsonDecode(request.body) as Map<String, dynamic>;
      return response({
        'invoiceId': 'inv-1',
        'lines': [
          {'name': 'دواء', 'qty': 2, 'unitPricePiasters': 4500},
        ],
        'totalPiasters': 9000,
        'prescriptionAttached': true,
        'cartVersion': 5,
      }, 200);
    });
    await tester.pumpWidget(
      app(PharmacyCodeScreen(api: api, onAdded: () => added++)),
    );
    await tester.enterText(find.byKey(const Key('pharmacy-code')), 'ab12cd');
    await tester.ensureVisible(find.text('ضيف للسلة'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ضيف للسلة'));
    await tester.pumpAndSettle();
    expect(posted['code'], 'AB12CD', reason: 'the code is sent as it is typed');
    expect(added, 1, reason: 'the basket behind the screen is told to reload');
    expect(find.text('أصناف الصيدلية بقت في سلتك.'), findsOneWidget);
  });

  testWidgets('a refused code says why and adds nothing', (tester) async {
    var added = 0;
    final api = await logged(
      (request) async => response({
        'message': 'This pharmacy does not deliver to your basket region',
      }, 409),
    );
    await tester.pumpWidget(
      app(PharmacyCodeScreen(api: api, onAdded: () => added++)),
    );
    await tester.enterText(find.byKey(const Key('pharmacy-code')), 'zzz111');
    await tester.ensureVisible(find.text('ضيف للسلة'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ضيف للسلة'));
    await tester.pumpAndSettle();
    expect(added, 0, reason: 'a refused code adds nothing to the basket');
    expect(
      find.byType(Notice),
      findsOneWidget,
      reason: 'the customer is told why',
    );
  });
}
