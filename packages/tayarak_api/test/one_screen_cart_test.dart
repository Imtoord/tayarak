// The cart and the confirmation on one screen (owner, 18 December 2026: «خليها شاشة واحدة فيها كل حاجة»).
import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/promotion_field.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'total_line.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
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

final cart = Cart.fromJson({
  'id': 'c1',
  'regionId': 'r1',
  'version': 4,
  'productsTotalPiasters': 4500,
  'items': [
    {
      'productId': 'p1',
      'branchId': 'b1',
      'branchLabel': 'فرع المحطة',
      'name': 'منتج تجريبي',
      'qty': 1,
      'observedUnitPricePiasters': 4500,
      'available': true,
    },
  ],
});

Cart cartAt(int version, int qty, [Json line = const {}]) => Cart.fromJson({
  'id': 'c1',
  'regionId': 'r1',
  'version': version,
  'productsTotalPiasters': 4500 * qty,
  'items': [
    {
      'productId': 'p1',
      'branchId': 'b1',
      'branchLabel': 'فرع المحطة',
      'name': 'منتج تجريبي',
      'qty': qty,
      'observedUnitPricePiasters': 4500,
      'available': true,
      ...line,
    },
  ],
});

/// Stands in for the app's cart: the lines it draws, and a cart that changes on this same screen.
class Host extends StatefulWidget {
  const Host({
    super.key,
    required this.api,
    required this.placed,
    this.height,
    this.reload,
    this.vehicles,
    this.online,
  });
  final TayarakApi api;
  final List<String>? vehicles;
  final Set<String>? online;
  final List<String> placed;

  /// How tall the cart's lines are, for a page longer than the phone.
  final double? height;

  /// The cart the service has now, when it is read again.
  final Cart Function()? reload;
  @override
  State<Host> createState() => HostState();
}

class HostState extends State<Host> {
  Cart cart = cartAt(4, 1);
  late List<String>? vehicles = widget.vehicles;
  void offer(List<String> next) => setState(() => vehicles = next);
  bool settling = false;

  /// What the checkout said about confirmations that made no order.
  final unanswered = <SentCheckout>[], refused = <SentCheckout>[];
  void change(Cart next, {bool saving = false}) => setState(() {
    cart = next;
    settling = saving;
  });
  @override
  Widget build(BuildContext context) => LiveCheckoutScreen(
    api: widget.api,
    cart: cart,
    vehicles: vehicles,
    online: widget.online,
    title: 'سلتك',
    settling: settling,
    items: SizedBox(
      height: widget.height,
      child: Text('سطور السلة ${cart.lines.first.qty}'),
    ),
    onPlaced: widget.placed.add,
    onUnanswered: unanswered.add,
    onRefused: refused.add,
    onStale: () async {
      if (widget.reload case final reload?) change(reload());
    },
  );
}

/// The service behind the checkout. As the real one does, it keeps one answer for one key, and refuses the key with
/// another body.
class Service {
  final quotes = <Json>[], orders = <Json>[], used = <String>[];

  /// The saved addresses; reading them waits for [gate] when there is one.
  final addresses = {'a1': 'شارع تجريبي'};
  Completer<void>? gate;
  final _bodies = <String, String>{};
  bool addressesDown = false, loseNextPrice = false, slotsOpen = false;

  /// Prices that wait here before they answer, by their turn (1 is the first).
  final held = <int, Completer<void>>{};

  /// What the order call refuses with, by the price it was sent with.
  final refusals = <String, String>{};

  /// The next order call: no answer at all (0), or this status.
  int? nextOrder;

  /// Every order call as it came: its key and its body.
  final sent = <(String?, String)>[];

