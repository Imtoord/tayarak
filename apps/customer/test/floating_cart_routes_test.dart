// QA 2026-12-17: the floating cart covered the chat's quick replies and messages. It stays off chat pages, and off every
// page with a button of its own at the bottom; a page that only scrolls leaves it room at the end.
import 'package:tayarak_customer/cart_store.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_addresses.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/customer_help.dart';
import 'package:tayarak_customer/floating_cart.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_test.dart' show logged, response;

final sent = <String>[];

/// A signed-in customer with two units in the cart.
Future<TayarakApi> customer() => logged((r) async {
  final path = r.url.path;
  if (path.endsWith('/cart')) {
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 1,
      'productsTotalPiasters': 2000,
      'items': [
        {
          'productId': 'p1',
          'branchId': 'b1',
          'branchLabel': 'محل تجريبي',
          'name': 'رز',
          'qty': 2,
          'observedUnitPricePiasters': 1000,
          'currentUnitPricePiasters': 1000,
          'available': true,
          'priceChanged': false,
        },
      ],
    });
  }
  if (path.endsWith('pharmacy-chats/pharmacies')) {
    return response({
      'open': true,
      'retentionDays': 30,
      'items': [
        {
          'branchId': 'b1',
          'pharmacyName': 'صيدلية تجريبية',
          'branchLabel': '',
          'addressText': '',
          'conversationId': 'conv1',
          'unread': 0,
        },
      ],
    });
  }
  if (path.endsWith('reorder-preview')) {
    return response({
      'orderId': 'order-1',
      'cartVersion': 1,
      'totalAtCurrentPricesPiasters': 1000,
      'lines': [
        {
          'productId': 'p1',
          'name': 'رز',
          'oldQty': 1,
          'oldUnitPricePiasters': 1000,
          'currentUnitPricePiasters': 1000,
          'orderable': true,
          'reason': null,
          'addableQty': 1,
        },
      ],
    });
  }
  if (path.endsWith('support/tickets') && r.method == 'POST') sent.add(r.body);
  if (path.contains('/parcels/')) return response({'message': 'down'}, 503);
  if (path.endsWith('notifications')) {
    return response({
      'items': [
        {
          'id': 'n1',
          'kind': 'LIVE_DELIVERED',
          'resourceType': 'ORDER',
          'isSandbox': false,
          'title': 'طلبك وصل',
          'orderId': 'order-1',
          'channel': 'order',
          'read': true,
          'createdAt': '2026-12-22T10:00:00.000Z',
        },
      ],
      'nextBefore': null,
      'unreadOnPage': 0,
    });
  }
  if (r.method == 'GET' && path.contains('chat')) {
    return response({
      'items': <Object>[],
      'kind': 'PHARMACY',
      'closed': false,
      'blocked': false,
      'held': false,
      'moderated': false,
      'unreadCount': 0,
      'peerReadSequence': 0,
      'nextBefore': null,
      'retentionDays': 30,
    });
  }
  return response({'items': <Object>[], 'nextBefore': null});
});

