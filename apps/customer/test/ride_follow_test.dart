import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart' show FollowMap;
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/l10n_en.dart';
import 'package:tayarak_customer/ride_follow.dart';

import 'accessibility_test.dart' show rideAnswer;
import 'connected_test.dart' show logged, response;
import 'language_test.dart' show arabicOnScreen;
import 'tour.dart';

// The page that follows a ride, as the pictures the owner approved on 1 January 2027. Synthetic answers only.

final now = DateTime.utc(2026, 12, 3, 13);
String at(int seconds) => now.add(Duration(seconds: seconds)).toIso8601String();

/// Streets of a real town (OpenStreetMap contributors, ODbL), and nobody's trip.
const pickup = (27.559636, 30.814256), destination = (27.56427, 30.819754);
const coming = [
  [30.810646, 27.554482],
  [30.810621, 27.554323],
  [30.810596, 27.553918],
  [30.810794, 27.55512],
  [30.810921, 27.55614],
  [30.810954, 27.557391],
  [30.810819, 27.557815],
  [30.810441, 27.558415],
  [30.811074, 27.558878],
  [30.811209, 27.558939],
  [30.811658, 27.558996],
  [30.812403, 27.55887],
  [30.812916, 27.558798],
  [30.813162, 27.55928],
  [30.814154, 27.559431],
  [30.814256, 27.559636],
];
const road = [
  [30.814256, 27.559636],
  [30.814338, 27.559534],
  [30.814557, 27.559652],
  [30.814604, 27.560002],
  [30.814626, 27.561288],
  [30.814999, 27.561341],
  [30.815553, 27.561383],
  [30.816124, 27.561425],
  [30.816055, 27.562469],
  [30.816058, 27.56274],
  [30.816109, 27.563042],
  [30.816266, 27.563632],
  [30.819754, 27.56427],
];

Map<String, Object?> price(
  String id,
  String name,
  int fare,
  int seconds, {
  double? rating,
}) => {
  'offerId': id,
  'riderName': name,
  'vehicleType': 'MOTORCYCLE',
  'farePiasters': fare,
  'pickupMeters': 650,
  'pickupSeconds': seconds,
  'rating': rating,
  'ratingCount': rating == null ? 0 : 12,
};

const searching = <String, Object?>{
  'stage': 'SEARCHING',
  'rider': null,
  'acceptedAt': null,
  'etaAt': null,
  'chatAvailable': false,
  'maxFarePiasters': 4900,
};
Map<String, Object?> rider(double lat, double lng) => {
  'riderPosition': {'lat': lat, 'lng': lng, 'obtainedAt': at(-4)},
};

/// The stages of the approved pictures, by the names of their files.
final stages = <String, Map<String, Object?>>{
  '1-search': searching,
  '2-offers': {
    ...searching,
    'prices': [
      price('o1', 'كريم', 3500, 400, rating: 4.7),
      price('o2', 'محمود', 3800, 230, rating: 4.9),
      price('o3', 'حسن', 4000, 520),
    ],
  },
  '3-coming': {...rider(27.5586, 30.8106), 'etaAt': at(230)},
  '4-arrived': {
    'stage': 'ARRIVED',
    'etaAt': null,
    'arrivedAt': at(-5),
    ...rider(27.5594, 30.8145),
  },
  '5-riding': {
    'stage': 'STARTED',
    'canCancel': false,
    'startedAt': at(-200),
    'etaAt': at(170),
    ...rider(27.562, 30.816),
  },
  '6-done': {
    'stage': 'COMPLETED',
    'canCancel': false,
    'etaAt': null,
    'completedAt': at(-5),
    'chatAvailable': false,
  },
  'a-slow': {...searching, 'searchSlow': true},
  'b-none': {
    'stage': 'CANCELLED',
    'cancelledBy': 'SYSTEM',
    'rider': null,
    'canCancel': false,
    'chatAvailable': false,
    'etaAt': null,
  },
  'd-no-place': {'etaAt': null},
  'e-cancelled': {
    'stage': 'CANCELLED',
    'cancelledBy': 'CUSTOMER',
    'rider': null,
    'canCancel': false,
    'chatAvailable': false,
    'etaAt': null,
  },
};

