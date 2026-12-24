// A page that could not be read says only that, with its button to read again: never that there is nothing.
import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';

import 'connected_test.dart' show app, logged, response;
import 'first_steps_test.dart' show close, openHome, signInHere;
import 'home_live_test.dart' show leaveAndReturn;
import 'qa_1_0_0_test.dart' show Service;

const noConnection = 'مفيش اتصال بالخدمة. جرّب تاني.';

final shop = {
  'id': 'b1',
  'regionId': 'r1',
  'label': 'مخبز الفجر',
  'openNow': true,
  'vendor': {'id': 'v1', 'name': 'مخبز الفجر', 'category': 'BAKERY'},
};

/// An area with one shop and one product; [offline] is asked at every request, and the products wait for [gate].
Future<TayarakApi> service(
  bool Function() offline, {
  Completer<void>? Function()? gate,
}) => logged((request) async {
  if (offline()) throw http.ClientException('offline');
  final path = request.url.path;
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'ديروط'},
    ]);
  }
  if (path.endsWith('/cart')) {
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 0,
      'items': <Object>[],
    });
  }
  if (path.endsWith('branches/b1/products')) {
    await gate?.call()?.future;
    return response([
      {'id': 'p1', 'branchId': 'b1', 'name': 'عيش بلدي', 'pricePiasters': 500},
    ]);
  }
  if (path.endsWith('catalog/branches')) return response([shop]);
  return response({'message': 'none'}, 404);
});

void main() {
  testWidgets(
    'the shops could not be read: only that, and a retry that brings them',
    (tester) async {
      var offline = true;
      final api = await service(() => offline);
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerMarket(api: api)));
      await tester.pumpAndSettle();
      expect(find.text(noConnection), findsOneWidget);
      expect(find.text('إعادة المحاولة'), findsOneWidget);
      expect(find.text('لسه مفيش مناطق خدمة متاحة للحساب.'), findsNothing);
      expect(find.text('اختار منطقتك الأول'), findsNothing);
      expect(
        find.text('منطقة الخدمة'),
        findsNothing,
        reason: 'no area to choose from',
      );
      offline = false;
      await tester.tap(find.text('إعادة المحاولة'));
      await tester.pumpAndSettle();
      expect(find.text(noConnection), findsNothing);
      expect(find.textContaining('مخبز الفجر'), findsWidgets);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the products could not be read: only that, and a retry that brings them',
    (tester) async {
      var offline = true;
      final api = await service(() => offline);
      addTearDown(api.close);
      await tester.pumpWidget(
        app(CustomerProducts(api: api, branch: Branch.fromJson(shop))),
      );
      await tester.pumpAndSettle();
      expect(find.text(noConnection), findsOneWidget);
      expect(find.text('مفيش منتجات متاحة دلوقتي.'), findsNothing);
      offline = false;
      await tester.tap(find.text('تحديث المنتجات'));
      await tester.pumpAndSettle();
      expect(find.text(noConnection), findsNothing);
      expect(find.textContaining('عيش بلدي'), findsWidgets);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a product opened while the page is still reading can go into the cart as soon as it is read',
    (tester) async {
      tester.view
        ..physicalSize = const Size(390, 844)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      Completer<void>? gate;
      final api = await service(() => false, gate: () => gate);
      addTearDown(api.close);
      await tester.pumpWidget(
        app(CustomerProducts(api: api, branch: Branch.fromJson(shop))),
      );
      await tester.pumpAndSettle();
      Future<void> wait() async {
        for (var i = 0; i < 10; i++) {
          await tester.pump(const Duration(milliseconds: 100));
        }
      }

      gate = Completer<void>();
      tester
          .state<RefreshIndicatorState>(find.byType(RefreshIndicator))
          .show()
          .ignore();
      await wait();
      await tester.tap(find.textContaining('عيش بلدي').first);
      await wait();
      bool canAdd() =>
          tester
              .widget<FilledButton>(find.byKey(const ValueKey('sheet-add')))
              .onPressed !=
          null;
      expect(canAdd(), isFalse, reason: 'still reading');
      gate.complete();
      await tester.pumpAndSettle();
      expect(canAdd(), isTrue);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the home reads the area again when the customer comes back to the app, only while it is not known',
    (tester) async {
      final phone = Service()
        ..regionOfCart = 'r1'
        ..areasDown = true;
      await openHome(tester, phone);
      await tester.tap(find.text('تسجيل الدخول أو حساب جديد'));
      await tester.pumpAndSettle();
      await signInHere(tester);
      expect(find.textContaining('منطقة أولى'), findsNothing);
      await leaveAndReturn(tester);
      expect(find.textContaining('منطقة أولى'), findsNothing);
      expect(find.text(noConnection), findsNothing, reason: 'a quiet home');

      phone.areasDown = false;
      await leaveAndReturn(tester);
      expect(find.textContaining('منطقة أولى'), findsOneWidget);
      final reads = phone.areaReads;
      await leaveAndReturn(tester);
      expect(phone.areaReads, reads, reason: 'the area is known');
      await close(tester, phone);
    },
  );
}
