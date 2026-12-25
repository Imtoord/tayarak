import 'dart:convert';

import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/customer_anything.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/main.dart';

import 'connected_test.dart' show logged, response;
import 'tracking_map_test.dart' show Line;

/// A synthetic order-anything request as the service sends it.
Map<String, dynamic> anythingJson({
  String status = 'QUOTED',
  int version = 0,
  Map<String, dynamic> extra = const {},
}) => {
  'id': 'any-1',
  'code': 'ABC123',
  'status': status,
  'version': version,
  'regionId': 'r1',
  'items': [
    {'text': 'عيش بلدي', 'qty': 10, 'unavailable': false},
    {
      'text': 'جبنة رومي ربع كيلو من النوع القديم',
      'qty': 1,
      'unavailable': status == 'PURCHASED',
    },
  ],
  'storeName': 'بقالة الحاج',
  'storeLat': 30.05,
  'storeLng': 31.33,
  'notes': null,
  'destinationText': 'البيت • شارع ١٢',
  'destinationLat': 30.06,
  'destinationLng': 31.34,
  'vehicleType': 'MOTORCYCLE',
  'routeMeters': 960,
  'feePiasters': 1100,
  'maxGoodsPiasters': 20000,
  'maxToPayPiasters': 21100,
  'requestedGoodsPiasters': null,
  'requestedNote': null,
  'receiptPiasters': null,
  'hasReceiptImage': false,
  'toPayPiasters': null,
  'quoteExpiresAt': DateTime.now()
      .add(const Duration(minutes: 5))
      .toUtc()
      .toIso8601String(),
  'createdAt': '2026-12-10T10:00:00.000Z',
  'cancelReason': null,
  'cancelledBy': null,
  'receiptAnswer': null,
  'rider': null,
  'canCancel': ['QUOTED', 'OPEN', 'ACCEPTED'].contains(status),
  'needsSupportToCancel': status == 'PURCHASED',
  'canAnswerBudget': false,
  'canAnswerReceipt': status == 'DELIVERED',
  ...extra,
};

final _status = {
  'regionId': 'r1',
  'available': true,
  'paused': false,
  'maxGoodsPiasters': 200000,
  'pinRequired': false,
  'vehicles': [
    {'vehicleType': 'MOTORCYCLE', 'maxGoodsPiasters': 200000},
    {'vehicleType': 'CAR', 'maxGoodsPiasters': 200000},
  ],
};

Future<http.Response> common(
  http.Request request, {
  Map<String, dynamic>? status,
}) async {
  final path = request.url.path;
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'منطقة تجريبية'},
    ]);
  }
  if (path.endsWith('/cart')) {
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 1,
      'items': [],
      'productsTotalPiasters': 0,
    });
  }
  if (path.endsWith('/customer/addresses')) {
    return response({
      'items': [
        {
          'id': 'a1',
          'label': 'البيت',
          'details': 'شارع ١٢، عمارة ٣',
          'latitude': 30.06,
          'longitude': 31.34,
          'version': 0,
        },
      ],
    });
  }
  if (path.endsWith('/anything/regions/r1/status')) {
    return response(status ?? _status);
  }
  return response({'items': [], 'nextBefore': null});
}

Widget host(Widget child) => MaterialApp(
  theme: tayarakTheme(),
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: child,
);

