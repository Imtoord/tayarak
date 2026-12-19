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
      // The state is a chip; the value of the products has its own line.
      expect(find.text('مستني قرار خدمة العملاء'), findsOneWidget);
      expect(find.text(egp(1500)), findsOneWidget);
      expect(find.textContaining('مضمون'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'D4: the customer confirms the shop refund only when the shop recorded it, and the answer goes to the ledger row',
    (tester) async {
      tester.view.physicalSize = const Size(400, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final posts = <(String, Map<String, dynamic>)>[];
      var answered = false;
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
            posts.add((
              request.url.path,
              jsonDecode(request.body) as Map<String, dynamic>,
            ));
            answered = true;
            return json({'entryId': 'e1', 'answer': 'CONFIRMED'}, 201);
          }
          return json({
            'orderId': 'o1',
            'windowHours': 48,
            'shops': [],
            'feeRefund': {
              'entryId': 'f1',
              'amountPiasters': 1100,
              'answer': null,
            },
            'cases': [
              {
                'id': 'c1',
                'shop': 'محل v1 • فرع',
                'state': 'RECEIVED',
                'goodsPiasters': 3000,
                'refundState': answered ? 'CONFIRMED' : 'AWAITING_CUSTOMER',
                'refund': {
                  'entryId': 'e1',
                  'amountPiasters': 3000,
                  'answer': answered ? 'CONFIRMED' : null,
                },
              },
              {
                'id': 'c0',
                'shop': 'محل v2 • فرع',
                'state': 'APPROVED',
                'goodsPiasters': 1000,
                'refundState': 'AFTER_GOODS_BACK',
                'refund': null,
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
      expect(
        find.textContaining('فلوس البضاعة بترجعلك من المحل بعد ما يستلمها'),
        findsOneWidget,
      );
      expect(
        find.text('استلمت ${egp(3000)}'),
        findsOneWidget,
        reason: 'only the recorded refund can be answered',
      );
      expect(find.text('مستلمتش الفلوس'), findsNWidgets(2));
      expect(find.text('رسوم التوصيل رجعتلك من طيارك'), findsOneWidget);
      expect(
        find.text('استلمت ${egp(1100)}'),
        findsOneWidget,
        reason: 'the fee refund after a Rider fault',
      );
      await tester.tap(find.text('استلمت ${egp(3000)}'));
      await tester.pumpAndSettle();
      expect(posts.single.$1, endsWith('live/ledger/e1/receiver-answer'));
      expect(posts.single.$2['answer'], 'CONFIRMED');
      expect(find.textContaining('فلوسك رجعت'), findsOneWidget);
      expect(find.text('استلمت ${egp(3000)}'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'QA 1.0.0 re-test: the return screen reads again on resume and every 15 s',
    (tester) async {
      tester.view.physicalSize = const Size(400, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var state = 'REQUESTED';
      var reads = 0;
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
          reads++;
          return json({
            'orderId': 'o1',
            'windowHours': 48,
            'shops': [],
            'cases': [
              {
                'id': 'c1',
                'shop': 'محل v1 • فرع',
                'state': state,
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
          home: LiveReturnScreen(api: api, orderId: 'o1'),
        ),
      );
      await tester.pumpAndSettle();
      expect(reads, 1);
      // The state is a chip; the value of the products has its own line.
      expect(find.text('مستني قرار خدمة العملاء'), findsOneWidget);
      expect(find.text(egp(1500)), findsOneWidget);
      // Support approved it while the app was in the background.
      state = 'APPROVED';
      for (final step in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(step);
      }
      await tester.pumpAndSettle();
      expect(reads, 2);
      expect(
        find.text('اتوافق عليه • رجّع البضاعة للمحل'),
        findsOneWidget,
        reason: 'the new state shows without pulling down',
      );
      expect(find.text(egp(1500)), findsOneWidget);
      await tester.pump(const Duration(seconds: 15));
      await tester.pumpAndSettle();
      expect(reads, 3);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 30));
      expect(reads, 3, reason: 'no reads after the screen closed');
      api.close();
    },
  );
}
