import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_return_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

void main() {
  testWidgets(
    'asks back part of one shop, sends only the chosen units, and promises no refund',
    (tester) async {
      tester.view.physicalSize = const Size(400, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final sent = <Map<String, dynamic>>[];
      var asked = false;
      Json shop(String id, String? hold) => {
        'vendorOrderId': id,
        'shop': 'محل $id • فرع',
        'hold': hold,
        'items': [
          {
            'orderItemId': '$id-1',
            'name': 'لبن',
            'unitPricePiasters': 1500,
            'returnableQty': 2,
          },
        ],
      };
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((request) async {
          if (request.url.path.endsWith('login')) {
            return json({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (request.url.path.endsWith('auth/me')) {
            return json({'id': 'me', 'role': 'CUSTOMER', 'displayName': 'x'});
          }
          if (request.method == 'POST') {
            sent.add(jsonDecode(request.body) as Map<String, dynamic>);
            asked = true;
            return json({'id': 'c1', 'state': 'REQUESTED'}, 201);
          }
          return json({
            'orderId': 'o1',
            'windowHours': 48,
            'shops': [shop('v1', null), shop('v2', 'WINDOW_CLOSED')],
            'cases': [
              if (asked)
                {
                  'id': 'c1',
                  'shop': 'محل v1 • فرع',
                  'state': 'REQUESTED',
                  'goodsPiasters': 1500,
                },
            ],
          });
        }),
      );
      await api.login('+10000000000', 'synthetic', requiredRole: 'CUSTOMER');
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          builder: (context, child) =>
              Directionality(textDirection: TextDirection.rtl, child: child!),
          home: LiveReturnScreen(api: api, orderId: 'o1'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('مدة الإرجاع خلصت. كلّم خدمة العملاء.'), findsOneWidget);
      await tester.tap(find.textContaining('محل v1'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('أكتر'));
      await tester.tap(find.text('منتج غلط'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('ابعت طلب الإرجاع'));
      await tester.pumpAndSettle();
      expect(sent.single['vendorOrderId'], 'v1');
      expect(sent.single['items'], [
        {'orderItemId': 'v1-1', 'qty': 1},
      ]);
      expect(sent.single['reason'], 'WRONG_ITEM');
      expect(
        find.text('مستني قرار خدمة العملاء • ${egp(1500)}'),
        findsOneWidget,
      );
      expect(find.textContaining('مضمون'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
}