/// [page] opened over a home, with the app's red cart bar above them as in main.dart.
Future<void> shell(
  WidgetTester tester,
  TayarakApi api,
  Widget page, {
  Size size = const Size(411, 914),
  double text = 1,
}) async {
  tester.view
    ..physicalSize = size
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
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
      home: const Scaffold(
        body: Text('home'),
        bottomNavigationBar: SizedBox(height: homeTabsHeight),
      ),
    ),
  );
  await CartStore.of(api).load();
  await tester.pumpAndSettle();
  expect(find.byType(RedCartBar), findsOneWidget, reason: 'on the home');
  nav.currentState!
      .push(MaterialPageRoute<void>(builder: (_) => page))
      .ignore();
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a customer with a full cart can write to support', (
    tester,
  ) async {
    sent.clear();
    final api = await customer();
    await shell(tester, api, CustomerHelpScreen(api: api));
    expect(find.byType(RedCartBar), findsOneWidget, reason: 'nothing to cover');
    await tester.tap(find.text('كلّم طيارك'));
    await tester.pumpAndSettle();
    await tester.tapAt(
      tester.getCenter(find.widgetWithText(FilledButton, 'اطلب مساعدة')),
    );
    await tester.pumpAndSettle();
    expect(find.byType(SupportRequestScreen), findsOneWidget);
    expect(find.byType(RedCartBar), findsNothing);
    await tester.enterText(find.byType(TextFormField), 'الطلب ماجاش');
    await tester.pump();
    await tester.tapAt(
      tester.getCenter(find.widgetWithText(FilledButton, 'إرسال')),
    );
    await tester.pumpAndSettle();
    expect(sent, hasLength(1));
    expect(find.byType(CustomerCart), findsNothing);
  });

  for (final (name, page) in <(String, Widget Function(TayarakApi))>[
    ('the addresses', (api) => CustomerAddresses(api: api)),
    ('a new address', (api) => AddressForm(api: api)),
    ('an old order again', (api) => ReorderScreen(api: api, orderId: 'o1')),
    ('support', (api) => SupportScreen(api: api)),
  ]) {
    testWidgets('$name: the cart bar stays off the page\'s own button', (
      tester,
    ) async {
      final api = await customer();
      await shell(tester, api, page(api));
      expect(find.byType(RedCartBar), findsNothing);
      Navigator.of(tester.element(find.byType(AppBar).last)).pop();
      await tester.pumpAndSettle();
      expect(find.byType(RedCartBar), findsOneWidget, reason: 'back home');
    });
  }

  testWidgets('a pharmacy chat keeps its message box free', (tester) async {
    final api = await customer();
    final list = await api.pharmacies('r1');
    await shell(
      tester,
      api,
      PharmacyListScreen(api: api, regionId: 'r1', first: list),
    );
    await tester.tap(find.byWidgetPredicate((w) => w is OutlinedButton));
    await tester.pumpAndSettle();
    expect(find.byType(ChatScreen), findsOneWidget);
    expect(find.byType(RedCartBar), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  for (final text in [1.0, 2.0]) {
    testWidgets(
      'the last button of a long page scrolls clear of the cart bar at text size $text',
      (tester) async {
        final api = await customer();
        await shell(
          tester,
          api,
          Scaffold(
            appBar: AppBar(),
            body: PageBody(
              children: [
                for (var i = 0; i < 30; i++) Text('سطر $i'),
                FilledButton(onPressed: () {}, child: const Text('آخر زرار')),
              ],
            ),
          ),
          size: const Size(320, 640),
          text: text,
        );
        await tester.drag(find.byType(ListView), const Offset(0, -5000));
        await tester.pumpAndSettle();
        expect(
          tester.getRect(find.byType(FilledButton)).bottom,
          lessThanOrEqualTo(tester.getRect(find.byType(RedCartBar)).top),
        );
      },
    );
  }

  for (final text in [1.0, 2.0]) {
    testWidgets(
      'a short message shows above the cart bar, on a page and on the home, at text size $text',
      (tester) async {
        final api = await customer();
        await shell(
          tester,
          api,
          CustomerHelpScreen(api: api),
          size: const Size(320, 640),
          text: text,
        );
        void above() {
          final words = find.descendant(
            of: find.byType(SnackBar),
            matching: find.byType(Text),
          );
          expect(
            tester.getRect(words).bottom,
            lessThan(tester.getRect(find.byType(RedCartBar)).top),
          );
        }

        final page = tester.element(find.byType(CustomerHelpScreen));
        final messages = ScaffoldMessenger.of(page);
        openNotifications(page, api).ignore();
        await tester.pumpAndSettle();
        await tester.tap(find.text('طلبك وصل'));
        await tester.pumpAndSettle();
        above();

        messages.removeCurrentSnackBar();
        Navigator.of(page).popUntil((route) => route.isFirst);
        await tester.pumpAndSettle();
        messages.showSnackBar(const SnackBar(content: Text('السعر اتغيّر')));
        await tester.pumpAndSettle();
        above();
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('the cart bar goes away while the customer writes', (
    tester,
  ) async {
    final api = await customer();
    await shell(
      tester,
      api,
      Scaffold(
        appBar: AppBar(),
        body: const PageBody(children: [SizedBox(height: 900), TextField()]),
      ),
    );
    expect(find.byType(RedCartBar), findsOneWidget);
    tester.view.viewInsets = const FakeViewPadding(bottom: 300);
    await tester.pumpAndSettle();
    expect(find.byType(RedCartBar), findsNothing);
    tester.view.resetViewInsets();
    await tester.pumpAndSettle();
    expect(find.byType(RedCartBar), findsOneWidget);
  });

  testWidgets(
    'the floating cart shows on pages, not on the cart, checkout or a chat',
    (tester) async {
      final cart = FloatingCartController()
        ..attach(TayarakApi(base: Uri.parse('https://synthetic.example/api/')))
        ..opened();
      addTearDown(cart.dispose);
      MaterialPageRoute<void> page([RouteSettings? settings]) =>
          MaterialPageRoute<void>(
            settings: settings,
            builder: (_) => const SizedBox(),
          );
      cart.didPush(page(), null);
      expect(cart.visible, isTrue);
      cart.didPush(page(chatRouteSettings), null);
      expect(cart.visible, isFalse, reason: 'a chat');
      cart.didPush(page(withoutFloatingCart), null);
      expect(cart.visible, isFalse, reason: 'the cart or a checkout step');
      await tester.pump();
    },
  );
}
