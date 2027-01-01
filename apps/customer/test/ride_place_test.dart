import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart' show LatLng;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/customer_ride.dart';
import 'package:tayarak_customer/l10n_en.dart';
import 'package:tayarak_customer/ride_frame.dart' show RidePlaceRow;

import 'connected_test.dart' show logged, response;
import 'customer_ride_test.dart' show addresses, app, close, phone;
import 'language_test.dart' show arabicOnScreen;
import 'ride_request_test.dart' show phoneAt;
import 'tour.dart' show checkScreen, loadRealFonts, tourApp;

// Choosing one place of a ride: by writing its name, on the map, or from the customer's own places. Synthetic names and
// points only.

Map<String, Object?> spot(
  String name,
  String kind,
  double lat,
  double lng, {
  String? other,
  int? meters,
}) => {
  'name': name,
  'other': other,
  'kind': kind,
  'lat': lat,
  'lng': lng,
  'meters': meters,
};
final republic = spot('شارع الجمهورية', 'STREET', 27.004, 31.004, meters: 420),
    army = spot(
      'شارع الجيش',
      'STREET',
      27.006,
      31.001,
      other: 'شارع المحطة',
      meters: 1260,
    ),
    clinic = spot('النور التخصصي', 'HEALTH', 27.01, 31.01, meters: 2340);

/// What the service was asked, and what it answers; a test changes what it needs.
class Places {
  final searches = <Json>[], looks = <Json>[];
  FutureOr<http.Response> Function(String text) search = (_) =>
      response({'places': <Object?>[]});
  Map<String, Object?>? near;

  Future<http.Response> answer(http.Request request) async {
    final path = request.url.path;
    Json body() => jsonDecode(request.body) as Json;
    if (path.endsWith('/customer/addresses')) return response(addresses);
    if (path.endsWith('/map/places')) {
      searches.add(body());
      return search(searches.last['text'] as String);
    }
    if (path.endsWith('/map/places/near')) {
      looks.add(body());
      return response({'place': near});
    }
    return response({'items': <Object?>[]});
  }
}

const gate = RidePoint('بوابة المصنع، الطريق الزراعي', 27.03, 31.03);

/// Opens the page over another one and keeps what it was left with.
class Visit {
  Visit(this.t, this.api);
  final WidgetTester t;
  final TayarakApi api;
  RidePoint? result;
  int left = 0;

