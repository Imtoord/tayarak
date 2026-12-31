import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/pharmacy_invoice_screen.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/cart_store.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/floating_cart.dart';
import 'package:tayarak_customer/order_tracking.dart';

import 'connected_test.dart' show logged, response;

// A pharmacy's invoice from its number or its chat into the one cart, next to another shop's food, and out as one order
// (docs/production/PHARMACY_INVOICES.md). Synthetic medicines and people only.

const _region = {
  'liveCashOnDelivery': true,
  'vehicles': ['MOTORCYCLE'],
};

class Service {
  /// The cart: a restaurant's line is in it unless [food] is false; the invoice comes and goes.
  bool food = true, inCart = false;
  String? region = 'r1';
  int version = 1;
  String state = 'WAITING';

  /// The next change of the cart is made and its answer lost.
  bool loseAnswer = false;
  final puts = <(String?, Map<String, dynamic>)>[], made = <String?>{};
  final regions = <String>[], said = <String>[], orders = <Map>[];

  Map<String, Object?> get invoice => {
    'id': 'inv1',
    'number': 'RX-482913',
    'conversationId': 'c1',
    'branchId': 'ph1',
    'branchLabel': 'فرع تجريبي',
    'pharmacyName': 'صيدلية تجريبية',
    'regionId': 'r1',
    'state': state,
    'wasOrdered': state != 'WAITING',
    'version': 0,
    'totalPiasters': 13550,
    'note': 'بعد الأكل',
    'detailsDeleted': false,
    'inCart': inCart,
    'orderId': state == 'WAITING' ? null : 'o1',
    'replacedByNumber': null,
    'lines': [
      {'name': 'دوا أ', 'qty': 2, 'totalPiasters': 9000},
      {'name': 'دوا ب', 'qty': 1, 'totalPiasters': 4550, 'substitute': true},
      {'name': 'دوا ج', 'qty': 1, 'totalPiasters': 0, 'unavailable': true},
    ],
  };

  Map<String, Object?> get cart => {
    'id': region == null ? null : 'cart',
    'regionId': region,
    'version': version,
    'productsTotalPiasters': (food ? 1000 : 0) + (inCart ? 13550 : 0),
    'items': [
      if (food)
        {
          'productId': 'p1',
          'branchId': 'b1',
          'branchLabel': 'مطعم تجريبي',
          'name': 'رز',
          'qty': 1,
          'observedUnitPricePiasters': 1000,
          'available': true,
        },
    ],
    'invoices': [
      if (inCart)
        {
          'id': 'inv1',
          'number': 'RX-482913',
          'branchId': 'ph1',
          'branchLabel': 'فرع تجريبي',
          'vendorName': 'صيدلية تجريبية',
          'medicineCount': 2,
          'totalPiasters': 13550,
          'available': true,
          'branchOpenNow': true,
        },
    ],
  };

