import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/rider_parcel_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'english_check.dart';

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
        return json({'id': 'me', 'role': 'RIDER', 'displayName': 'مندوب'});
      }
      return handler(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: 'RIDER');
  return api;
}

Json parcel([Json change = const {}]) => {
  'id': 'cparcel000000000000001',
  'kind': 'PARCEL',
  'stage': 'RIDER_ASSIGNED',
  'version': 2,
  'currency': 'EGP',
  'pickup': {
    'text': 'البيت • شارع النيل',
    'lat': 27.002,
    'lng': 31.002,
    'note': 'الدور التالت',
  },
  'dropoff': {'text': 'الشغل • شارع المحطة', 'lat': 27.009, 'lng': 31.009},
  'sender': {'name': 'أحمد', 'phone': '+201000000111'},
  'recipient': {'name': 'منى', 'phone': '+201000000999'},
  'description': 'ورق',
  'size': 'SMALL',
  'feePayer': 'SENDER',
  'deliveryFeePiasters': 2500,
  'feeCollected': false,
  'collectAtPickupPiasters': 2500,
  'collectAtDropoffPiasters': 0,
  'collectAtReturnPiasters': 0,
  'earningsPiasters': 2000,
  'codeLocked': false,
  'returnReason': null,
  'chatAvailable': false,
  ...change,
};

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