  Future<http.Response> call(http.Request request) async {
    final path = request.url.path;
    if (path.endsWith('customer/addresses')) {
      if (addressesDown) return json({'message': 'down'}, 500);
      await gate?.future;
      return json({
        'items': [
          for (final e in addresses.entries)
            {
              'id': e.key,
              'label': 'البيت',
              'details': e.value,
              'version': 0,
              'latitude': 27.18,
              'longitude': 31.18,
            },
        ],
      });
    }
    if (path.contains('customer/addresses/') && request.method == 'DELETE') {
      addresses.remove(path.split('/').last);
      return json({'removed': true});
    }
    if (path.contains('customer/addresses/')) {
      used.add(path.split('/').reversed.skip(1).first);
      return json({'used': true}, 201);
    }
    if (path.endsWith('cart/slots')) {
      return json(
        slotsOpen
            ? {
                'enabled': true,
                'slots': [
                  for (final (from, to) in [(18, 19), (19, 20)])
                    {
                      'startsAt': '2026-12-30T${from - 2}:00:00.000Z',
                      'day': '2026-12-30',
                      'from': '$from:00',
                      'to': '$to:00',
                      'available': true,
                    },
                ],
              }
            : {'enabled': false},
      );
    }
    if (path.endsWith('/quotes')) {
      final body = jsonDecode(request.body) as Json;
      final key = request.headers['Idempotency-Key']!;
      quotes.add(body);
      final turn = quotes.length;
      if ((_bodies[key] ??= request.body) != request.body) {
        return json({
          'message': 'Idempotency key reused for different input',
        }, 409);
      }
      await held[turn]?.future;
      if (loseNextPrice) {
        loseNextPrice = false;
        throw http.ClientException('connection lost');
      }
      return json({
        'id': 'q$turn',
        'isMock': false,
        'currency': 'EGP',
        'productsTotalPiasters': body['cartVersion'] == 4 ? 4500 : 9000,
        'deliveryFeePiasters': 1600,
        'expiresAt': DateTime.now()
            .add(const Duration(minutes: 5))
            .toUtc()
            .toIso8601String(),
      }, 201);
    }
    if (path.endsWith('live/orders')) {
      final body = jsonDecode(request.body) as Json;
      orders.add(body);
      sent.add((request.headers['Idempotency-Key'], request.body));
      if (nextOrder case final status?) {
        nextOrder = null;
        if (status == 0) throw http.ClientException('connection lost');
        return json({'message': 'x'}, status);
      }
      final refusal = refusals[body['quoteId']];
      if (refusal != null) return json({'message': refusal}, 409);
      return json({'id': 'o1'}, 201);
    }
    return json({'message': 'unexpected'}, 404);
  }
}

/// The red button at the bottom, whatever it says now.
final bottomButton = find.descendant(
  of: find.byType(BottomBar),
  matching: find.byType(FilledButton),
);
bool enabled(WidgetTester tester) =>
    tester.widget<FilledButton>(bottomButton).onPressed != null;
bool chosen(WidgetTester tester, String pill) =>
    tester.widget<ChoicePill>(find.widgetWithText(ChoicePill, pill)).selected;
Future<void> tapPill(WidgetTester tester, String pill) async {
  await tester.ensureVisible(find.widgetWithText(ChoicePill, pill));
  await tester.tap(find.widgetWithText(ChoicePill, pill));
  await tester.pumpAndSettle();
}

Finder pays(String amount) => totalLine('هتدفع عند الاستلام', amount);

