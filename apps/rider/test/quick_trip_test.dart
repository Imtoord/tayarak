import 'dart:convert';

import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';

import 'device_position_test.dart' show FakeSource, at;
import 'qa_1_0_0_test.dart' show backgroundAndBack;

http.Response response(dynamic value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

/// A real cash trip, step by step (owner, 2026-12-17): accepting opens the map, each step is one button and one
/// «أيوه», done on the trip itself without the real-orders screen.
void main() {
  testWidgets('a real trip: accept, pay and pick up, deliver, all on the map', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);
    var accepted = false, picked = false, delivered = false;
    final posts = <String>[];
    Map<String, dynamic> shop() => {
      'id': 'vo-1',
      'status': picked ? 'PICKED_UP' : 'READY',
      'version': 1,
      'itemTotalPiasters': 10000,
      'branch': {
        'label': 'ديروط',
        'addressText': 'شارع المحطة',
        'vendor': {'name': 'مطعم تجريبي'},
      },
    };
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((r) async {
        final path = r.url.path;
        if (path.endsWith('rider/location')) return response({});
        if (r.method == 'POST' && !path.endsWith('login')) posts.add(path);
        if (path.endsWith('login')) {
          return response({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        }
        if (path.endsWith('me')) {
          return response({'id': 'r1', 'displayName': 'طيار', 'role': 'RIDER'});
        }
        if (path.endsWith('/accept')) {
          accepted = true;
          return response({});
        }
        if (path.endsWith('/payment')) {
          picked = true;
          return response({});
        }
        if (path.endsWith('/delivery')) {
          delivered = true;
          return response({});
        }
        if (path.endsWith('self')) {
          return response({
            'activeMasterOrderCount': accepted && !delivered ? 1 : 0,
            'rider': {'status': 'ACTIVE', 'online': true},
            'offers': accepted
                ? []
                : [
                    {
                      'id': 'offer-1',
                      'job': {'orderId': 'order-1'},
                      'expiresAt': DateTime.now()
                          .add(const Duration(minutes: 5))
                          .toIso8601String(),
                    },
                  ],
          });
        }
        if (path.endsWith('rider/route')) {
          if (!accepted || delivered) {
            return response({'route': null, 'geometryState': 'NO_ROUTE'});
          }
          return response({
            'geometryState': 'DISABLED',
            'route': {
              'id': 'route-1',
              'version': 1,
              'isFrozen': false,
              'mode': 'LIVE',
              'activeMasterOrderCount': 1,
              'maxOrders': 3,
              'riderLocation': null,
              'geometry': null,
              'stops': [
                if (!picked)
                  {
                    'key': 'vo-1',
                    'orderId': 'order-1',
                    'kind': 'PICKUP',
                    'title': 'مطعم تجريبي',
                    'lat': 27.556,
                    'lng': 30.8085,
                  },
                {
                  'key': 'order-1',
                  'orderId': 'order-1',
                  'kind': 'DROPOFF',
                  'lat': 27.557,
                  'lng': 30.809,
                },
              ],
            },
          });
        }
        if (path.endsWith('live/rider/orders')) {
          return response([
            {
              'id': 'order-1',
              'status': delivered ? 'DELIVERED' : 'CONFIRMED',
              'destinationText': 'بيت العميل',
              'deliveryFeePiasters': 1900,
              'toCollectPiasters': 11900,
              'chatAvailable': true,
              'vendorOrders': [shop()],
              'cashLedgerEntries': [],
            },
          ]);
        }
        if (path.endsWith('/chat/rider')) {
          return response({
            'items': [],
            'kind': 'ORDER',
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
          return response({'items': [], 'unreadTotal': 0});
        }
        return http.Response('{}', 404);
      }),
    );
    await api.login('+10000000000', 'test password 1', requiredRole: 'RIDER');
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: ConnectedRider(
          client: api,
          positionSource: FakeSource()..first = at(27.55, 30.8),
        ),
      ),
    );
    await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
    await tester.pumpAndSettle();
    // The phone shares its place, as on any working day.
    backgroundAndBack(tester);
    await tester.pumpAndSettle();

    await tester.tap(find.text('اقبل الطلب'));
    await tester.pumpAndSettle();
    // Straight to the map, which takes most of the screen.
    expect(find.byType(FlutterMap), findsOneWidget);
    expect(
      tester.getSize(find.byType(FlutterMap)).height,
      greaterThan(tester.view.physicalSize.height / 2.75 * 0.45),
    );
    expect(find.text('استلم من مطعم تجريبي'), findsOneWidget);
    expect(find.byTooltip('كلّم المحل'), findsOneWidget);
    expect(find.text('ادفع للمحل كاش'), findsOneWidget);

    await tester.tap(find.textContaining('واستلمت'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('أيوه'));
    await tester.pumpAndSettle();
    expect(posts.last, endsWith('vendor-orders/vo-1/payment'));
    expect(find.byType(RiderLiveScreen), findsNothing);
    // Picked up: still on the map, now the way to the customer and the one hand-over button.
    expect(find.byType(FlutterMap), findsOneWidget);
    expect(find.text('سلّم للعميل'), findsOneWidget);
    expect(find.text('خُد من العميل كاش'), findsOneWidget);
    expect(find.byTooltip('كلّم العميل'), findsOneWidget);
    // The customer's conversation: the package's replies, then the Rider's own.
    await tester.tap(find.byTooltip('كلّم العميل'));
    await tester.pumpAndSettle();
    expect(find.text('أنا في الطريق'), findsOneWidget);
    expect(find.text('مش لاقي العنوان'), findsOneWidget);
    Navigator.of(tester.element(find.byType(ChatScreen))).pop();
    await tester.pumpAndSettle();

    await tester.tap(find.textContaining('سلّمت وحصّلت'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('أيوه'));
    await tester.pumpAndSettle();
    expect(posts.last, endsWith('orders/order-1/delivery'));
    expect(posts.where((p) => p.endsWith('/payment')), hasLength(1));
    // Delivered (design v5 ٧): what it made, then back to «الطلبات», waiting for the next offer.
    expect(find.text('اتسلّم، تسلم إيدك'), findsOneWidget);
    await tester.tap(find.text('ارجع للطلبات'));
    await tester.pumpAndSettle();
    expect(find.byType(FlutterMap), findsNothing);
    expect(find.text('مستني طلب'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('the shop still preparing: the button waits, nothing is sent', (
    tester,
  ) async {
    final posts = <String>[];
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((r) async {
        final path = r.url.path;
        if (r.method == 'POST' && !path.endsWith('login')) posts.add(path);
        if (path.endsWith('login')) {
          return response({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        }
        if (path.endsWith('me')) {
          return response({'id': 'r1', 'displayName': 'طيار', 'role': 'RIDER'});
        }
        if (path.endsWith('self')) {
          return response({
            'activeMasterOrderCount': 1,
            'rider': {'status': 'ACTIVE', 'online': true},
            'offers': [],
          });
        }
        if (path.endsWith('rider/route')) {
          return response({
            'geometryState': 'DISABLED',
            'route': {
              'id': 'route-1',
              'version': 1,
              'isFrozen': false,
              'mode': 'LIVE',
              'activeMasterOrderCount': 1,
              'maxOrders': 3,
              'riderLocation': null,
              'geometry': null,
              'stops': [
                {
                  'key': 'vo-1',
                  'orderId': 'order-1',
                  'kind': 'PICKUP',
                  'lat': 27.556,
                  'lng': 30.8085,
                },
                {
                  'key': 'order-1',
                  'orderId': 'order-1',
                  'kind': 'DROPOFF',
                  'lat': 27.557,
                  'lng': 30.809,
                },
              ],
            },
          });
        }
        if (path.endsWith('live/rider/orders')) {
          return response([
            {
              'id': 'order-1',
              'status': 'CONFIRMED',
              'deliveryFeePiasters': 1900,
              'toCollectPiasters': 11900,
              'vendorOrders': [
                {
                  'id': 'vo-1',
                  'status': 'PREPARING',
                  'version': 1,
                  'itemTotalPiasters': 10000,
                },
              ],
              'cashLedgerEntries': [],
            },
          ]);
        }
        return http.Response('{}', 404);
      }),
    );
    await api.login('+10000000000', 'test password 1', requiredRole: 'RIDER');
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: ConnectedRider(client: api),
      ),
    );
    await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
    await tester.pumpAndSettle();
    // A trip open when the app starts goes to its map too.
    expect(find.byType(FlutterMap), findsOneWidget);
    final wait = find.widgetWithText(FilledButton, 'المحل لسه بيجهّز الطلب');
    expect(tester.widget<FilledButton>(wait).onPressed, isNull);
    expect(posts, isEmpty);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });
}