void main() {
  testWidgets('«طلباتي» lists «اطلب أي حاجة» requests in their own part', (
    tester,
  ) async {
    final api = await logged((request) async {
      if (request.url.path.endsWith('anything/orders')) {
        return response([
          anythingJson(
            status: 'OPEN',
            version: 1,
            extra: {'createdAt': '2026-12-16T12:00:00.000Z'},
          ),
        ]);
      }
      return response({
        'items': [
          {
            'id': 'order-1',
            'status': 'CANCELLED',
            'createdAt': '2026-12-16T10:00:00.000Z',
            'isSandbox': false,
            'productsTotalPiasters': 14500,
            'vendorOrderCount': 1,
            'latestCancellation': null,
          },
        ],
        'pageInfo': {'nextCursor': null},
      });
    });
    addTearDown(api.close);
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.6;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: CustomerOrders(api: api)));
    await tester.pumpAndSettle();
    // Design v5: the requests have their own part of «طلباتي».
    expect(find.text('طلب من محل واحد'), findsOneWidget);
    expect(find.textContaining('ABC123'), findsNothing);
    expect(
      find.text('طلبات «اطلب أي حاجة»'),
      findsNothing,
      reason: 'no separate strip',
    );
    await tester.tap(find.text('اطلب أي حاجة'));
    await tester.pumpAndSettle();
    expect(find.textContaining('ABC123'), findsOneWidget);
    expect(find.text('طلب من محل واحد'), findsNothing);
  });

  testWidgets('a signed-out customer is asked to sign in from the home tile', (
    t,
  ) async {
    t.view.physicalSize = const Size(400, 900);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const TayarakCustomer());
    await t.pumpAndSettle();
    final tile = find.text('اطلب أي حاجة').first;
    await t.scrollUntilVisible(
      tile,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    // The navigation bar floats over the bottom of the page.
    await t.drag(find.byType(Scrollable).first, const Offset(0, -200));
    await t.pumpAndSettle();
    await t.tap(tile);
    await t.pumpAndSettle();
    expect(
      find.text('سجّل دخولك علشان تطلب أي حاجة من أي محل في منطقتك.'),
      findsOneWidget,
    );
  });

  testWidgets('where the service is closed it offers the shop list instead', (
    t,
  ) async {
    var shops = 0;
    final api = await logged((r) => common(r, status: {'available': false}));
    await t.pumpWidget(
      host(AnythingRequestScreen(api: api, onShops: () => shops++)),
    );
    await t.pumpAndSettle();
    expect(find.text('«اطلب أي حاجة» لسه مش متاحة في منطقتك'), findsOneWidget);
    await t.tap(find.text('تصفّح المحلات'));
    await t.pumpAndSettle();
    expect(shops, 1);
  });

  testWidgets(
    'writes a list, prices it, and confirms only after the no-forbidden-goods check',
    (t) async {
      t.view.physicalSize = const Size(420, 1400);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final sent = <http.Request>[];
      String? popped;
      final api = await logged((r) async {
        if (r.method == 'POST') sent.add(r);
        if (r.url.path.endsWith('/anything/quotes')) {
          return response(anythingJson(), 201);
        }
        if (r.url.path.endsWith('/anything/orders/any-1/confirm')) {
          return response(anythingJson(status: 'OPEN', version: 1), 201);
        }
        return common(r);
      });
      await t.pumpWidget(
        host(
          Builder(
            builder: (context) => Scaffold(
              body: Center(
                child: FilledButton(
                  onPressed: () async => popped = await Navigator.push<String>(
                    context,
                    MaterialPageRoute(
                      builder: (_) => AnythingRequestScreen(api: api),
                    ),
                  ),
                  child: const Text('open'),
                ),
              ),
            ),
          ),
        ),
      );
      await t.tap(find.text('open'));
      await t.pumpAndSettle();

      // Step 1: nothing written yet, so "next" waits.
      expect(
        find.text('خطوة 1 من 3: محتاج إيه؟'),
        findsNothing,
        reason: 'the label is for screen readers',
      );
      final next = find.widgetWithText(FilledButton, 'التالي');
      expect(t.widget<FilledButton>(next).onPressed, isNull);
      await t.enterText(find.byType(TextField).first, 'عيش بلدي');
      await t.tap(find.byTooltip('زوّد العدد'));
      await t.tap(find.text('لبن'));
      await t.pump();
      expect(t.widget<FilledButton>(next).onPressed, isNotNull);
      await t.tap(next);
      await t.pumpAndSettle();

      // Step 2: the saved address and the first vehicle are chosen; pick a limit.
      expect(find.text('البيت'), findsOneWidget);
      await t.tap(find.text(egp(50000)));
      await t.tap(find.widgetWithText(FilledButton, 'احسب سعر التوصيل'));
      await t.pumpAndSettle();
      final quote = sent.single;
      expect(quote.headers['Idempotency-Key'], isNotEmpty);
      final body = jsonDecode(quote.body) as Map;
      expect(body['items'], [
        {'text': 'عيش بلدي', 'qty': 2},
        {'text': 'لبن', 'qty': 1},
      ]);
      expect(body['maxGoodsPiasters'], 50000);
      expect(body['vehicleType'], 'MOTORCYCLE');
      expect(body['destinationLat'], 30.06);
      expect(
        body.containsKey('storeLat'),
        isFalse,
        reason: 'any nearby shop: no pin',
      );

      // Step 3: the fixed fee and the most the customer can pay; confirm waits for the check.
      expect(find.text(egp(1100)), findsOneWidget);
      expect(find.text(egp(21100)), findsOneWidget);
      final confirm = find.widgetWithText(FilledButton, 'أكّد الطلب');
      expect(t.widget<FilledButton>(confirm).onPressed, isNull);
      await t.tap(find.byType(Checkbox));
      await t.pump();
      await t.tap(confirm);
      await t.pumpAndSettle();
      expect(jsonDecode(sent.last.body), {
        'expectedVersion': 0,
        'restrictedConsent': true,
      });
      expect(popped, 'any-1');
    },
  );

  testWidgets('an own spending limit is read in the digits of any keyboard', (
    t,
  ) async {
    t.view.physicalSize = const Size(420, 1400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    Map<String, dynamic>? quote;
    final api = await logged((r) async {
      if (r.url.path.endsWith('/anything/quotes')) {
        quote = jsonDecode(r.body) as Map<String, dynamic>;
        return response(anythingJson(), 201);
      }
      return common(r);
    });
    await t.pumpWidget(host(AnythingRequestScreen(api: api)));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).first, 'عيش بلدي');
    await t.pump();
    await t.tap(find.widgetWithText(FilledButton, 'التالي'));
    await t.pumpAndSettle();
    await t.tap(find.text('مبلغ تاني'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).last, '٣٥٠');
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(FilledButton, 'احسب سعر التوصيل'));
    await t.pumpAndSettle();
    expect(quote?['maxGoodsPiasters'], 35000);
  });

  testWidgets('the next step stays over the keyboard', (t) async {
    t.view.physicalSize = const Size(360, 640);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final api = await logged(common);
    await t.pumpWidget(host(AnythingRequestScreen(api: api)));
    await t.pumpAndSettle();
    t.view.viewInsets = const FakeViewPadding(bottom: 280);
    await t.enterText(find.byType(TextField).first, 'عيش بلدي');
    await t.pumpAndSettle();
    final next = find.widgetWithText(FilledButton, 'التالي');
    expect(t.getRect(next).bottom, lessThanOrEqualTo(640 - 280));
    await t.tap(next);
    await t.pumpAndSettle();
    expect(find.text('احسب سعر التوصيل'), findsOneWidget);
  });

  testWidgets('the shop is marked where the customer touches, not before', (
    t,
  ) async {
    const home = LatLng(30.06, 31.34);
    LatLng? chosen;
    await t.pumpWidget(
      host(
        Builder(
          builder: (context) => TextButton(
            onPressed: () async => chosen = await Navigator.push<LatLng>(
              context,
              MaterialPageRoute(
                builder: (_) => StorePinScreen(start: home, current: chosen),
              ),
            ),
            child: const Text('افتح'),
          ),
        ),
      ),
    );
    await t.tap(find.text('افتح'));
    await t.pumpAndSettle();
    final done = find.widgetWithText(FilledButton, 'ده مكان المحل');
    final pin = find.byIcon(Icons.location_on);
    expect(pin, findsNothing, reason: 'the map opens at the customer');
    expect(t.widget<FilledButton>(done).onPressed, isNull);

    final finger = t.getCenter(find.byType(FlutterMap)) + const Offset(60, -80);
    await t.tapAt(finger);
    // The map first waits to see whether this is the first half of a double tap.
    await t.pump(const Duration(milliseconds: 300));
    final drawn = t.getRect(pin);
    final tip = Offset(drawn.center.dx, drawn.top + drawn.height * 22 / 24);
    expect((tip - finger).distance, lessThan(1));
    await t.tap(done);
    await t.pumpAndSettle();
    expect(chosen!.latitude, greaterThan(home.latitude));
    expect(chosen!.longitude, greaterThan(home.longitude));

    await t.tap(find.text('افتح'));
    await t.pumpAndSettle();
    expect(pin, findsOneWidget, reason: 'the shop as chosen before');
    expect(t.widget<FilledButton>(done).onPressed, isNotNull);
  });

  testWidgets('a forbidden request says why, in plain words', (t) async {
    t.view.physicalSize = const Size(420, 1400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final api = await logged((r) async {
      if (r.url.path.endsWith('/anything/quotes')) {
        return response({'statusCode': 422, 'message': 'x'}, 422);
      }
      return common(r);
    });
    await t.pumpWidget(host(AnythingRequestScreen(api: api)));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).first, 'علبة سجاير');
    await t.pump();
    await t.tap(find.widgetWithText(FilledButton, 'التالي'));
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(FilledButton, 'احسب سعر التوصيل'));
    await t.pumpAndSettle();
    expect(find.text(anythingForbiddenMessage), findsOneWidget);
  });

  testWidgets('the customer answers a request to spend more, once', (t) async {
    t.view.physicalSize = const Size(420, 1400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final sent = <Map>[];
    var answered = false;
    final asking = anythingJson(
      status: 'ACCEPTED',
      version: 3,
      extra: {
        'rider': {'name': 'أحمد', 'vehicleType': 'MOTORCYCLE'},
        'requestedGoodsPiasters': 25000,
        'requestedNote': 'الجبنة غليت',
        'canAnswerBudget': true,
      },
    );
    final api = await logged((r) async {
      if (r.url.path.endsWith('/anything/orders/any-1/budget')) {
        sent.add(jsonDecode(r.body) as Map);
        answered = true;
        return response(
          anythingJson(
            status: 'ACCEPTED',
            version: 4,
            extra: {'maxGoodsPiasters': 25000, 'maxToPayPiasters': 26100},
          ),
          201,
        );
      }
      if (r.url.path.endsWith('/anything/orders/any-1')) {
        return response(
          answered
              ? anythingJson(
                  status: 'ACCEPTED',
                  version: 4,
                  extra: {'maxGoodsPiasters': 25000},
                )
              : asking,
        );
      }
      return common(r);
    });
    await t.pumpWidget(host(AnythingOrderScreen(api: api, id: 'any-1')));
    await t.pumpAndSettle();
    expect(find.textContaining('الجبنة غليت'), findsOneWidget);
    await t.tap(find.text('موافق'));
    await t.pumpAndSettle();
    expect(sent, [
      {'approve': true},
    ]);
    expect(find.text('موافق'), findsNothing);
    expect(find.text('لحد ${egp(25000)}'), findsOneWidget);
  });

  testWidgets(
    'after the purchase the receipt shows, and cancelling goes to support',
    (t) async {
      t.view.physicalSize = const Size(420, 1600);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final bought = anythingJson(
        status: 'PURCHASED',
        version: 5,
        extra: {
          'rider': {'name': 'أحمد', 'vehicleType': 'MOTORCYCLE'},
          'receiptPiasters': 23450,
          'toPayPiasters': 24550,
          'hasReceiptImage': true,
        },
      );
      final cancels = <Map>[];
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/orders/any-1/cancel')) {
          cancels.add(jsonDecode(r.body) as Map);
          return response({
            'id': 'any-1',
            'status': 'PURCHASED',
            'needsSupport': true,
          }, 201);
        }
        if (r.url.path.endsWith('/anything/orders/any-1')) {
          return response(bought);
        }
        return common(r);
      });
      await t.pumpWidget(host(AnythingOrderScreen(api: api, id: 'any-1')));
      await t.pumpAndSettle();
      expect(find.text('هتدفع كاش'), findsOneWidget);
      expect(find.text(egp(24550)), findsOneWidget);
      expect(find.text('شوف صورة الفاتورة'), findsOneWidget);
      expect(find.text('المندوب ملقاهاش'), findsOneWidget);
      expect(find.text('إلغاء الطلب'), findsNothing);
      await t.tap(find.text('اطلب إلغاء من خدمة العملاء'));
      await t.pumpAndSettle();
      await t.enterText(find.byType(TextField).last, 'اتأخر');
      await t.tap(find.text('إرسال'));
      await t.pumpAndSettle();
      expect(cancels, [
        {'reason': 'اتأخر'},
      ]);
      expect(
        find.text('بعتنا طلبك لخدمة العملاء، وهيتواصلوا معاك.'),
        findsOneWidget,
      );
    },
  );

  testWidgets('a receipt photo deleted after its keeping period says so', (
    t,
  ) async {
    t.view.physicalSize = const Size(420, 1600);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final done = anythingJson(
      status: 'DELIVERED',
      version: 7,
      extra: {
        'rider': {'name': 'أحمد', 'vehicleType': 'MOTORCYCLE'},
        'receiptPiasters': 23450,
        'toPayPiasters': 24550,
        'hasReceiptImage': true,
        'receiptImageDeletedAt': '2026-12-01T03:00:00.000Z',
      },
    );
    final api = await logged((r) async {
      if (r.url.path.endsWith('/anything/orders/any-1')) return response(done);
      return common(r);
    });
    await t.pumpWidget(host(AnythingOrderScreen(api: api, id: 'any-1')));
    await t.pumpAndSettle();
    expect(find.text('شوف صورة الفاتورة'), findsNothing);
    expect(
      find.text(
        'صورة الفاتورة اتمسحت بعد انتهاء مدة حفظها. المبلغ متسجل زي ما هو.',
      ),
      findsOneWidget,
    );
    expect(find.text(egp(24550)), findsOneWidget);
  });

  testWidgets(
    'while the Rider holds the request the customer can follow them, and only then',
    (t) async {
      t.view.physicalSize = const Size(420, 1600);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      var status = 'OPEN';
      final tracked = <String>[];
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/orders/any-1/tracking')) {
          tracked.add(r.url.path);
          return response({
            'orderId': 'any-1',
            'kind': 'ANYTHING',
            'mode': 'LIVE',
            'state': 'ON_THE_WAY',
            'vehicleType': 'MOTORCYCLE',
            'rider': {
              'lat': 30.055,
              'lng': 31.335,
              'obtainedAt': DateTime.now().toUtc().toIso8601String(),
            },
            'lastLocationAt': DateTime.now().toUtc().toIso8601String(),
            'destination': {'lat': 30.06, 'lng': 31.34},
            'pickups': [
              {'lat': 30.05, 'lng': 31.33, 'title': 'بقالة الحاج'},
            ],
            'stopsBeforeYou': null,
            'eta': null,
            'etaState': 'UNKNOWN',
            'pollAfterSeconds': 10,
            'checkedAt': DateTime.now().toUtc().toIso8601String(),
          });
        }
        if (r.url.path.endsWith('/anything/orders/any-1')) {
          return response(
            anythingJson(
              status: status,
              version: 2,
              extra: {
                if (status != 'OPEN')
                  'rider': {'name': 'أحمد', 'vehicleType': 'MOTORCYCLE'},
              },
            ),
          );
        }
        return common(r);
      });
      await t.pumpWidget(host(AnythingOrderScreen(api: api, id: 'any-1')));
      await t.pumpAndSettle();
      expect(find.text('تابع المندوب'), findsNothing, reason: 'no Rider yet');
      expect(find.text('قيّم المندوب'), findsNothing);
      status = 'ACCEPTED';
      await t.tap(find.byTooltip('تحديث'));
      await t.pumpAndSettle();
      final entry = find.text('تابع المندوب');
      expect(entry, findsOneWidget);
      expect(
        t
            .getSize(
              find.ancestor(of: entry, matching: find.byType(InkWell)).first,
            )
            .height,
        greaterThanOrEqualTo(48),
      );
      await t.tap(entry);
      await t.pumpAndSettle();
      expect(tracked, ['/api/anything/orders/any-1/tracking']);
      expect(find.text('تتبع المندوب'), findsOneWidget);
      expect(find.textContaining('المندوب في الطريق'), findsOneWidget);
      expect(find.textContaining('بقالة الحاج'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
      await t.pump(const Duration(minutes: 1));
    },
  );

  testWidgets(
    'a delivered request offers to rate its Rider, not to follow them',
    (t) async {
      t.view.physicalSize = const Size(420, 1600);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final puts = <Map>[];
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/orders/any-1/reviews')) {
          return response({
            'orderId': 'any-1',
            'open': true,
            'items': [
              {
                'kind': 'RIDER',
                'subjectId': 'rider-1',
                'name': 'المندوب',
                'review': null,
                'canReview': true,
              },
            ],
          });
        }
        if (r.url.path.endsWith(
          '/anything/orders/any-1/reviews/RIDER/rider-1',
        )) {
          puts.add(jsonDecode(r.body) as Map);
          return response({'id': 'rv1', 'version': 0, 'rating': 5});
        }
        if (r.url.path.endsWith('/anything/orders/any-1')) {
          return response(
            anythingJson(
              status: 'DELIVERED',
              version: 7,
              extra: {
                'rider': {'name': 'أحمد', 'vehicleType': 'MOTORCYCLE'},
                'receiptPiasters': 15000,
                'toPayPiasters': 16100,
                'receiptAnswer': 'CONFIRMED',
                'canAnswerReceipt': false,
              },
            ),
          );
        }
        return common(r);
      });
      await t.pumpWidget(host(AnythingOrderScreen(api: api, id: 'any-1')));
      await t.pumpAndSettle();
      expect(find.text('تابع المندوب'), findsNothing);
      await t.tap(find.text('قيّم المندوب'));
      await t.pumpAndSettle();
      await t.tap(find.bySemanticsLabel('5 من 5 نجوم'));
      await t.pump();
      await t.tap(find.widgetWithText(FilledButton, 'ابعت التقييم'));
      await t.pumpAndSettle();
      expect(puts, [
        {'rating': 5},
      ]);
      expect(find.text('التقييم اتسجل. شكرًا ليك.'), findsOneWidget);
    },
  );

  testWidgets(
    'an accepted request offers a chat with the Rider, with its unread count',
    (t) async {
      t.view.physicalSize = const Size(420, 1600);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final paths = <String>[];
      final api = await logged((r) async {
        paths.add('${r.method} ${r.url.path}');
        if (r.url.path.endsWith('/anything/orders/any-1/chat/read')) {
          return response({'acknowledged': true}, 201);
        }
        if (r.url.path.endsWith('/anything/orders/any-1/chat')) {
          return response({
            'items': [
              {
                'id': 'm1',
                'sequence': 7,
                'senderRole': 'RIDER',
                'body': 'أنا في المخبز دلوقتي',
                'kind': 'TEXT',
                'createdAt': '2026-12-12T10:00:00.000Z',
                'createdAtCairo': '12/12/2026, 12:00 م',
                'mine': false,
                'fromStaff': false,
              },
            ],
            'kind': 'ANYTHING',
            'closed': false,
            'blocked': false,
            'held': false,
            'moderated': false,
            'unreadCount': 1,
            'peerReadSequence': 0,
            'nextBefore': null,
            'staffCanRead': false,
          });
        }
        if (r.url.path.endsWith('/chats')) {
          expect(r.url.queryParameters['orderId'], 'any-1');
          return response({
            'items': [
              {
                'orderId': 'any-1',
                'channel': 'anything',
                'kind': 'ANYTHING',
                'shopName': null,
                'closed': false,
                'isSandbox': false,
                'unread': 2,
                'last': null,
              },
            ],
            'unreadTotal': 2,
          });
        }
        if (r.url.path.endsWith('/anything/orders/any-1')) {
          return response(
            anythingJson(
              status: 'ACCEPTED',
              version: 2,
              extra: {
                'rider': {'name': 'أحمد', 'vehicleType': 'MOTORCYCLE'},
                'canChat': true,
              },
            ),
          );
        }
        return common(r);
      });
      await t.pumpWidget(host(AnythingOrderScreen(api: api, id: 'any-1')));
      await t.pumpAndSettle();
      final tile = find.widgetWithText(LinkTile, 'كلّم المندوب');
      expect(tile, findsOneWidget);
      expect(find.text('2 رسالة جديدة'), findsOneWidget);
      expect(t.getSize(tile).height, greaterThanOrEqualTo(48));
      await t.tap(tile);
      await t.pumpAndSettle();
      expect(find.text('المندوب • اطلب أي حاجة ABC123'), findsOneWidget);
      expect(find.text('أنا في المخبز دلوقتي'), findsOneWidget);
      expect(paths, contains('GET /api/anything/orders/any-1/chat'));
      expect(paths, contains('POST /api/anything/orders/any-1/chat/read'));
      // Leaving the conversation stops its refresh.
      Navigator.of(t.element(find.byType(ChatScreen))).pop();
      await t.pumpAndSettle();
      expect(tile, findsOneWidget);
    },
  );

  testWidgets('no chat entry before a Rider accepts or once it is closed', (
    t,
  ) async {
    for (final (status, rider) in [('OPEN', false), ('DELIVERED', true)]) {
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/orders/any-1')) {
          return response(
            anythingJson(
              status: status,
              extra: {
                if (rider)
                  'rider': {'name': 'أحمد', 'vehicleType': 'MOTORCYCLE'},
                'canChat': false,
              },
            ),
          );
        }
        return common(r);
      });
      await t.pumpWidget(host(AnythingOrderScreen(api: api, id: 'any-1')));
      await t.pumpAndSettle();
      expect(find.text('كلّم المندوب'), findsNothing, reason: status);
    }
  });

  testWidgets(
    'a price that ran out is asked for again, and confirmed only after a new look',
    (t) async {
      // A short phone: the button is at the bottom, and what went wrong is written at the top.
      t.view.physicalSize = const Size(400, 560);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      // One key is one answer for ever, as in the service.
      final byKey = <String, Map<String, dynamic>>{};
      final confirms = <http.Request>[];
      String? popped;
      final api = await logged((r) async {
        final path = r.url.path;
        if (path.endsWith('/anything/quotes')) {
          final key = r.headers['Idempotency-Key']!;
          return response(
            byKey[key] ??= anythingJson(
              extra: {
                'id': 'quote-${byKey.length + 1}',
                'feePiasters': 1100 + byKey.length * 100,
              },
            ),
            201,
          );
        }
        if (path.endsWith('/confirm')) {
          confirms.add(r);
          return path.contains('quote-1')
              ? response({'statusCode': 404, 'message': 'Not Found'}, 404)
              : response(anythingJson(status: 'OPEN', version: 1), 201);
        }
        return common(r);
      });
      addTearDown(api.close);
      await t.pumpWidget(host(_opener(api, (id) => popped = id)));
      await _toPrice(t);
      expect(byKey, hasLength(1));
      await _confirm(t);
      expect(byKey, hasLength(2), reason: 'a new question, so a new price');
      expect(
        find.text('السعر اتحدّث. راجعه وأكّد تاني.').hitTestable(),
        findsOneWidget,
        reason: 'the page jumped up to say so',
      );
      expect(
        t.widget<FilledButton>(_confirmButton).onPressed,
        isNull,
        reason: 'the new price waits for a new check',
      );
      expect(popped, isNull);
      await t.scrollUntilVisible(
        find.text(egp(1200)),
        150,
        scrollable: find.byType(Scrollable).first,
      );
      await _confirm(t);
      expect(popped, 'any-1');
      expect(confirms.map((r) => r.url.path), [
        '/api/anything/orders/quote-1/confirm',
        '/api/anything/orders/quote-2/confirm',
      ]);
      expect(
        confirms.map((r) => r.headers['Idempotency-Key']).toSet(),
        hasLength(2),
      );
    },
  );

  testWidgets(
    'without a new price the customer is back at «احسب سعر التوصيل»',
    (t) async {
      _phone(t);
      var quotes = 0;
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/quotes')) {
          return ++quotes == 1
              ? response(anythingJson(), 201)
              : response({'message': 'x'}, 503);
        }
        if (r.url.path.endsWith('/confirm')) {
          return response({'message': 'Price changed'}, 409);
        }
        return common(r);
      });
      addTearDown(api.close);
      await t.pumpWidget(host(AnythingRequestScreen(api: api)));
      await _toPrice(t);
      await _confirm(t);
      expect(t.takeException(), isNull);
      expect(quotes, 2);
      expect(
        find.byType(Notice),
        findsWidgets,
        reason: 'it says what happened',
      );
      expect(_confirmButton, findsNothing, reason: 'the old price is gone');
      expect(
        t.widget<FilledButton>(_priceButton).onPressed,
        isNotNull,
        reason: 'the list is kept and can be priced again',
      );
    },
  );

  testWidgets('a refusal that is not about the price gives its own reason', (
    t,
  ) async {
    for (final (message, shown) in [
      (
        'New orders are paused on this account; contact support',
        'الطلبات الجديدة موقوفة على حسابك. كلّم خدمة العملاء.',
      ),
      ('Too many open requests', openOrdersLimitMessage),
    ]) {
      _phone(t);
      var quotes = 0;
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/quotes')) {
          quotes++;
          return response(anythingJson(), 201);
        }
        if (r.url.path.endsWith('/confirm')) {
          return response({'message': message}, 409);
        }
        return common(r);
      });
      await t.pumpWidget(
        host(AnythingRequestScreen(key: ValueKey(message), api: api)),
      );
      await _toPrice(t);
      await _confirm(t);
      expect(find.text(shown), findsOneWidget, reason: message);
      expect(quotes, 1, reason: 'a new price would not help');
      expect(_confirmButton, findsOneWidget);
      api.close();
    }
  });

  testWidgets(
    'the phone\'s back button goes one step back and keeps the list',
    (t) async {
      _phone(t);
      var left = 0;
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/quotes')) {
          return response(anythingJson(), 201);
        }
        return common(r);
      });
      addTearDown(api.close);
      await t.pumpWidget(host(_opener(api, (_) => left++)));
      await _toPrice(t);
      expect(_confirmButton, findsOneWidget);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(_priceButton, findsOneWidget, reason: 'step 3 back to step 2');
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(
        find.text('عيش بلدي'),
        findsOneWidget,
        reason: 'step 1, as written',
      );
      expect(left, 0);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(left, 1, reason: 'the first step leaves the page');
      expect(find.byType(AnythingRequestScreen), findsNothing);
    },
  );

  testWidgets('a vehicle with a lower limit brings the chosen amount down', (
    t,
  ) async {
    for (final (most, chosen) in [(30000, 20000), (5000, 5000)]) {
      _phone(t);
      Map? sent;
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/quotes')) {
          sent = jsonDecode(r.body) as Map;
          return response(anythingJson(), 201);
        }
        return common(
          r,
          status: {
            ..._status,
            'vehicles': [
              {'vehicleType': 'CAR', 'maxGoodsPiasters': 200000},
              {'vehicleType': 'BICYCLE', 'maxGoodsPiasters': most},
            ],
          },
        );
      });
      await t.pumpWidget(
        host(AnythingRequestScreen(key: ValueKey(most), api: api)),
      );
      await _toStepTwo(t);
      await t.tap(find.text(egp(50000)));
      await t.pump();
      await t.tap(find.text(liveVehicles['BICYCLE']!));
      await t.pumpAndSettle();
      expect(find.text(egp(50000)), findsNothing, reason: 'above the limit');
      final chip = find.widgetWithText(ChoiceChip, egp(chosen));
      expect(t.widget<ChoiceChip>(chip).selected, isTrue);
      await t.tap(_priceButton);
      await t.pumpAndSettle();
      expect(sent?['maxGoodsPiasters'], chosen);
      expect(sent?['vehicleType'], 'BICYCLE');
      api.close();
    }
  });

  testWidgets(
    'the vehicle is named also when there is one, and nobody online with it is said',
    (t) async {
      _phone(t);
      final api = await logged(
        (r) => common(
          r,
          status: {
            ..._status,
            'vehicles': [
              {'vehicleType': 'TUKTUK', 'maxGoodsPiasters': 200000},
            ],
            'onlineVehicles': ['CAR'],
          },
        ),
      );
      await t.pumpWidget(host(AnythingRequestScreen(api: api)));
      await _toStepTwo(t);
      expect(find.text('المندوب يجي بإيه؟'), findsOneWidget);
      final pill = t.widget<ChoicePill>(find.byType(ChoicePill));
      expect((pill.label, pill.selected), ('توك توك', true));
      expect(find.textContaining('مفيش توك توك متصل دلوقتي'), findsOneWidget);
      api.close();
    },
  );

  testWidgets('a request changes at the moment the service says so', (t) async {
    final line = Line.open();
    var status = 'OPEN';
    final api = await logged(
      (r) async => r.url.path.endsWith('/anything/orders/any-1')
          ? response(anythingJson(status: status))
          : response({'items': []}),
    );
    await t.pumpWidget(host(AnythingOrderScreen(api: api, id: 'any-1')));
    await t.pumpAndSettle();
    expect(find.text('تابع المندوب'), findsNothing);
    status = 'ACCEPTED';
    line.change();
    await t.pumpAndSettle();
    expect(find.text('تابع المندوب'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('a first read that failed can be tried again', (t) async {
    _phone(t);
    var down = true;
    final api = await logged(
      (r) async => down ? response({'message': 'x'}, 502) : common(r),
    );
    addTearDown(api.close);
    await t.pumpWidget(host(AnythingRequestScreen(api: api)));
    await t.pumpAndSettle();
    expect(find.text('التالي'), findsNothing);
    down = false;
    await t.tap(find.text('جرّب تاني'));
    await t.pumpAndSettle();
    expect(find.text('التالي'), findsOneWidget);
    expect(find.text('جرّب تاني'), findsNothing);
  });

  testWidgets('a request that staff cancelled shows the reason they wrote', (
    t,
  ) async {
    _phone(t);
    for (final (by, reason, shown) in [
      ('STAFF', 'المحل قفل بدري', true),
      ('RESTRICTED', 'restricted goods', false),
      ('CUSTOMER', 'غيّرت رأيي', false),
      ('STAFF', 'Customer refused the bought goods: رد الأسعار', false),
    ]) {
      final api = await logged((r) async {
        if (r.url.path.endsWith('/anything/orders/any-1')) {
          return response(
            anythingJson(
              status: 'CANCELLED',
              version: 4,
              extra: {'cancelledBy': by, 'cancelReason': reason},
            ),
          );
        }
        return common(r);
      });
      await t.pumpWidget(
        host(AnythingOrderScreen(key: ValueKey(reason), api: api, id: 'any-1')),
      );
      await t.pumpAndSettle();
      expect(
        find.text('السبب: \u2068$reason\u2069'),
        shown ? findsOneWidget : findsNothing,
        reason: '$by $reason',
      );
      expect(find.textContaining('refused'), findsNothing);
      await t.pumpWidget(const SizedBox());
      api.close();
    }
  });

  test('a price that was never confirmed is not one of the requests', () async {
    final api = await logged(
      (_) async => response([
        anythingJson(),
        anythingJson(status: 'OPEN', version: 1, extra: {'id': 'any-2'}),
      ]),
    );
    addTearDown(api.close);
    expect((await api.anythingOrders()).map((o) => o.id), ['any-2']);
  });

  testWidgets('a notice about a request opens the request', (t) async {
    _phone(t);
    final read = <String>[];
    final api = await logged((r) async {
      if (r.url.path.endsWith('/notifications')) {
        expect(r.url.queryParameters['anything'], '1');
        return response({
          'items': [
            {
              'id': 'n1',
              'kind': 'ANYTHING_BUDGET_REQUEST',
              'resourceType': 'ANYTHING',
              'anythingOrderId': 'any-1',
              'title': 'المندوب بيطلب يزوّد حد المشتريات',
              'channel': 'anything',
              'read': false,
              'createdAt': '2026-12-17T13:05:00.000Z',
            },
          ],
          'nextBefore': null,
        });
      }
      if (r.url.path.endsWith('/read')) {
        read.add(r.url.path);
        return response({'read': true}, 201);
      }
      if (r.url.path.endsWith('/anything/orders/any-1')) {
        return response(anythingJson(status: 'OPEN', version: 1));
      }
      return common(r);
    });
    await t.pumpWidget(
      host(
        Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => openNotifications(context, api),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    await t.tap(find.text('المندوب بيطلب يزوّد حد المشتريات'));
    await t.pumpAndSettle();
    expect(find.byType(AnythingOrderScreen), findsOneWidget);
    expect(find.textContaining('ABC123'), findsWidgets);
    expect(read, ['/api/notifications/n1/read']);
    await t.pumpWidget(const SizedBox());
    api.close();
  });
}

void _phone(WidgetTester t) {
  t.view.physicalSize = const Size(420, 1600);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
}

final _priceButton = find.widgetWithText(FilledButton, 'احسب سعر التوصيل');
final _confirmButton = find.widgetWithText(FilledButton, 'أكّد الطلب');

/// Writes one item and goes to the second step; opens the request first when [_opener] is on the screen.
Future<void> _toStepTwo(WidgetTester t) async {
  await t.pumpAndSettle();
  if (find.text('open').evaluate().isNotEmpty) {
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
  }
  await t.enterText(find.byType(TextField).first, 'عيش بلدي');
  await t.pump();
  await t.tap(find.widgetWithText(FilledButton, 'التالي'));
  await t.pumpAndSettle();
}

Future<void> _toPrice(WidgetTester t) async {
  await _toStepTwo(t);
  await t.tap(_priceButton);
  await t.pumpAndSettle();
}

Future<void> _confirm(WidgetTester t) async {
  await t.scrollUntilVisible(
    find.byType(Checkbox),
    150,
    scrollable: find.byType(Scrollable).first,
  );
  await t.pumpAndSettle();
  await t.tap(find.byType(Checkbox));
  await t.pump();
  await t.tap(_confirmButton);
  await t.pumpAndSettle();
}

/// A page that opens the request screen over itself, and says when it is left.
Widget _opener(TayarakApi api, void Function(String?) onLeft) => Builder(
  builder: (context) => Scaffold(
    body: TextButton(
      onPressed: () async => onLeft(
        await Navigator.push<String>(
          context,
          MaterialPageRoute(builder: (_) => AnythingRequestScreen(api: api)),
        ),
      ),
      child: const Text('open'),
    ),
  ),
);
