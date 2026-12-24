// The account leaves this phone, signed out or deleted for good: nothing of it stays on the phone or on the screen.
import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/google_account.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/main.dart';
import 'package:tayarak_customer/saved_area.dart';

import 'accessibility_test.dart' show rideAnswer;
import 'connected_test.dart' show app, logged, response;

/// A phone with one Google account, which confirms the deletion.
class Google implements GoogleAccounts {
  @override
  bool get available => true;
  @override
  Future<String?> token(String serverClientId) async => 'synthetic-token';
}

final shop = {
  'id': 'b1',
  'regionId': 'r1',
  'label': 'مخبز الفجر',
  'openNow': true,
  'vendor': {'id': 'v1', 'name': 'مخبز الفجر', 'category': 'BAKERY'},
};
final bread = {
  'id': 'p1',
  'branchId': 'b1',
  'name': 'عيش بلدي',
  'pricePiasters': 500,
};

/// A customer whose area has rides open; [ride] is the ride on its way, if any. [asked] names each request, and the
/// cart waits for [hold].
Future<TayarakApi> service({
  Object? ride,
  required List<String> asked,
  Completer<void>? Function()? hold,
}) => logged((request) async {
  final path = request.url.path;
  asked.add('${request.method} ${path.split('/api/').last}');
  if (path.endsWith('auth/account/deletion')) return response({'ok': true});
  if (path.endsWith('auth/google/options')) {
    return response({'enabled': true, 'clientId': 'synthetic-client'});
  }
  if (path.endsWith('auth/account')) {
    return response({
      'phone': '+201000000000',
      'displayName': 'عميل تجريبي',
      'role': 'CUSTOMER',
      'hasPassword': false,
      'sessions': [
        {'id': 's1'},
      ],
    });
  }
  if (path.endsWith('live/rides/active')) return response({'ride': ride});
  if (path.endsWith('/status')) {
    return response({
      'personalRide': true,
      'vehicles': ['MOTORCYCLE'],
    });
  }
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'ديروط'},
    ]);
  }
  if (path.endsWith('/cart')) {
    await hold?.call()?.future;
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 0,
      'items': <Object>[],
    });
  }
  return response({'message': 'none'}, 404);
});

void main() {
  for (final deleted in [false, true]) {
    testWidgets(
      deleted
          ? 'a deleted account leaves the phone as clean as signing out does'
          : 'signing out leaves nothing of the account on the phone or on the home',
      (tester) async {
        tester.view
          ..physicalSize = const Size(412, 2400)
          ..devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        final device = GoogleAccounts.device;
        GoogleAccounts.device = Google();
        addTearDown(() => GoogleAccounts.device = device);
        final asked = <String>[];
        final api = await service(
          ride: deleted ? null : rideAnswer(),
          asked: asked,
        );
        addTearDown(api.close);
        final area = MemoryRecentStorage(), opened = MemoryRecentStorage();
        SavedArea.attach(api, SavedArea(api, storage: area));
        RecentlyViewed.attach(api, RecentlyViewed(api, storage: opened));
        await RecentlyViewed.of(api)
            .add(Product.fromJson(bread), Branch.fromJson(shop));
        await tester.pumpWidget(app(CustomerHome(client: api)));
        await tester.tap(find.text('الرئيسية'));
        await tester.pumpAndSettle();
        expect(find.textContaining('ديروط'), findsWidgets);
        expect(find.text('عيش بلدي'), findsOneWidget);
        expect(find.text('مشوار شخصي'), findsOneWidget);
        expect(
          find.text('عندك مشوار شغال'),
          deleted ? findsNothing : findsOneWidget,
        );
        expect([area.value, opened.value], everyElement(isNotNull));

        await tester.tap(find.text('حسابي'));
        await tester.pumpAndSettle();
        if (deleted) {
          await tester.tap(find.text('تعديل'));
          await tester.pumpAndSettle();
          await tester.tap(find.byKey(const ValueKey('account-delete')));
          await tester.pumpAndSettle();
          await tester.tap(find.text('امسح الحساب نهائي'));
        } else {
          await tester.tap(find.text('خروج'));
        }
        await tester.pumpAndSettle();
        expect(
          asked.contains('POST auth/account/deletion'),
          deleted,
          reason: '$asked',
        );
        expect(api.authenticated, isFalse);
        expect(find.byType(SignInCard), findsOneWidget);
        expect([area.value, opened.value], [null, null]);

        await tester.tap(find.text('الرئيسية'));
        await tester.pumpAndSettle();
        expect(find.textContaining('ديروط'), findsNothing);
        expect(find.textContaining('اختار منطقة التوصيل'), findsWidgets);
        expect(find.text('عيش بلدي'), findsNothing);
        expect(find.text('عندك مشوار شغال'), findsNothing);
        expect(find.text('مشوار شخصي'), findsNothing);
        await tester.pumpWidget(const SizedBox());
      },
    );
  }

  testWidgets(
    'an answer that comes after signing out brings nothing of the account back',
    (tester) async {
      tester.view
        ..physicalSize = const Size(412, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      Completer<void>? hold;
      final api = await service(
        ride: rideAnswer(),
        asked: [],
        hold: () => hold,
      );
      addTearDown(api.close);
      SavedArea.attach(api, SavedArea(api, storage: MemoryRecentStorage()));
      await tester.pumpWidget(app(CustomerHome(client: api)));
      await tester.tap(find.text('الرئيسية'));
      await tester.pumpAndSettle();
      expect(find.text('عندك مشوار شغال'), findsOneWidget);

      hold = Completer();
      await tester.tap(find.text('الرئيسية'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('حسابي'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('خروج'));
      await tester.pumpAndSettle();
      expect(api.authenticated, isFalse);
      hold.complete();
      await tester.pumpAndSettle();
      await tester.tap(find.text('الرئيسية'));
      await tester.pumpAndSettle();
      expect(find.text('عندك مشوار شغال'), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('a customer who only looked at their details stays signed in', (
    tester,
  ) async {
    tester.view
      ..physicalSize = const Size(412, 2400)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final api = await service(asked: []);
    addTearDown(api.close);
    final area = MemoryRecentStorage();
    SavedArea.attach(api, SavedArea(api, storage: area));
    await tester.pumpWidget(app(CustomerHome(client: api)));
    await tester.tap(find.text('الرئيسية'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('حسابي'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('تعديل'));
    await tester.pumpAndSettle();
    tester.state<NavigatorState>(find.byType(Navigator).first).pop();
    await tester.pumpAndSettle();
    expect(api.authenticated, isTrue);
    expect(area.value, isNotNull);
    await tester.tap(find.text('الرئيسية'));
    await tester.pumpAndSettle();
    expect(find.textContaining('ديروط'), findsWidgets);
    await tester.pumpWidget(const SizedBox());
  });
}
