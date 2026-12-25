import 'dart:convert';

import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/rider_anything.dart';

import 'pages.dart';

http.Response reply(dynamic value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Map<String, dynamic> request(
  String status, {
  int version = 1,
  Map<String, dynamic> extra = const {},
}) => {
  'id': 'any-1',
  'code': 'ABC123',
  'status': status,
  'version': version,
  'items': [
    {'text': 'عيش بلدي', 'qty': 10, 'unavailable': false},
    {
      'text': 'جبنة رومي ربع كيلو من النوع القديم الأصلي',
      'qty': 1,
      'unavailable': false,
    },
  ],
  'storeName': 'بقالة الحاج محمود الكبيرة في أول الشارع',
  'storeLat': 30.05,
  'storeLng': 31.33,
  'notes': 'لو مفيش رومي هات أي جبنة صفرا',
  'destinationText': 'البيت • شارع تجريبي طويل 125، الدور السابع',
  'destinationLat': 30.06,
  'destinationLng': 31.34,
  'vehicleType': 'MOTORCYCLE',
  'routeMeters': 1960,
  'feePiasters': 1100,
  'maxGoodsPiasters': 20000,
  'requestedGoodsPiasters': null,
  'receiptPiasters': null,
  'hasReceiptImage': false,
  'customerName': 'سارة',
  'earningsPiasters': 880,
  'commissionPiasters': 220,
  'distanceMeters': 640,
  ...extra,
};

/// The rest of «الطلبات» for an online Rider with no other work.
http.Response? page(String path) => switch (path) {
  '/api/rider/self' => reply({
    'activeMasterOrderCount': 0,
    'rider': {'status': 'ACTIVE', 'online': true, 'vehicleType': 'MOTORCYCLE'},
    'offers': [],
  }),
  '/api/rider/route' => reply({'route': null, 'geometryState': 'NO_ROUTE'}),
  '/api/live/rides/rider' || '/api/custody-capabilities' => reply({}, 404),
  _ => null,
};

/// «الطلبات» with what [api] offers.
Future<void> home(WidgetTester t, TayarakApi api, {double scale = 1}) async {
  await t.pumpWidget(
    host(
      ConnectedRider(key: ValueKey(api), client: api),
      scale: scale,
    ),
  );
  await t.pumpAndSettle();
  await readPage(t);
  await t.pumpAndSettle();
}

/// A signed-in synthetic Rider whose every call goes to [handler]; [sent] keeps the writes.
Future<TayarakApi> rider(
  Future<http.Response> Function(http.Request) handler,
  List<http.Request> sent,
) async {
  final api = TayarakApi(
    base: Uri.parse('https://api.example.com/api/'),
    transport: MockClient((r) async {
      if (r.url.path.endsWith('login')) {
        return reply({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (r.url.path.endsWith('me')) {
        return reply({
          'id': 'rider',
          'displayName': 'مندوب تجريبي',
          'role': 'RIDER',
        });
      }
      if (r.method == 'POST') sent.add(r);
      return page(r.url.path) ?? await handler(r);
    }),
  );
  await api.login(
    '+10000000000000',
    'synthetic test password',
    requiredRole: 'RIDER',
  );
  return api;
}

Widget host(Widget child, {double scale = 1}) => MaterialApp(
  theme: tayarakTheme(),
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  builder: (context, page) => MediaQuery(
    data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
    child: page!,
  ),
  home: child,
);

void main() {
  test('receipt amounts are read as whole piasters', () {
    expect(piastersOf('234.5'), 23450);
    expect(piastersOf('234.50'), 23450);
    expect(piastersOf('12'), 1200);
    for (final bad in ['', '0', '1.234', 'abc', '-5', '12..3']) {
      expect(piastersOf(bad), isNull, reason: bad);
    }
  });

  testWidgets(
    'takes a request from the list, which says how much cash it needs',
    (t) async {
      t.view.physicalSize = const Size(420, 1400);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final sent = <http.Request>[];
      var taken = false;
      final api = await rider((r) async {
        final path = r.url.path;
        if (path.endsWith('/anything/rider/board')) {
          return reply({
            'reason': null,
            'mine': [if (taken) request('ACCEPTED', version: 2)],
            'open': [if (!taken) request('OPEN')],
          });
        }
        if (path.endsWith('/anything/rider/orders/any-1/accept')) {
          taken = true;
          return reply(request('ACCEPTED', version: 2), 201);
        }
        if (path.endsWith('/anything/orders/any-1')) {
          return reply(request('ACCEPTED', version: 2));
        }
        return reply({});
      }, sent);
      await home(t, api);
      expect(find.text(egp(880)), findsOneWidget, reason: 'earnings');
      expect(
        find.text(egp(20000)),
        findsOneWidget,
        reason: 'cash the Rider may spend',
      );
      expect(find.textContaining('بعيد عنك 640 متر'), findsOneWidget);
      expect(find.textContaining('هتشتري من فلوسك'), findsOneWidget);
      await t.tap(find.text('اقبل الطلب'));
      await t.pumpAndSettle();
      expect(jsonDecode(sent.single.body), {'expectedVersion': 1});
      expect(sent.single.headers['Idempotency-Key'], isNotEmpty);
      expect(
        find.text('صوّر الفاتورة'),
        findsOneWidget,
        reason: 'the work screen opened',
      );
      // Back on «الطلبات»: the request in hand is there, and leads to its screen again.
      Navigator.of(t.element(find.byType(RiderAnythingOrderScreen))).pop();
      await t.pumpAndSettle();
      expect(find.text('طلب «اطلب أي حاجة» اللي معاك'), findsOneWidget);
      expect(find.text('اقبل الطلب'), findsNothing);
      await t.tap(find.text('كمّل الطلب'));
      await t.pumpAndSettle();
      expect(find.byType(RiderAnythingOrderScreen), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('«مش هقدر» takes the request off this Rider\'s list', (t) async {
    t.view.physicalSize = const Size(420, 1400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final sent = <http.Request>[];
    var declined = false;
    final api = await rider((r) async {
      if (r.url.path.endsWith('/anything/rider/board')) {
        return reply({
          'reason': null,
          'mine': [],
          'open': [if (!declined) request('OPEN')],
        });
      }
      declined = true;
      return reply({'id': 'any-1', 'declined': true}, 201);
    }, sent);
    await home(t, api);
    await t.tap(find.text('مش هقدر'));
    await t.pumpAndSettle();
    expect(sent.single.url.path, '/api/anything/rider/orders/any-1/decline');
    expect(jsonDecode(sent.single.body), isEmpty);
    expect(find.text('اقبل الطلب'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'records the purchase only with a photo and an amount within the limit',
    (t) async {
      t.view.physicalSize = const Size(420, 1800);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final sent = <http.Request>[];
      final api = await rider((r) async {
        final path = r.url.path;
        if (path.endsWith('/receipt-image')) {
          return reply({'imageId': 'img-1', 'width': 800, 'height': 600}, 201);
        }
        if (path.endsWith('/purchase')) {
          return reply(
            request('PURCHASED', version: 3, extra: {'receiptPiasters': 18050}),
            201,
          );
        }
        if (path.endsWith('/anything/orders/any-1')) {
          return reply(request('ACCEPTED', version: 2));
        }
        return reply({});
      }, sent);
      final order = AnythingOrder.fromJson(request('ACCEPTED', version: 2));
      await t.pumpWidget(
        host(
          RiderAnythingOrderScreen(
            api: api,
            order: order,
            photo: () async => [0xFF, 0xD8, 1, 2, 3],
          ),
        ),
      );
      await t.pumpAndSettle();
      final bought = find.widgetWithText(FilledButton, 'سجّلت الشراء');
      expect(t.widget<FilledButton>(bought).onPressed, isNull);

      await t.enterText(find.byType(TextField), '250');
      await t.pump();
      expect(find.text('أكبر من حد العميل. اطلب زيادة الأول.'), findsOneWidget);
      // As an Arabic keyboard writes 180.5.
      await t.enterText(find.byType(TextField), '١٨٠٫٥');
      await t.pump();
      expect(
        t.widget<FilledButton>(bought).onPressed,
        isNull,
        reason: 'no photo yet',
      );

      await t.tap(find.text('صوّر الفاتورة'));
      await t.pumpAndSettle();
      final upload = sent.single;
      expect(upload.headers['Content-Type'], 'image/jpeg');
      expect(upload.bodyBytes, [0xFF, 0xD8, 1, 2, 3]);
      expect(find.text('صورة الفاتورة اتبعتت.'), findsOneWidget);

      await t.tap(find.widgetWithText(ChoicePill, 'مش موجود').last);
      await t.pump();
      await t.tap(bought);
      await t.pumpAndSettle();
      await t.tap(find.text('أيوه'));
      await t.pumpAndSettle();
      expect(jsonDecode(sent.last.body), {
        'receiptPiasters': 18050,
        'imageId': 'img-1',
        'unavailableItems': [1],
      });
      expect(find.text('حصّل من العميل'), findsOneWidget);
      expect(find.text(egp(19150)), findsWidgets, reason: 'receipt + fee');
    },
  );

  testWidgets('asks to spend more, in the digits of any keyboard', (t) async {
    t.view.physicalSize = const Size(420, 1800);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final sent = <http.Request>[];
    final order = request('ACCEPTED', version: 2);
    final api = await rider((r) async {
      if (r.url.path.endsWith('/budget-request')) {
        return reply({...order, 'requestedGoodsPiasters': 25050}, 201);
      }
      return reply(order);
    }, sent);
    await t.pumpWidget(
      host(
        RiderAnythingOrderScreen(
          api: api,
          order: AnythingOrder.fromJson(order),
          photo: () async => null,
        ),
      ),
    );
    await t.pumpAndSettle();
    await t.tap(find.text('محتاج أصرف أكتر'));
    await t.pumpAndSettle();
    await t.enterText(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.byType(TextField),
      ),
      '٢٥٠٫٥',
    );
    await t.tap(find.text('تمام'));
    await t.pumpAndSettle();
    expect(jsonDecode(sent.single.body), {'amountPiasters': 25050});
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('delivers by collecting exactly the receipt and the fee', (
    t,
  ) async {
    t.view.physicalSize = const Size(420, 1400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final sent = <http.Request>[];
    final bought = request(
      'PURCHASED',
      version: 3,
      extra: {'receiptPiasters': 18050, 'hasReceiptImage': true},
    );
    final api = await rider((r) async {
      if (r.url.path.endsWith('/delivery')) {
        return reply(request('DELIVERED', version: 4), 201);
      }
      if (r.url.path.endsWith('/anything/orders/any-1')) {
        return reply(bought);
      }
      return reply({});
    }, sent);
    await t.pumpWidget(
      host(
        Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => RiderAnythingOrderScreen(
                    api: api,
                    order: AnythingOrder.fromJson(bought),
                  ),
                ),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    await t.tap(find.text('سلّمت وحصّلت ${egp(19150)}'));
    await t.pumpAndSettle();
    await t.tap(find.text('أيوه'));
    await t.pumpAndSettle();
    expect(jsonDecode(sent.single.body), {
      'goodsPiasters': 18050,
      'feePiasters': 1100,
    });
    expect(
      find.text('open'),
      findsOneWidget,
      reason: 'back on the previous page',
    );
  });

  for (final status in ['OPEN', 'ACCEPTED', 'PURCHASED']) {
    testWidgets('$status screen fits a small phone at text size 2', (t) async {
      final handle = t.ensureSemantics();
      t.view.physicalSize = const Size(360, 780);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final row = request(
        status,
        extra: {
          'receiptPiasters': status == 'PURCHASED' ? 1234567 : null,
          'maxGoodsPiasters': 9999900,
        },
      );
      final api = await rider((r) async {
        if (r.url.path.endsWith('/anything/rider/board')) {
          return reply({
            'reason': null,
            'mine': [],
            'open': [row, row],
          });
        }
        return reply(row);
      }, []);
      if (status == 'OPEN') {
        await home(t, api, scale: 2);
      } else {
        await t.pumpWidget(
          host(
            RiderAnythingOrderScreen(
              api: api,
              order: AnythingOrder.fromJson(row),
            ),
            scale: 2,
          ),
        );
        await t.pumpAndSettle();
      }
      expect(t.takeException(), isNull);
      await expectLater(t, meetsGuideline(androidTapTargetGuideline));
      await expectLater(t, meetsGuideline(textContrastGuideline));
      handle.dispose();
    });
  }
  testWidgets(
    'a shop pinned without a name is on the map, before and after taking the request',
    (t) async {
      t.view.physicalSize = const Size(420, 1800);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      Map<String, dynamic> pinned(String status) =>
          request(status, extra: {'storeName': null, 'canChat': false});
      final api = await rider((r) async {
        if (r.url.path.endsWith('/anything/rider/board')) {
          return reply({
            'reason': null,
            'mine': [],
            'open': [
              pinned('OPEN'),
              request(
                'OPEN',
                extra: {'id': 'any-2', 'storeLat': null, 'storeLng': null},
              ),
            ],
          });
        }
        return reply(pinned('ACCEPTED'));
      }, []);
      void shows(List<(double, double)> places) => expect([
        for (final marker
            in t.widget<MarkerLayer>(find.byType(MarkerLayer)).markers)
          (marker.point.latitude, marker.point.longitude),
      ], unorderedEquals(places));
      const shop = (30.05, 31.33), customer = (30.06, 31.34);

      await home(t, api);
      expect(find.textContaining('محل متحدد'), findsOneWidget);
      expect(find.byType(FlutterMap), findsNothing, reason: 'short cards');
      // Only the request with a pinned shop offers its place.
      await t.tap(find.text('المكان على الخريطة'));
      await t.pumpAndSettle();
      // The customer's place shows after the Rider takes it, as with every other offer.
      shows([shop]);
      Navigator.of(t.element(find.byType(AnythingPlacesMap))).pop();
      await t.pumpAndSettle();

      await t.pumpWidget(
        host(
          RiderAnythingOrderScreen(
            key: const ValueKey('mine'),
            api: api,
            order: AnythingOrder.fromJson(pinned('ACCEPTED')),
          ),
        ),
      );
      await t.pumpAndSettle();
      shows([shop, customer]);
      await t.tap(find.bySemanticsLabel('المكان على الخريطة').first);
      await t.pumpAndSettle();
      expect(find.text('المكان على الخريطة'), findsOneWidget);
      shows([shop, customer]);
    },
  );

  testWidgets('requests that do not answer never hide the rest of the page', (
    t,
  ) async {
    var status = 200;
    final api = await rider(
      (r) async => status == 200
          ? reply({
              'reason': null,
              'mine': [],
              'open': [request('OPEN')],
            })
          : reply({}, status),
      [],
    );
    t.view.physicalSize = const Size(420, 1800);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await home(t, api);
    status = 503;
    await readPage(t);
    await t.pumpAndSettle();
    expect(find.text('اقبل الطلب'), findsOneWidget, reason: 'as last read');
    status = 404;
    await readPage(t);
    await t.pumpAndSettle();
    expect(find.text('اقبل الطلب'), findsNothing);
    expect(find.text('مستني طلب'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'a request somebody else took leaves the list, and the reason stays',
    (t) async {
      t.view.physicalSize = const Size(420, 1800);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      var gone = false;
      final api = await rider((r) async {
        if (r.method == 'POST') {
          gone = true;
          return reply({'message': 'taken'}, 409);
        }
        return reply({
          'reason': null,
          'mine': [],
          'open': [if (!gone) request('OPEN')],
        });
      }, []);
      await home(t, api);
      await t.tap(find.text('اقبل الطلب'));
      await t.pumpAndSettle();
      expect(find.text('اقبل الطلب'), findsNothing);
      expect(find.textContaining('مندوب تاني سبقك'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('the Rider holding a request can message the customer', (
    t,
  ) async {
    t.view.physicalSize = const Size(420, 1800);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final sent = <http.Request>[];
    final seen = <String>[];
    var open = false;
    final api = await rider((r) async {
      final path = r.url.path;
      seen.add('${r.method} $path');
      if (path.endsWith('/anything/orders/any-1/chat')) {
        if (r.method == 'POST') {
          return reply({
            'id': 'm2',
            'sequence': 8,
            'createdAt': '2026-12-12T10:01:00.000Z',
          }, 201);
        }
        return reply({
          'items': [],
          'kind': 'ANYTHING',
          'closed': false,
          'blocked': false,
          'held': false,
          'moderated': false,
          'unreadCount': 0,
          'peerReadSequence': 0,
          'nextBefore': null,
          'staffCanRead': false,
        });
      }
      if (path.endsWith('/chats')) {
        return reply({'items': [], 'unreadTotal': 0});
      }
      if (path.endsWith('/anything/orders/any-1')) {
        return reply(
          open
              ? request('OPEN')
              : request('ACCEPTED', version: 2, extra: {'canChat': true}),
        );
      }
      return reply({});
    }, sent);
    final order = AnythingOrder.fromJson(
      request('ACCEPTED', version: 2, extra: {'canChat': true}),
    );
    await t.pumpWidget(host(RiderAnythingOrderScreen(api: api, order: order)));
    await t.pumpAndSettle();
    final tile = find.widgetWithText(LinkTile, 'كلّم العميل');
    expect(tile, findsOneWidget);
    expect(t.getSize(tile).height, greaterThanOrEqualTo(48));
    await t.tap(tile);
    await t.pumpAndSettle();
    expect(find.text('العميل • اطلب أي حاجة ABC123'), findsOneWidget);
    await t.tap(find.text('أنا في الطريق'));
    await t.pumpAndSettle();
    final message = sent.where((r) => r.url.path.endsWith('/chat')).single;
    expect(message.url.path, '/api/anything/orders/any-1/chat');
    expect(jsonDecode(message.body), {'text': 'أنا في الطريق'});
    expect(message.headers['Idempotency-Key'], isNotEmpty);
    Navigator.of(t.element(find.byType(ChatScreen))).pop();
    await t.pumpAndSettle();

    // Another Rider's view of an open request has no conversation.
    open = true;
    await t.pumpWidget(
      host(
        RiderAnythingOrderScreen(
          key: const ValueKey('open'),
          api: api,
          order: AnythingOrder.fromJson(request('OPEN')),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('كلّم العميل'), findsNothing);
  });

  testWidgets('a refused request or receipt gives the Rider its own reason', (
    t,
  ) async {
    t.view.physicalSize = const Size(420, 1800);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    for (final (message, shown) in [
      (
        'Another Rider took this request, or it changed',
        'مندوب تاني سبقك، أو الطلب اتغيّر. حدّث الصفحة.',
      ),
      ('Go online to take requests', 'اتصل الأول علشان تقدر تاخد طلبات.'),
      (
        'This request needs another region or vehicle',
        'الطلب ده لمنطقة أو مركبة تانية.',
      ),
      (
        'Finish your current order-anything request first',
        'معاك طلب «اطلب أي حاجة» شغال. خلّصه الأول.',
      ),
      ('Finish the ride you are on first', 'معاك مشوار شغال. خلّصه الأول.'),
      ('Commission overdue', 'عليك عمولة متأخرة. سددها علشان تقدر تاخد طلبات.'),
      ('Cash exposure limit', 'الطلب ده محتاج كاش أكتر من المسموح ليك دلوقتي.'),
    ]) {
      final api = await rider((r) async {
        if (r.url.path.endsWith('/anything/rider/board')) {
          return reply({
            'reason': null,
            'mine': [],
            'open': [request('OPEN')],
          });
        }
        if (r.url.path.endsWith('/accept')) {
          return reply({'message': message}, 409);
        }
        return reply({});
      }, []);
      await home(t, api);
      await t.tap(find.text('اقبل الطلب'));
      await t.pumpAndSettle();
      expect(find.text(shown), findsOneWidget, reason: message);
      await t.pumpWidget(const SizedBox());
      api.close();
    }
  });

  test('a refused purchase says why: above the limit, or cancelled', () async {
    for (final (message, shown) in [
      (
        "The receipt is above the customer's limit; ask the customer first",
        'الفاتورة أكبر من حد العميل. اطلب منه يزوّد الحد الأول.',
      ),
      (
        'This request is cancelled',
        'الطلب ده اتلغى. لو كنت اشتريت حاجة، كلّم الدعم.',
      ),
    ]) {
      final api = await rider(
        (_) async => reply({'message': message}, 409),
        [],
      );
      addTearDown(api.close);
      await expectLater(
        api.anythingPurchase(
          'any-1',
          receiptPiasters: 18000,
          imageId: 'img-1',
          unavailable: const [],
          key: 'k' * 24,
        ),
        throwsA(isA<ApiException>().having((e) => e.message, 'message', shown)),
        reason: message,
      );
    }
  });
}
