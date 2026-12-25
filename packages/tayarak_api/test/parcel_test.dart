import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'english_check.dart';
import 'tracking_test.dart' show Line;

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> signedIn(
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
        return json({'id': 'me', 'role': 'CUSTOMER', 'displayName': 'تجريبي'});
      }
      return handler(request);
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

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

Json parcelJson([Json change = const {}]) => {
  'id': 'cparcel000000000000001',
  'kind': 'PARCEL',
  'stage': 'AWAITING_RIDER',
  'status': 'CONFIRMED',
  'version': 1,
  'regionId': 'region1',
  'createdAt': '2026-12-10T10:00:00.000Z',
  'pickup': {
    'text': 'البيت • شارع النيل',
    'lat': 27.002,
    'lng': 31.002,
    'note': null,
  },
  'dropoff': {'text': 'الشغل • شارع المحطة', 'lat': 27.009, 'lng': 31.009},
  'recipient': {'name': 'منى', 'phone': '+201000000999'},
  'description': 'ورق',
  'size': 'SMALL',
  'vehicleType': 'MOTORCYCLE',
  'routeMeters': 2400,
  'currency': 'EGP',
  'deliveryFeePiasters': 2500,
  'returnFeePiasters': 2500,
  'feePayer': 'SENDER',
  'feeCollected': false,
  'paymentMethod': 'CASH_ON_DELIVERY',
  'handoverCode': '0427',
  'codeLocked': false,
  'riderName': null,
  'canCancel': true,
  'chatAvailable': false,
  ...change,
};

const policyJson = {
  'version': '2026-12-11',
  'maxValuePiasters': 500000,
  'maxWeightGrams': 20000,
  'twoWheelMaxWeightGrams': 10000,
  'claimHours': 72,
  'returnFee': 'SAME_AS_DELIVERY',
  'prohibited': [
    'PEOPLE_ANIMALS',
    'WEAPONS',
    'HAZARDOUS',
    'DRUGS',
    'ALCOHOL_TOBACCO',
    'MEDICINES',
    'MONEY',
    'VALUABLES',
    'OFFICIAL_DOCUMENTS',
    'PERISHABLE_FOOD',
    'FRAGILE',
    'ILLEGAL',
    'OBSCENE',
    'ANIMAL_PRODUCTS',
    'SOMETHING_NEW',
  ],
};

/// Nobody on a motorcycle is online.
final availability = ParcelAvailability.fromJson({
  'regionId': 'region1',
  'onlineVehicles': ['CAR'],
  'available': true,
  'paused': false,
  'policy': policyJson,
  'vehicles': [
    {
      'vehicleType': 'MOTORCYCLE',
      'sizes': ['SMALL', 'MEDIUM'],
    },
    {
      'vehicleType': 'CAR',
      'sizes': ['SMALL', 'MEDIUM', 'LARGE'],
    },
  ],
});

Json address(String id, String label) => {
  'id': id,
  'label': label,
  'details': 'تفاصيل $label',
  'version': 1,
  'latitude': id == 'home' ? 27.002 : 27.009,
  'longitude': id == 'home' ? 31.002 : 31.009,
};