  Future<http.Response> answer(http.Request r) async {
    final path = r.url.path;
    if (path.endsWith('pharmacy-chats/pharmacies')) {
      return response({
        'open': true,
        'invoicesOpen': true,
        'retentionDays': 30,
        'items': [
          {'branchId': 'ph1', 'pharmacyName': 'صيدلية تجريبية'},
        ],
      });
    }
    if (path.contains('pharmacy-invoices/number/')) {
      return path.endsWith('482913')
          ? response(invoice)
          : response({'message': 'No invoice with this number'}, 404);
    }
    if (path.endsWith('pharmacy-invoices/inv1')) return response(invoice);
    if (path.endsWith('cart/invoices/inv1')) {
      final key = r.headers['Idempotency-Key'];
      final body = jsonDecode(r.body) as Map<String, dynamic>;
      puts.add((key, body));
      if (made.add(key)) {
        if (body['expectedVersion'] != version) return response({}, 409);
        inCart = body['inCart'] as bool;
        version++;
      }
      if (loseAnswer) {
        loseAnswer = false;
        throw http.ClientException('the answer was lost');
      }
      return response(cart);
    }
    if (path.endsWith('c1/chat')) {
      if (r.method == 'POST') {
        said.add((jsonDecode(r.body) as Map)['text'] as String);
        return response({'id': 'm2', 'sequence': 2}, 201);
      }
      return response({
        'items': [
          {
            'id': 'm1',
            'sequence': 1,
            'kind': 'INVOICE',
            'body': 'فاتورة رقم RX-482913',
            'mine': false,
            'fromStaff': false,
            'senderRole': 'MERCHANT',
            'createdAt': '2026-12-31T10:00:00.000Z',
            'createdAtCairo': '31/12/2026، 12:00 م',
            'reactions': <Object>[],
            'invoice': invoice,
          },
        ],
        'kind': 'PHARMACY',
        'invoicesOpen': true,
        'closed': false,
        'unreadCount': 0,
        'peerReadSequence': 1,
        'nextBefore': null,
        'retentionDays': 30,
      });
    }
    if (path.endsWith('customer/addresses')) {
      return response({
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
      return response({
        'id': 'q1',
        'isMock': false,
        'currency': 'EGP',
        'productsTotalPiasters': cart['productsTotalPiasters'],
        'deliveryFeePiasters': 1500,
        'expiresAt': DateTime.now()
            .add(const Duration(minutes: 5))
            .toUtc()
            .toIso8601String(),
      }, 201);
    }
    if (path.endsWith('live/orders')) {
      orders.add(jsonDecode(r.body) as Map);
      if (inCart) state = 'PREPARING';
      food = inCart = false;
      version++;
      return response({'id': 'o1'}, 201);
    }
    if (path.endsWith('/status')) return response(_region);
    if (path.endsWith('/cart')) {
      if (r.method == 'POST') {
        region = (jsonDecode(r.body) as Map)['regionId'] as String;
        regions.add(region!);
        version++;
      }
      return response(cart);
    }
    return response({'items': <Object>[], 'nextBefore': null}, 404);
  }
}

/// [page] over a home, inside the app's own frame (main.dart): the red bar and what an invoice's card can do.
Future<(TayarakApi, NavigatorState)> shell(
  WidgetTester tester,
  Service service,
  Widget Function(TayarakApi api) page, {
  double text = 1,
}) async {
  tester.view
    ..physicalSize = const Size(390, 1700)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final api = await logged(service.answer);
  addTearDown(api.close);
  final cart = FloatingCartController()
    ..attach(api)
    ..opened();
  addTearDown(cart.dispose);
  final nav = GlobalKey<NavigatorState>();
  await tester.pumpWidget(
    MaterialApp(
      navigatorKey: nav,
      theme: customerTheme(),
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      navigatorObservers: [cart],
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: TextScaler.linear(text)),
        child: FloatingCartLayer(controller: cart, child: child!),
      ),
      home: const Scaffold(body: Text('home')),
    ),
  );
  nav.currentState!
      .push(MaterialPageRoute<void>(builder: (_) => page(api)))
      .ignore();
  await tester.pumpAndSettle();
  return (api, nav.currentState!);
}

Future<void> press(WidgetTester tester, Finder what) async {
  await tester.ensureVisible(what);
  await tester.tap(what);
  await tester.pumpAndSettle();
}

Widget pharmacies(TayarakApi api) =>
    PharmacyListScreen(api: api, regionId: 'r1');
Widget chat(TayarakApi api) => ChatScreen(
  api: api,
  orderId: 'c1',
  channel: pharmacyChatChannel,
  title: 'صيدلية تجريبية',
);