Map<String, Object?> ride(Map<String, Object?> change) => rideAnswer({
  'farePiasters': 3300,
  'rider': {'name': 'محمود السيد', 'vehicleType': 'MOTORCYCLE'},
  'pickup': {
    'text': 'المكان المحدد على الخريطة',
    'lat': pickup.$1,
    'lng': pickup.$2,
  },
  'destination': {
    'text': 'محطة ديروط، شارع المحطة',
    'lat': destination.$1,
    'lng': destination.$2,
  },
  'acceptedAt': at(-170),
  'etaAt': null,
  ...change,
});

Map<String, Object?> reviews({int? stars, int version = 1}) => {
  'open': true,
  'items': [
    {
      'kind': 'RIDER',
      'subjectId': 'r1',
      'name': 'محمود السيد',
      'canReview': true,
      'review': stars == null
          ? null
          : {
              'rating': stars,
              'comment': null,
              'version': version,
              'edited': false,
            },
    },
  ],
};

/// A service with one ride, which a test may change while the page is open.
class Service {
  Service(this.change);
  Map<String, Object?> change;
  List<List<double>>? line;
  Object? problem;
  Map<String, Object?> rated = reviews();
  final calls = <http.Request>[];
  Future<http.Response> Function(http.Request request)? onPost;

  Iterable<String> get asked =>
      calls.map((one) => '${one.method} ${one.url.path.split('/live/').last}');

  Future<http.Response> answer(http.Request request) async {
    calls.add(request);
    final path = request.url.path;
    if (problem case final problem?) throw problem;
    if (request.method != 'GET') return onPost!(request);
    if (path.endsWith('/line')) {
      return response({
        'line': line ?? (change['stage'] == null ? coming : road),
      });
    }
    if (path.endsWith('/reviews')) return response(rated);
    if (path.endsWith('/live/rides/ride-1')) return response(ride(change));
    return response({'items': []});
  }
}