/// The checkout on a phone tall enough for all of it, or on a small one.
Future<(HostState, List<String>)> open(
  WidgetTester tester,
  Service service, {
  Size size = const Size(411, 1400),
  double? height,
  double textScale = 1,
  Cart Function()? reload,
  List<String>? vehicles,
  Set<String>? online,
}) async {
  final api = await signedIn(service.call), placed = <String>[];
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MediaQuery.withClampedTextScaling(
      minScaleFactor: textScale,
      maxScaleFactor: textScale,
      child: app(
        Host(
          api: api,
          placed: placed,
          height: height,
          reload: reload,
          vehicles: vehicles,
          online: online,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return (tester.state<HostState>(find.byType(Host)), placed);
}

void main() {
  testWidgets(
    'a vehicle the region stopped offering gives way to one it has, with its own price',
    (tester) async {
      final service = Service();
      final (host, _) = await open(
        tester,
        service,
        vehicles: ['MOTORCYCLE', 'TUKTUK'],
      );
      expect(service.quotes.last['vehicleType'], 'MOTORCYCLE');
      host.offer(['TUKTUK']);
      await tester.pumpAndSettle(const Duration(seconds: 1));
      expect(chosen(tester, liveVehicles['TUKTUK']!), isTrue);
      expect(service.quotes.last['vehicleType'], 'TUKTUK');
    },
  );

  testWidgets(
    'one screen: the cart lines, the price for this cart, and the order',
    (tester) async {
      final quotes = <Json>[], orders = <Json>[], placed = <String>[];
      final api = await signedIn((request) async {
        final path = request.url.path;
        if (path.endsWith('customer/addresses')) {
          return json({
            'items': [
              {
                'id': 'a1',
                'label': 'البيت',
                'details': 'شارع تجريبي',
                'version': 0,
                'latitude': 27.18,
                'longitude': 31.18,
              },
            ],
          });
        }
        if (path.endsWith('/quotes')) {
          final body = jsonDecode(request.body) as Json;
          quotes.add(body);
          return json({
            'id': 'q${quotes.length}',
            'isMock': false,
            'currency': 'EGP',
            'productsTotalPiasters': body['cartVersion'] == 4 ? 4500 : 9000,
            'deliveryFeePiasters': 1600,
            'expiresAt': DateTime.now()
                .add(const Duration(minutes: 5))
                .toUtc()
                .toIso8601String(),
          }, 201);
        }
        if (path.endsWith('live/orders')) {
          orders.add(jsonDecode(request.body) as Json);
          return json({'id': 'o1'}, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.6;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(app(Host(api: api, placed: placed)));
      await tester.pumpAndSettle();
      expect(find.text('سلتك'), findsOneWidget);
      expect(
        find.text('سطور السلة 1'),
        findsOneWidget,
        reason: "the app's own editable lines",
      );
      expect(
        find.text('طلبك'),
        findsNothing,
        reason: 'no second, read-only list',
      );
      expect(totalLine('هتدفع عند الاستلام', '61.00'), findsOneWidget);
      expect(quotes.single['cartVersion'], 4);

      // A quantity is being saved: no order until it is, and no price for the old cart.
      final host = tester.state<HostState>(find.byType(Host));
      host.change(cartAt(4, 1), saving: true);
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'أكّد الطلب'),
            )
            .onPressed,
        isNull,
      );

      // Saved: another cart version, so the price is asked again for it.
      host.change(cartAt(5, 2));
      await tester.pumpAndSettle();
      expect(find.text('سطور السلة 2'), findsOneWidget);
      expect(quotes.last['cartVersion'], 5);
      expect(totalLine('هتدفع عند الاستلام', '106.00'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, 'أكّد الطلب'));
      await tester.pumpAndSettle();
      expect(orders.single['cartVersion'], 5);
      expect(orders.single['quoteId'], 'q2');
      expect(placed, ['o1'], reason: 'the cart goes on to the order itself');
    },
  );

  testWidgets(
    'with scheduled orders closed, «حدد ميعاد» goes back to «دلوقتي» and the order can still be sent',
    (tester) async {
      final service = Service();
      await open(tester, service);
      await tapPill(tester, 'حدد ميعاد');
      expect(find.textContaining('تحديد ميعاد مش متاح دلوقتي'), findsOneWidget);
      expect(chosen(tester, 'دلوقتي'), isTrue);
      expect(enabled(tester), isTrue);
      // The price is asked again: the choice is drawn again too.
      await tapPill(tester, 'عربية');
      expect(chosen(tester, 'دلوقتي'), isTrue);
      expect(enabled(tester), isTrue);
      await tester.tap(bottomButton);
      await tester.pumpAndSettle();
      expect(service.orders.single.containsKey('scheduledFor'), isFalse);
    },
  );

  testWidgets(
    'the time on the screen is the time that is sent, also after the price was asked again',
    (tester) async {
      final service = Service()..slotsOpen = true;
      final (host, _) = await open(tester, service);
      await tapPill(tester, 'حدد ميعاد');
      expect(enabled(tester), isFalse, reason: 'no time chosen yet');
      await tapPill(tester, '18:00 – 19:00');
      host.change(cartAt(5, 2));
      await tester.pumpAndSettle();
      expect(pays('106.00'), findsOneWidget);
      expect(chosen(tester, 'حدد ميعاد'), isTrue);
      expect(chosen(tester, '18:00 – 19:00'), isTrue);
      expect(find.text('أكّد الطلب في الميعاد ده'), findsOneWidget);
      await tester.tap(bottomButton);
      await tester.pumpAndSettle();
      expect(service.orders.last['scheduledFor'], '2026-12-30T16:00:00.000Z');

      // «دلوقتي» after another change is sent as now.
      await tapPill(tester, 'عربية');
      await tapPill(tester, 'دلوقتي');
      expect(find.text('أكّد الطلب'), findsOneWidget);
      await tester.tap(bottomButton);
      await tester.pumpAndSettle();
      expect(service.orders, hasLength(2));
      expect(service.orders.last.containsKey('scheduledFor'), isFalse);
    },
  );

  testWidgets(
    'a price for the old cart that arrives late is not shown: the new cart is asked for',
    (tester) async {
      final service = Service()..held[1] = Completer<void>();
      final api = await signedIn(service.call);
      tester.view.physicalSize = const Size(411, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(app(Host(api: api, placed: const [])));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(service.quotes.map((q) => q['cartVersion']), [4]);
      tester.state<HostState>(find.byType(Host)).change(cartAt(5, 2));
      await tester.pump();
      service.held[1]!.complete();
      await tester.pumpAndSettle();
      expect(service.quotes.map((q) => q['cartVersion']), [4, 5]);
      expect(pays('106.00'), findsOneWidget);
      expect(pays('61.00'), findsNothing);
    },
  );

  testWidgets(
    'a lost price reply and then another quantity: the new question has its own key',
    (tester) async {
      final service = Service()..loseNextPrice = true;
      final (host, _) = await open(tester, service);
      expect(find.text('احسب سعر التوصيل'), findsOneWidget);
      host.change(cartAt(5, 2));
      await tester.pumpAndSettle();
      expect(pays('106.00'), findsOneWidget);
      expect(enabled(tester), isTrue);
    },
  );

  testWidgets(
    'the vehicle is named also when there is one, and the customer reads that nobody with it is online',
    (tester) async {
      await open(
        tester,
        Service(),
        size: const Size(320, 2400),
        textScale: 2,
        vehicles: const ['TUKTUK'],
        online: const {'CAR'},
      );
      expect(find.text('نوصّل بإيه؟'), findsOneWidget);
      expect(find.byType(ChoicePill), findsOneWidget);
      expect(chosen(tester, 'توك توك'), isTrue);
      expect(find.textContaining('مفيش توك توك متصل دلوقتي'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('several quick cart changes ask one price, for the last cart', (
    tester,
  ) async {
    final service = Service();
    final (host, _) = await open(tester, service);
    expect(service.quotes, hasLength(1));
    for (var i = 1; i <= 5; i++) {
      host.change(cartAt(4 + i, 1 + i));
      await tester.pump(const Duration(milliseconds: 200));
    }
    expect(find.text('بنحسب سعر التوصيل…'), findsOneWidget);
    expect(enabled(tester), isFalse);
    await tester.pumpAndSettle();
    expect(service.quotes.map((q) => q['cartVersion']), [4, 9]);

    // The same while a price is on its way: the answer for an old cart does not ask for the one in between.
    final slow = service.held[3] = Completer<void>();
    host.change(cartAt(10, 2));
    await tester.pump(); // The page sees the new cart with this frame, and its short wait starts.
    await tester.pump(const Duration(milliseconds: 700));
    expect(service.quotes, hasLength(3));
    host.change(cartAt(11, 3));
    await tester.pump(const Duration(milliseconds: 200));
    slow.complete();
    await tester.pump(const Duration(milliseconds: 200));
    host.change(cartAt(12, 4));
    await tester.pumpAndSettle();
    expect(service.quotes.map((q) => q['cartVersion']), [4, 9, 10, 12]);
    expect(enabled(tester), isTrue);
  });

  testWidgets(
    'an address that was removed leaves the page at once, and another one is priced even when the list does not load again',
    (tester) async {
      final service = Service()..addresses['a2'] = 'شارع تاني';
      await open(tester, service);
      service.addressesDown = true;
      await tester.tap(find.text('مسح'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('امسحه'));
      await tester.pumpAndSettle();
      expect(find.textContaining('شارع تجريبي'), findsNothing);
      expect(find.textContaining('شارع تاني'), findsOneWidget);
      expect(service.quotes, hasLength(2));
      expect(enabled(tester), isTrue);
    },
  );

  testWidgets(
    'a customer who leaves while the cart is saved and an address is read leaves nothing behind',
    (tester) async {
      final service = Service()..addresses['a2'] = 'شارع تاني';
      final (host, _) = await open(tester, service);
      service.gate = Completer<void>();
      await tester.tap(find.text('مسح'));
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(find.text('امسحه'));
      await tester.pump(const Duration(milliseconds: 400));
      host.change(cartAt(5, 2));
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpWidget(const SizedBox());
      service.gate!.complete();
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(service.quotes, hasLength(1));
    },
  );

  testWidgets(
    'a refused order says why above the button, reads the cart and the price again, and the next tap sends the new price',
    (tester) async {
      final service = Service()
        ..refusals['q1'] = 'Quote expired, consumed or inputs changed';
      var reads = 0;
      final (_, placed) = await open(
        tester,
        service,
        size: const Size(360, 640),
        height: 900,
        reload: () {
          reads++;
          return cartAt(4, 1);
        },
      );
      await tester.drag(find.byType(PageBody), const Offset(0, -3000));
      await tester.pumpAndSettle();
      await tester.tap(bottomButton);
      await tester.pumpAndSettle();
      expect(service.orders.single['quoteId'], 'q1');
      expect(
        find.textContaining('البيانات اتغيّرت').hitTestable(),
        findsOneWidget,
        reason: 'said where the customer is looking',
      );
      expect(reads, 1);
      expect(service.quotes, hasLength(2));
      await tester.tap(bottomButton);
      await tester.pumpAndSettle();
      expect(service.orders.last['quoteId'], 'q2');
      expect(find.textContaining('البيانات اتغيّرت'), findsNothing);
      expect(placed, ['o1']);
    },
  );

  testWidgets('a refusal and the button fit a 320 px phone at text size 2', (
    tester,
  ) async {
    final service = Service()
      ..refusals['q1'] = 'Order total is above the cash-on-delivery limit';
    await open(
      tester,
      service,
      size: const Size(320, 640),
      height: 400,
      textScale: 2,
    );
    await tester.tap(bottomButton);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final reason = find.textContaining('الطلب أكبر من الحد المسموح');
    expect(reason.hitTestable(at: Alignment.topCenter), findsOneWidget);
    expect(bottomButton.hitTestable(), findsOneWidget);
    // The reason scrolls in its own part, so the page is still seen above the bar.
    expect(
      tester
          .getSize(
            find.ancestor(
              of: reason,
              matching: find.byType(SingleChildScrollView),
            ),
          )
          .height,
      lessThanOrEqualTo(640 * .3),
    );
  });

  testWidgets('addresses that did not load can be asked again', (tester) async {
    final service = Service()..addressesDown = true;
    final (host, _) = await open(tester, service);
    expect(find.text('هنوصّل فين؟'), findsNothing);
    service.addressesDown = false;
    await tester.tap(find.widgetWithText(FilledButton, 'جرّب تاني'));
    await tester.pumpAndSettle();
    expect(find.text('هنوصّل فين؟'), findsOneWidget);
    expect(pays('61.00'), findsOneWidget);
    expect(enabled(tester), isTrue);

    // «تحديث السلة» reads the cart again: the addresses that are missing come with it.
    await tester.pumpWidget(const SizedBox());
    service.addressesDown = true;
    final (again, _) = await open(tester, service);
    expect(again, isNot(same(host)));
    service.addressesDown = false;
    again.change(cartAt(4, 1));
    await tester.pumpAndSettle();
    expect(find.text('هنوصّل فين؟'), findsOneWidget);
    expect(pays('61.00'), findsOneWidget);
  });

  testWidgets('while a line needs a decision the button is off and says so', (
    tester,
  ) async {
    final service = Service();
    final (host, _) = await open(tester, service);
    const why = 'في منتج في السلة محتاج مراجعة الأول.';
    expect(find.text(why), findsNothing);
    host.change(cartAt(5, 1, {'priceChanged': true}), saving: true);
    await tester.pumpAndSettle();
    expect(find.text('احسب سعر التوصيل'), findsOneWidget);
    expect(enabled(tester), isFalse);
    expect(find.text(why), findsOneWidget);
    // The customer accepted the price.
    host.change(cartAt(6, 1));
    await tester.pumpAndSettle();
    expect(find.text(why), findsNothing);
    expect(enabled(tester), isTrue);
  });

  testWidgets(
    'a confirmation without an answer is handed over as it was sent, a refused one is named, and one held back is neither',
    (tester) async {
      final service = Service()..nextOrder = 0;
      final (host, placed) = await open(tester, service);
      Future<void> confirm() async {
        await tester.tap(bottomButton);
        await tester.pumpAndSettle();
      }

      await confirm();
      expect(host.refused, isEmpty);
      final lost = host.unanswered.single;
      expect(lost.key, service.sent.single.$1);
      // Sent again by the app, it is the very same request.
      await lost.send(host.widget.api);
      expect(service.sent, hasLength(2));
      expect(service.sent.first, service.sent.last);

      service.nextOrder = 429;
      await confirm();
      expect(host.unanswered, hasLength(1));
      expect(host.refused, isEmpty, reason: 'only held back');

      service.nextOrder = 409;
      await confirm();
      expect(host.refused.single.key, lost.key);
      expect(host.unanswered, hasLength(1));

      service.nextOrder = 503;
      await confirm();
      expect(host.unanswered, hasLength(2));
      expect(host.unanswered.last.key, isNot(lost.key), reason: 'a new price');
      expect(host.refused, hasLength(1));

      expect(placed, isEmpty);
      await confirm();
      expect(placed, ['o1']);
      expect(service.sent.last.$1, host.unanswered.last.key);
      expect(host.unanswered, hasLength(2));
      expect(host.refused, hasLength(1));
    },
  );

  test('a confirmation sent again keeps all its choices, and an order that took a discount code uses it up', () async {
    final service = Service();
    final api = await signedIn(service.call);
    addTearDown(api.close);
    ChosenPromotion.remember(api, 'SHOP-20');
    const pickup = SentCheckout(
      key: 'pickup-key-1',
      cartVersion: 4,
      pickup: true,
      preference: 'CONTACT_ME',
    );
    await pickup.send(api);
    expect(service.orders.last, {
      'cartVersion': 4,
      'fulfilment': 'PICKUP',
      'substitutionPreference': 'CONTACT_ME',
    });
    expect(ChosenPromotion.of(api), 'SHOP-20', reason: 'not used here');
    const later = SentCheckout(
      key: 'slot-key-1',
      cartVersion: 5,
      quoteId: 'q1',
      scheduledFor: '2026-12-30T16:00:00.000Z',
      preference: 'CONTACT_ME',
      promotionCode: 'SHOP-20',
    );
    await later.send(api);
    expect(service.sent.last.$1, 'slot-key-1');
    expect(service.orders.last, {
      'cartVersion': 5,
      'quoteId': 'q1',
      'substitutionPreference': 'CONTACT_ME',
      'scheduledFor': '2026-12-30T16:00:00.000Z',
      'promotionCode': 'SHOP-20',
    });
    expect(ChosenPromotion.of(api), isNull);
  });

  testWidgets('the address of the order comes first next time', (tester) async {
    final service = Service()..refusals['q1'] = 'Finish your open orders first';
    await open(tester, service);
    await tester.tap(bottomButton);
    await tester.pumpAndSettle();
    expect(service.used, isEmpty, reason: 'no order was placed');
    await tester.tap(bottomButton);
    await tester.pumpAndSettle();
    expect(service.used, ['a1']);
  });
}
