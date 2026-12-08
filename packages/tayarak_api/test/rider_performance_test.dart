import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/rider_performance_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> rider(
  Future<http.Response> Function(http.Request) handler,
) async {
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
        return json({'id': 'me', 'role': 'RIDER', 'displayName': 'تجريبي'});
      }
      return handler(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: 'RIDER');
  return api;
}

void tall(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 3200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

Map<String, dynamic> figures({bool empty = false}) => {
  'period': {'from': '2026-01-04', 'to': '2026-01-10', 'days': 7},
  'informationalOnly': true,
  'completedDeliveries': empty ? 0 : 12,
  'offers': {
    'received': empty ? 0 : 20,
    'accepted': empty ? 0 : 12,
    'rejected': empty ? 0 : 3,
    'expired': empty ? 0 : 3,
    'revoked': empty ? 0 : 2,
    'open': 0,
    'acceptanceRateBps': empty ? null : 6667,
    'acceptanceRateReason': empty ? 'No offer' : null,
  },
  'failedDeliveryRate': {'value': null, 'reason': 'not recorded'},
  'onTime': {
    'eligible': empty ? 0 : 10,
    'onTime': empty ? null : 9,
    'rateBps': empty ? null : 9000,
    'reason': empty ? 'No deadline' : null,
  },
  'deliveryDuration': {
    'samples': empty ? 0 : 8,
    'averageSeconds': empty ? null : 1500,
    'reason': empty ? 'No pickup time' : null,
  },
  'rating': empty
      ? {'average': null, 'count': 0, 'scope': 'ALL_TIME'}
      : {'average': 4.5, 'count': 6, 'scope': 'ALL_TIME'},
};

void main() {
  testWidgets(
    'shows every figure with its explanation and asks for Cairo days',
    (tester) async {
      tall(tester);
      final asked = <Uri>[];
      final api = await rider((request) async {
        asked.add(request.url);
        return json(figures());
      });
      await tester.pumpWidget(
        app(
          RiderPerformanceScreen(
            api: api,
            clock: () => DateTime.utc(2026, 1, 10, 12),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(asked.single.path, endsWith('rider/performance'));
      expect(asked.single.queryParameters, {
        'from': '2026-01-04',
        'to': '2026-01-10',
      });
      expect(find.textContaining('للعلم بس'), findsOneWidget);
      expect(find.text('12'), findsOneWidget);
      expect(find.text('66.7%'), findsOneWidget);
      expect(find.text('90%'), findsOneWidget);
      expect(find.text('25 دقيقة'), findsOneWidget);
      expect(find.text('4.5'), findsOneWidget);
      expect(find.text('التسليمات الفاشلة'), findsOneWidget);
      expect(find.textContaining('مش بيسجّل التسليم الفاشل'), findsOneWidget);
    },
  );

  testWidgets('the 30 day preset asks for a 30 day range', (tester) async {
    tall(tester);
    final asked = <Map<String, String>>[];
    final api = await rider((request) async {
      asked.add(request.url.queryParameters);
      return json(figures());
    });
    await tester.pumpWidget(
      app(
        RiderPerformanceScreen(
          api: api,
          clock: () => DateTime.utc(2026, 1, 10, 23),
        ),
      ),
    );
    await tester.pumpAndSettle();
    // 23:00 UTC is already the next Cairo day.
    expect(asked.last, {'from': '2026-01-05', 'to': '2026-01-11'});
    await tester.tap(find.text('آخر 30 يوم'));
    await tester.pumpAndSettle();
    expect(asked.last, {'from': '2025-12-13', 'to': '2026-01-11'});
  });

  testWidgets('says why a figure is missing instead of showing a number', (
    tester,
  ) async {
    tall(tester);
    final api = await rider((_) async => json(figures(empty: true)));
    await tester.pumpWidget(app(RiderPerformanceScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('مفيش نشاط في الفترة دي'), findsOneWidget);
    expect(find.text('مش متاح'), findsNWidgets(5));
    expect(find.textContaining('مفيش عروض اتردّ عليها'), findsOneWidget);
    expect(find.textContaining('ليه ميعاد تسليم'), findsOneWidget);
    expect(find.textContaining('لسه مفيش تقييمات'), findsOneWidget);
  });

  testWidgets('shows loading, then an error with a retry that works', (
    tester,
  ) async {
    tall(tester);
    var calls = 0;
    final gate = Completer<void>();
    final api = await rider((_) async {
      calls++;
      if (calls == 1) {
        await gate.future;
        return json({'message': 'x'}, 500);
      }
      return json(figures());
    });
    await tester.pumpWidget(app(RiderPerformanceScreen(api: api)));
    await tester.pump();
    await tester.pump();
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    gate.complete();
    await tester.pumpAndSettle();
    expect(find.byType(Notice), findsNWidgets(2));
    expect(find.text('جرّب تاني'), findsOneWidget);
    await tester.tap(find.text('جرّب تاني'));
    await tester.pumpAndSettle();
    expect(find.text('جرّب تاني'), findsNothing);
    expect(find.text('12'), findsOneWidget);
  });

  testWidgets('refuses a reply that gives a rate with a reason, or neither', (
    tester,
  ) async {
    tall(tester);
    final bad = figures()
      ..['onTime'] = {
        'eligible': 1,
        'onTime': 1,
        'rateBps': 10000,
        'reason': 'both',
      };
    final api = await rider((_) async => json(bad));
    await tester.pumpWidget(app(RiderPerformanceScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('90%'), findsNothing);
    expect(find.textContaining('استجابة غير صالحة'), findsOneWidget);
  });
}