void main() {
  setUpAll(() => addEnglish(customerEnglish));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  Future<TayarakApi> open(
    WidgetTester t,
    Service service, {
    Size size = const Size(390, 844),
    AppLanguage language = AppLanguage.ar,
    double scale = 1,
    bool showMap = true,
    bool still = true,
    RideAgain? onAgain,
    DateTime Function()? clock,
  }) async {
    await loadRealFonts(t);
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.accessibilityFeaturesTestValue =
        FakeAccessibilityFeatures(disableAnimations: still);
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearAllTestValues);
    final api = await logged(service.answer);
    await t.pumpWidget(
      tourApp(
        CustomerRideScreen(
          api: api,
          rideId: 'ride-1',
          showMap: showMap,
          fromHere: true,
          onAgain: onAgain ?? (_, {same}) {},
          clock: clock ?? () => now,
        ),
        language: language,
        scale: scale,
      ),
    );
    for (var i = 0; i < 6; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    return api;
  }

  Future<void> close(WidgetTester t, TayarakApi api) async {
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(minutes: 1));
    api.close();
  }

  for (final (name, size, language, scale) in [
    ('ar', const Size(390, 844), AppLanguage.ar, 1.0),
    ('en', const Size(390, 844), AppLanguage.en, 1.0),
    ('small', const Size(360, 640), AppLanguage.ar, 1.0),
    ('narrow', const Size(320, 568), AppLanguage.en, 1.0),
    ('large', const Size(390, 844), AppLanguage.ar, 2.0),
    ('side', const Size(844, 390), AppLanguage.ar, 1.3),
    ('tablet', const Size(1024, 768), AppLanguage.ar, 1.0),
  ]) {
    testWidgets('every stage is whole on a phone: $name', (t) async {
      for (final MapEntry(key: stage, value: change) in stages.entries) {
        final api = await open(
          t,
          Service(change),
          size: size,
          language: language,
          scale: scale,
        );
        await checkScreen(t, 'ride-$name/$stage');
        if (language == AppLanguage.en) {
          expect(
            arabicOnScreen(t).where(
              (words) =>
                  !RegExp('محمود|كريم|حسن|محطة|^م\$|^ك\$|^ح\$').hasMatch(words),
            ),
            isEmpty,
            reason: stage,
          );
        }
        await close(t, api);
      }
    });
  }

  // ---- What the page does ----

  /// A Rider on the way, [gone] of the road behind them.
  Map<String, Object?> onRoad(int gone, {int left = 230}) => {
    ...rider(coming[gone][1], coming[gone][0]),
    'etaAt': at(left),
  };
  FollowMap map(WidgetTester t) => t.widget(find.byType(FollowMap));
  Iterable<String> lines(Service service) =>
      service.asked.where((one) => one.endsWith('/line'));

  testWidgets(
    'the road is asked for once a stage, and again only for a Rider who took another street',
    (t) async {
      var time = now;
      final service = Service(searching);
      final api = await open(t, service, clock: () => time);
      Future<void> later(int seconds, Map<String, Object?> change) async {
        service.change = change;
        time = time.add(Duration(seconds: seconds));
        await t.pump(Duration(seconds: seconds));
        await t.pump();
        await t.pump();
      }

      expect(lines(service), isEmpty, reason: 'nobody is on the way yet');
      await later(5, {'etaAt': null});
      expect(lines(service), isEmpty, reason: 'nor known to be anywhere');
      await later(5, onRoad(5));
      expect(lines(service), hasLength(1));
      expect(map(t).road, hasLength(coming.length));
      expect(map(t).dashed, isFalse);
      await later(5, onRoad(8));
      await later(25, onRoad(11));
      expect(lines(service), hasLength(1), reason: 'the same road goes on');

      // More than a reading can be wrong: another street.
      await later(5, {...rider(27.5540, 30.8160), 'etaAt': at(300)});
      expect(lines(service), hasLength(2));
      await later(5, {...rider(27.5535, 30.8165), 'etaAt': at(300)});
      expect(lines(service), hasLength(2), reason: 'not at every reading');
      await later(20, {...rider(27.5535, 30.8165), 'etaAt': at(300)});
      expect(lines(service), hasLength(3));

      // They meet: no road. The trip has its own.
      await later(5, stages['4-arrived']!);
      expect(map(t).road, isNull);
      expect(lines(service), hasLength(3));
      await later(5, stages['5-riding']!);
      expect(lines(service), hasLength(4));
      expect(map(t).road, hasLength(road.length));
      await close(t, api);
    },
  );

  testWidgets(
    'without a road the page is whole: a dashed line, and nothing to read about it',
    (t) async {
      var time = now;
      final service = Service(onRoad(5))..line = const [];
      final api = await open(t, service, clock: () => time);
      expect(map(t).road, isNull);
      expect(map(t).dashed, isTrue);
      expect(find.byType(Notice), findsNothing);
      expect(find.text('جايلك في 4 دقايق'), findsOneWidget);
      for (var i = 0; i < 11; i++) {
        time = time.add(const Duration(seconds: 5));
        await t.pump(const Duration(seconds: 5));
        await t.pump();
      }
      expect(lines(service), hasLength(1), reason: 'once a minute at most');
      service.line = coming;
      time = time.add(const Duration(seconds: 5));
      await t.pump(const Duration(seconds: 5));
      await t.pump();
      await t.pump();
      expect(map(t).road, hasLength(coming.length));
      expect(map(t).dashed, isFalse);
      await close(t, api);

      // No map, no road.
      final other = Service(onRoad(5));
      final plain = await open(t, other, showMap: false);
      expect(lines(other), isEmpty);
      expect(find.byType(FollowMap), findsNothing);
      expect(find.textContaining('محمود السيد'), findsOneWidget);
      await close(t, plain);
    },
  );

  testWidgets(
    'the sheet is pulled away and back, and a new stage never stays hidden',
    (t) async {
      final service = Service(onRoad(5));
      final api = await open(t, service);
      final title = find.text('جايلك في 4 دقايق');
      final code = find.textContaining('#RD42XZ');
      Future<void> pull(double by) async {
        await t.fling(title, Offset(0, by), 800);
        for (var i = 0; i < 4; i++) {
          await t.pump(const Duration(milliseconds: 50));
        }
      }

      double free() => map(t).covered.bottom;
      final usual = free();
      expect(find.text('كلّمه'), findsOneWidget);
      expect(code, findsNothing);
      await pull(200);
      expect(title, findsOneWidget);
      expect(find.text('كلّمه'), findsNothing);
      expect(free(), lessThan(usual), reason: 'the map has the room');
      await pull(-200);
      expect(find.text('كلّمه'), findsOneWidget);
      expect(free(), usual);
      await pull(-200);
      expect(code, findsOneWidget);
      expect(find.textContaining('محطة ديروط، شارع المحطة'), findsOneWidget);
      await pull(200);
      await pull(200);
      expect(find.text('كلّمه'), findsNothing);
      service.change = stages['4-arrived']!;
      await t.pump(const Duration(seconds: 5));
      await t.pump();
      await t.pump();
      expect(find.text('المندوب وصل ومستنيك'), findsOneWidget);
      expect(find.text('كلّمه'), findsOneWidget);
      await close(t, api);
    },
  );

  testWidgets('a screen reader gets the whole sheet, and each stage aloud', (
    t,
  ) async {
    final semantics = t.ensureSemantics();
    final service = Service(onRoad(5));
    final api = await open(t, service);
    t.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(
          accessibleNavigation: true,
          disableAnimations: true,
        );
    for (var i = 0; i < 4; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(find.textContaining('#RD42XZ'), findsOneWidget);
    expect(
      t.getSemantics(find.text('الوقت تقريبي. هنبعتلك إشعار أول ما يوصل.')),
      isSemantics(isLiveRegion: true),
    );
    expect(find.bySemanticsLabel('من فين؟: مكانك الحالي'), findsOneWidget);
    expect(
      find.bySemanticsLabel('على فين؟: محطة ديروط، شارع المحطة'),
      findsOneWidget,
    );
    semantics.dispose();
    await close(t, api);
  });

  testWidgets('the chat with the Rider is one press away', (t) async {
    final service = Service(stages['4-arrived']!);
    final api = await open(t, service);
    await t.tap(find.byTooltip('كلّم المندوب'));
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    final chat = t.widget<ChatScreen>(find.byType(ChatScreen));
    expect((chat.orderId, chat.channel), ('ride-1', 'rider'));
    await close(t, api);
  });

  testWidgets('a price stops at the highest one the service takes', (t) async {
    final service = Service({...searching, 'maxFarePiasters': 3300});
    final api = await open(t, service);
    expect(find.text('ده أعلى سعر للمشوار'), findsOneWidget);
    for (final way in ['زوّد السعر', 'قلّل السعر']) {
      await t.tap(find.byTooltip(way), warnIfMissed: false);
      await t.pump();
    }
    expect(find.textContaining('اعرض'), findsNothing);
    await close(t, api);
  });

  testWidgets(
    'another ride: the same trip when nobody was found, a new one otherwise',
    (t) async {
      final asked = <CustomerRide?>[];
      for (final (stage, button) in [
        ('b-none', 'جرّب تاني'),
        ('e-cancelled', 'اطلب مشوار تاني'),
        ('6-done', 'اطلب مشوار تاني'),
      ]) {
        final api = await open(
          t,
          Service(stages[stage]!),
          onAgain: (_, {same}) => asked.add(same),
        );
        await t.tap(find.text(button));
        await close(t, api);
      }
      expect(asked.map((one) => one?.destination.text), [
        'محطة ديروط، شارع المحطة',
        null,
        null,
      ]);
    },
  );

  group('the stars', () {
    Finder star(int n) => find
        .descendant(
          of: find.byType(StarRating),
          matching: find.byType(InkResponse),
        )
        .at(n - 1);

    testWidgets(
      'one press is the rating; after a lost answer the same press is the same rating',
      (t) async {
        final service = Service(stages['6-done']!);
        final sent = <http.Request>[];
        service.onPost = (request) async {
          sent.add(request);
          if (sent.length == 1) throw http.ClientException('offline');
          service.rated = reviews(stars: 5);
          return response({'ok': true}, 201);
        };
        final api = await open(t, service);
        expect(find.textContaining('كان عامل إيه؟'), findsOneWidget);
        Future<void> press() async {
          await t.tap(star(5));
          for (var i = 0; i < 6; i++) {
            await t.pump(const Duration(milliseconds: 100));
          }
        }

        await press();
        expect(
          find.descendant(
            of: find.byType(RideStars),
            matching: find.byType(Notice),
          ),
          findsOneWidget,
        );
        expect(t.widget<StarRating>(find.byType(StarRating)).value, 0);
        await press();
        expect(find.text('التقييم اتسجل. شكرًا ليك.'), findsOneWidget);
        expect(t.widget<StarRating>(find.byType(StarRating)).value, 5);
        expect(sent, hasLength(2));
        expect(
          sent.map((one) => one.headers['Idempotency-Key']).toSet(),
          hasLength(1),
        );
        expect(jsonDecode(sent.last.body)['rating'], 5);
        // Words, or another number, are on the page of ratings.
        await t.tap(find.text('زوّد تعليق أو عدّل'));
        await t.pump();
        await t.pump(const Duration(seconds: 1));
        expect(
          t.widget<ReviewOrderScreen>(find.byType(ReviewOrderScreen)).orderId,
          'ride-1',
        );
        await close(t, api);
      },
    );

    testWidgets('a rating that was already given is only shown', (t) async {
      final service = Service(stages['6-done']!)..rated = reviews(stars: 4);
      final api = await open(t, service);
      expect(find.text('تقييمك للمندوب'), findsOneWidget);
      final shown = t.widget<StarRating>(find.byType(StarRating));
      expect((shown.value, shown.onChanged), (4, null));
      await close(t, api);
    });
  });

  testWidgets('with movement on, every stage goes into the next one', (
    t,
  ) async {
    final service = Service(searching);
    final api = await open(t, service, still: false);
    for (final MapEntry(key: stage, value: change) in stages.entries) {
      service.change = change;
      await t.pump(const Duration(seconds: 5));
      for (var i = 0; i < 12; i++) {
        await t.pump(const Duration(milliseconds: 60));
      }
      expect(t.takeException(), isNull, reason: stage);
      // An ended ride is not read again.
      if (const ['COMPLETED', 'CANCELLED'].contains(change['stage'])) break;
    }
    expect(find.text('وصلت بالسلامة'), findsOneWidget);
    await close(t, api);
  });

  test('the vehicle on the line goes forward and never says it is there', () {
    double share(int gone, int left) => rideShare(
      gone: Duration(seconds: gone),
      left: Duration(seconds: left),
    );
    expect(share(0, 600), .04);
    expect(share(240, 360), closeTo(.4, .01), reason: 'half of the far part');
    expect(share(480, 120), closeTo(.8, .01));
    expect(share(540, 60), closeTo(.9, .01));
    expect(share(600, 0), .96);
    expect(share(900, -300), .96, reason: 'late is not there');
    expect(share(30, 30), .5, reason: 'a Rider round the corner');
    expect(share(0, 0), .96);
  });
}
