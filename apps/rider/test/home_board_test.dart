import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_signals.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/rider_anything.dart';
import 'package:tayarak_rider/rider_home.dart';

import 'anything_test.dart' show request;
import 'device_position_test.dart' show FakeSource, at;
import 'pages.dart';
import 'rider_ride_test.dart' as rides show app, offer;

// «الطلبات» is one list of everything the Rider can take, and the app is at work as soon as it opens. Synthetic only.

http.Response json(Object? value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

/// The open line, as a test wants it.
class Line implements LiveSignals {
  Line(this.api);
  @override
  final TayarakApi api;
  final told = StreamController<LiveSignal>.broadcast();
  @override
  Stream<LiveSignal> get signals => told.stream;
  @override
  bool connected = true;
  @override
  void dispose() => unawaited(told.close());
}

class Board {
  bool online = true, orderOpen = true, rideOpen = true, anythingOpen = true;
  int reads = 0;
  final availability = <Object?>[];

  /// Paths that answer with this status instead; 0 is no answer at all.
  final failing = <String, int>{};
  String status = 'ACTIVE';
  final sent = <String>[];

  /// The next read of the page waits for it.
  Completer<void>? slow;

  late final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    store: MemorySessionStore()..value = 'R' * 43,
    transport: MockClient((r) async {
      final path = r.url.path.replaceFirst('/api/', '');
      if (failing[path] case final status?) {
        if (status == 0) throw http.ClientException('no network');
        return json({'message': 'x'}, status);
      }
      switch (path) {
        case 'auth/refresh' || 'auth/login':
          return json({
            'accessToken': 'A' * 43,
            'refreshToken': 'N' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(minutes: 15))
                .toIso8601String(),
          });
        case 'auth/me':
          return json({
            'id': 'rider',
            'displayName': 'مندوب تجريبي',
            'role': 'RIDER',
          });
        case 'rider/availability':
          online = (jsonDecode(r.body) as Map)['online'] == true;
          availability.add(online);
          return json({'online': online});
        case 'rider/location':
          sent.add(r.body);
          return json({'accepted': true});
        case 'rider/self':
          reads++;
          final offers = [
            if (orderOpen)
              {
                'id': 'offer-order',
                'job': {'orderId': 'order-1'},
                'shops': ['كشري التجربة'],
                'shopCount': 1,
                'expiresAt': DateTime.now()
                    .add(const Duration(days: 3650))
                    .toIso8601String(),
              },
          ];
          await slow?.future;
          return json({
            'activeMasterOrderCount': 0,
            'rider': {
              'status': status,
              'online': online,
              'vehicleType': 'MOTORCYCLE',
            },
            'offers': offers,
          });
        case 'notifications':
          return json({
            'items': [
              for (final id in ['any-1', 'any-gone'])
                {
                  'id': 'notice-$id',
                  'kind': 'ANYTHING_OFFER',
                  'orderId': null,
                  'anythingOrderId': id,
                  'read': true,
                  'resourceType': 'ANYTHING',
                  'title': 'إشعار $id',
                  'createdAt': '2026-12-20T10:00:00.000Z',
                },
            ],
            'nextBefore': null,
          });
        case 'rider/route':
          return json({'route': null, 'geometryState': 'NO_ROUTE'});
        case 'live/rides/rider':
          return json({
            'pollAfterSeconds': 5,
            'ride': null,
            'offers': [
              if (rideOpen) rides.offer({'id': 'offer-ride'}),
            ],
          });
        case 'anything/rider/board':
          return json({
            'reason': null,
            'mine': [],
            'open': [
              if (anythingOpen) request('OPEN', extra: {'id': 'any-1'}),
            ],
          });
      }
      return json({'message': 'Not Found'}, 404);
    }),
  );

  Future<void> show(
    WidgetTester t,
    FakeSource gps, {
    Size size = const Size(420, 3200),
    DateTime Function()? clock,
  }) async {
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(
      rides.app(
        ConnectedRider(
          client: api,
          positionSource: gps,
          clock: clock ?? DateTime.now,
        ),
      ),
    );
    await t.pumpAndSettle();
  }

  Future<void> close(WidgetTester t, FakeSource gps) async {
    await t.pumpWidget(const SizedBox());
    await gps.fixes.close();
    await gps.status.close();
    api.close();
  }
}

