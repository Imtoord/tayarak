import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/customer_addresses.dart';

import 'connected_test.dart' show logged, response;

void main() {
  testWidgets(
    'an address outside the delivery area shows the Arabic message and is not saved',
    (tester) async {
      var posts = 0;
      final api = await logged((request) async {
        if (request.method == 'POST' &&
            request.url.path.endsWith('/customer/addresses')) {
          posts++;
          expect(jsonDecode(request.body), containsPair('label', 'البيت'));
          return response({
            'message': 'This address is outside the delivery area',
            'error': 'Conflict',
            'statusCode': 409,
          }, 409);
        }
        return response({'items': []});
      });
      String? saved;
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: Builder(
            builder: (context) => Scaffold(
              body: FilledButton(
                onPressed: () async => saved = await Navigator.push<String>(
                  context,
                  MaterialPageRoute(builder: (_) => AddressForm(api: api)),
                ),
                child: const Text('افتح'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('افتح'));
      await tester.pumpAndSettle();
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), 'البيت');
      await tester.enterText(fields.at(1), 'شارع تجريبي 1');
      final save = find.text('حفظ العنوان');
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pumpAndSettle();
      expect(posts, 1);
      expect(find.text('العنوان ده برّه منطقة التوصيل'), findsWidgets);
      expect(
        find.byType(AddressForm),
        findsOneWidget,
        reason: 'still on the form',
      );
      expect(saved, isNull, reason: 'nothing was saved or returned');
      expect(outsideDeliveryAreaMessage, 'العنوان ده برّه منطقة التوصيل');
    },
  );

  testWidgets('another 409 keeps the general message', (tester) async {
    final api = await logged((request) async {
      if (request.method == 'POST') {
        return response({'message': 'Address changed; refresh'}, 409);
      }
      return response({'items': []});
    });
    await expectLater(
      api.saveAddress(
        label: 'x',
        details: 'y',
        latitude: 27,
        longitude: 31,
        key: mutationKey(),
      ),
      throwsA(
        isA<ApiException>().having(
          (e) => e.message,
          'message',
          isNot(outsideDeliveryAreaMessage),
        ),
      ),
    );
  });

  testWidgets('a refusal the customer can act on says what to do', (
    tester,
  ) async {
    for (final (message, text) in [
      ('Finish your open orders first', openOrdersLimitMessage),
      ('Too many open requests', openOrdersLimitMessage),
      (
        'Product unavailable or insufficient stock',
        'في منتج في السلة خلص أو كميته مش كفاية. ارجع للسلة وعدّلها.',
      ),
      (
        'This shop is closed now; it opens again at 2026-12-24T08:00:00.000Z',
        'المحل مقفول دلوقتي',
      ),
    ]) {
      final api = await logged(
        (request) async => request.url.path.endsWith('/live/orders')
            ? response({'message': message, 'statusCode': 409}, 409)
            : response({'items': []}),
      );
      await expectLater(
        api.liveCheckout(cartVersion: 1, quoteId: 'q', key: mutationKey()),
        throwsA(
          isA<ApiException>()
              .having((e) => e.status, 'status', 409)
              .having((e) => e.message, 'message', text),
        ),
      );
    }
  });
}
