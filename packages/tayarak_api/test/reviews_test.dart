import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> signedIn(
  String role,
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
        return json({'id': 'me', 'role': role, 'displayName': 'تجريبي'});
      }
      return handler(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: role);
  return api;
}

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

Json target(String kind, String id, String name, [Json? review]) => {
  'kind': kind,
  'subjectId': id,
  'name': name,
  'review': review,
  'canReview': review == null,
};

void main() {
  test('reads ratings strictly and says them in Arabic', () {
    expect(
      RatingSummary.fromJson({'average': 4.5, 'count': 12}).label,
      '4.5 • 12 تقييم',
    );
    expect(
      RatingSummary.fromJson({'average': null, 'count': 0}).label,
      'لسه مفيش تقييمات',
    );
    for (final bad in <Json>[
      {'average': 6, 'count': 1},
      {'average': 3, 'count': 0},
      {'average': null, 'count': 2},
      {'average': 3, 'count': -1},
    ]) {
      expect(() => RatingSummary.fromJson(bad), throwsA(isA<ApiException>()));
    }
    expect(
      () => ReviewTarget.fromJson(target('DRIVER', 'x', 'y')),
      throwsA(isA<ApiException>()),
    );
    final branch = Branch.fromJson({
      'id': 'b1',
      'label': 'فرع',
      'vendor': {'name': 'مخبز', 'category': 'GROCERY'},
      'rating': {'average': 5, 'count': 1},
    });
    expect(branch.rating!.count, 1);
  });

  testWidgets('stars are buttons with spoken labels and a 48 point target', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    var value = 0;
    await tester.pumpWidget(
      app(
        StatefulBuilder(
          builder: (context, set) => Scaffold(
            body: StarRating(
              value: value,
              label: 'تقييم المحل',
              onChanged: (v) => set(() => value = v),
            ),
          ),
        ),
      ),
    );
    expect(find.bySemanticsLabel('3 من 5 نجوم'), findsOneWidget);
    expect(tester.getSize(find.byType(InkResponse).first), const Size(48, 48));
    await tester.tap(find.bySemanticsLabel('4 من 5 نجوم'));
    await tester.pump();
    expect(value, 4);
    expect(
      tester.getSemantics(find.bySemanticsLabel('4 من 5 نجوم')),
      matchesSemantics(
        label: '4 من 5 نجوم',
        isButton: true,
        isSelected: true,
        hasSelectedState: true,
        hasTapAction: true,
      ),
    );
    handle.dispose();
  });

  testWidgets('rates a shop and the Rider once, even when the answer is lost', (
    tester,
  ) async {
    final puts = <http.Request>[];
    var lose = true;
    final api = await signedIn('CUSTOMER', (request) async {
      if (request.method == 'GET' && request.url.path.endsWith('o1/reviews')) {
        return json({
          'orderId': 'o1',
          'open': true,
          'items': [
            target('SHOP', 'b1', 'مخبز النور'),
            target('RIDER', 'r1', 'المندوب'),
          ],
        });
      }
      if (request.method == 'PUT') {
        puts.add(request);
        if (lose) {
          lose = false;
          return json({'message': 'x'}, 503);
        }
        return json({'id': 'rv1', 'version': 0, 'rating': 5});
      }
      return json({'message': 'unexpected'}, 404);
    });
    await tester.pumpWidget(app(ReviewOrderScreen(api: api, orderId: 'o1')));
    await tester.pumpAndSettle();
    expect(find.text('مخبز النور'), findsOneWidget);
    expect(find.text('المندوب'), findsOneWidget);
    expect(
      tester
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'ابعت التقييم').first,
          )
          .onPressed,
      isNull,
      reason: 'no stars, no send',
    );
    await tester.tap(find.bySemanticsLabel('5 من 5 نجوم').first);
    await tester.pump();
    await tester.enterText(find.byType(TextField).first, 'ممتاز');
    await tester.pump();
    await tester.tap(find.widgetWithText(FilledButton, 'ابعت التقييم').first);
    await tester.pumpAndSettle();
    expect(find.byType(Notice), findsWidgets);
    await tester.tap(find.widgetWithText(FilledButton, 'ابعت التقييم').first);
    await tester.pumpAndSettle();
    expect(puts.length, 2);
    expect(
      puts[0].headers['Idempotency-Key'],
      puts[1].headers['Idempotency-Key'],
    );
    expect(puts[0].url.path, endsWith('orders/o1/reviews/SHOP/b1'));
    final body = jsonDecode(puts[1].body) as Json;
    expect(body, {'rating': 5, 'comment': 'ممتاز'});
    expect(find.text('التقييم اتسجل. شكرًا ليك.'), findsOneWidget);
  });

  testWidgets(
    'shows a closed window and an already edited rating as read only',
    (tester) async {
      final api = await signedIn('CUSTOMER', (request) async {
        return json({
          'orderId': 'o1',
          'open': true,
          'items': [
            {
              ...target('SHOP', 'b1', 'مخبز', {
                'rating': 4,
                'comment': 'كويس',
                'edited': true,
                'version': 1,
              }),
              'canReview': false,
            },
          ],
        });
      });
      await tester.pumpWidget(app(ReviewOrderScreen(api: api, orderId: 'o1')));
      await tester.pumpAndSettle();
      expect(find.text('كويس'), findsOneWidget);
      expect(find.byType(FilledButton), findsNothing);
      expect(find.textContaining('مرة واحدة'), findsOneWidget);
    },
  );

  testWidgets(
    'a Rider sees their own rating, and a shop page shows the words without a writer',
    (tester) async {
      final rider = await signedIn(
        'RIDER',
        (r) async => json({'average': 4.5, 'count': 2}),
      );
      await tester.pumpWidget(app(Scaffold(body: RiderRatingTile(api: rider))));
      await tester.pumpAndSettle();
      expect(find.text('4.5 • 2 تقييم'), findsOneWidget);
      final shop = await signedIn(
        'CUSTOMER',
        (r) async => json({
          'average': 5,
          'count': 1,
          'recent': [
            {'rating': 5, 'comment': 'سريع جدًا', 'month': '2026-11'},
          ],
        }),
      );
      await tester.pumpWidget(
        app(ShopReviewsScreen(api: shop, branchId: 'b1', title: 'مخبز')),
      );
      await tester.pumpAndSettle();
      expect(find.text('سريع جدًا'), findsOneWidget);
      expect(find.text('2026-11'), findsOneWidget);
    },
  );

  testWidgets(
    'rates the Rider of an order-anything request at its own address',
    (tester) async {
      final puts = <http.Request>[];
      final api = await signedIn('CUSTOMER', (request) async {
        if (request.method == 'GET' &&
            request.url.path == '/api/anything/orders/any-1/reviews') {
          return json({
            'orderId': 'any-1',
            'open': true,
            'items': [target('RIDER', 'r1', 'المندوب')],
          });
        }
        if (request.method == 'PUT') {
          puts.add(request);
          return json({'id': 'rv1', 'version': 0, 'rating': 4});
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(
        app(ReviewOrderScreen(api: api, orderId: 'any-1', anything: true)),
      );
      await tester.pumpAndSettle();
      expect(find.text('قيّم المندوب'), findsOneWidget);
      expect(find.text('المندوب'), findsOneWidget);
      await tester.tap(find.bySemanticsLabel('4 من 5 نجوم'));
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'ابعت التقييم'));
      await tester.pumpAndSettle();
      expect(
        puts.single.url.path,
        '/api/anything/orders/any-1/reviews/RIDER/r1',
      );
      expect(jsonDecode(puts.single.body), {'rating': 4});
      expect(find.text('التقييم اتسجل. شكرًا ليك.'), findsOneWidget);
    },
  );
}
