// QA 1.0.0 customer app fixes (docs/qa/QA_1.0.0_APPS.md): the delivery area survives a restart (B12) and checkout
// opens the app's own address form (B5). All data is synthetic.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/main.dart';
import 'package:tayarak_customer/saved_area.dart';

http.Response response(dynamic value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

/// A synthetic customer service: [regionOfCart] is the cart's area (null: no cart, as after an order).
class Service {
  Service({this.me = 'customer-1', this.store});
  final SessionStore? store;
  bool offline = false;

  /// The areas alone cannot be read; [areaReads] counts the requests for them.
  bool areasDown = false;
  int areaReads = 0;
  String me;
  String? regionOfCart;
  List<Map<String, String>> areas = const [
    {'id': 'r1', 'name': 'منطقة أولى'},
    {'id': 'r2', 'name': 'منطقة تانية'},
  ];
  final created = <Object?>[];

  late final api = TayarakApi(
    base: Uri.parse('https://api.example.com/api/'),
    store: store,
    transport: MockClient((request) async {
      if (offline) throw http.ClientException('offline');
      final path = request.url.path;
      if (path.endsWith('auth/refresh')) {
        return response({
          'accessToken': 'A' * 43,
          'refreshToken': 'R' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('login')) {
        return response({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('/me')) {
        return response({'id': me, 'displayName': 'عميل', 'role': 'CUSTOMER'});
      }
      if (path.endsWith('/regions')) {
        areaReads++;
        if (areasDown) throw http.ClientException('offline');
        return response(areas);
      }
      if (path.endsWith('/cart') && request.method == 'POST') {
        final region = (jsonDecode(request.body) as Map)['regionId'];
        created.add(region);
        regionOfCart = region as String;
      }
      if (path.endsWith('/cart')) {
        return response({
          'id': regionOfCart == null ? null : 'cart',
          'regionId': regionOfCart,
          'version': 1,
          'items': [],
        });
      }
      if (path.endsWith('catalog/branches')) return response([]);
      return response({'message': 'unexpected'}, 404);
    }),
  );

  Future<void> signIn() => api.login(
    '+10000000000000',
    'synthetic test password',
    requiredRole: 'CUSTOMER',
  );
}

Widget app(Widget child) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: child,
);

void main() {
  group('B12: the delivery area is kept on the phone, per account', () {
    late MemoryRecentStorage phone;
    setUp(() => phone = MemoryRecentStorage());

    test('after an order emptied the cart, the remembered area comes back with a new cart there', () async {
      final service = Service();
      await service.signIn();
      final area = SavedArea(service.api, storage: phone);
      service.regionOfCart = 'r2';
      final regions = await service.api.regions();
      expect(await area.restore(await service.api.cart(), regions), 'r2');
      service.regionOfCart = null; // The order was placed; the app restarts.
      final again = SavedArea(service.api, storage: phone);
      expect(await again.restore(await service.api.cart(), regions), 'r2');
      expect(service.created, ['r2']);
      service.api.close();
    });

    test('another account never gets it, a region no longer served is dropped, and sign-out forgets it', () async {
      final first = Service();
      await first.signIn();
      await SavedArea(first.api, storage: phone).remember('r1');
      final other = Service(me: 'customer-2');
      await other.signIn();
      final theirs = SavedArea(other.api, storage: phone);
      expect(await theirs.recall(), isNull);
      expect(phone.value, isNull, reason: 'the other account value is dropped');

      final area = SavedArea(first.api, storage: phone);
      await area.remember('gone');
      expect(
        await area.restore(await first.api.cart(), await first.api.regions()),
        isNull,
      );
      expect(first.created, isEmpty);
      await area.remember('r1');
      await area.forget();
      expect(await area.recall(), isNull);
      first.api.close();
      other.api.close();
    });
  });

  testWidgets(
    'B12: the shops page opens in the remembered area when the cart is gone',
    (tester) async {
      final service = Service();
      await service.signIn();
      SavedArea.attach(
        service.api,
        SavedArea(service.api, storage: MemoryRecentStorage()),
      );
      await SavedArea.of(service.api).remember('r2');
      String? shown;
      await tester.pumpWidget(
        app(
          CustomerMarket(
            api: service.api,
            onRegionSelected: (name) => shown = name,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(shown, 'منطقة تانية');
      expect(service.created, ['r2']);
      await tester.pumpWidget(const SizedBox());
      service.api.close();
    },
  );

  testWidgets(
    'B12 re-test: after a cold start the home header shows the remembered area',
    (tester) async {
      tester.view
        ..physicalSize = const Size(412, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      // The phone kept this account's session and its area; the cart was emptied by an order.
      final phone = MemoryRecentStorage();
      final before = Service();
      await before.signIn();
      await SavedArea(before.api, storage: phone).remember('r2');
      before.api.close();

      final service = Service(store: MemorySessionStore()..value = 'R' * 43);
      SavedArea.attach(service.api, SavedArea(service.api, storage: phone));
      await tester.pumpWidget(app(CustomerHome(client: service.api)));
      await tester.pumpAndSettle();
      expect(service.api.authenticated, isTrue);
      expect(find.textContaining('منطقة تانية'), findsWidgets);
      expect(find.text('اختار منطقة التوصيل'), findsNothing);
      expect(service.created, ['r2']);
      await tester.pumpWidget(const SizedBox());
      service.api.close();
    },
  );

  testWidgets(
    'opened offline: the customer is still signed in, and the home opens when the network is back',
    (tester) async {
      tester.view
        ..physicalSize = const Size(412, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final store = MemorySessionStore()..value = 'R' * 43;
      final service = Service(store: store)
        ..offline = true
        ..regionOfCart = 'r1';
      await tester.pumpWidget(app(CustomerHome(client: service.api)));
      await tester.pumpAndSettle();
      expect(find.text('مفيش اتصال بالخدمة'), findsOneWidget);
      // No tab asks them to sign in.
      for (final tab in ['طلباتي', 'حسابي', 'الرئيسية']) {
        await tester.tap(find.text(tab));
        await tester.pumpAndSettle();
        expect(find.text('مفيش اتصال بالخدمة'), findsOneWidget, reason: tab);
        expect(find.text('تسجيل الدخول'), findsNothing, reason: tab);
      }
      expect(store.value, 'R' * 43);

      service.offline = false;
      await tester.tap(find.text('جرّب تاني'));
      await tester.pumpAndSettle();
      expect(service.api.authenticated, isTrue);
      expect(find.text('مفيش اتصال بالخدمة'), findsNothing);
      expect(find.textContaining('منطقة أولى'), findsWidgets);
      await tester.pumpWidget(const SizedBox());
      service.api.close();
    },
  );
}