void main() {
  group('parcel data', () {
    test('reads a parcel, its steps and its tone', () {
      final p = Parcel.fromJson(parcelJson());
      expect(p.handoverCode, '0427');
      expect(p.shortCode, '000001');
      expect(p.finished, isFalse);
      expect(p.trackable, isFalse);
      expect(parcelSteps('RETURNING').last, 'RETURNED');
      expect(parcelSteps('PICKED_UP').last, 'DELIVERED');
      expect(parcelStageTone('DELIVERED'), Tone.success);
      expect(parcelCodeMessage(p), contains('0427'));
    });
    test('refuses an unknown stage, a bad code or a bad fee', () {
      for (final change in [
        {'stage': 'FLYING'},
        {'handoverCode': '12a4'},
        {'deliveryFeePiasters': -1},
      ]) {
        expect(
          () => Parcel.fromJson(parcelJson(change)),
          throwsA(isA<ApiException>()),
        );
      }
    });
    test('availability is closed where the service says no, and unknown when it does not answer', () async {
      var down = false;
      final api = await signedIn(
        (_) async => down
            ? throw http.ClientException('no connection')
            : json({'message': 'x'}, 503),
      );
      final a = await api.parcelAvailability('region1');
      expect(a.open, isFalse);
      down = true;
      await expectLater(
        api.parcelAvailability('region1'),
        throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)),
      );
      await expectLater(findParcelRegion(api), throwsA(isA<ApiException>()));
    });
    test(
      'the region search prefers the cart region and moves on to an open one',
      () async {
        final asked = <String>[];
        final api = await signedIn((r) async {
          if (r.url.path.endsWith('/cart')) {
            return json({
              'id': 'c',
              'regionId': 'closed',
              'version': 1,
              'items': [],
            });
          }
          if (r.url.path.endsWith('/regions')) {
            return json([
              {'id': 'closed', 'name': 'أ'},
              {'id': 'open', 'name': 'ب'},
            ]);
          }
          final region = r.url.queryParameters['regionId']!;
          asked.add(region);
          return json({
            'regionId': region,
            'available': region == 'open',
            'paused': false,
            'policy': policyJson,
            'vehicles': region == 'open'
                ? [
                    {
                      'vehicleType': 'MOTORCYCLE',
                      'sizes': ['SMALL'],
                    },
                  ]
                : [],
          });
        });
        final found = await findParcelRegion(api);
        expect(found.regionId, 'open');
        expect(asked, ['closed', 'open']);
      },
    );
  });

  group('sending a parcel', () {
    testWidgets(
      'three steps: addresses and recipient, the parcel, then a real price and one order',
      (tester) async {
        tall(tester);
        Json? quoteBody, sendBody;
        final api = await signedIn((r) async {
          if (r.url.path.endsWith('customer/addresses')) {
            return json({
              'items': [address('home', 'البيت'), address('work', 'الشغل')],
            });
          }
          if (r.url.path.endsWith('parcels/quotes')) {
            quoteBody = jsonDecode(r.body) as Json;
            return json({
              'id': 'cquote00000000000000001',
              'expiresAt': '2026-12-10T10:05:00.000Z',
              'regionId': 'region1',
              'vehicleType': quoteBody!['vehicleType'],
              'size': quoteBody!['size'],
              'currency': 'EGP',
              'deliveryFeePiasters': 3200,
              'returnFeePiasters': 3200,
              'routeMeters': 2400,
              'routeSeconds': 400,
              'paymentMethod': 'CASH_ON_DELIVERY',
            });
          }
          if (r.url.path.endsWith('/parcels') && r.method == 'POST') {
            sendBody = jsonDecode(r.body) as Json;
            expect(r.headers['idempotency-key'], isNotEmpty);
            return json(parcelJson({'feePayer': 'RECIPIENT'}));
          }
          return json({'message': 'unexpected'}, 404);
        });
        Parcel? sent;
        await tester.pumpWidget(
          app(
            Builder(
              builder: (context) => Scaffold(
                body: Center(
                  child: FilledButton(
                    onPressed: () async => sent = await Navigator.push<Parcel>(
                      context,
                      MaterialPageRoute(
                        builder: (_) => SendParcelScreen(
                          api: api,
                          availability: availability,
                          addAddress: (_) async => null,
                        ),
                      ),
                    ),
                    child: const Text('open'),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.text('open'));
        await tester.pumpAndSettle();
        expect(find.text('خطوة 1 من 3 • من فين لفين'), findsOneWidget);

        // The first saved address is the pickup; the drop-off is still to choose.
        await tester.tap(find.text('التالي'));
        await tester.pumpAndSettle();
        expect(
          find.text('اختار عنوان الاستلام وعنوان التسليم.'),
          findsOneWidget,
        );
        await tester.tap(find.text('اختار عنوان'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('الشغل').last);
        await tester.pumpAndSettle();
        await tester.tap(find.text('التالي'));
        await tester.pumpAndSettle();
        expect(find.text('اكتب اسم المستلم'), findsOneWidget);
        await tester.enterText(
          find.widgetWithText(TextFormField, 'اسم المستلم'),
          'منى',
        );
        await tester.enterText(
          find.widgetWithText(TextFormField, 'موبايل المستلم'),
          '010 0000 0999',
        );
        await tester.tap(find.text('التالي'));
        await tester.pumpAndSettle();

        expect(find.text('خطوة 2 من 3 • الطرد'), findsOneWidget);
        // The size decides which vehicles there are; small is the default, and one vehicle is named too.
        ChoicePill pill(String name) =>
            tester.widget(find.widgetWithText(ChoicePill, name));
        expect(find.text('نوصّل بإيه؟'), findsOneWidget);
        expect(pill('موتوسيكل').selected, isTrue);
        expect(pill('عربية').selected, isFalse);
        expect(
          find.textContaining('مفيش موتوسيكل متصل دلوقتي'),
          findsOneWidget,
        );
        await tester.tap(find.text('كبير'));
        await tester.pumpAndSettle();
        expect(find.text('نوصّل بإيه؟'), findsOneWidget);
        expect(
          find.byType(ChoicePill),
          findsOneWidget,
          reason: 'only a car carries large here',
        );
        expect(pill('عربية').selected, isTrue);
        expect(find.textContaining('متصل دلوقتي'), findsNothing);
        await tester.enterText(find.byType(TextFormField).first, 'كرتونة كتب');
        await tester.tap(find.text('المستلم عند التسليم'));
        await tester.tap(find.text('التالي'));
        await tester.pumpAndSettle();
        expect(find.text('وافق على شروط الإرسال الأول.'), findsOneWidget);
        expect(find.textContaining(egp(500000)), findsOneWidget);
        await tester.tap(find.text('موافق على شروط الإرسال'));
        await tester.tap(find.text('التالي'));
        await tester.pumpAndSettle();

        expect(find.text('خطوة 3 من 3 • راجع واطلب'), findsOneWidget);
        expect(quoteBody, containsPair('size', 'LARGE'));
        expect(quoteBody, containsPair('vehicleType', 'CAR'));
        expect(quoteBody, containsPair('pickupLat', 27.002));
        expect(quoteBody, containsPair('dropoffLat', 27.009));
        expect(find.text(egp(3200)), findsOneWidget);
        expect(find.textContaining('المستلم هيدفع'), findsOneWidget);
        expect(
          find.text(
            'لو المستلم ماستلمش، الطرد هيرجعلك وهتدفع التوصيل والرجوع ${egp(6400)} كاش.',
          ),
          findsOneWidget,
          reason: 'the sender sees what a return would cost before ordering',
        );
        await tester.tap(find.text('اطلب مندوب • ${egp(3200)}'));
        await tester.pumpAndSettle();

        expect(sendBody, {
          'quoteId': 'cquote00000000000000001',
          'recipientName': 'منى',
          'recipientPhone': '+201000000999',
          'description': 'كرتونة كتب',
          'feePayer': 'RECIPIENT',
          'noProhibitedItems': true,
          'policyVersion': '2026-12-11',
        });
        expect(sent?.feePayer, 'RECIPIENT');
      },
    );

    testWidgets('refuses the same address at both ends', (tester) async {
      tall(tester);
      final api = await signedIn(
        (_) async => json({
          'items': [address('home', 'البيت')],
        }),
      );
      await tester.pumpWidget(
        app(
          SendParcelScreen(
            api: api,
            availability: availability,
            addAddress: (_) async => null,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('اختار عنوان'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('البيت').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('التالي'));
      await tester.pumpAndSettle();
      expect(
        find.text('عنوان الاستلام والتسليم لازم يكونوا مختلفين.'),
        findsOneWidget,
      );
    });

    testWidgets('a new address from the map is chosen at once', (tester) async {
      tall(tester);
      var saved = false;
      final api = await signedIn(
        (_) async => json({
          'items': [
            address('home', 'البيت'),
            if (saved) address('aunt', 'بيت خالتي'),
          ],
        }),
      );
      await tester.pumpWidget(
        app(
          SendParcelScreen(
            api: api,
            availability: availability,
            addAddress: (_) async {
              saved = true;
              return 'aunt';
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('اختار عنوان'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('ضيف عنوان جديد على الخريطة'));
      await tester.pumpAndSettle();
      expect(find.text('بيت خالتي • تفاصيل بيت خالتي'), findsOneWidget);
    });
  });

  testWidgets('starts on a size the region can carry', (tester) async {
    tall(tester);
    final api = await signedIn((_) async => json({'items': []}));
    await tester.pumpWidget(
      app(
        SendParcelScreen(
          api: api,
          availability: ParcelAvailability.fromJson({
            'regionId': 'r1',
            'available': true,
            'policy': policyJson,
            'vehicles': [
              {
                'vehicleType': 'CAR',
                'sizes': ['LARGE'],
              },
            ],
          }),
          addAddress: (_) async => null,
        ),
      ),
    );
    await tester.pumpAndSettle();
    final state = tester.state(find.byType(SendParcelScreen)) as dynamic;
    expect(state.size, 'LARGE');
    expect(state.vehicle, 'CAR');
  });

  group('one parcel', () {
    testWidgets(
      'shows the code to share, copies it, and cancels before pickup',
      (tester) async {
        tall(tester);
        String? copied;
        tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          (call) async {
            if (call.method == 'Clipboard.setData') {
              copied = (call.arguments as Map)['text'] as String;
            }
            return null;
          },
        );
        addTearDown(
          () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
            SystemChannels.platform,
            null,
          ),
        );
        var cancelled = false;
        Json? cancelBody;
        final api = await signedIn((r) async {
          if (r.url.path.endsWith('/cancel')) {
            cancelled = true;
            cancelBody = jsonDecode(r.body) as Json;
            return json({
              'orderId': 'x',
              'stage': 'CANCELLED',
              'needsSupport': false,
            });
          }
          return json(
            cancelled
                ? parcelJson({
                    'stage': 'CANCELLED',
                    'status': 'CANCELLED',
                    'handoverCode': null,
                    'canCancel': false,
                  })
                : parcelJson(),
          );
        });
        await tester.pumpWidget(
          app(ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001')),
        );
        await tester.pumpAndSettle();
        expect(find.text('بندوّر على أقرب مندوب'), findsOneWidget);
        for (final digit in ['0', '4', '2', '7']) {
          expect(find.text(digit), findsOneWidget);
        }
        final semantics = tester.ensureSemantics();
        await tester.pump();
        expect(find.bySemanticsLabel(RegExp('الكود 0 4 2 7')), findsOneWidget);
        semantics.dispose();
        await tester.tap(find.text('انسخ رسالة فيها الكود للمستلم'));
        await tester.pumpAndSettle();
        expect(copied, contains('0427'));
        expect(
          find.text('تابع المندوب على الخريطة'),
          findsNothing,
          reason: 'no Rider yet',
        );

        await tester.tap(find.text('إلغاء الطرد').last);
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField).last, 'غيرت المعاد');
        await tester.tap(find.widgetWithText(FilledButton, 'إلغاء الطرد'));
        await tester.pumpAndSettle();
        expect(cancelBody, {'reason': 'غيرت المعاد'});
        expect(find.text('الطرد اتلغى ومفيش أي فلوس عليك.'), findsOneWidget);
        expect(
          find.text('0'),
          findsNothing,
          reason: 'a finished parcel shows no code',
        );
      },
    );

    testWidgets('a parcel on its way back shows why, and keeps the code', (
      tester,
    ) async {
      tall(tester);
      final api = await signedIn(
        (_) async => json(
          parcelJson({
            'stage': 'RETURNING',
            'status': 'OUT_FOR_DELIVERY',
            'returnReason': 'محدش فتح',
            'canCancel': false,
            'feeCollected': true,
            'codeLocked': true,
            'riderName': 'سامي',
          }),
        ),
      );
      await tester.pumpWidget(
        app(ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001')),
      );
      await tester.pumpAndSettle();
      expect(find.text('المندوب راجعلك بالطرد'), findsOneWidget);
      expect(find.text('المندوب قال: محدش فتح'), findsOneWidget);
      expect(
        find.text('لما المندوب يرجعلك بالطرد، قوله نفس الكود.'),
        findsOneWidget,
      );
      expect(
        find.text('الكود اتقفل بعد محاولات غلط كتير. كلّم الدعم علشان يفتحوه.'),
        findsOneWidget,
      );
      expect(find.text('اتدفع كاش'), findsOneWidget);
      expect(
        find.text('جهّز ${egp(2500)} كاش للمندوب لما يرجعلك بالطرد.'),
        findsOneWidget,
        reason: 'the fee was paid at pickup, so only the trip back is owed',
      );
      expect(find.text('رسوم الرجوع'), findsOneWidget);
      expect(find.text('تابع المندوب على الخريطة'), findsOneWidget);
      expect(find.text('إلغاء الطرد'), findsNothing);
    });

    testWidgets('after pickup a cancellation goes to support', (tester) async {
      tall(tester);
      final api = await signedIn((r) async {
        if (r.url.path.endsWith('/cancel')) {
          return json({
            'orderId': 'x',
            'stage': 'PICKED_UP',
            'needsSupport': true,
            'supportTicketId': 't1',
          });
        }
        return json(
          parcelJson({
            'stage': 'PICKED_UP',
            'status': 'OUT_FOR_DELIVERY',
            'canCancel': false,
          }),
        );
      });
      await tester.pumpWidget(
        app(ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('اطلب إلغاء من الدعم'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'اطلب من الدعم'));
      await tester.pumpAndSettle();
      expect(
        find.text('طلبك وصل للدعم وهيتواصلوا معاك. الطرد لسه مع المندوب.'),
        findsOneWidget,
      );
    });
  });

  group('the sending rules', () {
    test(
      'availability is open only with the rules, and keeps the keys it knows',
      () {
        expect(availability.open, isTrue);
        expect(availability.policy!.prohibited, hasLength(14));
        expect(
          availability.policy!.prohibited,
          isNot(contains('SOMETHING_NEW')),
        );
        expect(
          ParcelAvailability.fromJson({
            'regionId': 'r',
            'available': true,
            'vehicles': [
              {
                'vehicleType': 'CAR',
                'sizes': ['SMALL'],
              },
            ],
          }).open,
          isFalse,
          reason: 'no parcel without the rules to show',
        );
      },
    );

    testWidgets(
      'the hub opens every rule: prohibited items, limits, return fee and liability',
      (tester) async {
        tall(tester);
        final api = await signedIn((_) async => json([]));
        await tester.pumpWidget(
          app(
            ParcelHomeScreen(
              api: api,
              availability: availability,
              addAddress: (_) async => null,
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('شروط الإرسال والممنوعات'));
        await tester.pumpAndSettle();
        expect(find.text('شروط إرسال الطرد'), findsOneWidget);
        for (final key in availability.policy!.prohibited) {
          expect(find.text(parcelProhibitedLabels[key]!), findsOneWidget);
        }
        expect(find.text('القيمة لحد ${egp(500000)}'), findsOneWidget);
        expect(find.text('الوزن لحد 20 كيلو'), findsOneWidget);
        expect(
          find.text('على موتوسيكل أو عجلة لحد 10 كيلو بس.'),
          findsOneWidget,
        );
        expect(find.text('الرجوع ليه رسوم'), findsOneWidget);
        expect(find.text('بلّغ خلال 72 ساعة'), findsOneWidget);
        expect(find.text('البضاعة مش متأمّنة'), findsOneWidget);
      },
    );

    testWidgets('a parcel the Rider refused says why and costs nothing', (
      tester,
    ) async {
      tall(tester);
      final api = await signedIn(
        (_) async => json(
          parcelJson({
            'stage': 'CANCELLED',
            'status': 'CANCELLED',
            'handoverCode': null,
            'canCancel': false,
            'refusedReason': 'NOT_SEALED',
          }),
        ),
      );
      await tester.pumpWidget(
        app(ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001')),
      );
      await tester.pumpAndSettle();
      expect(find.text('المندوب رفض يستلم الطرد'), findsOneWidget);
      expect(
        find.text(
          'السبب: الطرد مش مقفول كويس. الطرد اتلغى ومفيش أي فلوس عليك.',
        ),
        findsOneWidget,
      );
      expect(find.text('الطرد وصل بايظ أو ناقص؟'), findsNothing);
    });

    testWidgets(
      'a delivered parcel may be reported within the window, as one support case',
      (tester) async {
        tall(tester);
        Json? body;
        final api = await signedIn((r) async {
          if (r.url.path.endsWith('/claim')) {
            body = jsonDecode(r.body) as Json;
            expect(r.headers['idempotency-key'], isNotEmpty);
            return json({
              'orderId': 'x',
              'problem': body!['problem'],
              'supportTicketId': 't1',
            });
          }
          return json(
            parcelJson({
              'stage': 'DELIVERED',
              'status': 'DELIVERED',
              'handoverCode': null,
              'canCancel': false,
              'deliveredAt': '2026-12-10T12:00:00.000Z',
              'claimUntil': '2026-12-13T12:00:00.000Z',
            }),
          );
        });
        await tester.pumpWidget(
          app(ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001')),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('الطرد وصل بايظ أو ناقص؟'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('ابعت البلاغ'));
        await tester.pumpAndSettle();
        expect(body, isNull, reason: 'what happened is required');
        expect(find.text('اكتب حصل إيه'), findsOneWidget);
        await tester.tap(find.text('حاجة ناقصة من الطرد'));
        await tester.enterText(find.byType(TextField).last, 'الشاحن مش موجود');
        await tester.tap(find.text('ابعت البلاغ'));
        await tester.pumpAndSettle();
        expect(body, {
          'problem': 'MISSING_ITEMS',
          'details': 'الشاحن مش موجود',
        });
        expect(
          find.text('بلاغك وصل للدعم وهيراجعوه ويتواصلوا معاك.'),
          findsOneWidget,
        );
      },
    );

    testWidgets(
      'shows the parcel photos, and the sender adds a photo of the problem',
      (tester) async {
        tall(tester);
        final claimPhotos = <Json>[];
        final fetched = <String>[];
        http.Request? sent;
        final api = await signedIn((r) async {
          if (r.method == 'POST' && r.url.path.endsWith('/photos')) {
            sent = r;
            claimPhotos.add({
              'id': 'claim${claimPhotos.length}',
              'stage': 'CLAIM',
              'uploadedAt': '2026-12-10T13:00:00.000Z',
            });
            return json({'photoId': claimPhotos.last['id']}, 201);
          }
          if (r.url.path.contains('/photos/')) {
            fetched.add(r.url.pathSegments.last);
            return http.Response.bytes(
              base64Decode(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
              ),
              200,
              headers: {'content-type': 'image/jpeg'},
            );
          }
          return json(
            parcelJson({
              'stage': 'DELIVERED',
              'status': 'DELIVERED',
              'handoverCode': null,
              'canCancel': false,
              'deliveredAt': '2026-12-10T12:00:00.000Z',
              'claimUntil': '2026-12-13T12:00:00.000Z',
              'photos': [
                {
                  'id': 'pick',
                  'stage': 'PICKUP',
                  'uploadedAt': '2026-12-10T10:30:00.000Z',
                },
                {
                  'id': 'hand',
                  'stage': 'HANDOVER',
                  'uploadedAt': '2026-12-10T12:00:00.000Z',
                },
                ...claimPhotos,
              ],
            }),
          );
        });
        await tester.pumpWidget(
          app(
            ParcelDetailScreen(
              api: api,
              parcelId: 'cparcel000000000000001',
              pickPhoto: (_) async => [0xff, 0xd8, 9],
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('صور الطرد'), findsOneWidget);
        expect(
          find.bySemanticsLabel('صورة الطرد وقت الاستلام'),
          findsOneWidget,
        );
        expect(find.bySemanticsLabel('صورة الطرد وقت التسليم'), findsOneWidget);
        expect(fetched, ['pick', 'hand'], reason: 'each picture loads once');
        expect(find.text('0 من 3 • الدعم بيشوفها مع البلاغ'), findsOneWidget);
        await tester.tap(find.text('ضيف صورة للمشكلة'));
        await tester.pumpAndSettle();
        expect(sent!.headers['content-type'], 'image/jpeg');
        expect(sent!.bodyBytes, [0xff, 0xd8, 9]);
        expect(
          find.text('الصورة اتحفظت. الدعم هيشوفها مع بلاغك.'),
          findsOneWidget,
        );
        expect(
          find.bySemanticsLabel('صورة الطرد صورتك للمشكلة'),
          findsOneWidget,
        );
        expect(find.text('1 من 3 • الدعم بيشوفها مع البلاغ'), findsOneWidget);
        await tester.tap(find.bySemanticsLabel('صورة الطرد وقت التسليم'));
        await tester.pumpAndSettle();
        expect(find.byType(InteractiveViewer), findsOneWidget);
        expect(fetched.where((id) => id == 'hand').length, 1);
      },
    );

    testWidgets(
      'a photo deleted after its keeping period is listed, never loaded',
      (tester) async {
        tall(tester);
        final fetched = <String>[];
        final api = await signedIn((r) async {
          if (r.url.path.contains('/photos/')) {
            fetched.add(r.url.pathSegments.last);
            return json({'message': 'gone'}, 410);
          }
          return json(
            parcelJson({
              'stage': 'DELIVERED',
              'status': 'DELIVERED',
              'handoverCode': null,
              'canCancel': false,
              'deliveredAt': '2026-09-01T12:00:00.000Z',
              'claimUntil': null,
              'photos': [
                {
                  'id': 'pick',
                  'stage': 'PICKUP',
                  'uploadedAt': '2026-09-01T10:30:00.000Z',
                  'deletedAt': '2026-12-01T03:00:00.000Z',
                },
              ],
            }),
          );
        });
        await tester.pumpWidget(
          app(ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001')),
        );
        await tester.pumpAndSettle();
        expect(
          find.byWidgetPredicate(
            (w) =>
                w is Semantics &&
                w.properties.label ==
                    'صورة الطرد وقت الاستلام اتمسحت بعد انتهاء مدة حفظها',
          ),
          findsOneWidget,
        );
        expect(find.text('وقت الاستلام • اتمسحت'), findsOneWidget);
        await tester.tap(find.text('وقت الاستلام • اتمسحت'));
        await tester.pumpAndSettle();
        expect(
          find.text('الصورة اتمسحت بعد انتهاء مدة حفظها.'),
          findsOneWidget,
        );
        expect(fetched, isEmpty);
      },
    );

    testWidgets('no photo of a problem without a camera or after the window', (
      tester,
    ) async {
      tall(tester);
      final api = await signedIn(
        (_) async => json(
          parcelJson({
            'stage': 'DELIVERED',
            'status': 'DELIVERED',
            'handoverCode': null,
            'canCancel': false,
            'deliveredAt': '2026-12-10T12:00:00.000Z',
            'claimUntil': '2026-12-13T12:00:00.000Z',
          }),
        ),
      );
      await tester.pumpWidget(
        app(ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001')),
      );
      await tester.pumpAndSettle();
      expect(find.text('ضيف صورة للمشكلة'), findsNothing);
      expect(find.text('صور الطرد'), findsNothing);
    });
  });

  group('the parcel hub', () {
    testWidgets('splits active and earlier parcels, and opens one', (
      tester,
    ) async {
      tall(tester);
      final api = await signedIn((r) async {
        if (r.url.path.endsWith('/parcels')) {
          return json([
            parcelJson({'stage': 'PICKED_UP', 'status': 'OUT_FOR_DELIVERY'}),
            parcelJson({
              'id': 'cparcel000000000000002',
              'stage': 'DELIVERED',
              'status': 'DELIVERED',
              'handoverCode': null,
              'recipient': {'name': 'x', 'phone': '+201000000998'},
            }),
          ]);
        }
        return json(
          parcelJson({'stage': 'PICKED_UP', 'status': 'OUT_FOR_DELIVERY'}),
        );
      });
      await tester.pumpWidget(
        app(
          ParcelHomeScreen(
            api: api,
            availability: availability,
            addAddress: (_) async => null,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('طرود شغالة'), findsOneWidget);
      expect(find.text('طرود قبل كده'), findsOneWidget);
      expect(find.text('في الطريق للمستلم'), findsOneWidget);
      await tester.tap(find.text('طرد لـ \u2068منى\u2069'));
      await tester.pumpAndSettle();
      expect(find.text('تفاصيل الطرد'), findsOneWidget);
    });

    testWidgets('the list and a parcel change when the service says so', (
      tester,
    ) async {
      tall(tester);
      final line = Line.open();
      var stage = 'AWAITING_RIDER';
      final api = await signedIn((r) async {
        final parcel = parcelJson({'stage': stage});
        return json(r.url.path.endsWith('/parcels') ? [parcel] : parcel);
      });
      await tester.pumpWidget(
        app(
          ParcelHomeScreen(
            api: api,
            availability: availability,
            addAddress: (_) async => null,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(parcelStageLabels['AWAITING_RIDER']!), findsOneWidget);
      stage = 'RIDER_ASSIGNED';
      line.change();
      await tester.pumpAndSettle();
      expect(find.text(parcelStageLabels['RIDER_ASSIGNED']!), findsOneWidget);
      stage = 'AWAITING_RIDER';
      await tester.tap(find.text('طرد لـ \u2068منى\u2069'));
      await tester.pumpAndSettle();
      expect(find.text('تابع المندوب على الخريطة'), findsNothing);
      stage = 'PICKED_UP';
      line.change();
      await tester.pumpAndSettle();
      expect(find.text('تابع المندوب على الخريطة'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('the send button stays off where parcels are closed', (
      tester,
    ) async {
      tall(tester);
      final api = await signedIn((_) async => json([]));
      await tester.pumpWidget(
        app(
          ParcelHomeScreen(
            api: api,
            availability: ParcelAvailability.closed('region1'),
            addAddress: (_) async => null,
          ),
        ),
      );
      await tester.pumpAndSettle();
      final button = tester.widget<FilledButton>(
        find.ancestor(
          of: find.text('ابعت طرد جديد'),
          matching: find.byWidgetPredicate((w) => w is FilledButton),
        ),
      );
      expect(button.onPressed, isNull);
      expect(find.text('لسه مابعتش طرود'), findsOneWidget);
    });
  });

  group('in English', () {
    testWidgets('the parcel screens hold no Arabic of their own', (
      tester,
    ) async {
      useEnglish();
      final api = await signedIn((r) async {
        if (r.url.path.endsWith('/parcels')) return json([parcelJson()]);
        if (r.url.path.endsWith('customer/addresses')) {
          return json({
            'items': [address('home', 'البيت')],
          });
        }
        return json(
          parcelJson({'riderName': 'سامي', 'stage': 'RIDER_ASSIGNED'}),
        );
      });
      final server = {
        'البيت • شارع النيل',
        'الشغل • شارع المحطة',
        'منى',
        'ورق',
        'البيت • تفاصيل البيت',
        'Parcel for \u2068منى\u2069',
        'Small • ورق',
        '\u2068سامي\u2069 is coming to pick it up',
        // The Rider's card: the name and its first letter on the disc.
        'سامي',
        'س',
      };
      for (final screen in <Widget>[
        ParcelHomeScreen(
          api: api,
          availability: availability,
          addAddress: (_) async => null,
        ),
        ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001'),
        SendParcelScreen(
          api: api,
          availability: availability,
          addAddress: (_) async => null,
        ),
        Scaffold(body: ParcelRules(policy: availability.policy!)),
      ]) {
        await showEnglish(tester, screen);
        expect(
          arabicLeft(tester, fromServer: server),
          isEmpty,
          reason: '$screen',
        );
      }
    });
  });

  group('a price or a read that did not work out', () {
    Json price(String id) => {
      'id': id,
      'expiresAt': '2026-12-10T10:05:00.000Z',
      'regionId': 'region1',
      'vehicleType': 'MOTORCYCLE',
      'size': 'SMALL',
      'currency': 'EGP',
      'deliveryFeePiasters': id.endsWith('1') ? 3200 : 3400,
      'returnFeePiasters': 3200,
      'routeMeters': 2400,
      'routeSeconds': 400,
      'paymentMethod': 'CASH_ON_DELIVERY',
    };

    /// A sender at the last step, with the price on the button; [refuse] answers each parcel sent.
    Future<List<http.Request>> atTheEnd(
      WidgetTester tester,
      http.Response Function(String quoteId) refuse, {
      Size size = const Size(420, 2600),
    }) async {
      tall(tester);
      final posts = <http.Request>[];
      final api = await signedIn((r) async {
        if (r.url.path.endsWith('customer/addresses')) {
          return json({
            'items': [address('home', 'البيت'), address('work', 'الشغل')],
          });
        }
        if (r.method == 'POST') posts.add(r);
        if (r.url.path.endsWith('parcels/quotes')) {
          final asked = posts.where((p) => p.url.path.endsWith('quotes'));
          return json(price('cquote0000000000000000${asked.length}'));
        }
        if (r.url.path.endsWith('/parcels') && r.method == 'POST') {
          return refuse((jsonDecode(r.body) as Json)['quoteId'] as String);
        }
        return json({'message': 'unexpected'}, 404);
      });
      addTearDown(api.close);
      await tester.pumpWidget(
        app(
          Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => Navigator.push<Parcel>(
                  context,
                  MaterialPageRoute(
                    builder: (_) => SendParcelScreen(
                      api: api,
                      availability: availability,
                      addAddress: (_) async => null,
                    ),
                  ),
                ),
                child: const Text('افتح'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('افتح'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('اختار عنوان'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('الشغل').last);
      await tester.pumpAndSettle();
      await tester.enterText(
        find.widgetWithText(TextFormField, 'اسم المستلم'),
        'منى',
      );
      await tester.enterText(
        find.widgetWithText(TextFormField, 'موبايل المستلم'),
        '01000000999',
      );
      await tester.tap(find.text('التالي'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField).first, 'ورق');
      await tester.tap(find.text('موافق على شروط الإرسال'));
      await tester.tap(find.text('التالي'));
      await tester.pumpAndSettle();
      tester.view.physicalSize = size;
      await tester.pumpAndSettle();
      return posts;
    }

    testWidgets(
      'a price that ran out is asked for again, and the sender sees the new one before sending',
      (tester) async {
        final posts = await atTheEnd(
          tester,
          (quote) => quote.endsWith('1')
              ? json({
                  'message': 'Price expired or already used; ask again',
                }, 409)
              : json(parcelJson()),
          // A short phone: what went wrong is written at the top of the page.
          size: const Size(420, 560),
        );
        await tester.tap(find.text('اطلب مندوب • ${egp(3200)}'));
        await tester.pumpAndSettle();
        expect(
          find.text('السعر اتحدّث. راجعه وابعت تاني.').hitTestable(),
          findsOneWidget,
        );
        List<String> quotesSent() => [
          for (final p in posts.where((p) => p.url.path.endsWith('/parcels')))
            (jsonDecode(p.body) as Json)['quoteId'] as String,
        ];
        expect(quotesSent(), [
          'cquote00000000000000001',
        ], reason: 'the new price is never sent by itself');
        await tester.tap(find.text('اطلب مندوب • ${egp(3400)}'));
        await tester.pumpAndSettle();
        expect(quotesSent(), [
          'cquote00000000000000001',
          'cquote00000000000000002',
        ]);
        expect(find.byType(SendParcelScreen), findsNothing, reason: 'sent');
      },
    );

    testWidgets('a refusal that is not about the price gives its own reason', (
      tester,
    ) async {
      final posts = await atTheEnd(
        tester,
        (_) => json({
          'message': 'New orders are paused on this account; contact support',
        }, 409),
      );
      await tester.tap(find.text('اطلب مندوب • ${egp(3200)}'));
      await tester.pumpAndSettle();
      expect(
        find.text('الطلبات الجديدة موقوفة على حسابك. كلّم خدمة العملاء.'),
        findsOneWidget,
      );
      expect(
        posts.where((p) => p.url.path.endsWith('quotes')),
        hasLength(1),
        reason: 'a new price would not help',
      );
    });

    testWidgets('addresses that did not load can be asked for again', (
      tester,
    ) async {
      tall(tester);
      var down = true;
      final api = await signedIn((r) async {
        if (!r.url.path.endsWith('customer/addresses')) return json({}, 404);
        return down
            ? json({'message': 'x'}, 502)
            : json({
                'items': [address('home', 'البيت'), address('work', 'الشغل')],
              });
      });
      addTearDown(api.close);
      await tester.pumpWidget(
        app(
          SendParcelScreen(
            api: api,
            availability: availability,
            addAddress: (_) async => null,
          ),
        ),
      );
      await tester.pumpAndSettle();
      down = false;
      await tester.tap(find.text('جرّب تاني'));
      await tester.pumpAndSettle();
      expect(find.text('جرّب تاني'), findsNothing);
      await tester.tap(find.text('اختار عنوان').first);
      await tester.pumpAndSettle();
      expect(find.text('الشغل'), findsWidgets);
    });
  });
}