void main() {
  testWidgets(
    'the number opens the invoice, it goes in the cart beside another shop, and both leave as one order',
    (tester) async {
      final service = Service();
      await shell(tester, service, pharmacies);
      expect(find.text('روشتة'), findsOneWidget);
      expect(find.textContaining('لسه مش متاح'), findsNothing);
      await tester.enterText(find.byType(TextField).last, 'RX-000000');
      await press(tester, find.text('هات الفاتورة'));
      expect(find.textContaining('مفيش فاتورة بالرقم ده'), findsOneWidget);
      await tester.enterText(find.byType(TextField).last, '482913');
      await press(tester, find.text('هات الفاتورة'));
      expect(find.byType(InvoiceCard), findsOneWidget);
      expect(find.text('مش متوفر'), findsOneWidget);
      await press(tester, find.text('ضيفها للسلة'));
      expect(service.puts.single.$2, {'inCart': true, 'expectedVersion': 1});

      await press(tester, find.text('في السلة • شوف السلة'));
      expect(find.byType(CustomerCart), findsOneWidget);
      expect(find.text('صيدلية تجريبية'), findsOneWidget);
      expect(find.text('مطعم تجريبي'), findsOneWidget);
      expect(find.textContaining('دوايين'), findsOneWidget);
      await press(tester, find.text('شوف الأدوية'));
      expect(find.textContaining('دوا أ'), findsOneWidget);
      await tester.tapAt(const Offset(20, 20));
      await tester.pumpAndSettle();

      // Goods 145.50 and one delivery fee of 15.00.
      expect(find.textContaining('160.50'), findsWidgets);
      await press(tester, find.text('أكّد الطلب'));
      expect(service.orders.single['cartVersion'], 2);
      expect(find.byType(CustomerOrderTracking), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'an invoice alone fills the cart, and leaves it with a way back',
    (tester) async {
      final service = Service()
        ..food = false
        ..inCart = true;
      final (api, _) = await shell(
        tester,
        service,
        (api) => CustomerCart(api: api),
      );
      expect(CartStore.of(api).count, 1);
      expect(CartStore.of(api).total, 13550);
      expect(find.text('السلة لسه فاضية'), findsNothing);
      await press(tester, find.byTooltip('شيل الفاتورة RX-482913 من السلة'));
      expect(service.inCart, isFalse);
      expect(find.text('السلة لسه فاضية'), findsOneWidget);
      await press(tester, find.text('تراجع'));
      expect(service.inCart, isTrue);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a customer without a cart gets one in the pharmacy’s region; a full cart elsewhere is left alone',
    (tester) async {
      final service = Service()
        ..food = false
        ..region = null;
      await shell(tester, service, chat);
      await press(tester, find.text('ضيفها للسلة'));
      expect(service.regions, ['r1']);
      expect(service.inCart, isTrue);
      await tester.pumpWidget(const SizedBox());

      final other = Service()..region = 'r2';
      final (api, _) = await shell(tester, other, chat);
      await CartStore.of(api).setInvoice('inv1', inCart: true, regionId: 'r1');
      expect(other.regions, isEmpty);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'an invoice is ordered from its chat, and the customer stays in the conversation',
    (tester) async {
      final service = Service()..food = false;
      await shell(tester, service, chat);
      await press(tester, find.text('اطلبها دلوقتي'));
      expect(service.puts.single.$2, {'inCart': true, 'expectedVersion': 1});
      expect(find.byType(CustomerCart), findsOneWidget);
      expect(find.byType(ChatScreen), findsOneWidget);
      // The medicines 135.50 and the delivery 15.00, before anything is confirmed.
      expect(find.textContaining('150.50'), findsWidgets);
      expect(service.orders, isEmpty);
      await press(tester, find.text('أكّد الطلب'));
      expect(service.orders, hasLength(1));
      expect(find.byType(CustomerCart), findsNothing);
      expect(find.byType(CustomerOrderTracking), findsNothing);
      expect(find.byType(ChatScreen), findsOneWidget);
      expect(find.text('طلبك اتسجّل.'), findsOneWidget);
      // The card says so, and offers the order instead of ordering again.
      expect(find.text('اتطلبت'), findsOneWidget);
      expect(find.text('اطلبها دلوقتي'), findsNothing);
      expect(find.text('افتح الطلب'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'closing the confirmation orders nothing: the invoice waits in the cart and the chat goes on',
    (tester) async {
      final service = Service();
      await shell(tester, service, chat);
      await press(tester, find.text('اطلبها دلوقتي'));
      // What was already in the cart is there to see: it goes in the same order.
      expect(find.text('مطعم تجريبي'), findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.byType(CustomerCart), findsNothing);
      expect(find.byType(ChatScreen), findsOneWidget);
      expect(service.orders, isEmpty);
      expect(find.text('في السلة • شوف السلة'), findsOneWidget);
      await press(tester, find.text('اطلبها دلوقتي'));
      expect(service.puts, hasLength(1));
      await press(tester, find.text('أكّد الطلب'));
      expect(service.orders, hasLength(1));
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('a lost answer is asked again with the same key', (tester) async {
    final service = Service()..loseAnswer = true;
    await shell(tester, service, chat);
    await press(tester, find.text('ضيفها للسلة'));
    expect(find.textContaining('مفيش اتصال'), findsOneWidget);
    // The conversation may already say it is there; the same command is still answered once.
    final again = find.text('ضيفها للسلة');
    if (again.evaluate().isNotEmpty) await press(tester, again);
    expect(service.puts.map((p) => p.$1).toSet(), hasLength(1));
    expect(service.inCart, isTrue);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'an ordered invoice opens its order and is never ordered again; the same medicines are asked for',
    (tester) async {
      final service = Service()..state = 'DELIVERED';
      await shell(tester, service, chat);
      expect(find.text('ضيفها للسلة'), findsNothing);
      expect(find.text('وصلت'), findsOneWidget);
      await press(tester, find.text('محتاج نفس الأدوية تاني'));
      expect(service.said, ['محتاج نفس أدوية الفاتورة RX-482913 تاني.']);
      await press(tester, find.text('افتح الطلب'));
      expect(find.byType(CustomerOrderTracking), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('large words fit on the card, the box and the cart', (
    tester,
  ) async {
    for (final page in [
      chat,
      pharmacies,
      (TayarakApi api) => CustomerCart(api: api),
    ]) {
      final service = Service()..inCart = true;
      await shell(tester, service, page, text: 2);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    }
  });
}
