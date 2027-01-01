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
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/customer_ride.dart';
import 'package:tayarak_customer/l10n_en.dart';
import 'package:tayarak_customer/ride_request.dart';

import 'accessibility_test.dart' show rideAnswer;
import 'connected_test.dart' show logged, response;
import 'customer_ride_test.dart' show addresses, app, close, open, phone;
import 'language_test.dart' show arabicOnScreen;
import 'tour.dart' show checkScreen, loadRealFonts, tourApp;

// Asking for a personal ride: the map with its sheet, the two questions, the price and the request. Synthetic places and
// fares only.

/// One vehicle of a plan; the lowest and highest price follow the fare as the service sets them.
Map<String, Object?> wayOf(String kind, int fare, int minutes) => {
  'vehicleType': kind,
  'farePiasters': fare,
  'minFarePiasters': fare * 8 ~/ 10,
  'maxFarePiasters': fare * 15 ~/ 10,
  'routeMeters': 4200,
  'routeSeconds': minutes * 60,
};
final motorcycle = wayOf('MOTORCYCLE', 4500, 10),
    car = wayOf('CAR', 8000, 14),
    bicycle = wayOf('BICYCLE', 3000, 18);
const road = [
  [31.002, 27.002],
  [31.002, 27.012],
  [31.018, 27.012],
  [31.02, 27.02],
];
Map<String, Object?> planOf(
  List<Map<String, Object?>> ways, {
  Object? line = road,
}) => {'regionId': 'r1', 'currency': 'EGP', 'line': line, 'vehicles': ways};

Map<String, Object?> quoteOf(
  Map<String, Object?> way, {
  String id = 'quote-1',
  Duration lasts = const Duration(minutes: 5),
}) => {
  ...way,
  'id': id,
  'regionId': 'r1',
  'currency': 'EGP',
  'expiresAt': DateTime.now().add(lasts).toUtc().toIso8601String(),
  'pickup': {'text': 'البيت • شارع تجريبي 1', 'lat': 27.002, 'lng': 31.002},
  'destination': {'text': 'الشغل • شارع تجريبي 2', 'lat': 27.02, 'lng': 31.02},
};

/// What the service was asked, and what it answers; a test changes what it needs.
class Service {
  var ways = [motorcycle, car, bicycle];
  final plans = <Json>[], quotes = <Json>[], asks = <http.Request>[];
  Map<String, Object?>? active;
  List<Object?> rides = [];
  List<String>? online;
  FutureOr<http.Response> Function(Json body)? plan, quote;
  FutureOr<http.Response> Function(http.Request request)? ask;

  Future<http.Response> answer(http.Request request) async {
    final path = request.url.path;
    Json body() => jsonDecode(request.body) as Json;
    if (path.endsWith('/customer/addresses')) return response(addresses);
    if (path.endsWith('/live/rides/plan')) {
      plans.add(body());
      return await plan?.call(plans.last) ?? response(planOf(ways));
    }
    if (path.endsWith('/live/rides/quotes')) {
      quotes.add(body());
      return await quote?.call(quotes.last) ??
          response(
            quoteOf(
              ways.firstWhere(
                (way) => way['vehicleType'] == quotes.last['vehicleType'],
              ),
              id: 'quote-${quotes.length}',
            ),
            201,
          );
    }
    if (path.endsWith('/live/rides') && request.method == 'POST') {
      asks.add(request);
      return await ask?.call(request) ?? response(rideAnswer(), 201);
    }
    if (path.endsWith('/live/rides/active')) return response({'ride': active});
    if (path.endsWith('/live/rides/ride-1')) {
      return response(active ?? rideAnswer());
    }
    if (path.endsWith('/live/rides')) return response({'items': rides});
    if (path.endsWith('/status') && online != null) {
      return response({
        'personalRide': true,
        'vehicles': ['MOTORCYCLE', 'CAR', 'BICYCLE'],
        'onlineVehicles': online,
      });
    }
    return response({'items': []});
  }
}

Map<String, Object?> earlier(
  String to,
  double lat,
  double lng, {
  String from = 'البيت • شارع تجريبي 1',
  double fromLat = 27.002,
  double fromLng = 31.002,
  int seconds = 600,
}) => rideAnswer({
  'stage': 'COMPLETED',
  'pickup': {'text': from, 'lat': fromLat, 'lng': fromLng},
  'destination': {'text': to, 'lat': lat, 'lng': lng},
  'routeSeconds': seconds,
});