  Future<void> open({
    bool isPickup = false,
    bool map = true,
    RidePoint? current,
    LatLng? near = const LatLng(27.002, 31.002),
    List<RidePoint> before = const [gate],
  }) async {
    await t.pumpWidget(
      app(
        Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                result = await Navigator.push<RidePoint>(
                  context,
                  MaterialPageRoute(
                    builder: (_) => RidePointPicker(
                      api: api,
                      regionId: 'r1',
                      isPickup: isPickup,
                      current: current,
                      near: near,
                      center: const LatLng(27, 31),
                      before: before,
                      showMap: map,
                    ),
                  ),
                );
                left++;
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
  }

  /// Writes, and waits until the answer is there.
  Future<void> write(String words) async {
    await t.enterText(field, words);
    await t.pump(const Duration(milliseconds: 300));
    await t.pumpAndSettle();
  }

  /// A press on the map this far from its middle; the map waits a moment to tell a tap from a double tap.
  Future<void> mark(Offset from) async {
    await t.tapAt(t.getCenter(find.byType(FlutterMap)) + from);
    await t.pumpAndSettle(const Duration(milliseconds: 400));
  }

  Future<void> press(String words) async {
    await t.tap(find.text(words));
    await t.pumpAndSettle();
  }
}

final field = find.byKey(const ValueKey('ride-place')),
    note = find.byKey(const ValueKey('ride-place-note'));
List<String> rows(WidgetTester t) => t
    .widgetList<RidePlaceRow>(find.byType(RidePlaceRow))
    .map((row) => row.name)
    .toList();
String? detail(WidgetTester t, String name) => t
    .widgetList<RidePlaceRow>(find.byType(RidePlaceRow))
    .firstWhere((row) => row.name == name)
    .detail
    ?.replaceAll(RegExp('[\u2068\u2069]'), '');

void main() {
  setUpAll(() => addEnglish(customerEnglish));
  setUp(() => phoneAt(0, 0, permission: 0));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  testWidgets(
    'the address is written, the places with that name show, and the chosen one is confirmed on the map',
    (t) async {
      phone(t);
      final places = Places()
        ..search = (_) => response({
          'places': [republic, army, clinic],
        });
      final api = await logged(places.answer);
      final visit = Visit(t, api);
      await visit.open();
      expect(
        t.widget<TextField>(field).focusNode!.hasFocus,
        isTrue,
        reason: 'where a ride goes is mostly written',
      );
      // Before anything is written: the map, and the customer's own places.
      expect(rows(t), [
        'حدد على الخريطة',
        'استخدم مكاني دلوقتي',
        'البيت',
        'الشغل',
        'بوابة المصنع',
      ]);
      await t.enterText(field, 'ا');
      await t.pump(const Duration(seconds: 1));
      expect(places.searches, isEmpty, reason: 'one letter is every place');
      for (final words in ['الج', 'الجم', 'الجمه']) {
        await t.enterText(field, words);
        await t.pump(const Duration(milliseconds: 80));
      }
      await t.pump(const Duration(milliseconds: 300));
      await t.pumpAndSettle();
      expect(places.searches, [
        {'regionId': 'r1', 'text': 'الجمه', 'lat': 27.002, 'lng': 31.002},
      ], reason: 'a quick writer is asked about once, from the pickup');
      expect(rows(t), [
        'شارع الجمهورية',
        'شارع الجيش',
        'النور التخصصي',
        'استخدم «الجمه»',
      ]);
      expect(detail(t, 'شارع الجمهورية'), '420 متر');
      expect(
        detail(t, 'شارع الجيش'),
        'شارع المحطة • 1.3 كم',
        reason: 'the name that was typed is said too',
      );
      expect(detail(t, 'النور التخصصي'), 'مستشفى أو عيادة • 2.3 كم');
      expect(find.textContaining('OpenStreetMap'), findsOneWidget);

      await visit.press('شارع الجمهورية');
      expect(visit.left, 0, reason: 'the middle of a street is a question');
      expect(find.byType(FlutterMap), findsOneWidget);
      expect(find.text('شارع الجمهورية'), findsOneWidget);
      // The pin stands in the part of the map that the page leaves free.
      final pin = t.getRect(find.byIcon(Icons.location_on));
      expect(pin.top, greaterThan(t.getRect(find.byIcon(Icons.search)).bottom));
      expect(pin.bottom, lessThan(t.getRect(note).top));
      // A little along the street it is still that street.
      await visit.mark(const Offset(40, -60));
      expect(find.text('شارع الجمهورية'), findsOneWidget);
      expect(places.looks, isEmpty);
      await t.enterText(note, '  جنب البوابة ');
      await visit.press('تأكيد الوجهة');
      expect(visit.result!.text, 'شارع الجمهورية، جنب البوابة');
      expect(visit.result!.latitude, isNot(27.004));
      expect(visit.result!.latitude, closeTo(27.004, .002));
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets('the keyboard of a phone on its side never closes itself', (
    t,
  ) async {
    addTearDown(t.view.reset);
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(844, 390);
    final api = await logged(Places().answer);
    final visit = Visit(t, api);
    await visit.open();
    final node = t.widget<TextField>(field).focusNode!;
    await t.enterText(field, 'ا');
    for (final keyboard in [220.0, 0.0, 220.0]) {
      t.view.viewInsets = FakeViewPadding(bottom: keyboard);
      await t.pumpAndSettle();
      expect(node.hasFocus, isTrue);
      expect(t.testTextInput.isVisible, isTrue);
      expect(find.text('ا'), findsOneWidget);
      // The title makes room for what is written.
      expect(find.text('الوجهة'), keyboard > 0 ? findsNothing : findsOneWidget);
    }
    await close(t, api);
  });

  testWidgets('a slower answer to older words never replaces a newer one', (
    t,
  ) async {
    phone(t);
    final slow = Completer<http.Response>();
    final places = Places()
      ..search = (text) => text == 'الجم'
          ? slow.future
          : response({
              'places': [army],
            });
    final api = await logged(places.answer);
    final visit = Visit(t, api);
    await visit.open();
    await t.enterText(field, 'الجم');
    await t.pump(const Duration(milliseconds: 300));
    expect(
      find.byType(LinearProgressIndicator),
      findsOneWidget,
      reason: 'something is on its way',
    );
    await t.enterText(field, 'الجيش');
    await t.pump(const Duration(milliseconds: 300));
    await t.pumpAndSettle();
    slow.complete(
      response({
        'places': [republic],
      }),
    );
    await t.pumpAndSettle();
    expect(rows(t), ['شارع الجيش', 'استخدم «الجيش»']);
    // Clearing brings the first list back, and no late answer opens the other one.
    await t.tap(find.byTooltip('امسح الكتابة'));
    await t.pumpAndSettle();
    expect(rows(t).first, 'حدد على الخريطة');
    expect(find.byType(LinearProgressIndicator), findsNothing);
    await close(t, api);
  });

  testWidgets(
    'an address nobody knows stays in the words of the customer, who marks it',
    (t) async {
      phone(t);
      final places = Places()..near = republic;
      final api = await logged(places.answer);
      final visit = Visit(t, api);
      await visit.open();
      await visit.write('بيت الحاج سيد');
      expect(
        find.text(
          'ملقيناش مكان بالاسم ده. حدده على الخريطة، والمندوب هيشوف اللي كتبته.',
        ),
        findsOneWidget,
      );
      await visit.press('استخدم «بيت الحاج سيد»');
      expect(find.text('بيت الحاج سيد'), findsOneWidget);
      expect(find.byIcon(Icons.location_on), findsNothing);
      await visit.press('تأكيد الوجهة');
      expect(visit.left, 0);
      expect(find.text('دوس على الخريطة الأول وحدد المكان.'), findsOneWidget);
      await visit.mark(const Offset(0, -80));
      expect(find.text('دوس على الخريطة الأول وحدد المكان.'), findsNothing);
      await visit.mark(const Offset(90, -160));
      expect(places.looks, isEmpty, reason: 'it has a name');
      // They are standing there: the place is the phone's, and the name is still theirs.
      phoneAt(27.005, 31.005);
      await t.tap(find.byTooltip('استخدم مكاني دلوقتي'));
      await t.pumpAndSettle();
      await visit.press('تأكيد الوجهة');
      expect(visit.result!.text, 'بيت الحاج سيد');
      expect(visit.result!.latitude, 27.005);
      await close(t, api);
    },
  );

  testWidgets(
    'a pin is called by what it stands on, and by nothing that is not there',
    (t) async {
      phone(t);
      final places = Places()..near = {...army, 'meters': 12};
      final api = await logged(places.answer);
      final visit = Visit(t, api);
      await visit.open();
      await visit.press('حدد على الخريطة');
      expect(find.text('رايح فين؟'), findsOneWidget);
      await visit.mark(const Offset(0, -80));
      expect(places.looks.single.keys, ['regionId', 'lat', 'lng']);
      expect(find.text('شارع الجيش'), findsOneWidget);
      // Too far from the street, or a shop across the square: the pin has no name.
      for (final far in [
        {...army, 'meters': 90},
        {...clinic, 'meters': 45},
        null,
      ]) {
        places.near = far;
        await visit.mark(const Offset(70, -140));
        expect(find.text('المكان المحدد على الخريطة'), findsOneWidget);
        places.near = {...army, 'meters': 12};
        await visit.mark(const Offset(-70, -80));
        expect(find.text('شارع الجيش'), findsOneWidget);
      }
      places.near = null;
      await visit.mark(const Offset(70, -140));
      await visit.press('تأكيد الوجهة');
      expect(visit.result!.text, RidePoint.pinOnly);
      await close(t, api);
    },
  );

  testWidgets(
    'a saved address or a place of an earlier ride needs one press, also while writing',
    (t) async {
      phone(t);
      final places = Places();
      final api = await logged(places.answer);
      final visit = Visit(t, api);
      await visit.open();
      await visit.press('الشغل');
      expect(visit.result!.text, 'الشغل • شارع تجريبي 2');
      expect(visit.result!.latitude, 27.02);

      await visit.open();
      await visit.write('بوابه');
      expect(rows(t), ['بوابة المصنع', 'استخدم «بوابه»']);
      expect(
        find.textContaining('ملقيناش'),
        findsNothing,
        reason: 'their own place has the name',
      );
      await visit.press('بوابة المصنع');
      expect(visit.result!.text, gate.text);
      expect(visit.result!.longitude, 31.03);
      await close(t, api);
    },
  );

  testWidgets(
    'opened again it shows the place, and its words go only as far as the place',
    (t) async {
      phone(t);
      final places = Places();
      final api = await logged(places.answer);
      final visit = Visit(t, api);
      const home = RidePoint('البيت • شارع تجريبي 1', 27.002, 31.002);
      await visit.open(isPickup: true, near: null, current: home);
      expect(find.text('البيت'), findsOneWidget);
      expect(t.widget<TextField>(note).controller!.text, 'شارع تجريبي 1');
      await visit.press('تأكيد نقطة الركوب');
      expect(visit.result!.text, home.text, reason: 'looked at and left');

      await visit.open(isPickup: true, near: null, current: home);
      await visit.mark(const Offset(90, -160));
      expect(find.text('البيت'), findsNothing);
      expect(t.widget<TextField>(note).controller!.text, '');
      await visit.press('تأكيد نقطة الركوب');
      expect(visit.result!.text, RidePoint.pinOnly);

      // From the list back to the map it came from, and then out.
      await visit.open(isPickup: true, near: null, current: home);
      await visit.press('اكتب العنوان أو اسم المكان');
      expect(field, findsOneWidget);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(find.byType(FlutterMap), findsOneWidget);
      final left = visit.left;
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(visit.left, left + 1);
      expect(visit.result, isNull);
      // Another way to go is asked for first; the pin of the one before is a press away. And from that map back to the list.
      await visit.open(current: home);
      expect(detail(t, 'حدد على الخريطة'), home.text);
      await visit.press('حدد على الخريطة');
      expect(find.byIcon(Icons.location_on), findsOneWidget);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(field, findsOneWidget);
      await close(t, api);
    },
  );

  testWidgets(
    'without the search, as on an older service, the map still chooses the place',
    (t) async {
      phone(t);
      for (final answer in [
        response({'message': 'Cannot POST /api/map/places'}, 404),
        response({'places': 'none'}),
        response({
          'places': [
            {'name': 'x'},
          ],
        }),
      ]) {
        final places = Places()..search = (_) => answer;
        final api = await logged(places.answer);
        final visit = Visit(t, api);
        await visit.open();
        await visit.write('الجمهورية');
        expect(
          find.text('البحث مش متاح دلوقتي. حدد المكان على الخريطة.'),
          findsOneWidget,
        );
        await visit.press('استخدم «الجمهورية»');
        await visit.mark(const Offset(0, -80));
        await visit.press('تأكيد الوجهة');
        expect(visit.result!.text, 'الجمهورية');
        await close(t, api);
      }
    },
  );

  testWidgets(
    'the phone says where it is once, when it is asked, and a refusal says what to do instead',
    (t) async {
      phone(t);
      final places = Places()..near = {...republic, 'meters': 8};
      final api = await logged(places.answer);
      final visit = Visit(t, api);
      await visit.open(isPickup: true, near: null);
      expect(
        t.widget<TextField>(field).focusNode!.hasFocus,
        isFalse,
        reason: 'most rides start where the phone is',
      );
      expect(rows(t).first, 'استخدم مكاني دلوقتي');
      await visit.press('استخدم مكاني دلوقتي');
      expect(
        find.text(
          'من غير إذن الموقع، حط الدبوس على الخريطة أو اختار عنوان محفوظ.',
        ),
        findsOneWidget,
      );
      phoneAt(27.004, 31.004, accuracy: 120);
      await visit.press('استخدم مكاني دلوقتي');
      expect(find.textContaining('المكان تقريبي'), findsOneWidget);
      expect(find.text('شارع الجمهورية'), findsOneWidget);
      await visit.press('تأكيد نقطة الركوب');
      expect(visit.result!.latitude, 27.004);

      // Distances count from a place of the customer, never from the middle of the town.
      places.search = (_) => response({
        'places': [republic],
      });
      await visit.open(isPickup: true, near: null);
      await visit.write('الجمهورية');
      expect(detail(t, 'شارع الجمهورية'), isEmpty);
      await close(t, api);
    },
  );

  testWidgets(
    'the page in Arabic and English, on small phones, with large text and on its side',
    (t) async {
      await loadRealFonts(t);
      // Whether a row fits is a question of the real letters, also when no picture is taken.
      await t.runAsync(
        (FontLoader(
          'Cairo',
        )..addFont(rootBundle.load('assets/Cairo.ttf'))).load,
      );
      addTearDown(t.view.reset);
      t.view.devicePixelRatio = 1;
      final places = Places()
        ..search = (text) => response({
          'places': text.startsWith('ب')
              ? <Object?>[]
              : [
                  republic,
                  army,
                  clinic,
                  spot(
                    'مدرسة الشهيد عبد الرحمن محمود الإعدادية الجديدة بنين',
                    'SCHOOL',
                    27.01,
                    31,
                    meters: 3100,
                  ),
                ],
        });
      final api = await logged(places.answer);
      for (final (name, size, language, scale) in [
        ('ar', const Size(390, 844), AppLanguage.ar, 1.0),
        ('en', const Size(390, 844), AppLanguage.en, 1.0),
        ('ar-360', const Size(360, 640), AppLanguage.ar, 1.0),
        ('ar-320', const Size(320, 640), AppLanguage.ar, 1.0),
        ('ar-320-x2', const Size(320, 640), AppLanguage.ar, 2.0),
        ('en-320-x2', const Size(320, 640), AppLanguage.en, 2.0),
        ('ar-wide', const Size(844, 390), AppLanguage.ar, 1.0),
        ('ar-wide-keys', const Size(844, 220), AppLanguage.ar, 1.0),
        ('ar-tablet', const Size(1000, 700), AppLanguage.ar, 1.0),
      ]) {
        t.view.physicalSize = size;
        await t.pumpWidget(const SizedBox());
        await t.pumpWidget(
          tourApp(
            RidePointPicker(
              key: UniqueKey(),
              api: api,
              regionId: 'r1',
              isPickup: false,
              near: const LatLng(27.002, 31.002),
              before: const [gate],
              showMap: true,
            ),
            language: language,
            scale: scale,
          ),
        );
        await t.pumpAndSettle();
        final fromData = RegExp(
          'شارع|البيت|الشغل|بوابة|الطريق|النور|مدرسة|بيت الحاج|الجم',
        );
        void english() {
          if (language == AppLanguage.ar) return;
          expect(
            arabicOnScreen(t).where((text) => !fromData.hasMatch(text)),
            isEmpty,
          );
        }

        await checkScreen(t, 'place-$name-1');
        english();
        for (final (at, words) in [(2, 'بيت الحاج سيد'), (3, 'الجم')]) {
          await t.enterText(field, words);
          await t.pump(const Duration(milliseconds: 300));
          await t.pumpAndSettle();
          await checkScreen(t, 'place-$name-$at');
          english();
        }
        await t.ensureVisible(find.text('شارع الجمهورية'));
        await t.pumpAndSettle();
        await t.tap(find.text('شارع الجمهورية'));
        await t.pumpAndSettle();
        await checkScreen(t, 'place-$name-4');
        english();
      }
      await close(t, api);
    },
  );
}