void main() {
  tearDown(() {
    LiveSignals.current = null;
    ConnectedRider.offFor = null;
  });
  FakeSource place() => FakeSource()..first = at(27.0, 31.0);
  Future<void> seconds(WidgetTester t, int count) async {
    for (var i = 0; i < count; i++) {
      await t.pump(const Duration(seconds: 1));
    }
    await t.pumpAndSettle();
  }

  testWidgets(
    'shop orders, personal rides and requests wait in one list, each with its own two answers',
    (t) async {
      final board = Board(), gps = place();
      await board.show(t, gps);
      expect(find.text('العروض المتاحة'), findsOneWidget);
      expect(find.text('مشوار شخصي'), findsOneWidget);
      expect(find.text('طلب من محل'), findsOneWidget);
      expect(find.byType(AnythingOfferCard), findsOneWidget);
      expect(find.text('قبول المشوار'), findsOneWidget);
      expect(find.text('اقبل الطلب'), findsNWidgets(2));
      // Only the work: no brand, name, bell or money on this tab, and no switch.
      expect(find.text('طيارك'), findsNothing);
      expect(find.textContaining('مندوب تجريبي'), findsNothing);
      expect(find.byIcon(Icons.notifications_none), findsNothing);
      expect(find.text('مكسبك'), findsNothing);
      expect(find.byType(Switch), findsNothing);
      await board.close(t, gps);
    },
  );

  testWidgets(
    'an offer another Rider took leaves at once, before any answer of the service',
    (t) async {
      final board = Board(), gps = place();
      final line = Line(board.api);
      LiveSignals.current = line;
      await board.show(t, gps);
      final told = line.told;
      for (final (gone, close, text) in [
        ('offer-ride', (Board b) => b.rideOpen = false, 'مشوار شخصي'),
        ('offer-order', (Board b) => b.orderOpen = false, 'طلب من محل'),
        ('any-1', (Board b) => b.anythingOpen = false, 'اطلب أي حاجة'),
      ]) {
        expect(find.text(text), findsOneWidget, reason: gone);
        final slow = board.slow = Completer<void>();
        close(board);
        told.add(LiveSignal(gone: gone));
        await t.pump();
        await t.pump();
        expect(find.text(text), findsNothing, reason: '$gone: at once');
        slow.complete();
        board.slow = null;
        await t.pumpAndSettle();
        expect(find.text(text), findsNothing, reason: '$gone: after the read');
      }
      expect(find.text('مستني طلب'), findsOneWidget);
      line.dispose();
      await board.close(t, gps);
    },
  );

  testWidgets(
    'an answer that was asked for before the offer was over does not bring it back',
    (t) async {
      final board = Board(), gps = place();
      final line = Line(board.api);
      LiveSignals.current = line;
      await board.show(t, gps);
      final slow = board.slow = Completer<void>();
      line.told.add(const LiveSignal());
      await t.pump();
      await t.pump();
      // The read is on its way with the offer in it.
      line.told.add(const LiveSignal(gone: 'offer-order'));
      board.orderOpen = false;
      await t.pump();
      await t.pump();
      expect(find.text('طلب من محل'), findsNothing);
      slow.complete();
      await t.pump();
      await t.pump(const Duration(milliseconds: 50));
      expect(find.text('طلب من محل'), findsNothing);
      board.slow = null;
      await t.pumpAndSettle();
      expect(find.text('طلب من محل'), findsNothing);
      line.dispose();
      await board.close(t, gps);
    },
  );

  testWidgets(
    'the page hears of a change instead of asking: a new offer at once, and few reads while the line is open',
    (t) async {
      final board = Board()
        ..orderOpen = false
        ..rideOpen = false
        ..anythingOpen = false;
      final gps = place(), line = Line(board.api);
      LiveSignals.current = line;
      await board.show(t, gps);
      final before = board.reads;
      for (var i = 0; i < 60; i++) {
        await t.pump(const Duration(seconds: 1));
      }
      expect(board.reads, before, reason: 'a quiet minute');
      board.rideOpen = true;
      line.told.add(const LiveSignal());
      await t.pumpAndSettle();
      expect(board.reads, before + 1);
      expect(find.text('مشوار شخصي'), findsOneWidget);
      // A customer's map is not this page's business.
      line.told.add(const LiveSignal(position: true));
      await t.pumpAndSettle();
      expect(board.reads, before + 1);
      line.dispose();
      await board.close(t, gps);
    },
  );

  testWidgets(
    'opening the app is going online: our own words, then the phone asks for the place',
    (t) async {
      final board = Board()..online = false;
      final gps = place()..permission = LocationPermission.denied;
      await board.show(t, gps);
      expect(find.text('نشارك موقعك وانت بتستقبل عروض؟'), findsOneWidget);
      expect([gps.asked, board.availability], [0, isEmpty]);
      gps.answerPermission = LocationPermission.whileInUse;
      await t.tap(find.text('موافق، اتصل'));
      await t.pumpAndSettle();
      expect(gps.asked, 1);
      expect(board.availability, [true]);
      expect(board.sent, isNotEmpty);
      expect(find.text('العروض المتاحة'), findsOneWidget);
      await board.close(t, gps);
    },
  );

  testWidgets(
    'a Rider who already allowed the place is online without a question',
    (t) async {
      final board = Board()..online = false;
      final gps = place();
      await board.show(t, gps);
      expect(find.byType(AlertDialog), findsNothing);
      expect(board.availability, [true]);
      expect(board.sent, isNotEmpty);
      await board.close(t, gps);
    },
  );

  testWidgets(
    'a Rider who said no is not asked again by coming back, and starts from the page',
    (t) async {
      final board = Board()..online = false;
      final gps = place()..permission = LocationPermission.denied;
      await board.show(t, gps);
      await t.tap(find.text('رجوع'));
      await t.pumpAndSettle();
      expect([gps.asked, board.availability], [0, isEmpty]);
      expect(find.byType(OfflineHero), findsNothing, reason: 'offers wait');
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        t.binding.handleAppLifecycleStateChanged(state);
        await t.pumpAndSettle();
      }
      expect(find.text('نشارك موقعك وانت بتستقبل عروض؟'), findsNothing);
      expect([gps.asked, board.availability], [0, isEmpty]);
      gps.answerPermission = LocationPermission.whileInUse;
      await t.tap(find.text('ابدأ الشغل'));
      await t.pumpAndSettle();
      await t.tap(find.text('موافق، اتصل'));
      await t.pumpAndSettle();
      expect(board.availability, [true]);
      await board.close(t, gps);
    },
  );

  testWidgets(
    'switched off on «حسابي» the reception stays off until the Rider starts it',
    (t) async {
      final board = Board(), gps = place();
      await board.show(t, gps);
      await switchWork(t);
      await t.tap(find.text('قفل الاستقبال'));
      await t.pump();
      // The phone's own stream closes in real time.
      await t.runAsync(() => Future<void>.delayed(Duration.zero));
      await t.pumpAndSettle();
      expect(board.availability, [false]);
      await openTab(t, 'الطلبات');
      expect(
        find.text('انت مش متصل دلوقتي، فمش هتجيلك عروض جديدة.'),
        findsOneWidget,
      );
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        t.binding.handleAppLifecycleStateChanged(state);
        await t.pumpAndSettle();
      }
      expect(board.availability, [false]);
      await switchWork(t);
      expect(board.availability, [false, true]);
      await board.close(t, gps);
    },
  );

  testWidgets(
    'why the app could not go online stays to be read, though the service tells of the try at once',
    (t) async {
      final board = Board()..online = false;
      final gps = place()..enabled = false, line = Line(board.api);
      LiveSignals.current = line;
      var now = DateTime.now();
      await board.show(t, gps, clock: () => now);
      final why = find.textContaining('شغّل الـ GPS');
      expect(board.availability, [true, false]);
      expect(why, findsWidgets);
      final before = board.reads;
      line.told.add(const LiveSignal());
      await t.pumpAndSettle();
      expect(board.reads, before + 1);
      expect(why, findsWidgets);
      expect(board.availability, [true, false], reason: 'not tried again');
      now = now.add(const Duration(seconds: 20));
      line.told.add(const LiveSignal());
      await t.pumpAndSettle();
      expect(why, findsNothing);
      line.dispose();
      await board.close(t, gps);
    },
  );

  testWidgets(
    'switched off without a network: nothing is shared again, and the service hears of it later',
    (t) async {
      var now = DateTime.now();
      final board = Board(), gps = place();
      await board.show(t, gps, clock: () => now);
      await switchWork(t);
      final sent = board.sent.length;
      board.failing['rider/availability'] = 0;
      await t.tap(find.text('قفل الاستقبال'));
      await t.pump();
      await t.runAsync(() => Future<void>.delayed(Duration.zero));
      await seconds(t, 1);
      expect(board.availability, isEmpty);
      now = now.add(const Duration(minutes: 2));
      await seconds(t, 1);
      expect(board.online, isTrue);
      expect(gps.fixes.hasListener, isFalse);
      board.failing.clear();
      now = now.add(const Duration(minutes: 2));
      await seconds(t, 1);
      expect(board.availability, [false]);
      expect(gps.fixes.hasListener, isFalse);
      expect(board.sent, hasLength(sent));
      // Another language builds the page anew: the Rider stays off.
      await t.pumpWidget(const SizedBox());
      board.api.close();
      final again = Board()..online = false;
      await again.show(t, gps);
      expect(again.availability, isEmpty);
      expect(gps.fixes.hasListener, isFalse);
      await again.close(t, gps);
    },
  );

  testWidgets(
    'opened without a network, the app goes online by itself after its first good read',
    (t) async {
      var now = DateTime.now();
      final board = Board()
        ..online = false
        ..failing['rider/self'] = 0;
      final gps = place();
      await board.show(t, gps, clock: () => now);
      expect(board.availability, isEmpty);
      board.failing
        ..clear()
        ..['rider/availability'] = 0;
      now = now.add(const Duration(seconds: 20));
      await seconds(t, 1);
      expect(board.availability, isEmpty);
      board.failing.clear();
      now = now.add(const Duration(seconds: 20));
      await seconds(t, 1);
      expect(board.availability, [true]);
      now = now.add(const Duration(seconds: 20));
      await seconds(t, 1);
      expect(board.availability, [true], reason: 'once');
      await board.close(t, gps);
    },
  );

  testWidgets('an account approved with the app open goes to work', (t) async {
    final board = Board()
      ..online = false
      ..status = 'PENDING';
    final gps = place(), line = Line(board.api);
    LiveSignals.current = line;
    await board.show(t, gps);
    expect(board.availability, isEmpty);
    board.status = 'ACTIVE';
    line.told.add(const LiveSignal());
    await t.pumpAndSettle();
    expect(board.availability, [true]);
    line.dispose();
    await board.close(t, gps);
  });

  testWidgets(
    'a part that did not answer hides nothing else, and is asked for again soon',
    (t) async {
      var now = DateTime.now();
      final board = Board()..orderOpen = false;
      final gps = place(), line = Line(board.api);
      LiveSignals.current = line;
      await board.show(t, gps, clock: () => now);
      for (final status in [500, 504]) {
        board
          ..failing['anything/rider/board'] = status
          ..orderOpen = true;
        line.told.add(const LiveSignal());
        await t.pumpAndSettle();
        expect(find.text('طلب من محل'), findsOneWidget, reason: '$status');
        expect(find.byType(AnythingOfferCard), findsOneWidget);
        final before = board.reads;
        board
          ..failing.clear()
          ..orderOpen = false;
        now = now.add(const Duration(seconds: 16));
        await seconds(t, 1);
        expect(board.reads, before + 1, reason: 'although the line is open');
        now = now.add(const Duration(seconds: 16));
        await seconds(t, 1);
        expect(board.reads, before + 1, reason: 'the whole page is there');
      }
      line.dispose();
      await board.close(t, gps);
    },
  );

  testWidgets(
    'the page works while the phone still looks for its place, and reads again once it has one',
    (t) async {
      final board = Board()..online = false;
      final gps = place()..slow = Completer<Position>();
      await board.show(t, gps);
      expect(board.availability, [true]);
      expect(board.sent, isEmpty);
      final accept = find.widgetWithText(FilledButton, 'قبول المشوار');
      expect(t.widget<FilledButton>(accept).onPressed, isNotNull);
      final before = board.reads;
      gps.slow!.complete(at(27.0, 31.0));
      await t.pumpAndSettle();
      expect(board.sent, hasLength(1));
      expect(board.reads, before + 1);
      await board.close(t, gps);
    },
  );

  testWidgets(
    'a notice about a request leads to its card, or to the top of the list when it is gone',
    (t) async {
      final board = Board(), gps = place();
      await board.show(t, gps, size: const Size(360, 640));
      Future<double> after(String id) async {
        await openNotices(t);
        await t.tap(find.text('إشعار $id'));
        await t.pumpAndSettle();
        final list = find.byType(Scrollable).first;
        return t.state<ScrollableState>(list).position.pixels;
      }

      expect(await after('any-1'), greaterThan(0));
      expect(find.byType(AnythingOfferCard).hitTestable(), findsOneWidget);
      expect(await after('any-gone'), 0);
      await board.close(t, gps);
    },
  );

  testWidgets('sending the place after switching off is going back to work', (
    t,
  ) async {
    final board = Board(), gps = place();
    await board.show(t, gps);
    await switchWork(t);
    board.failing['rider/availability'] = 0;
    await t.tap(find.text('قفل الاستقبال'));
    await t.pump();
    await t.runAsync(() => Future<void>.delayed(Duration.zero));
    await t.pumpAndSettle();
    board.failing.clear();
    final send = find.text('ابعت موقعي');
    await openTab(t, 'الطلبات');
    await t.tap(send);
    await t.pumpAndSettle();
    await seconds(t, 20);
    expect(gps.fixes.hasListener, isTrue);
    expect(board.online, isTrue);
    expect(send, findsNothing);
    await board.close(t, gps);
  });

  testWidgets(
    'a read that did not reach the service is tried again soon, although the line is open',
    (t) async {
      var now = DateTime.now();
      final board = Board()..rideOpen = false;
      final gps = place(), line = Line(board.api);
      LiveSignals.current = line;
      await board.show(t, gps, clock: () => now);
      board
        ..rideOpen = true
        ..failing['rider/self'] = 0;
      line.told.add(const LiveSignal());
      await seconds(t, 1);
      expect(find.text('مشوار شخصي'), findsNothing);
      board.failing.clear();
      now = now.add(const Duration(seconds: 16));
      await seconds(t, 1);
      expect(find.text('مشوار شخصي'), findsOneWidget);
      line.dispose();
      await board.close(t, gps);
    },
  );
}