/// The phone's position, as Android answers it. [permission] is 0 for refused and 2 for allowed.
void phoneAt(
  double lat,
  double lng, {
  int permission = 2,
  double accuracy = 8,
}) {
  final messenger = TestWidgetsFlutterBinding.instance.defaultBinaryMessenger;
  for (final name in [
    'flutter.baseflow.com/geolocator',
    'flutter.baseflow.com/geolocator_android',
  ]) {
    final channel = MethodChannel(name);
    messenger.setMockMethodCallHandler(
      channel,
      (call) async => switch (call.method) {
        'isLocationServiceEnabled' => true,
        'checkPermission' || 'requestPermission' => permission,
        'getCurrentPosition' => {
          'latitude': lat,
          'longitude': lng,
          'accuracy': accuracy,
          'timestamp': DateTime.now().millisecondsSinceEpoch,
          'altitude': 0.0,
          'altitude_accuracy': 0.0,
          'heading': 0.0,
          'heading_accuracy': 0.0,
          'speed': 0.0,
          'speed_accuracy': 0.0,
          'is_mocked': false,
        },
        _ => null,
      },
    );
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
  }
}

Widget request(
  TayarakApi api, {
  bool map = false,
  RideRegionStatus status = open,
  LatLng? center,
  Key? key,
}) => CustomerRideRequest(
  key: key,
  api: api,
  regionId: 'r1',
  status: status,
  showMap: map,
  center: center,
);

/// Chooses a saved address for one of the two places.
Future<void> choose(WidgetTester t, String hint, String address) async {
  await t.tap(find.text(hint).last);
  await t.pumpAndSettle();
  await t.tap(find.widgetWithText(ChoicePill, address));
  await t.pump();
  await t.tap(find.byType(FilledButton).last);
  await t.pumpAndSettle();
}

Future<void> bothPlaces(WidgetTester t) async {
  await choose(t, 'حدد نقطة الركوب', 'البيت');
  await choose(t, 'حدد الوجهة', 'الشغل');
}

Finder button(String words) => find.widgetWithText(FilledButton, words);
bool enabled(WidgetTester t, String words) =>
    t.widget<FilledButton>(button(words)).onPressed != null;
Future<void> press(WidgetTester t, String words) async {
  await t.tap(button(words));
  await t.pumpAndSettle();
}

Map<String, Object?> sent(http.Request request) =>
    jsonDecode(request.body) as Map<String, Object?>;

