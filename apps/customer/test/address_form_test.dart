// «عنوان جديد»: where its map stands, and what «حفظ العنوان» says when something is missing. All data is synthetic.
import 'dart:async';
import 'dart:convert';

import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/customer_addresses.dart';
import 'package:tayarak_customer/saved_area.dart';

import 'connected_test.dart' show logged, response;

const area = LatLng(27.5569, 30.8076);

/// A customer whose cart is in one area with a known middle.
class Service {
  /// The requests, such as `GET cart`, and the addresses sent.
  final asked = <String>[], sent = <Json>[];
  bool offline = false;

  /// Holds back the areas until it is completed.
  Completer<void>? hold;
  late final TayarakApi api;

  Future<void> start() async {
    api = await logged((request) async {
      final path = request.url.path.split('/api/').last;
      asked.add('${request.method} $path');
      if (offline) throw http.ClientException('offline');
      if (path == 'cart') {
        return response({
          'id': 'c1',
          'regionId': 'r1',
          'version': 0,
          'items': <Object>[],
        });
      }
      if (path == 'regions') {
        await hold?.future;
        return response([
          {
            'id': 'r1',
            'name': 'ديروط',
            'center': {'lat': area.latitude, 'lng': area.longitude},
          },
          {
            'id': 'r2',
            'name': 'منطقة تانية',
            'center': {'lat': 27.44, 'lng': 30.81},
          },
        ]);
      }
      if (path == 'customer/addresses' && request.method == 'POST') {
        sent.add(jsonDecode(request.body) as Json);
        return response({'id': 'a1', 'version': 0}, 201);
      }
      return response({'items': <Object>[]});
    });
    addTearDown(api.close);
    SavedArea.attach(api, SavedArea(api, storage: MemoryRecentStorage()));
  }
}

/// «عنوان جديد» on a phone of [size], as a real customer opens it.
Future<void> open(
  WidgetTester t,
  Service service, {
  Size size = const Size(360, 800),
  double text = 1,
  bool still = false,
}) async {
  t.view
    ..physicalSize = size
    ..devicePixelRatio = 1;
  addTearDown(t.view.reset);
  await t.pumpWidget(
    MaterialApp(
      theme: tayarakTheme(),
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: TextScaler.linear(text),
          disableAnimations: still,
        ),
        child: child!,
      ),
      home: AddressForm(api: service.api, samplePoints: false, showMap: true),
    ),
  );
  await t.pumpAndSettle();
}

final map = find.byType(FlutterMap);
MapCamera camera(WidgetTester t) =>
    t.widget<FlutterMap>(map).mapController!.camera;

/// Moves the page until [what] can be tapped; a finger on the map would move the map instead.
Future<void> reach(WidgetTester t, Finder what) async {
  final page = t.state<ScrollableState>(find.byType(Scrollable).first).position;
  for (
    var to = 0.0;
    what.hitTestable().evaluate().isEmpty && to < page.maxScrollExtent;
    to += 60
  ) {
    page.jumpTo(to);
    await t.pumpAndSettle();
  }
}

/// The whole country, from the north coast to the south, and from the west to the Red Sea.
bool wide(WidgetTester t) => const [
  LatLng(31.4, 30.4),
  LatLng(24.1, 32.9),
  LatLng(27.2, 27.0),
  LatLng(27.3, 33.8),
].every(camera(t).visibleBounds.contains);

