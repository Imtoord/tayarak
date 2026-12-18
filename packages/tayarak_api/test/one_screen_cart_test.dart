// The cart and the confirmation on one screen (owner, 18 December 2026: «خليها شاشة واحدة فيها كل حاجة»).
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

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

Cart cartAt(int version, int qty) => Cart.fromJson({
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
    },
  ],
});

/// Stands in for the app's cart: the lines it draws, and a cart that changes on this same screen.
class Host extends StatefulWidget {
  const Host({super.key, required this.api, required this.placed});
  final TayarakApi api;
  final List<String> placed;
  @override
  State<Host> createState() => HostState();
}

class HostState extends State<Host> {
  Cart cart = cartAt(4, 1);
  bool settling = false;
  void change(Cart next, {bool saving = false}) => setState(() {
    cart = next;
    settling = saving;
  });
  @override
  Widget build(BuildContext context) => LiveCheckoutScreen(
    api: widget.api,
    cart: cart,
    title: 'سلتك',
    settling: settling,
    items: Text('سطور السلة ${cart.lines.first.qty}'),
    onPlaced: widget.placed.add,
  );
}

void main() {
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
      expect(
        find.textContaining(RegExp('هتدفع عند الاستلام.*61.00')),
        findsOneWidget,
      );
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
      expect(
        find.textContaining(RegExp('هتدفع عند الاستلام.*106.00')),
        findsOneWidget,
      );

      await tester.tap(find.widgetWithText(FilledButton, 'أكّد الطلب'));
      await tester.pumpAndSettle();
      expect(orders.single['cartVersion'], 5);
      expect(orders.single['quoteId'], 'q2');
      expect(placed, ['o1'], reason: 'the cart goes on to the order itself');
    },
  );
}