void main() {
  setUpAll(() => addEnglish(customerEnglish));
  // The customer chooses both places unless a test says where the phone is.
  setUp(() => phoneAt(0, 0, permission: 0));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  testWidgets(
    'two questions: the places, then the vehicle; only the last press sends the places to Riders',
    (t) async {
      phone(t);
      final service = Service();
      final api = await logged(service.answer);
      await t.pumpWidget(app(request(api)));
      await t.pumpAndSettle();
      expect(find.text('رايح فين؟'), findsOneWidget);
      expect(enabled(t, 'كمّل الطلب'), isFalse, reason: 'no places yet');
      await choose(t, 'حدد نقطة الركوب', 'البيت');
      expect(service.plans, isEmpty);
      expect(enabled(t, 'كمّل الطلب'), isFalse);
      await choose(t, 'حدد الوجهة', 'الشغل');
      expect(service.plans.single, {
        'regionId': 'r1',
        'pickupLat': 27.002,
        'pickupLng': 31.002,
        'destinationLat': 27.02,
        'destinationLng': 31.02,
      }, reason: 'the words stay on the phone until the ride is asked for');
      expect(find.text('تحب تروح بإيه؟'), findsNothing);
      await press(t, 'كمّل الطلب');
      expect(find.text('تحب تروح بإيه؟'), findsOneWidget);
      expect(find.text('رايح فين؟'), findsNothing);
      // Every vehicle with its own time and price, the motorcycle chosen.
      for (final (name, time, price) in [
        ('موتوسيكل', 'حوالي 10 دقايق', '45 جنيه'),
        ('عربية', 'حوالي 14 دقيقة', '80 جنيه'),
        ('عجلة', 'حوالي 18 دقيقة', '30 جنيه'),
      ]) {
        expect(find.text(name), findsOneWidget);
        expect(find.text(time), findsOneWidget);
        expect(find.text(price), findsOneWidget);
      }
      expect(
        find.text('الدفع كاش للمندوب، والمناديب القريبين هيشوفوا النقطتين.'),
        findsOneWidget,
      );
      expect(find.byTooltip('زوّد السعر'), findsOneWidget);
      expect(button('اطلب موتوسيكل'), findsOneWidget);
      // A screen reader hears which one is chosen, and the price with each of the others.
      expect(
        t.getSemantics(find.bySemanticsLabel('موتوسيكل, حوالي 10 دقايق')),
        isSemantics(isSelected: true, isInMutuallyExclusiveGroup: true),
      );
      expect(
        find.bySemanticsLabel('عربية, حوالي 14 دقيقة, 80 جنيه'),
        findsOneWidget,
      );
      // Another vehicle needs no other question to the service.
      await t.tap(find.text('عربية'));
      await t.pumpAndSettle();
      expect(service.plans, hasLength(1));
      expect(service.quotes, isEmpty);
      await press(t, 'اطلب عربية');
      expect(service.quotes.single, {
        'regionId': 'r1',
        'vehicleType': 'CAR',
        'pickupText': 'البيت • شارع تجريبي 1',
        'pickupLat': 27.002,
        'pickupLng': 31.002,
        'destinationText': 'الشغل • شارع تجريبي 2',
        'destinationLat': 27.02,
        'destinationLng': 31.02,
        'locationConsent': true,
      });
      expect(service.asks.single.headers['Idempotency-Key'], isNotEmpty);
      expect(sent(service.asks.single), {
        'quoteId': 'quote-1',
        'farePiasters': 8000,
      });
      // The ride replaced the request: going back never asks twice.
      expect(find.text('مشوارك'), findsOneWidget);
      expect(find.byType(CustomerRideRequest), findsNothing);
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets('back from the vehicles is the places, then the page closes', (
    t,
  ) async {
    phone(t);
    final api = await logged(Service().answer);
    await t.pumpWidget(
      app(
        Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => Navigator.push<void>(
                context,
                MaterialPageRoute(builder: (_) => request(api)),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    await bothPlaces(t);
    await press(t, 'كمّل الطلب');
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    expect(find.text('رايح فين؟'), findsOneWidget);
    expect(find.text('الشغل • شارع تجريبي 2'), findsOneWidget);
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    expect(find.text('open'), findsOneWidget);
    await close(t, api);
  });

  testWidgets(
    'the customer names the price inside the limits, each vehicle keeps its own, and another trip starts anew',
    (t) async {
      phone(t);
      final service = Service();
      var lost = true;
      service.ask = (request) {
        if (!lost) return response(rideAnswer(), 201);
        lost = false;
        throw http.ClientException('offline');
      };
      final api = await logged(service.answer);
      await t.pumpWidget(app(request(api)));
      await t.pumpAndSettle();
      await bothPlaces(t);
      await press(t, 'كمّل الطلب');
      Future<void> tapOn(String tooltip) async {
        await t.tap(find.byTooltip(tooltip));
        await t.pump();
      }

      expect(find.textContaining('من المقترح'), findsNothing);
      await tapOn('زوّد السعر');
      expect(find.text('46 جنيه'), findsOneWidget);
      expect(
        find.text('أعلى من المقترح (45 جنيه). ممكن تلاقي مندوب أسرع.'),
        findsOneWidget,
      );
      // Above 50 pounds the steps are fives.
      await t.tap(find.text('عربية'));
      await t.pumpAndSettle();
      await tapOn('قلّل السعر');
      expect(find.text('75 جنيه'), findsOneWidget);
      expect(find.text('46 جنيه'), findsOneWidget);
      // Down to the lowest the service takes, and no further.
      for (var i = 0; i < 2; i++) {
        await tapOn('قلّل السعر');
      }
      expect(find.text('65 جنيه'), findsOneWidget);
      IconButton less() => t.widget(
        find.ancestor(
          of: find.byIcon(Icons.remove),
          matching: find.byType(IconButton),
        ),
      );
      expect(less().onPressed, isNull, reason: '64 is the lowest');
      // The other way round is another trip: the suggested fares again.
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      await t.tap(find.byTooltip('بدّل النقطتين'));
      await t.pumpAndSettle();
      expect(service.plans.last['pickupLat'], 27.02);
      await press(t, 'كمّل الطلب');
      expect(find.text('80 جنيه'), findsOneWidget);
      expect(find.text('45 جنيه'), findsOneWidget);
      await t.tap(find.text('موتوسيكل'));
      await t.pumpAndSettle();
      await tapOn('قلّل السعر');
      await tapOn('قلّل السعر');
      expect(
        find.text('أقل من المقترح (45 جنيه). ممكن تستنى أكتر.'),
        findsOneWidget,
      );
      // A lost answer is the same request again, with its price and its key.
      await press(t, 'اطلب موتوسيكل');
      expect(find.byType(CustomerRideRequest), findsOneWidget);
      await press(t, 'اطلب موتوسيكل');
      expect(service.quotes, hasLength(1));
      expect(service.asks.map(sent), [
        for (var i = 0; i < 2; i++)
          {'quoteId': 'quote-1', 'farePiasters': 4300},
      ]);
      expect(
        service.asks.map((r) => r.headers['Idempotency-Key']).toSet(),
        hasLength(1),
      );
      expect(find.byType(CustomerRideScreen), findsOneWidget);
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets(
    'when nobody was found, trying again starts at the prices of the same trip',
    (t) async {
      phone(t);
      final service = Service();
      service.ask = (_) {
        service.active = rideAnswer({
          'stage': 'CANCELLED',
          'cancelledBy': 'SYSTEM',
          'rider': null,
          'canCancel': false,
          'chatAvailable': false,
          'etaAt': null,
        });
        return response(service.active, 201);
      };
      final api = await logged(service.answer);
      await t.pumpWidget(app(request(api)));
      await t.pumpAndSettle();
      await bothPlaces(t);
      await press(t, 'كمّل الطلب');
      await press(t, 'اطلب موتوسيكل');
      expect(find.text('ملقيناش مندوب دلوقتي'), findsOneWidget);
      await press(t, 'جرّب تاني');
      expect(find.byType(CustomerRideScreen), findsNothing);
      // The two places are those of the ride, and the price is fresh.
      expect(service.plans, hasLength(2));
      expect(service.plans.last, {
        'regionId': 'r1',
        'pickupLat': 27.01,
        'pickupLng': 31.01,
        'destinationLat': 27.03,
        'destinationLng': 31.03,
      });
      expect(find.text('45 جنيه'), findsWidgets);
      expect(enabled(t, 'اطلب موتوسيكل'), isTrue);
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets(
    'a fare that changed since the plan is shown before anything is sent; a price of their own that still fits is sent',
    (t) async {
      phone(t);
      final service = Service();
      service.quote = (_) =>
          response(quoteOf(wayOf('MOTORCYCLE', 5000, 11), id: 'dearer'), 201);
      final api = await logged(service.answer);
      await t.pumpWidget(app(request(api)));
      await t.pumpAndSettle();
      await bothPlaces(t);
      await press(t, 'كمّل الطلب');
      await press(t, 'اطلب موتوسيكل');
      expect(service.asks, isEmpty);
      expect(find.text('السعر اتحدّث. راجعه واطلب تاني.'), findsOneWidget);
      expect(find.text('50 جنيه'), findsOneWidget);
      expect(find.text('حوالي 11 دقيقة'), findsOneWidget);
      await press(t, 'اطلب موتوسيكل');
      expect(service.quotes, hasLength(1), reason: 'that quote still counts');
      expect(sent(service.asks.single)['farePiasters'], 5000);

      await t.pumpWidget(const SizedBox());
      await t.pumpWidget(app(request(api, key: UniqueKey())));
      await t.pumpAndSettle();
      await bothPlaces(t);
      await press(t, 'كمّل الطلب');
      await t.tap(find.byTooltip('زوّد السعر'));
      await t.pump();
      await press(t, 'اطلب موتوسيكل');
      expect(sent(service.asks.last)['farePiasters'], 4600);
      await close(t, api);
    },
  );

  testWidgets('a quote that ran out is made again, never sent', (t) async {
    phone(t);
    final service = Service();
    service.quote = (_) => response(
      quoteOf(
        motorcycle,
        id: 'quote-${service.quotes.length}',
        lasts: Duration(seconds: service.quotes.length == 1 ? -5 : 300),
      ),
      201,
    );
    service.ask = (_) => service.asks.length == 1
        ? throw http.ClientException('offline')
        : response(rideAnswer(), 201);
    final api = await logged(service.answer);
    await t.pumpWidget(app(request(api)));
    await t.pumpAndSettle();
    await bothPlaces(t);
    await press(t, 'كمّل الطلب');
    await press(t, 'اطلب موتوسيكل');
    await press(t, 'اطلب موتوسيكل');
    expect(service.asks.map((r) => sent(r)['quoteId']), ['quote-1', 'quote-2']);
    expect(
      service.asks.map((r) => r.headers['Idempotency-Key']).toSet(),
      hasLength(2),
    );
    await close(t, api);
  });

  testWidgets(
    'a refused request opens the ride that is already open, or shows the fares again',
    (t) async {
      phone(t);
      final service = Service()
        ..active = rideAnswer({'stage': 'ARRIVED'})
        ..ask = (_) =>
            response({'message': 'Finish your current ride first'}, 409);
      final api = await logged(service.answer);
      Future<void> start() async {
        await t.pumpWidget(app(request(api, key: UniqueKey())));
        await t.pumpAndSettle();
        await bothPlaces(t);
        await press(t, 'كمّل الطلب');
        await press(t, 'اطلب موتوسيكل');
      }

      await start();
      expect(find.text('المندوب وصل ومستنيك'), findsOneWidget);
      service
        ..active = null
        ..plans.clear();
      await t.pumpWidget(const SizedBox());
      await start();
      expect(find.text('السعر اتحدّث. راجعه واطلب تاني.'), findsOneWidget);
      expect(service.plans, hasLength(2));
      expect(find.text('تحب تروح بإيه؟'), findsOneWidget);
      await close(t, api);
    },
  );

  testWidgets('a paused account is told so, and no new fare is asked for', (
    t,
  ) async {
    phone(t);
    final service = Service()
      ..ask = (_) => response({
        'message': 'New orders are paused on this account; contact support',
      }, 409);
    final api = await logged(service.answer);
    await t.pumpWidget(app(request(api)));
    await t.pumpAndSettle();
    await bothPlaces(t);
    await press(t, 'كمّل الطلب');
    await press(t, 'اطلب موتوسيكل');
    expect(
      find.text('الطلبات الجديدة موقوفة على حسابك. كلّم خدمة العملاء.'),
      findsOneWidget,
    );
    expect(service.plans, hasLength(1));
    // Choosing again clears what was said about the last press.
    await t.tap(find.text('عربية'));
    await t.pumpAndSettle();
    expect(find.textContaining('موقوفة على حسابك'), findsNothing);
    await close(t, api);
  });

  testWidgets(
    'a trip with no answer says why, and another try reads it again',
    (t) async {
      phone(t);
      final service = Service();
      final api = await logged(service.answer);
      await t.pumpWidget(app(request(api)));
      await t.pumpAndSettle();
      service.plan = (_) => response({
        'message': 'This address is outside the delivery area',
      }, 409);
      await bothPlaces(t);
      expect(find.textContaining('برّه منطقة الخدمة'), findsOneWidget);
      expect(enabled(t, 'كمّل الطلب'), isFalse);
      for (final (answer, words) in [
        (
          () => response({'message': 'same place'}, 409),
          'مش قادرين نسعّر المشوار ده. غيّر نقطة الركوب أو الوجهة.',
        ),
        (
          () => response({'message': 'off'}, 503),
          'المشاوير مش متاحة دلوقتي. جرّب كمان شوية.',
        ),
        (() => throw http.ClientException('offline'), ''),
        (() => response(planOf([])), ''),
      ]) {
        service.plan = (_) => answer();
        await t.tap(find.text('جرّب تاني'));
        await t.pumpAndSettle();
        expect(find.byType(Notice), findsOneWidget);
        expect(find.textContaining(words), findsWidgets);
      }
      service.plan = null;
      await t.tap(find.text('جرّب تاني'));
      await t.pumpAndSettle();
      expect(find.byType(Notice), findsNothing);
      expect(enabled(t, 'كمّل الطلب'), isTrue);
      await close(t, api);
    },
  );

  testWidgets('a newer trip replaces the answer of an older one', (t) async {
    phone(t);
    final service = Service();
    final slow = Completer<http.Response>();
    final api = await logged(service.answer);
    await t.pumpWidget(app(request(api)));
    await t.pumpAndSettle();
    service.plan = (_) => service.plans.length == 1
        ? slow.future
        : response(planOf([wayOf('MOTORCYCLE', 6000, 20)]));
    await choose(t, 'حدد نقطة الركوب', 'البيت');
    await t.tap(find.text('حدد الوجهة'));
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(ChoicePill, 'الشغل'));
    await t.pump();
    await t.tap(find.byType(FilledButton).last);
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    expect(enabled(t, 'بنحسب السعر…'), isFalse);
    await t.tap(find.byTooltip('بدّل النقطتين'));
    await t.pumpAndSettle();
    slow.complete(response(planOf([motorcycle])));
    await t.pumpAndSettle();
    await press(t, 'كمّل الطلب');
    expect(find.text('60 جنيه'), findsOneWidget);
    expect(find.text('45 جنيه'), findsNothing);
    await close(t, api);
  });

  testWidgets(
    'a vehicle with nobody online says so, also when that changes while the page is open',
    (t) async {
      t.view.physicalSize = const Size(320, 1600);
      t.view.devicePixelRatio = 1;
      t.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(t.view.reset);
      addTearDown(t.platformDispatcher.clearAllTestValues);
      final service = Service()..online = ['CAR'];
      final api = await logged(service.answer);
      await t.pumpWidget(app(request(api)));
      await t.pumpAndSettle();
      await bothPlaces(t);
      await press(t, 'كمّل الطلب');
      expect(find.text('مفيش حد متصل'), findsNWidgets(2));
      expect(
        find.text('ممكن تستنى أكتر، أو اختار وسيلة تانية.'),
        findsOneWidget,
      );
      expect(enabled(t, 'اطلب موتوسيكل'), isTrue, reason: 'they may wait');
      for (final size in [
        for (final row in find.byType(IconButton).evaluate()) row.size!,
      ]) {
        expect(size.shortestSide, greaterThanOrEqualTo(48));
      }
      service.online = ['MOTORCYCLE', 'CAR', 'BICYCLE'];
      await t.pump(const Duration(minutes: 1));
      await t.pumpAndSettle();
      expect(find.text('مفيش حد متصل'), findsNothing);
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets(
    'places to go to: earlier destinations first, each once, with the time of an earlier ride from here',
    (t) async {
      phone(t);
      final service = Service()
        ..rides = [
          earlier('المحطة، ميدان المحطة', 27.03, 31.03),
          earlier('المحطة، ميدان المحطة', 27.03, 31.03),
          earlier(RidePoint.pinOnly, 27.05, 31.05),
          // From somewhere else: no time is known from here.
          earlier(
            'النادي',
            27.04,
            31.04,
            from: 'الموقف',
            fromLat: 27.09,
            fromLng: 31.09,
            seconds: 1320,
          ),
        ];
      final api = await logged(service.answer);
      await t.pumpWidget(app(request(api)));
      await t.pumpAndSettle();
      await choose(t, 'حدد نقطة الركوب', 'البيت');
      expect(find.text('المحطة'), findsOneWidget);
      expect(find.text('ميدان المحطة'), findsOneWidget);
      expect(find.text('حوالي 10 دقايق'), findsOneWidget);
      expect(find.text('النادي'), findsOneWidget);
      expect(find.text('حوالي 22 دقيقة'), findsNothing);
      expect(find.text('الشغل'), findsOneWidget, reason: 'a saved address');
      expect(
        find.text('البيت'),
        findsNothing,
        reason: 'the customer is there already',
      );
      expect(find.text('الموقف'), findsNothing, reason: 'three at most');
      await t.tap(find.text('المحطة'));
      await t.pumpAndSettle();
      expect(service.plans.single['destinationLat'], 27.03);
      expect(find.text('المحطة، ميدان المحطة'), findsOneWidget);
      expect(find.text('النادي'), findsNothing);
      // On the way back the same road is as long.
      await t.tap(find.byTooltip('بدّل النقطتين'));
      await t.pumpAndSettle();
      expect(service.plans.last['pickupLat'], 27.03);
      await close(t, api);
    },
  );

  testWidgets('the time of an earlier ride holds the other way round', (
    t,
  ) async {
    phone(t);
    phoneAt(27.0301, 31.0301);
    final service = Service()
      ..rides = [earlier('المحطة، ميدان المحطة', 27.03, 31.03)];
    final api = await logged(service.answer);
    await t.pumpWidget(app(request(api)));
    await t.pumpAndSettle();
    expect(find.text('المحطة'), findsNothing, reason: 'they are there');
    expect(find.text('حوالي 10 دقايق'), findsOneWidget);
    await t.tap(find.text('البيت'));
    await t.pumpAndSettle();
    expect(service.plans.single['destinationLat'], 27.002);
    await close(t, api);
  });

  testWidgets('both points in one place are said so, and nothing is priced', (
    t,
  ) async {
    phone(t);
    // A few steps from «البيت».
    phoneAt(27.0021, 31.002);
    final service = Service();
    final api = await logged(service.answer);
    await t.pumpWidget(app(request(api)));
    await t.pumpAndSettle();
    await choose(t, 'حدد الوجهة', 'البيت');
    expect(
      find.text('نقطة الركوب والوجهة في نفس المكان. غيّر واحدة منهم.'),
      findsOneWidget,
    );
    expect(find.text('جرّب تاني'), findsNothing, reason: 'nothing changes');
    expect(enabled(t, 'كمّل الطلب'), isFalse);
    expect(service.plans, isEmpty);
    await choose(t, 'على فين؟', 'الشغل');
    expect(find.textContaining('في نفس المكان'), findsNothing);
    expect(service.plans, hasLength(1));
    expect(enabled(t, 'كمّل الطلب'), isTrue);
    await close(t, api);
  });

  group('where the phone is', () {
    testWidgets('is where the ride starts, without a press', (t) async {
      phone(t);
      phoneAt(27.011, 31.012);
      final service = Service();
      final api = await logged(service.answer);
      await t.pumpWidget(app(request(api, center: const LatLng(27, 31))));
      await t.pumpAndSettle();
      expect(find.text('مكانك الحالي'), findsOneWidget);
      await choose(t, 'حدد الوجهة', 'الشغل');
      await press(t, 'كمّل الطلب');
      await press(t, 'اطلب موتوسيكل');
      expect(service.quotes.single['pickupLat'], 27.011);
      expect(
        service.quotes.single['pickupText'],
        RidePoint.pinOnly,
        reason: '«مكانك» would be the Rider\'s own place to the Rider',
      );
      await close(t, api);
    });

    testWidgets('is asked for quietly; the round button says what is wrong', (
      t,
    ) async {
      t.view.physicalSize = const Size(400, 800);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      phoneAt(27.011, 31.012, permission: 0);
      final api = await logged(Service().answer);
      await t.pumpWidget(
        app(request(api, map: true, center: const LatLng(27, 31))),
      );
      await t.pumpAndSettle();
      expect(find.text('حدد نقطة الركوب'), findsOneWidget);
      expect(find.byType(Notice), findsNothing);
      final here = find.byTooltip('استخدم مكاني دلوقتي');
      await t.tap(here);
      await t.pumpAndSettle();
      expect(
        find.text('من غير إذن الموقع، حدد نقطة الركوب من «من فين؟».'),
        findsOneWidget,
      );
      // Allowed by now, but the customer is in another town.
      phoneAt(30.05, 31.23);
      await t.tap(here);
      await t.pumpAndSettle();
      expect(find.textContaining('بعيد عن منطقتك'), findsOneWidget);
      expect(find.text('حدد نقطة الركوب'), findsOneWidget);
      phoneAt(27.011, 31.012, accuracy: 140);
      await t.tap(here);
      await t.pumpAndSettle();
      expect(find.byType(Notice), findsNothing);
      expect(find.text('مكانك الحالي'), findsNWidgets(2));
      expect(find.textContaining('ممكن يفرق 140 متر'), findsOneWidget);
      expect(t.takeException(), isNull);
      await close(t, api);
    });
  });

  group('the map', () {
    RideRequestMap map(WidgetTester t) => t.widget(find.byType(RideRequestMap));
    Offset onScreen(WidgetTester t, LatLng at) =>
        t.getTopLeft(find.byType(FlutterMap)) +
        t
            .widget<FlutterMap>(find.byType(FlutterMap))
            .mapController!
            .camera
            .latLngToScreenOffset(at);
    Future<TayarakApi> openMap(
      WidgetTester t,
      Service service, {
      Size size = const Size(360, 740),
    }) async {
      t.view.physicalSize = size;
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      phoneAt(27.002, 31.002);
      final api = await logged(service.answer);
      await t.pumpWidget(
        app(request(api, map: true, center: const LatLng(27, 31))),
      );
      await t.pumpAndSettle();
      return api;
    }

    double sheetTop(WidgetTester t) =>
        t.getTopLeft(find.text('رايح فين؟')).dy - 24;

    testWidgets(
      'shows the road between the two places, above the sheet, in both questions',
      (t) async {
        final service = Service();
        final api = await openMap(t, service);
        // The phone's own place in the middle of what is left of the map.
        final first = onScreen(t, const LatLng(27.002, 31.002));
        expect(first.dx, closeTo(180, 2));
        expect(first.dy, inInclusiveRange(60, sheetTop(t)));
        expect(find.byType(PolylineLayer), findsNothing);
        await t.tap(find.text('الشغل'));
        await t.pumpAndSettle();
        final line = t
            .widget<PolylineLayer>(find.byType(PolylineLayer))
            .polylines
            .single;
        expect(line.points, hasLength(6), reason: 'the road and its two ends');
        expect(line.pattern, const StrokePattern.solid());
        expect(find.text('هتركب من'), findsOneWidget);
        expect(find.text('المشوار حوالي 10 دقايق'), findsOneWidget);
        void inView() {
          final foot = t
              .getTopLeft(
                find.byWidgetPredicate(
                  (w) =>
                      w is DecoratedBox &&
                      w.decoration is BoxDecoration &&
                      (w.decoration as BoxDecoration).boxShadow?.length == 1 &&
                      (w.decoration as BoxDecoration).borderRadius != null,
                ),
              )
              .dy;
          for (final at in const [
            LatLng(27.002, 31.002),
            LatLng(27.02, 31.02),
          ]) {
            final dot = onScreen(t, at);
            expect(dot.dx, inInclusiveRange(20, 340));
            expect(dot.dy, inInclusiveRange(60, foot));
          }
        }

        inView();
        await press(t, 'كمّل الطلب');
        inView();
        // Another vehicle has another time.
        await t.tap(find.text('عجلة'));
        await t.pumpAndSettle();
        expect(find.text('المشوار حوالي 18 دقيقة'), findsOneWidget);
        expect(map(t).road, hasLength(4));
        expect(t.takeException(), isNull);
        await close(t, api);
      },
    );

    testWidgets('without a road the two places are joined by a dashed line', (
      t,
    ) async {
      final service = Service()
        ..plan = (_) => response(planOf([motorcycle], line: null));
      final api = await openMap(t, service);
      await t.tap(find.text('الشغل'));
      await t.pumpAndSettle();
      final line = t
          .widget<PolylineLayer>(find.byType(PolylineLayer))
          .polylines
          .single;
      expect(line.points, hasLength(2));
      expect(line.pattern, isNot(const StrokePattern.solid()));
      expect(enabled(t, 'كمّل الطلب'), isTrue);
      await close(t, api);
    });

    testWidgets(
      'the sheet folds to its title and button, and the names on the map open their place',
      (t) async {
        final api = await openMap(t, Service());
        final before = sheetTop(t);
        await t.fling(find.text('رايح فين؟'), const Offset(0, 80), 800);
        await t.pumpAndSettle();
        expect(sheetTop(t), greaterThan(before + 100));
        expect(find.text('على فين؟'), findsNothing);
        expect(button('كمّل الطلب'), findsOneWidget);
        await t.fling(find.text('رايح فين؟'), const Offset(0, -80), 800);
        await t.pumpAndSettle();
        expect(sheetTop(t), closeTo(before, 1));
        await t.tap(find.text('هتركب من'));
        await t.pumpAndSettle();
        expect(find.byType(RidePointPicker), findsOneWidget);
        expect(find.text('تأكيد نقطة الركوب'), findsOneWidget);
        await close(t, api);
      },
    );
  });

  testWidgets(
    'the page in Arabic and English, on a small phone and with large text',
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
      phoneAt(27.002, 31.002);
      final service = Service()
        ..online = ['MOTORCYCLE']
        ..rides = [
          earlier('برج القاهرة، الجزيرة', 27.02, 31.02),
          earlier('محطة مصر، ميدان رمسيس', 27.03, 31.012, seconds: 1320),
        ];
      final api = await logged(service.answer);
      for (final (name, size, language, scale) in [
        ('ar', const Size(390, 844), AppLanguage.ar, 1.0),
        ('en', const Size(390, 844), AppLanguage.en, 1.0),
        ('ar-360', const Size(360, 640), AppLanguage.ar, 1.0),
        ('en-360', const Size(360, 640), AppLanguage.en, 1.0),
        ('ar-320', const Size(320, 640), AppLanguage.ar, 1.0),
        ('ar-320-x2', const Size(320, 640), AppLanguage.ar, 2.0),
        ('en-320-x2', const Size(320, 640), AppLanguage.en, 2.0),
        ('ar-wide', const Size(844, 390), AppLanguage.ar, 1.0),
      ]) {
        t.view.physicalSize = size;
        await t.pumpWidget(const SizedBox());
        await t.pumpWidget(
          tourApp(
            request(
              api,
              map: true,
              center: const LatLng(27, 31),
              key: UniqueKey(),
            ),
            language: language,
            scale: scale,
          ),
        );
        await t.pumpAndSettle();
        final fromServer = RegExp('برج|الجزيرة|محطة|ميدان|شارع|البيت|الشغل');
        void english() {
          if (language == AppLanguage.ar) return;
          expect(
            arabicOnScreen(t).where((text) => !fromServer.hasMatch(text)),
            isEmpty,
          );
        }

        await checkScreen(t, 'ride-$name-1');
        english();
        final tower = find.text('برج القاهرة');
        await t.ensureVisible(tower);
        await t.pumpAndSettle();
        await t.tap(tower);
        await t.pumpAndSettle();
        await checkScreen(t, 'ride-$name-2');
        english();
        await t.tap(find.byType(FilledButton));
        await t.pumpAndSettle();
        await checkScreen(t, 'ride-$name-3');
        void oneLine(int row) {
          if (scale > 1) return;
          expect(
            t.getCenter(find.byIcon(Icons.add)).dy,
            closeTo(t.getCenter(find.byType(Image).at(row)).dy, 8),
            reason: 'the vehicle and its price in one line',
          );
        }

        oneLine(0);
        english();
        // A vehicle with nobody online has more words beside its price.
        final car = find.bySemanticsLabel(RegExp(tr('عربية'))).last;
        await t.ensureVisible(car);
        await t.pumpAndSettle();
        await t.tap(car);
        await t.pumpAndSettle();
        await checkScreen(t, 'ride-$name-4');
        oneLine(1);
        english();
      }
      await close(t, api);
    },
  );
}