void main() {
  test('the area that the app knows follows the choice, and leaves with the account', () async {
    final service = Service();
    await service.start();
    final saved = SavedArea.of(service.api);
    expect(saved.region, isNull);
    await saved.restore(await service.api.cart(), await service.api.regions());
    expect(saved.region?.id, 'r1');
    await saved.remember('r2');
    expect(saved.region?.name, 'منطقة تانية');
    await saved.forget();
    expect(saved.region, isNull);
    await saved.remember('r1');
    await service.api.logout();
    expect(saved.region, isNull, reason: 'nobody is signed in');
  });

  group('the map', () {
    testWidgets('opens at once over the area that the home has read', (
      t,
    ) async {
      final service = Service();
      await service.start();
      await SavedArea.of(service.api)
          .restore(await service.api.cart(), await service.api.regions());
      service.asked.clear();
      await open(t, service);
      expect((camera(t).center, camera(t).zoom), (area, 13));
      expect(service.asked, isEmpty, reason: 'nothing to ask for');
      await t.pumpWidget(const SizedBox());
    });

    testWidgets(
      'shows the whole country until the area is known, and then the area',
      (t) async {
        final service = Service()..hold = Completer();
        await service.start();
        await open(t, service);
        expect(wide(t), isTrue, reason: '${camera(t).visibleBounds}');
        service.hold!.complete();
        await t.pumpAndSettle();
        expect((camera(t).center, camera(t).zoom), (area, 13));
        await t.pumpWidget(const SizedBox());
      },
    );

    testWidgets('stays where the customer moved it', (t) async {
      final service = Service()..hold = Completer();
      await service.start();
      await open(t, service);
      final before = camera(t).center;
      await t.drag(map, const Offset(90, 0));
      await t.pumpAndSettle();
      final moved = (camera(t).center, camera(t).zoom);
      expect(moved.$1, isNot(before));
      service.hold!.complete();
      await t.pumpAndSettle();
      expect((camera(t).center, camera(t).zoom), moved);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets(
      'asks for the area again after a read that failed, only until it is known or the map was moved',
      (t) async {
        for (final touched in [false, true]) {
          final service = Service()..offline = true;
          await service.start();
          await open(t, service);
          // The client itself sends a read twice before it gives up.
          await t.pump(const Duration(seconds: 1));
          await t.pumpAndSettle();
          expect(service.asked, ['GET cart', 'GET cart']);
          final before = camera(t).center;
          if (touched) {
            await t.drag(map, const Offset(90, 0));
            await t.pumpAndSettle();
            expect(camera(t).center, isNot(before));
          }
          service
            ..offline = false
            ..asked.clear();
          await t.pump(const Duration(seconds: 10));
          await t.pumpAndSettle();
          if (touched) {
            expect(service.asked, isEmpty);
            expect(camera(t).center, isNot(area));
          } else {
            expect(service.asked, ['GET cart', 'GET regions']);
            expect((camera(t).center, camera(t).zoom), (area, 13));
          }
          service.asked.clear();
          await t.pump(const Duration(minutes: 1));
          expect(service.asked, isEmpty);
          await t.pumpWidget(const SizedBox());
        }
      },
    );

    testWidgets(
      'says that the place is in another town, and goes back to the area',
      (t) async {
        final service = Service();
        await service.start();
        await open(t, service);
        final note = find.widgetWithText(
          Notice,
          'المكان ده بعيد عن منطقة التوصيل بتاعتك (ديروط).',
        );
        Future<void> pin() async {
          await t.tapAt(t.getCenter(map));
          await t.pump(const Duration(milliseconds: 400));
          await t.pumpAndSettle();
        }

        await pin();
        expect(note, findsNothing, reason: 'the middle of the area');

        t
            .widget<FlutterMap>(map)
            .mapController!
            .move(const LatLng(30.0444, 31.2357), 13);
        await t.pumpAndSettle();
        await pin();
        expect(note, findsOneWidget);

        final back = find.text('ارجع لمنطقتي');
        await reach(t, back);
        await t.tap(back);
        await t.pumpAndSettle();
        expect((camera(t).center, camera(t).zoom), (area, 13));
        expect(note, findsNothing);

        // The far place is gone with it: saving asks for the place again.
        await t.enterText(find.byType(TextFormField).first, 'البيت');
        await t.enterText(find.byType(TextFormField).last, 'شارع الجمهورية');
        await t.tap(find.text('حفظ العنوان'));
        await t.pumpAndSettle();
        expect(service.sent, isEmpty);
        expect(
          find.text(
            'قبل ما تحفظ، حدد المكان: دوس على الخريطة أو استخدم مكانك دلوقتي.',
          ),
          findsOneWidget,
        );
        await t.pumpWidget(const SizedBox());
      },
    );

    testWidgets('never turns under two fingers', (t) async {
      final service = Service();
      await service.start();
      await open(t, service);
      final middle = t.getCenter(map), zoom = camera(t).zoom;
      final fingers = [
        await t.startGesture(middle - const Offset(40, 0), pointer: 11),
        await t.startGesture(middle + const Offset(40, 0), pointer: 12),
      ];
      // A little apart, and round by about 60 degrees.
      for (var i = 1; i <= 12; i++) {
        final to = Offset.fromDirection(i * 0.0873, 40 + i * 5);
        await fingers[0].moveTo(middle - to);
        await fingers[1].moveTo(middle + to);
        await t.pump(const Duration(milliseconds: 16));
      }
      for (final finger in fingers) {
        await finger.up();
      }
      await t.pumpAndSettle();
      expect(camera(t).zoom, greaterThan(zoom));
      expect(camera(t).rotation, 0);
      await t.pumpWidget(const SizedBox());
    });
  });

  group('«حفظ العنوان» with something missing', () {
    /// The sentence right over the button, where nothing covers it.
    Finder said(String words) => find
        .descendant(
          of: find.byType(BottomBar),
          matching: find.widgetWithText(Notice, words),
        )
        .hitTestable();
    Future<void> save(WidgetTester t) async {
      await t.tap(find.text('حفظ العنوان'));
      await t.pumpAndSettle();
    }

    /// The whole of [field] is on the screen, over the bar at the foot.
    void shows(WidgetTester t, Finder field) {
      final at = t.getRect(field),
          top = t.getRect(find.byType(AppBar)).bottom,
          foot = t.getRect(find.byType(BottomBar)).top;
      expect(at.top, greaterThanOrEqualTo(top), reason: '$at');
      expect(at.bottom, lessThanOrEqualTo(foot), reason: '$at over $foot');
    }

    const name = 'اكتب اسم العنوان.',
        details = 'اكتب الشارع والعمارة والدور والشقة.',
        both = 'اكتب اسم العنوان، والشارع والعمارة والدور والشقة.';
    final nameField = find.byType(TextFormField).first,
        detailsField = find.byType(TextFormField).last;

    for (final (size, text) in const [
      (Size(360, 800), 1.0),
      (Size(384, 854), 1.0),
      (Size(360, 800), 2.0),
      (Size(320, 568), 1.0),
    ]) {
      testWidgets(
        'says over the button that the street is missing, and brings its field: $size, text $text',
        (t) async {
          final service = Service();
          await service.start();
          await open(t, service, size: size, text: text);
          await t.tapAt(t.getCenter(map));
          await t.pump(const Duration(milliseconds: 400));
          await t.pumpAndSettle();
          final home = find.widgetWithText(ChoicePill, 'البيت');
          await reach(t, home);
          await t.tap(home);
          await t.pumpAndSettle();
          await save(t);
          expect(said(details), findsOneWidget);
          shows(t, detailsField);
          expect(service.sent, isEmpty);

          await t.enterText(detailsField, 'شارع الجمهورية، عمارة 3');
          await save(t);
          expect(service.sent.single['label'], 'البيت');
          expect(service.sent.single['details'], 'شارع الجمهورية، عمارة 3');
          await t.pumpWidget(const SizedBox());
        },
      );
    }

    testWidgets('names only what is missing, and shows the first empty field', (
      t,
    ) async {
      final service = Service();
      await service.start();
      await open(t, service, size: const Size(360, 640));
      await save(t);
      expect(said(both), findsOneWidget);
      shows(t, nameField);

      await t.enterText(detailsField, 'شارع الجمهورية');
      await save(t);
      expect(said(name), findsOneWidget);
      shows(t, nameField);

      // Only spaces are nothing.
      await t.enterText(nameField, 'البيت');
      await t.enterText(detailsField, '   ');
      await save(t);
      expect(said(details), findsOneWidget);
      shows(t, detailsField);

      // Everything is written: what is left is the place, with the two ways to choose it at the top.
      await t.enterText(detailsField, 'شارع الجمهورية');
      await save(t);
      expect(
        said(
          'قبل ما تحفظ، حدد المكان: دوس على الخريطة أو استخدم مكانك دلوقتي.',
        ),
        findsOneWidget,
      );
      shows(t, find.text('استخدم مكاني دلوقتي'));
      expect(map.hitTestable(), findsOneWidget);
      expect(service.sent, isEmpty);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('takes the red words away as soon as a field is right', (
      t,
    ) async {
      final service = Service();
      await service.start();
      await open(t, service);
      final red = find.text('الخانة دي مطلوبة');
      await t.enterText(nameField, ' ');
      await t.pumpAndSettle();
      expect(red, findsNothing, reason: 'nobody pressed the button yet');
      await save(t);
      expect(red, findsNWidgets(2));

      final home = find.widgetWithText(ChoicePill, 'البيت');
      await reach(t, home);
      await t.tap(home);
      await t.pumpAndSettle();
      expect(red, findsOneWidget);
      await t.enterText(detailsField, 'شارع الجمهورية');
      await t.pumpAndSettle();
      expect(red, findsNothing);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('moves at once on a phone that asks for less motion', (
      t,
    ) async {
      final service = Service();
      await service.start();
      await open(t, service, still: true);
      await t.enterText(nameField, 'البيت');
      await t.pumpAndSettle();
      t
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position
          .jumpTo(0);
      await t.pumpAndSettle();
      await t.tap(find.text('حفظ العنوان'));
      await t.pump();
      await t.pump();
      shows(t, detailsField);
      await t.pumpWidget(const SizedBox());
    });
  });
}