void tall(WidgetTester tester) {
  tester.view
    ..physicalSize = const Size(420, 2600)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  test('a parcel offer reads as a parcel', () {
    final offer = RiderOffer.fromJson({
      'id': 'o1',
      'job': {'orderId': 'p1'},
      'kind': 'PARCEL',
      'parcelSize': 'MEDIUM',
      'shops': [],
      'shopCount': 0,
      'routeMeters': 2400,
      'earningsPiasters': 2000,
      'cashNeededPiasters': 0,
      'expiresAt': '2026-12-10T10:05:00.000Z',
    });
    expect(
      [offer.kind, offer.parcelSize, offer.shopCount],
      ['PARCEL', 'MEDIUM', 0],
    );
    expect(
      RiderOffer.fromJson({
        'id': 'o2',
        'job': {'orderId': 'x'},
        'expiresAt': '2026-12-10T10:05:00.000Z',
      }).kind,
      'STORE',
    );
  });

  testWidgets(
    'pickup when the sender pays: the fee is confirmed and sent exactly',
    (tester) async {
      tall(tester);
      var stage = 'RIDER_ASSIGNED';
      Json? body;
      String? called;
      final api = await rider((r) async {
        if (r.url.path.endsWith('/pickup')) {
          body = jsonDecode(r.body) as Json;
          stage = 'PICKED_UP';
          return json({'orderId': 'x', 'stage': stage});
        }
        return json([
          parcel({
            'stage': stage,
            if (stage == 'PICKED_UP') 'collectAtPickupPiasters': 0,
            if (stage == 'PICKED_UP') 'feeCollected': true,
          }),
        ]);
      });
      await tester.pumpWidget(
        app(
          RiderParcelsScreen(api: api, call: (phone) async => called = phone),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('الخطوة الجاية: استلم الطرد'), findsOneWidget);
      expect(find.text('ملاحظة الراسل: الدور التالت'), findsOneWidget);
      expect(find.text('حصّل ${egp(2500)} كاش من الراسل'), findsOneWidget);
      await tester.tap(find.byTooltip('اتصل بـ أحمد'));
      expect(called, '+201000000111');
      await tester.tap(find.text('استلمت الطرد'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('أيوه'));
      await tester.pumpAndSettle();
      expect(body, {'feePiasters': 2500});
      expect(find.text('الخطوة الجاية: سلّم الطرد'), findsOneWidget);
      expect(
        find.text('ماتحصّلش حاجة هنا: الراسل دفع التوصيل'),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'delivery when the recipient pays: a wrong code is explained, the right one with the fee goes through',
    (tester) async {
      tall(tester);
      final bodies = <Json>[];
      var done = false;
      final api = await rider((r) async {
        if (r.url.path.endsWith('/delivery')) {
          final b = jsonDecode(r.body) as Json;
          bodies.add(b);
          if (b['code'] != '0427') {
            return json({'message': 'Wrong code', 'attemptsLeft': 4}, 422);
          }
          done = true;
          return json({'orderId': 'x', 'stage': 'DELIVERED'});
        }
        return json(
          done
              ? []
              : [
                  parcel({
                    'stage': 'PICKED_UP',
                    'feePayer': 'RECIPIENT',
                    'collectAtPickupPiasters': 0,
                    'collectAtDropoffPiasters': 2500,
                  }),
                ],
        );
      });
      await tester.pumpWidget(app(RiderParcelsScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('حصّل ${egp(2500)} كاش من المستلم'), findsOneWidget);
      expect(
        find.byTooltip('اتصل بـ منى'),
        findsNothing,
        reason: 'no dialer given',
      );
      await tester.enterText(find.byType(TextField), '12');
      await tester.tap(find.text('سلّم الطرد'));
      await tester.pumpAndSettle();
      expect(find.text('الكود 4 أرقام.'), findsOneWidget);
      expect(bodies, isEmpty);

      await tester.enterText(find.byType(TextField), '1111');
      await tester.tap(find.text('سلّم الطرد'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('أيوه'));
      await tester.pumpAndSettle();
      expect(
        find.text('الكود غلط. اتأكد منه مع المستلم وجرّب تاني.'),
        findsOneWidget,
      );
      // An Arabic keyboard writes other digits; the same code is sent.
      await tester.enterText(find.byType(TextField), '٠٤٢٧');
      await tester.tap(find.text('سلّم الطرد'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('أيوه'));
      await tester.pumpAndSettle();
      expect(bodies.last, {'code': '0427', 'feePiasters': 2500});
      expect(find.text('الطرد اتسلّم. شكرًا!'), findsOneWidget);
      expect(find.text('مفيش طرود معاك دلوقتي'), findsOneWidget);
    },
  );

  testWidgets('a locked code blocks the step and says why', (tester) async {
    tall(tester);
    final api = await rider(
      (_) async => json([
        parcel({'stage': 'PICKED_UP', 'codeLocked': true}),
      ]),
    );
    await tester.pumpWidget(app(RiderParcelsScreen(api: api)));
    await tester.pumpAndSettle();
    expect(
      find.text('الكود اتقفل بعد محاولات غلط كتير. كلّم الدعم علشان يفتحوه.'),
      findsOneWidget,
    );
    final button = tester.widget<ButtonStyleButton>(
      find.ancestor(
        of: find.text('سلّم الطرد'),
        matching: find.byWidgetPredicate((w) => w is ButtonStyleButton),
      ),
    );
    expect(button.onPressed, isNull);
  });

  testWidgets(
    'nobody at the door: the reason is sent, then the parcel goes back with the sender\'s code',
    (tester) async {
      tall(tester);
      var stage = 'PICKED_UP';
      Json? failedBody, returnedBody;
      final api = await rider((r) async {
        if (r.url.path.endsWith('/failed')) {
          failedBody = jsonDecode(r.body) as Json;
          stage = 'RETURNING';
          return json({'orderId': 'x', 'stage': stage});
        }
        if (r.url.path.endsWith('/returned')) {
          returnedBody = jsonDecode(r.body) as Json;
          stage = 'DONE';
          return json({'orderId': 'x', 'stage': 'RETURNED'});
        }
        return json(
          stage == 'DONE'
              ? []
              : [
                  parcel({
                    'stage': stage,
                    'feePayer': 'RECIPIENT',
                    'collectAtPickupPiasters': 0,
                    if (stage == 'RETURNING') 'returnReason': 'محدش فتح',
                    // The recipient was to pay: the sender pays both trips.
                    if (stage == 'RETURNING') 'collectAtReturnPiasters': 5000,
                  }),
                ],
        );
      });
      await tester.pumpWidget(app(RiderParcelsScreen(api: api)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('المستلم مش موجود؟ رجّع الطرد'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('رجّع الطرد'));
      await tester.pumpAndSettle();
      expect(failedBody, isNull, reason: 'a reason is required');
      await tester.enterText(find.byType(TextField).last, 'محدش فتح');
      await tester.tap(find.text('رجّع الطرد'));
      await tester.pumpAndSettle();
      expect(failedBody, {'reason': 'محدش فتح'});
      expect(find.text('الخطوة الجاية: رجّع الطرد للراسل'), findsOneWidget);
      expect(find.text('السبب: محدش فتح'), findsOneWidget);
      expect(
        find.text('حصّل ${egp(5000)} كاش من الراسل (رسوم الرجوع)'),
        findsOneWidget,
      );
      await tester.enterText(find.byType(TextField), '0427');
      await tester.tap(find.text('رجّعت الطرد للراسل'));
      await tester.pumpAndSettle();
      expect(
        find.text('اتأكد إنك حصّلت ${egp(5000)} كاش من الراسل.'),
        findsOneWidget,
      );
      await tester.tap(find.text('أيوه'));
      await tester.pumpAndSettle();
      expect(returnedBody, {'code': '0427', 'feePiasters': 5000});
      expect(find.text('الطرد رجع للراسل. شكرًا!'), findsOneWidget);
    },
  );

  testWidgets(
    'refuses a parcel at pickup with a reason; nothing is collected',
    (tester) async {
      tall(tester);
      Json? body;
      var refused = false;
      final api = await rider((r) async {
        if (r.url.path.endsWith('/refuse')) {
          body = jsonDecode(r.body) as Json;
          refused = true;
          return json({'orderId': 'x', 'stage': 'CANCELLED'});
        }
        return json(refused ? [] : [parcel()]);
      });
      await tester.pumpWidget(app(RiderParcelsScreen(api: api)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('فيه ممنوعات أو مش مقفول؟ ارفض الطرد'));
      await tester.pumpAndSettle();
      expect(find.text('ترفض الطرد؟'), findsOneWidget);
      await tester.tap(find.text('الطرد مش مقفول كويس'));
      await tester.enterText(find.byType(TextField).last, 'الكرتونة مفتوحة');
      await tester.tap(find.widgetWithText(FilledButton, 'ارفض الطرد'));
      await tester.pumpAndSettle();
      expect(body, {'reason': 'NOT_SEALED', 'note': 'الكرتونة مفتوحة'});
      expect(
        find.text('الطرد اتلغى والراسل عرف السبب. مفيش فلوس على حد.'),
        findsOneWidget,
      );
      expect(find.text('مفيش طرود معاك دلوقتي'), findsOneWidget);
    },
  );

  testWidgets(
    'an optional photo of the parcel at the step it is at, up to three',
    (tester) async {
      tall(tester);
      final photos = <Json>[];
      http.Request? sent;
      final api = await rider((r) async {
        if (r.url.path.endsWith('/photos')) {
          sent = r;
          photos.add({
            'id': 'photo${photos.length}',
            'stage': 'PICKUP',
            'uploadedAt': '2026-12-11T10:00:00.000Z',
          });
          return json({'photoId': photos.last['id'], 'stage': 'PICKUP'}, 201);
        }
        return json([
          parcel({'photoStage': 'PICKUP', 'photos': photos}),
        ]);
      });
      var asked = 0;
      await tester.pumpWidget(
        app(
          RiderParcelsScreen(
            api: api,
            takePhoto: () async {
              asked++;
              return [0xff, 0xd8, 1, 2, 3];
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('صوّر الطرد نفسه (اختياري): بيحميك لو حصلت مشكلة.'),
        findsOneWidget,
      );
      await tester.tap(find.text('صوّر الطرد'));
      await tester.pumpAndSettle();
      expect(asked, 1);
      expect(sent!.headers['content-type'], 'image/jpeg');
      expect(sent!.headers['idempotency-key'], isNotEmpty);
      expect(sent!.bodyBytes, [0xff, 0xd8, 1, 2, 3]);
      expect(
        sent!.url.path,
        endsWith('parcels/rider/cparcel000000000000001/photos'),
      );
      expect(find.text('الصورة اتحفظت مع الطرد.'), findsOneWidget);
      expect(find.text('1 من 3 صور اتحفظت وقت الاستلام.'), findsOneWidget);
      await tester.tap(find.text('صورة كمان'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('صورة كمان'));
      await tester.pumpAndSettle();
      expect(find.text('3 من 3 صور اتحفظت وقت الاستلام.'), findsOneWidget);
      final button = tester.widget<ButtonStyleButton>(
        find.ancestor(
          of: find.text('صورة كمان'),
          matching: find.byWidgetPredicate((w) => w is ButtonStyleButton),
        ),
      );
      expect(button.onPressed, isNull, reason: 'three photos a step');
    },
  );

  testWidgets('no photo button without a camera, or once delivered', (
    tester,
  ) async {
    tall(tester);
    final api = await rider(
      (_) async => json([
        parcel({'photoStage': 'PICKUP', 'photos': []}),
      ]),
    );
    await tester.pumpWidget(app(RiderParcelsScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('صوّر الطرد'), findsNothing);
  });

  testWidgets('in English the screen holds no Arabic of its own', (
    tester,
  ) async {
    useEnglish();
    final api = await rider(
      (_) async => json([
        parcel({'photoStage': 'PICKUP', 'photos': []}),
      ]),
    );
    await showEnglish(
      tester,
      RiderParcelsScreen(
        api: api,
        call: (_) async {},
        takePhoto: () async => null,
      ),
    );
    expect(
      arabicLeft(
        tester,
        fromServer: {
          'البيت • شارع النيل',
          'الشغل • شارع المحطة',
          'أحمد',
          "Sender's note: الدور التالت",
          'ورق • your share ${egp(2000)}',
        },
      ),
      isEmpty,
    );
  });
}
