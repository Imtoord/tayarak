import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_map/flutter_map.dart' show FlutterMap, MapCamera;
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart' show LatLng;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_signals.dart';
import 'package:tayarak_api/map/moving_marker.dart';
import 'package:tayarak_api/recently_viewed.dart' show MemoryRecentStorage;
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/ride_price.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_api/vehicle_choice.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_ride.dart';
import 'package:tayarak_customer/l10n_en.dart';
import 'package:tayarak_customer/main.dart';
import 'package:tayarak_customer/saved_area.dart';

import 'accessibility_test.dart' show rideAnswer;
import 'connected_test.dart' show logged, response;
import 'language_test.dart' show arabicOnScreen;
import 'tracking_map_test.dart' show Line;

// Personal ride, customer side: asking for a ride and following it. Synthetic answers only.

const open = RideRegionStatus(
  open: true,
  paused: false,
  vehicles: ['MOTORCYCLE', 'CAR'],
);
final addresses = {
  'items': [
    {
      'id': 'a1',
      'label': 'البيت',
      'details': 'شارع تجريبي 1',
      'latitude': 27.002,
      'longitude': 31.002,
      'version': 0,
    },
    {
      'id': 'a2',
      'label': 'الشغل',
      'details': 'شارع تجريبي 2',
      'latitude': 27.02,
      'longitude': 31.02,
      'version': 0,
    },
  ],
};
Map<String, Object?> quote({
  String id = 'quote-1',
  DateTime? expiresAt,
  bool bargain = true,
}) => {
  if (bargain) ...{'minFarePiasters': 2800, 'maxFarePiasters': 5250},
  'id': id,
  'regionId': 'r1',
  'vehicleType': 'MOTORCYCLE',
  'currency': 'EGP',
  'farePiasters': 3500,
  'routeMeters': 4200,
  'routeSeconds': 600,
  'expiresAt': (expiresAt ?? DateTime.now().add(const Duration(minutes: 5)))
      .toUtc()
      .toIso8601String(),
  'paymentMethod': 'CASH',
  'pickup': {'text': 'البيت • شارع تجريبي 1', 'lat': 27.002, 'lng': 31.002},
  'destination': {'text': 'الشغل • شارع تجريبي 2', 'lat': 27.02, 'lng': 31.02},
};

Widget app(Widget home) => MaterialApp(
  theme: tayarakTheme(),
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: home,
);

void phone(WidgetTester t) {
  t.view.physicalSize = const Size(400, 2400);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
}

Future<void> close(WidgetTester t, TayarakApi api) async {
  await t.pumpWidget(const SizedBox());
  await t.pump(const Duration(minutes: 1));
  api.close();
}

/// Chooses a saved address for one of the two points.
Future<void> choose(WidgetTester t, String hint, String address) async {
  await t.tap(find.text(hint));
  await t.pumpAndSettle();
  await t.tap(find.text(address));
  await t.pump();
  await t.tap(find.byType(FilledButton).last);
  await t.pumpAndSettle();
}

final askButton = find.ancestor(
  of: find.textContaining('اطلب المشوار •'),
  matching: find.byType(FilledButton),
);

void main() {
  setUpAll(() => addEnglish(customerEnglish));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  testWidgets(
    'shows the fare only after both points and the consent, then asks for the ride once',
    (t) async {
      phone(t);
      final quotes = <Map<String, dynamic>>[], asks = <http.Request>[];
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('/customer/addresses')) return response(addresses);
        if (path.endsWith('/live/rides/quotes')) {
          quotes.add(jsonDecode(request.body) as Map<String, dynamic>);
          return response(quote(), 201);
        }
        if (path.endsWith('/live/rides') && request.method == 'POST') {
          asks.add(request);
          return response(rideAnswer(), 201);
        }
        if (path.endsWith('/live/rides/ride-1')) return response(rideAnswer());
        return response({'items': []});
      });
      await t.pumpWidget(
        app(
          CustomerRideRequest(
            api: api,
            regionId: 'r1',
            status: open,
            showMap: false,
          ),
        ),
      );
      await t.pumpAndSettle();
      FilledButton button() => t.widget(find.byType(FilledButton).last);
      expect(button().onPressed, isNull, reason: 'nothing to ask for yet');
      expect(
        find.text('حدد نقطة الركوب والوجهة علشان السعر يظهر.'),
        findsOneWidget,
      );

      await choose(t, 'حدد نقطة الركوب', 'البيت');
      await choose(t, 'حدد الوجهة', 'الشغل');
      expect(
        quotes,
        isEmpty,
        reason: 'no fare is asked for before the consent',
      );
      expect(
        find.text('وافق على مشاركة النقطتين علشان السعر يظهر.'),
        findsOneWidget,
      );
      expect(find.byTooltip('بدّل النقطتين'), findsOneWidget);

      await t.tap(find.byType(Checkbox));
      await t.pumpAndSettle();
      expect(quotes.single, {
        'regionId': 'r1',
        'vehicleType': 'MOTORCYCLE',
        'pickupText': 'البيت • شارع تجريبي 1',
        'pickupLat': 27.002,
        'pickupLng': 31.002,
        'destinationText': 'الشغل • شارع تجريبي 2',
        'destinationLat': 27.02,
        'destinationLng': 31.02,
        'locationConsent': true,
      });
      expect(
        find.textContaining('35.00'),
        findsNWidgets(2),
        reason: 'the card and the button',
      );
      expect(find.textContaining('4.2'), findsOneWidget);
      expect(find.text('هتدفع كاش للمندوب في آخر المشوار.'), findsOneWidget);

      // Another vehicle is another fare.
      await t.tap(find.text('عربية'));
      await t.pumpAndSettle();
      expect(quotes.last['vehicleType'], 'CAR');
      // Swapping the points asks again with the points the other way round.
      await t.tap(find.byTooltip('بدّل النقطتين'));
      await t.pumpAndSettle();
      expect(quotes.last['pickupText'], 'الشغل • شارع تجريبي 2');
      expect(quotes.length, 3);

      await t.tap(askButton);
      await t.pumpAndSettle();
      expect(asks.single.headers['Idempotency-Key'], isNotEmpty);
      expect(jsonDecode(asks.single.body), {
        'quoteId': 'quote-1',
        'farePiasters': 3500,
      });
      // The ride screen replaced the request: going back never asks twice.
      expect(find.text('مشوارك'), findsOneWidget);
      expect(find.text('المندوب جايلك'), findsWidgets);
      expect(find.byType(CustomerRideRequest), findsNothing);
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets(
    'the customer names the price inside the limits, and a changed trip starts from its own suggested fare',
    (t) async {
      phone(t);
      final asks = <http.Request>[];
      var quotes = 0, lost = true;
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('/customer/addresses')) return response(addresses);
        if (path.endsWith('/live/rides/quotes')) {
          return response(quote(id: 'quote-${++quotes}'), 201);
        }
        if (path.endsWith('/live/rides') && request.method == 'POST') {
          asks.add(request);
          if (lost) {
            lost = false;
            throw http.ClientException('offline');
          }
          return response(rideAnswer(), 201);
        }
        if (path.endsWith('/live/rides/ride-1')) return response(rideAnswer());
        return response({'items': []});
      });
      await t.pumpWidget(
        app(
          CustomerRideRequest(
            api: api,
            regionId: 'r1',
            status: open,
            showMap: false,
          ),
        ),
      );
      await t.pumpAndSettle();
      await choose(t, 'حدد نقطة الركوب', 'البيت');
      await choose(t, 'حدد الوجهة', 'الشغل');
      await t.tap(find.byType(Checkbox));
      await t.pumpAndSettle();
      expect(find.text('ده السعر المقترح للمشوار.'), findsOneWidget);
      expect(find.text('أقل سعر ${egp(2800)}'), findsOneWidget);
      expect(find.text('أعلى سعر ${egp(5200)}'), findsOneWidget);
      await t.tap(find.byTooltip('زوّد السعر'));
      await t.pump();
      expect(find.text('اطلب المشوار • ${egp(3600)}'), findsOneWidget);
      expect(find.textContaining('أعلى من المقترح'), findsOneWidget);
      // Another way round is another trip: its own suggested fare.
      await t.tap(find.byTooltip('بدّل النقطتين'));
      await t.pumpAndSettle();
      expect(find.text('اطلب المشوار • ${egp(3500)}'), findsOneWidget);
      await t.tap(find.byTooltip('قلّل السعر'));
      await t.pump();
      await t.tap(find.byTooltip('قلّل السعر'));
      await t.pump();
      expect(find.textContaining('أقل من المقترح'), findsOneWidget);
      // A lost answer is the same request again, with its price.
      await t.tap(askButton);
      await t.pumpAndSettle();
      await t.tap(askButton);
      await t.pumpAndSettle();
      expect(asks.map((r) => jsonDecode(r.body)), [
        for (var i = 0; i < 2; i++)
          {'quoteId': 'quote-2', 'farePiasters': 3300},
      ]);
      expect(
        asks.map((r) => r.headers['Idempotency-Key']).toSet(),
        hasLength(1),
      );
      expect(find.byType(CustomerRideScreen), findsOneWidget);
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets('the fare comes into view by itself on a short phone', (t) async {
    phone(t);
    final api = await logged((request) async {
      final path = request.url.path;
      if (path.endsWith('/customer/addresses')) return response(addresses);
      if (path.endsWith('/live/rides/quotes')) return response(quote(), 201);
      return response({'items': []});
    });
    await t.pumpWidget(
      app(
        CustomerRideRequest(
          api: api,
          regionId: 'r1',
          status: open,
          showMap: false,
        ),
      ),
    );
    await t.pumpAndSettle();
    await choose(t, 'حدد نقطة الركوب', 'البيت');
    await choose(t, 'حدد الوجهة', 'الشغل');
    t.view.physicalSize = const Size(400, 640);
    await t.pumpAndSettle();
    await t.tap(find.byType(Checkbox));
    await t.pumpAndSettle();
    final button = t.getRect(askButton);
    expect(
      t.getRect(find.byTooltip('زوّد السعر')).bottom,
      lessThan(button.top),
    );
    expect(
      t.getRect(find.text('هتدفع كاش للمندوب في آخر المشوار.')).bottom,
      lessThan(button.top),
    );
    expect(t.takeException(), isNull);
    await close(t, api);
  });

  testWidgets('a service that takes no price keeps the plain fare', (t) async {
    phone(t);
    Object? asked;
    final api = await logged((request) async {
      final path = request.url.path;
      if (path.endsWith('/customer/addresses')) return response(addresses);
      if (path.endsWith('/live/rides/quotes')) {
        return response(quote(bargain: false), 201);
      }
      if (path.endsWith('/live/rides') && request.method == 'POST') {
        asked = jsonDecode(request.body);
        return response(rideAnswer(), 201);
      }
      if (path.endsWith('/live/rides/ride-1')) return response(rideAnswer());
      return response({'items': []});
    });
    await t.pumpWidget(
      app(
        CustomerRideRequest(
          api: api,
          regionId: 'r1',
          status: open,
          showMap: false,
        ),
      ),
    );
    await t.pumpAndSettle();
    await choose(t, 'حدد نقطة الركوب', 'البيت');
    await choose(t, 'حدد الوجهة', 'الشغل');
    await t.tap(find.byType(Checkbox));
    await t.pumpAndSettle();
    expect(find.byType(FareStepper), findsNothing);
    await t.tap(askButton);
    await t.pumpAndSettle();
    expect(asked, {'quoteId': 'quote-1'});
    await close(t, api);
  });

  testWidgets(
    'while searching the customer sees the Riders\' prices, takes one, or raises their own',
    (t) async {
      phone(t);
      Map<String, Object?> price(
        String id,
        String name,
        int fare, {
        double? rating,
      }) => {
        'offerId': id,
        'riderName': name,
        'vehicleType': 'MOTORCYCLE',
        'farePiasters': fare,
        'pickupMeters': 650,
        'pickupSeconds': 170,
        'rating': rating,
        'ratingCount': rating == null ? 0 : 12,
      };
      Map<String, Object?> searching([int fare = 2500]) => rideAnswer({
        'stage': 'SEARCHING',
        'rider': null,
        'etaAt': null,
        'chatAvailable': false,
        'farePiasters': fare,
        'maxFarePiasters': 3750,
        'prices': [
          price('offer-1', 'محمود', 3000, rating: 4.8),
          price('offer-2', 'علي', 3200),
        ],
      });
      var current = searching();
      final posts = <http.Request>[];
      final api = await logged((request) async {
        if (request.method == 'POST') {
          posts.add(request);
          if (request.url.path.endsWith('/fare')) {
            current = searching(2600);
            return response({'rideId': 'ride-1', 'farePiasters': 2600}, 201);
          }
          if (request.url.path.contains('/offer-1/')) {
            return response({
              'message': 'This Rider is no longer free; choose another',
            }, 409);
          }
          current = rideAnswer({'farePiasters': 3200});
          return response({'rideId': 'ride-1', 'stage': 'ASSIGNED'}, 201);
        }
        return response(current);
      });
      // Searching animates for as long as it lasts, so the screen never settles.
      Future<void> settle() async {
        for (var i = 0; i < 6; i++) {
          await t.pump(const Duration(milliseconds: 200));
        }
      }

      await t.pumpWidget(
        app(CustomerRideScreen(api: api, rideId: 'ride-1', showMap: false)),
      );
      await settle();
      expect(find.byType(RidePriceCard), findsNWidgets(2));
      expect(find.text('4.8 (12)'), findsOneWidget);
      expect(find.text('لسه من غير تقييم'), findsOneWidget);
      expect(find.textContaining('يوصلك في'), findsNWidgets(2));
      expect(
        find.text('هتدفع كاش للمندوب في الآخر'),
        findsNothing,
        reason: 'one amount of their own at a time',
      );
      // Raising: one step up is where it starts.
      await t.tap(find.text('زوّد السعر'));
      await settle();
      await t.tap(find.text('اعرض ${egp(2600)}'));
      await settle();
      expect(posts.last.url.path, '/api/live/rides/ride-1/fare');
      expect(jsonDecode(posts.last.body), {'farePiasters': 2600});
      expect(find.text(egp(2600)), findsOneWidget);
      // A Rider who is busy by now: the reason, and the others are still there.
      await t.tap(find.text('وافق على ${egp(3000)}'));
      await settle();
      expect(
        find.text('المندوب ده بقى مشغول. اختار مندوب تاني.'),
        findsOneWidget,
      );
      await t.tap(find.text('وافق على ${egp(3200)}'));
      await settle();
      expect(
        posts.last.url.path,
        '/api/live/rides/ride-1/offers/offer-2/choose',
      );
      expect(jsonDecode(posts.last.body), {'farePiasters': 3200});
      expect(find.text('المندوب جايلك'), findsWidgets);
      expect(find.byType(RidePriceCard), findsNothing);
      expect(find.text('زوّد السعر'), findsNothing);
      expect(find.textContaining('32.00'), findsOneWidget);
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets('an expired fare is asked for again, never sent', (t) async {
    phone(t);
    var quotes = 0, asks = 0;
    final api = await logged((request) async {
      final path = request.url.path;
      if (path.endsWith('/customer/addresses')) return response(addresses);
      if (path.endsWith('/live/rides/quotes')) {
        quotes++;
        return response(
          quote(
            id: 'quote-$quotes',
            expiresAt: quotes == 1
                ? DateTime.now().subtract(const Duration(seconds: 5))
                : null,
          ),
          201,
        );
      }
      if (path.endsWith('/live/rides') && request.method == 'POST') asks++;
      return response({'items': []});
    });
    await t.pumpWidget(
      app(
        CustomerRideRequest(
          api: api,
          regionId: 'r1',
          status: open,
          showMap: false,
        ),
      ),
    );
    await t.pumpAndSettle();
    await choose(t, 'حدد نقطة الركوب', 'البيت');
    await choose(t, 'حدد الوجهة', 'الشغل');
    await t.tap(find.byType(Checkbox));
    await t.pumpAndSettle();
    expect(find.text('وقت السعر خلص. حدّثه قبل ما تطلب.'), findsOneWidget);
    await t.tap(find.widgetWithText(FilledButton, 'حدّث السعر'));
    await t.pumpAndSettle();
    expect(quotes, 2);
    expect(asks, 0);
    expect(askButton, findsOneWidget);
    await close(t, api);
  });

  testWidgets(
    'a refused request opens the ride that is already open, or asks for the fare again',
    (t) async {
      phone(t);
      var quotes = 0;
      Map<String, Object?>? active = rideAnswer({'stage': 'ARRIVED'});
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('/customer/addresses')) return response(addresses);
        if (path.endsWith('/live/rides/quotes')) {
          quotes++;
          return response(quote(id: 'quote-$quotes'), 201);
        }
        if (path.endsWith('/live/rides') && request.method == 'POST') {
          return response({'message': 'Finish your current ride first'}, 409);
        }
        if (path.endsWith('/live/rides/active')) {
          return response({'ride': active});
        }
        if (path.endsWith('/live/rides/ride-1')) return response(active);
        return response({'items': []});
      });
      Future<void> start() async {
        await t.pumpWidget(
          app(
            CustomerRideRequest(
              key: UniqueKey(),
              api: api,
              regionId: 'r1',
              status: open,
              showMap: false,
            ),
          ),
        );
        await t.pumpAndSettle();
        await choose(t, 'حدد نقطة الركوب', 'البيت');
        await choose(t, 'حدد الوجهة', 'الشغل');
        await t.tap(find.byType(Checkbox));
        await t.pumpAndSettle();
        await t.tap(askButton);
        await t.pumpAndSettle();
      }

      await start();
      expect(
        find.text('المندوب وصل ومستنيك'),
        findsOneWidget,
        reason: 'the open ride is shown',
      );
      // No open ride: the fare was the problem, so a new one is fetched and the customer is told.
      active = null;
      await t.pumpWidget(const SizedBox());
      quotes = 0;
      await start();
      expect(find.text('السعر اتحدّث. راجعه واطلب تاني.'), findsOneWidget);
      expect(quotes, 2);
      expect(find.byType(CustomerRideRequest), findsOneWidget);
      await close(t, api);
    },
  );

  testWidgets('a point needs a place; the words for the Rider are optional', (
    t,
  ) async {
    phone(t);
    final api = await logged(
      (request) async => request.url.path.endsWith('/customer/addresses')
          ? response(addresses)
          : response({'items': []}),
    );
    RidePoint? result;
    await t.pumpWidget(
      app(
        Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async => result = await Navigator.push<RidePoint>(
                context,
                MaterialPageRoute(
                  builder: (_) => RidePointPicker(
                    api: api,
                    isPickup: false,
                    showMap: true,
                    current: result,
                  ),
                ),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    expect(find.text('الوجهة'), findsOneWidget);
    await t.tap(find.text('تأكيد الوجهة'));
    await t.pumpAndSettle();
    expect(
      find.text('حدد المكان على الخريطة أو اختار عنوان محفوظ.'),
      findsOneWidget,
    );
    // A saved address brings its own words, and they can be changed.
    await t.tap(find.text('الشغل'));
    await t.pump();
    expect(find.text('الشغل • شارع تجريبي 2'), findsOneWidget);
    await t.enterText(find.byType(TextField), 'قدام البوابة الرئيسية');
    await t.tap(find.text('تأكيد الوجهة'));
    await t.pumpAndSettle();
    expect(result!.text, 'قدام البوابة الرئيسية');
    expect(result!.latitude, 27.02);
    expect(result!.longitude, 31.02);

    // Another place on the map: the words of the saved address do not go with it, and a pin alone is enough.
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    await t.tap(find.text('الشغل'));
    await t.pump();
    await t.tapAt(t.getCenter(find.byType(FlutterMap)) + const Offset(60, 40));
    // The map waits a moment to tell a tap from a double tap.
    await t.pumpAndSettle(const Duration(milliseconds: 400));
    expect(find.text('الشغل • شارع تجريبي 2'), findsNothing);
    await t.tap(find.text('تأكيد الوجهة'));
    await t.pumpAndSettle();
    expect(result!.text, 'المكان المحدد على الخريطة');
    expect(result!.latitude, isNot(27.02));

    // Opened again, the field is empty: those are not the customer's words.
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    expect(t.widget<TextField>(find.byType(TextField)).controller!.text, '');
    await close(t, api);
  });

  testWidgets(
    'follows the ride: no code, the Rider, polling, and a cancellation the customer confirms',
    (t) async {
      phone(t);
      var reads = 0;
      final cancels = <http.Request>[];
      var current = rideAnswer();
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('/live/rides/ride-1/cancel')) {
          cancels.add(request);
          current = rideAnswer({
            'stage': 'CANCELLED',
            'cancelledBy': 'CUSTOMER',
            'cancelledAt': '2026-12-03T13:06:00.000Z',
            'startCode': null,
            'canCancel': false,
            'rider': null,
            'chatAvailable': false,
          });
          return response({'rideId': 'ride-1', 'stage': 'CANCELLED'}, 201);
        }
        if (path.endsWith('/live/rides/ride-1')) {
          reads++;
          return response(current);
        }
        return response({'items': []});
      });
      await t.pumpWidget(
        app(CustomerRideScreen(api: api, rideId: 'ride-1', showMap: false)),
      );
      await t.pumpAndSettle();
      expect(reads, 1);
      expect(find.text('#RD42XZ'), findsOneWidget);
      expect(find.text('المندوب جايلك'), findsWidgets);
      // The service still sends a code for older apps; nobody is asked for it.
      expect(find.text('4'), findsNothing);
      expect(find.textContaining('كود'), findsNothing);
      expect(
        find.textContaining('مندوب تجريبي باسم طويل شوية'),
        findsOneWidget,
      );
      expect(find.byTooltip('كلّم المندوب'), findsOneWidget);
      expect(find.textContaining('123,456.75'), findsOneWidget);
      // It reads again by itself, at the pace the service asked for.
      await t.pump(const Duration(seconds: 5));
      await t.pumpAndSettle();
      expect(reads, 2);
      // The Rider arrives and starts the trip themselves.
      current = rideAnswer({'stage': 'ARRIVED', 'etaAt': null});
      await t.pump(const Duration(seconds: 5));
      await t.pumpAndSettle();
      expect(find.text('المندوب وصل ومستنيك'), findsOneWidget);
      expect(find.text('المندوب مستنيك. اركب وهو هيبدأ.'), findsOneWidget);

      await t.tap(find.widgetWithText(OutlinedButton, 'إلغاء المشوار'));
      await t.pumpAndSettle();
      expect(find.text('تلغي المشوار؟'), findsOneWidget);
      await t.tap(find.text('خلّي المشوار'));
      await t.pumpAndSettle();
      expect(cancels, isEmpty, reason: 'nothing is cancelled without a yes');
      await t.tap(find.widgetWithText(OutlinedButton, 'إلغاء المشوار'));
      await t.pumpAndSettle();
      await t.tap(find.widgetWithText(FilledButton, 'إلغاء المشوار'));
      await t.pumpAndSettle();
      expect(cancels.single.headers['Idempotency-Key'], isNotEmpty);
      expect(find.text('المشوار اتلغى'), findsOneWidget);
      expect(find.text('إنت لغيت المشوار. مفيش أي رسوم.'), findsOneWidget);
      expect(
        find.widgetWithText(OutlinedButton, 'إلغاء المشوار'),
        findsNothing,
      );
      expect(find.text('سعر المشوار (ما اتدفعش)'), findsOneWidget);
      // A finished ride is not read again.
      final after = reads;
      await t.pump(const Duration(minutes: 2));
      expect(reads, after);
      expect(t.takeException(), isNull);
      await close(t, api);
    },
  );

  testWidgets(
    'each stage says what is true now and offers only what is allowed',
    (t) async {
      phone(t);
      var current = rideAnswer({
        'stage': 'SEARCHING',
        'startCode': null,
        'rider': null,
        'etaAt': null,
        'searchSlow': true,
        'chatAvailable': false,
      });
      final api = await logged(
        (request) async => request.url.path.endsWith('/live/rides/ride-1')
            ? response(current)
            : response({'items': []}),
      );
      var again = 0;
      await t.pumpWidget(
        app(
          CustomerRideScreen(
            api: api,
            rideId: 'ride-1',
            showMap: false,
            onAgain: () => again++,
          ),
        ),
      );
      // Searching animates for as long as it lasts, so the screen never settles.
      await t.pump();
      await t.pump(const Duration(milliseconds: 100));
      expect(find.text('بندوّر على أقرب مندوب'), findsOneWidget);
      expect(
        find.textContaining('البحث واخد وقت أطول من المعتاد'),
        findsOneWidget,
      );
      expect(
        find.widgetWithText(OutlinedButton, 'إلغاء المشوار'),
        findsOneWidget,
      );
      expect(find.text('اطلب مشوار تاني'), findsNothing);

      current = rideAnswer({
        'stage': 'STARTED',
        'startCode': null,
        'canCancel': false,
        'startedAt': '2026-12-03T13:10:00.000Z',
      });
      await t.pump(const Duration(seconds: 5));
      await t.pumpAndSettle();
      expect(find.text('في الطريق للوجهة'), findsOneWidget);
      expect(
        find.widgetWithText(OutlinedButton, 'إلغاء المشوار'),
        findsNothing,
      );
      expect(
        find.text('لو مركبتش مع المندوب أو في مشكلة، كلّم الدعم من حسابك.'),
        findsOneWidget,
      );

      current = rideAnswer({
        'stage': 'COMPLETED',
        'startCode': null,
        'canCancel': false,
        'completedAt': '2026-12-03T13:20:00.000Z',
        'etaAt': null,
        'chatAvailable': false,
      });
      await t.pump(const Duration(seconds: 5));
      await t.pumpAndSettle();
      expect(find.text('وصلت بالسلامة'), findsOneWidget);
      expect(find.text('دفعت كاش للمندوب'), findsOneWidget);
      expect(find.byTooltip('كلّم المندوب'), findsNothing);
      expect(find.byType(RideSteps), findsNothing);
      await t.tap(find.text('اطلب مشوار تاني'));
      expect(again, 1);
      await t.tap(find.text('قيّم المندوب'));
      await t.pumpAndSettle();
      expect(find.byType(ReviewOrderScreen), findsOneWidget);
      expect(
        t.widget<ReviewOrderScreen>(find.byType(ReviewOrderScreen)).orderId,
        'ride-1',
      );
      await close(t, api);
    },
  );

  testWidgets('each way a ride can be cancelled is explained in plain words', (
    t,
  ) async {
    phone(t);
    var by = 'RIDER';
    final api = await logged(
      (request) async => response(
        rideAnswer({
          'stage': 'CANCELLED',
          'cancelledBy': by,
          'startCode': null,
          'canCancel': false,
          'rider': null,
        }),
      ),
    );
    for (final (who, words) in [
      ('RIDER', 'المندوب قفل المشوار لأنه ملقاكش عند نقطة الركوب.'),
      ('SYSTEM', 'ملقيناش مندوب متاح في الوقت ده. جرّب تاني كمان شوية.'),
      ('STAFF', 'خدمة العملاء لغت المشوار. مفيش أي رسوم.'),
    ]) {
      by = who;
      await t.pumpWidget(
        app(
          CustomerRideScreen(
            key: ValueKey(who),
            api: api,
            rideId: 'ride-1',
            showMap: false,
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(find.text(words), findsOneWidget, reason: who);
    }
    await close(t, api);
  });

  testWidgets(
    'a ride that is no longer the customer\'s leaves nothing on screen',
    (t) async {
      phone(t);
      var gone = false;
      final api = await logged(
        (request) async => gone
            ? response({'message': 'Not Found'}, 404)
            : response(rideAnswer()),
      );
      await t.pumpWidget(
        app(CustomerRideScreen(api: api, rideId: 'ride-1', showMap: false)),
      );
      await t.pumpAndSettle();
      expect(find.text('المندوب جايلك'), findsWidgets);
      gone = true;
      await t.pump(const Duration(seconds: 5));
      await t.pumpAndSettle();
      expect(
        find.text('المندوب جايلك'),
        findsNothing,
        reason: 'an old state is not left on screen',
      );
      expect(find.byType(Notice), findsOneWidget);
      await close(t, api);
    },
  );

  testWidgets('a lost connection keeps the last ride and tries again', (
    t,
  ) async {
    phone(t);
    var reads = 0, fail = false;
    final api = await logged((request) async {
      reads++;
      if (fail) throw http.ClientException('offline');
      return response(rideAnswer());
    });
    await t.pumpWidget(
      app(CustomerRideScreen(api: api, rideId: 'ride-1', showMap: false)),
    );
    await t.pumpAndSettle();
    fail = true;
    await t.pump(const Duration(seconds: 5));
    await t.pumpAndSettle();
    expect(find.byType(Notice), findsOneWidget);
    expect(
      find.text('المندوب جايلك'),
      findsWidgets,
      reason: 'the ride is still there',
    );
    final before = reads;
    fail = false;
    await t.pump(const Duration(seconds: 5));
    await t.pumpAndSettle();
    expect(reads, greaterThan(before));
    expect(find.byType(Notice), findsNothing);
    await close(t, api);
  });

  testWidgets(
    'the vehicle is always named, a kind with no Rider online says so, and another choice asks for its own fare',
    (t) async {
      t.view.physicalSize = const Size(320, 1600);
      t.view.devicePixelRatio = 1;
      t.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(t.view.reset);
      addTearDown(t.platformDispatcher.clearAllTestValues);
      final asked = <Object?>[];
      var online = ['MOTORCYCLE', 'CAR'];
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('/customer/addresses')) return response(addresses);
        if (path.endsWith('/live/rides/quotes')) {
          asked.add((jsonDecode(request.body) as Map)['vehicleType']);
          return response(quote(), 201);
        }
        if (path.endsWith('/live/rides/regions/r1/status')) {
          return response({
            'personalRide': true,
            'vehicles': ['MOTORCYCLE', 'TUKTUK', 'CAR'],
            'onlineVehicles': online,
          });
        }
        return response({'items': []});
      });
      await t.pumpWidget(
        app(
          CustomerRideRequest(
            api: api,
            regionId: 'r1',
            status: const RideRegionStatus(
              open: true,
              paused: false,
              vehicles: ['MOTORCYCLE', 'TUKTUK', 'CAR'],
              online: {'MOTORCYCLE', 'CAR'},
            ),
            showMap: false,
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(find.text('تحب تروح بإيه؟'), findsOneWidget);
      expect(find.byType(VehicleChoice), findsOneWidget);
      expect(find.byType(ChoicePill), findsNWidgets(3));
      for (final pill in find.byType(ChoicePill).evaluate()) {
        expect(pill.size!.shortestSide, greaterThanOrEqualTo(48));
      }
      expect(find.textContaining('متصل دلوقتي'), findsNothing);
      await t.tap(find.widgetWithText(ChoicePill, 'توك توك'));
      await t.pumpAndSettle();
      expect(find.textContaining('مفيش توك توك متصل دلوقتي'), findsOneWidget);
      // A tuk-tuk came online while the form is open.
      online = ['MOTORCYCLE', 'TUKTUK', 'CAR'];
      await t.pump(const Duration(minutes: 1));
      await t.pumpAndSettle();
      expect(find.textContaining('متصل دلوقتي'), findsNothing);
      await t.tap(find.widgetWithText(ChoicePill, 'عربية'));
      await t.pumpAndSettle();
      expect(find.textContaining('متصل دلوقتي'), findsNothing);
      expect(t.takeException(), isNull);
      t.platformDispatcher.clearAllTestValues();
      await t.pumpAndSettle();
      await choose(t, 'حدد نقطة الركوب', 'البيت');
      await choose(t, 'حدد الوجهة', 'الشغل');
      await t.tap(find.byType(Checkbox));
      await t.pumpAndSettle();
      expect(asked, ['CAR']);
      await t.tap(find.widgetWithText(ChoicePill, 'توك توك'));
      await t.pumpAndSettle();
      expect(asked, ['CAR', 'TUKTUK']);
      await close(t, api);
    },
  );

  group('the map of a ride', () {
    const pickup = LatLng(27.01, 31.01), destination = LatLng(27.03, 31.03);
    late DateTime now;
    late Map<String, Object?> change;
    late int reads;
    late bool down;

    Map<String, Object?> place(double lat, double lng) => {
      'riderPosition': {
        'lat': lat,
        'lng': lng,
        'obtainedAt': now.toIso8601String(),
      },
    };
    MapCamera camera(WidgetTester t) => t
        .widget<FlutterMap>(find.byType(FlutterMap, skipOffstage: false))
        .mapController!
        .camera;
    bool shows(WidgetTester t, LatLng at) =>
        camera(t).visibleBounds.contains(at);

    Future<TayarakApi> open(WidgetTester t) async {
      phone(t);
      reads = 0;
      down = false;
      now = DateTime.utc(2026, 12, 3, 13);
      final api = await logged((request) async {
        if (!request.url.path.endsWith('/live/rides/ride-1')) {
          return response({'items': []});
        }
        reads++;
        if (down) throw http.ClientException('offline');
        return response(rideAnswer(change));
      });
      await t.pumpWidget(
        app(
          CustomerRideScreen(
            api: api,
            rideId: 'ride-1',
            showMap: true,
            clock: () => now,
          ),
        ),
      );
      await t.pump();
      await t.pump();
      await t.pump();
      return api;
    }

    Future<void> wait(WidgetTester t, Duration time) async {
      now = now.add(time);
      await t.pump(time);
      // Without a network the client itself sends a read once more after 300 ms.
      await t.pump(const Duration(milliseconds: 300));
      await t.pump();
    }

    testWidgets(
      'shows the Rider and the point they go to now, comes closer with them, and starts afresh with each stage',
      (t) async {
        now = DateTime.utc(2026, 12, 3, 13);
        change = {
          ...place(27.0190, 31.0090),
          'vehicleType': 'CAR',
          'rider': {'name': 'مندوب تجريبي', 'vehicleType': 'CAR'},
        };
        final api = await open(t);
        expect(
          find.descendant(
            of: find.byType(MovingMarker),
            matching: find.byIcon(vehicleIcons['CAR']!),
          ),
          findsOneWidget,
          reason: 'the vehicle of this Rider, not always a motorcycle',
        );
        expect(shows(t, pickup), isTrue);
        expect(shows(t, const LatLng(27.0190, 31.0090)), isTrue);
        expect(shows(t, destination), isFalse);
        final far = camera(t).zoom;
        change = {...change, ...place(27.0125, 31.0100)};
        await wait(t, const Duration(seconds: 5));
        change = {...change, ...place(27.0110, 31.0100)};
        await wait(t, const Duration(seconds: 5));
        expect(camera(t).zoom, greaterThanOrEqualTo(far + 1));

        change = {...change, ...place(27.0101, 31.0101), 'stage': 'STARTED'};
        await wait(t, const Duration(seconds: 5));
        expect(shows(t, destination), isTrue);
        expect(camera(t).zoom, lessThan(far + 1));
        await close(t, api);
      },
    );

    testWidgets(
      'keeps the customer\'s own view at the next reading, until they bring the Rider back',
      (t) async {
        now = DateTime.utc(2026, 12, 3, 13);
        change = place(27.0190, 31.0090);
        final api = await open(t);
        await t.drag(find.byType(FlutterMap), const Offset(-330, 0));
        await t.pump();
        await t.pump(const Duration(seconds: 1));
        final view = (camera(t).center, camera(t).zoom);
        expect(shows(t, const LatLng(27.0190, 31.0090)), isFalse);
        change = place(27.0170, 31.0092);
        await wait(t, const Duration(seconds: 5));
        expect((camera(t).center, camera(t).zoom), view);
        await t.tap(find.byTooltip('رجّع الخريطة للمندوب'));
        await t.pump();
        await t.pump();
        expect(shows(t, const LatLng(27.0170, 31.0092)), isTrue);
        expect(find.byTooltip('رجّع الخريطة للمندوب'), findsNothing);
        await close(t, api);
      },
    );

    testWidgets('fills the screen, and the back button ends that first', (
      t,
    ) async {
      now = DateTime.utc(2026, 12, 3, 13);
      change = place(27.0190, 31.0090);
      final api = await open(t);
      final map = find.byType(FlutterMap), small = t.getSize(map);
      await t.tap(find.byTooltip('الخريطة على الشاشة كلها'));
      await t.pump();
      await t.pump();
      expect(t.getSize(map), const Size(400, 2400));
      await t.binding.handlePopRoute();
      await t.pump();
      expect(t.getSize(map), small);
      expect(find.byType(CustomerRideScreen), findsOneWidget);
      await close(t, api);
    });

    testWidgets(
      'the whole screen stays the map when something new shows above it, and everything is in view after a turn',
      (t) async {
        now = DateTime.utc(2026, 12, 3, 13);
        change = place(27.0190, 31.0090);
        final api = await open(t);
        final map = find.byType(FlutterMap), element = t.element(map);
        await t.tap(find.byTooltip('الخريطة على الشاشة كلها'));
        await t.pump();
        await t.pump();
        down = true;
        await wait(t, const Duration(seconds: 5));
        expect(t.element(map), same(element));
        expect(t.getSize(map), const Size(400, 2400));
        down = false;
        await wait(t, const Duration(seconds: 5));
        expect(t.element(map), same(element));
        t.view.physicalSize = const Size(800, 360);
        await t.pump();
        await t.pump();
        await t.pump();
        // Its place in the page is out of sight now, and the finder leaves that out with all in it.
        final turned = find.byType(FlutterMap, skipOffstage: false);
        expect(t.element(turned), same(element));
        expect(t.getRect(turned), const Rect.fromLTWH(0, 0, 800, 360));
        final smaller = find.byTooltip('صغّر الخريطة', skipOffstage: false);
        expect(smaller.hitTestable(), findsOneWidget);
        expect(shows(t, pickup), isTrue);
        expect(shows(t, const LatLng(27.0190, 31.0090)), isTrue);
        await close(t, api);
      },
    );

    testWidgets('says so when the place of the Rider is not known', (t) async {
      now = DateTime.utc(2026, 12, 3, 13);
      change = place(27.0190, 31.0090);
      final api = await open(t);
      final lost = find.textContaining('مكان المندوب مش متحدّث دلوقتي');
      expect(lost, findsNothing);
      change = {'riderPosition': null};
      await wait(t, const Duration(minutes: 3));
      expect(
        find.text(
          'مكان المندوب مش متحدّث دلوقتي. المشوار لسه معاه. آخر مرة من 3 دقايق.',
        ),
        findsOneWidget,
      );
      expect(find.byType(MovingMarker), findsNothing);
      expect(shows(t, pickup) && shows(t, destination), isTrue);

      // The same without a network: the last place stays for two minutes, and with it the arrival.
      change = place(27.0190, 31.0090);
      await wait(t, const Duration(seconds: 5));
      expect(lost, findsNothing);
      down = true;
      await wait(t, const Duration(seconds: 5));
      expect(find.byType(MovingMarker), findsOneWidget);
      expect(find.textContaining('هيوصلك خلال'), findsOneWidget);
      await wait(t, const Duration(seconds: 115));
      expect(find.byType(MovingMarker), findsNothing);
      expect(find.textContaining('هيوصلك خلال'), findsNothing);
      expect(lost, findsOneWidget);
      // While a Rider is looked for there is no place to miss.
      down = false;
      change = {'stage': 'SEARCHING', 'rider': null, 'etaAt': null};
      await wait(t, const Duration(seconds: 5));
      expect(lost, findsNothing);
      await close(t, api);
    });

    testWidgets('names the arrival in minutes, also when it has just passed', (
      t,
    ) async {
      change = const {'etaAt': '2026-12-03T13:07:20.000Z'};
      final api = await open(t);
      expect(
        find.text('هيوصلك خلال 8 دقايق تقريبًا (تقدير، مش وعد).'),
        findsOneWidget,
      );
      await wait(t, const Duration(minutes: 8));
      expect(
        find.text('هيوصلك خلال دقيقة تقريبًا (تقدير، مش وعد).'),
        findsOneWidget,
      );
      change = const {'etaAt': '2026-12-03T13:20:00.000Z', 'stage': 'STARTED'};
      await wait(t, const Duration(seconds: 5));
      expect(
        find.text('هتوصل خلال 12 دقيقة تقريبًا (تقدير، مش وعد).'),
        findsOneWidget,
      );
      await close(t, api);
    });

    testWidgets('reads when the service says that something is new', (t) async {
      final line = Line.open();
      change = const {};
      final api = await open(t);
      expect(reads, 1);
      await wait(t, const Duration(seconds: 10));
      expect(reads, 1, reason: 'it would be told');
      line.moved();
      await wait(t, Duration.zero);
      expect(reads, 2);
      line.change();
      await wait(t, Duration.zero);
      expect(reads, 3);
      await wait(t, const Duration(seconds: 30));
      expect(reads, 4);
      LiveSignals.current = null;
      await close(t, api);
    });
  });

  testWidgets('my rides lists them newest first and opens one', (t) async {
    phone(t);
    final api = await logged((request) async {
      final path = request.url.path;
      if (path.endsWith('/live/rides/ride-0')) {
        return response(
          rideAnswer({
            'id': 'ride-0',
            'stage': 'COMPLETED',
            'startCode': null,
            'canCancel': false,
          }),
        );
      }
      if (path.endsWith('/live/rides')) {
        return response({
          'items': [
            rideAnswer({'id': 'ride-0', 'stage': 'COMPLETED'}),
            rideAnswer({'id': 'ride-9', 'stage': 'CANCELLED'}),
          ],
        });
      }
      return response({'items': []});
    });
    // Design v5: the rides are a part of «طلباتي».
    await t.pumpWidget(app(CustomerOrders(api: api)));
    await t.pumpAndSettle();
    expect(find.text('المشاوير'), findsOneWidget);
    expect(find.text('المشوار خلص'), findsOneWidget);
    expect(find.text('المشوار اتلغى'), findsOneWidget);
    expect(find.textContaining('123,456.75'), findsNWidgets(2));
    await t.tap(find.text('المشوار خلص'));
    await t.pumpAndSettle();
    expect(find.text('وصلت بالسلامة'), findsOneWidget);
    await close(t, api);
  });

  testWidgets('no rides: «طلباتي» has no part for them', (t) async {
    phone(t);
    final api = await logged((request) async => response({'items': []}));
    await t.pumpWidget(app(CustomerOrders(api: api)));
    await t.pumpAndSettle();
    expect(find.text('المشاوير'), findsNothing);
    await close(t, api);
  });

  group('the home tile', () {
    /// Presses the tile itself. Whether it can be reached and pressed on a phone is checked by the tour and the
    /// accessibility tests; here only what pressing it does matters.
    Future<void> tapTile(WidgetTester t) async {
      await t.scrollUntilVisible(
        find.text('مشوار شخصي'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      t
          .widget<InkWell>(
            find
                .ancestor(
                  of: find.text('مشوار شخصي'),
                  matching: find.byType(InkWell),
                )
                .first,
          )
          .onTap!();
      await t.pumpAndSettle();
    }

    // Owner, 24 December 2026: the tile is always on the home, and says what it finds when it is pressed.
    testWidgets('asks a guest to sign in', (t) async {
      await t.pumpWidget(const TayarakCustomer());
      await t.pumpAndSettle();
      await tapTile(t);
      expect(
        find.text('سجّل دخولك علشان نشوف المشاوير متاحة في منطقتك ولا لأ.'),
        findsOneWidget,
      );
      expect(find.text('تسجيل الدخول'), findsWidgets);
    });

    /// The service for a customer whose cart is in [cartRegion], in areas called «ديروط» and «أسيوط».
    Future<http.Response> service(
      http.Request request, {
      String? cartRegion = 'r1',
      bool rides = false,
    }) async {
      final path = request.url.path;
      if (path.endsWith('/cart')) {
        return response({
          'id': 'c1',
          'regionId': request.method == 'POST'
              ? (jsonDecode(request.body) as Map)['regionId']
              : cartRegion,
          'version': 0,
          'productsTotalPiasters': 0,
          'items': [],
        });
      }
      if (path.endsWith('/regions')) {
        return response([
          for (final (id, name) in [('r1', 'ديروط'), ('r2', 'أسيوط')])
            {'id': id, 'name': name},
        ]);
      }
      if (path.endsWith('/live/rides/active')) return response({'ride': null});
      if (path.endsWith('/status')) {
        return response({
          'regionId': 'r1',
          'personalRide': rides,
          'paused': false,
          'vehicles': rides ? ['MOTORCYCLE'] : [],
        });
      }
      return response({'items': []});
    }

    testWidgets('says so where rides are closed, and asks for nothing', (
      t,
    ) async {
      final seen = <String>[];
      final api = await logged((request) {
        seen.add(request.url.path);
        return service(request);
      });
      await t.pumpWidget(app(CustomerHome(client: api)));
      await t.pumpAndSettle();
      await tapTile(t);
      expect(
        find.text(
          'المشاوير لسه مش شغالة في ديروط. أول ما تشتغل هتطلبها من هنا.',
        ),
        findsOneWidget,
      );
      expect(find.byType(CustomerRideRequest), findsNothing);
      expect(
        seen.any(
          (p) => p.endsWith('/live/rides/quotes') || p.endsWith('/live/rides'),
        ),
        isFalse,
      );
      await close(t, api);
    });

    testWidgets('a read that fails is not taken for a closed service', (
      t,
    ) async {
      var down = true;
      final api = await logged(
        (request) => down && request.url.path.endsWith('/status')
            ? throw http.ClientException('no connection')
            : service(request, rides: true),
      );
      await t.pumpWidget(app(CustomerHome(client: api)));
      await t.pumpAndSettle();
      await tapTile(t);
      expect(find.text('مفيش اتصال بالخدمة. جرّب تاني.'), findsOneWidget);
      expect(find.textContaining('لسه مش شغالة'), findsNothing);
      down = false;
      await t.tap(find.text('جرّب تاني'));
      await t.pumpAndSettle();
      expect(find.byType(CustomerRideRequest), findsOneWidget);
      await close(t, api);
    });

    testWidgets('a customer with no area yet is asked for it', (t) async {
      final api = await logged(
        (request) => service(request, cartRegion: null, rides: true),
      );
      SavedArea.attach(api, SavedArea(api, storage: MemoryRecentStorage()));
      await t.pumpWidget(app(CustomerHome(client: api)));
      await t.pumpAndSettle();
      await tapTile(t);
      expect(
        find.text(
          'اختار منطقتك الأول، علشان نعرف الخدمة دي شغالة فيها ولا لأ.',
        ),
        findsOneWidget,
      );
      await t.tap(find.widgetWithText(FilledButton, 'اختار منطقتك').last);
      await t.pumpAndSettle();
      expect(find.byType(CustomerMarket), findsOneWidget);
      await close(t, api);
    });

    testWidgets(
      'opens in the area kept on the phone after an order emptied the cart',
      (t) async {
        final api = await logged(
          (request) => service(request, cartRegion: null, rides: true),
        );
        final area = SavedArea(api, storage: MemoryRecentStorage());
        SavedArea.attach(api, area);
        await area.remember('r1');
        await t.pumpWidget(app(CustomerHome(client: api)));
        await t.pumpAndSettle();
        await tapTile(t);
        expect(find.byType(CustomerRideRequest), findsOneWidget);
        await close(t, api);
      },
    );

    testWidgets(
      'opens the request where rides are open, and the open ride when there is one',
      (t) async {
        Map<String, Object?>? active;
        var paused = false;
        final api = await logged((request) async {
          final path = request.url.path;
          if (path.endsWith('/cart')) {
            return response({
              'id': 'c1',
              'regionId': 'r1',
              'version': 0,
              'productsTotalPiasters': 0,
              'items': [],
            });
          }
          if (path.endsWith('/status')) {
            return response({
              'regionId': 'r1',
              'personalRide': true,
              'paused': paused,
              'vehicles': ['MOTORCYCLE'],
            });
          }
          if (path.endsWith('/regions')) {
            return response([
              {
                'id': 'r1',
                'name': 'مدينة تجريبية',
                'center': {'lat': 27.0, 'lng': 31.0},
              },
            ]);
          }
          if (path.endsWith('/live/rides/active')) {
            return response({'ride': active});
          }
          if (path.endsWith('/live/rides/ride-1')) return response(active);
          return response({'items': []});
        });
        await t.pumpWidget(app(CustomerHome(client: api)));
        await t.pumpAndSettle();
        await tapTile(t);
        expect(find.byType(CustomerRideRequest), findsOneWidget);
        expect(find.text('رايح فين؟'), findsOneWidget);
        // Also one vehicle is named, already chosen.
        expect(
          t.widget<ChoicePill>(find.byType(ChoicePill)),
          isA<ChoicePill>()
              .having((pill) => pill.label, 'label', 'موتوسيكل')
              .having((pill) => pill.selected, 'selected', isTrue),
        );
        t.state<NavigatorState>(find.byType(Navigator).first).pop();
        await t.pumpAndSettle();
        // Paused: no new request, with the reason.
        paused = true;
        await tapTile(t);
        expect(
          find.text('طلبات المشاوير واقفة مؤقتًا في منطقتك. جرّب كمان شوية.'),
          findsOneWidget,
        );
        await t.tap(find.text('تمام'));
        await t.pumpAndSettle();
        // An open ride is shown even while new requests are paused.
        active = rideAnswer();
        await tapTile(t);
        expect(find.byType(CustomerRideScreen), findsOneWidget);
        t.state<NavigatorState>(find.byType(Navigator).first).pop();
        await t.pumpAndSettle();
        // Back on the home page the shortcut to the open ride appears.
        await t.drag(find.byType(Scrollable).first, const Offset(0, 600));
        await t.pumpAndSettle();
        expect(find.text('عندك مشوار شغال'), findsOneWidget);
        expect(find.text('المندوب جايلك'), findsOneWidget);
        // The bar goes on with the ride: its words, and then it leaves the home with it.
        active = rideAnswer({'stage': 'ARRIVED'});
        await t.pump(const Duration(seconds: 21));
        await t.pumpAndSettle();
        expect(find.text('المندوب وصل ومستنيك'), findsOneWidget);
        // Also when the ride was asked for on the page that its own page took the place of.
        active = null;
        await tapTile(t);
        expect(
          find.text('طلبات المشاوير واقفة مؤقتًا في منطقتك. جرّب كمان شوية.'),
          findsOneWidget,
        );
        await t.tap(find.text('تمام'));
        await t.pumpAndSettle();
        paused = false;
        await tapTile(t);
        final navigator = t.state<NavigatorState>(find.byType(Navigator).first);
        active = rideAnswer({'stage': 'SEARCHING'});
        unawaited(
          navigator.pushReplacement<void, void>(
            MaterialPageRoute(
              builder: (_) => CustomerRideScreen(api: api, rideId: 'ride-1'),
            ),
          ),
        );
        await t.pump();
        await t.pump(const Duration(seconds: 1));
        expect(find.byType(CustomerRideScreen), findsOneWidget);
        active = null;
        navigator.pop();
        await t.pump();
        await t.pump(const Duration(seconds: 1));
        await t.pump();
        expect(find.byType(CustomerRideScreen), findsNothing);
        expect(find.text('عندك مشوار شغال'), findsNothing);
        await close(t, api);
      },
    );
  });

  testWidgets('the ride screens read in English, left to right', (t) async {
    phone(t);
    appLanguage.value = AppLanguage.en;
    final api = await logged((request) async {
      final path = request.url.path;
      if (path.endsWith('/customer/addresses')) return response(addresses);
      if (path.endsWith('/live/rides/quotes')) return response(quote(), 201);
      if (path.endsWith('/live/rides/ride-1')) return response(rideAnswer());
      if (path.endsWith('/live/rides')) {
        return response({
          'items': [rideAnswer()],
        });
      }
      return response({'items': []});
    });
    Widget english(Widget home) => MaterialApp(
      theme: tayarakTheme(),
      locale: appLocale,
      supportedLocales: supportedAppLocales,
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      home: home,
    );
    final fromServer = {
      'البيت',
      'الشغل',
      'شارع تجريبي 1',
      'شارع تجريبي 2',
      'البيت • شارع تجريبي 1',
      'الشغل • شارع تجريبي 2',
    };
    List<String> left() => arabicOnScreen(t)
        .where(
          (text) =>
              !fromServer.contains(text) &&
              !text.contains('مندوب تجريبي') &&
              !text.contains('صيدلية') &&
              !text.contains('موقف'),
        )
        .toList();

    await t.pumpWidget(
      english(
        CustomerRideRequest(
          api: api,
          regionId: 'r1',
          status: open,
          showMap: false,
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(
      Directionality.of(t.element(find.byType(Scaffold).first)),
      TextDirection.ltr,
    );
    expect(find.text('Where are you going?'), findsOneWidget);
    expect(left(), isEmpty);
    await t.tap(find.text('Choose the pickup point'));
    await t.pumpAndSettle();
    expect(find.text('Confirm the pickup point'), findsOneWidget);
    expect(left(), isEmpty);
    await t.tap(find.text('البيت'));
    await t.pump();
    await t.tap(find.text('Confirm the pickup point'));
    await t.pumpAndSettle();
    await t.tap(find.text('Choose the destination'));
    await t.pumpAndSettle();
    await t.tap(find.text('الشغل'));
    await t.pump();
    await t.tap(find.text('Confirm the destination'));
    await t.pumpAndSettle();
    await t.tap(find.byType(Checkbox));
    await t.pumpAndSettle();
    expect(find.textContaining('35.00'), findsWidgets);
    expect(find.textContaining('4.2 km • about 10 min'), findsOneWidget);
    expect(left(), isEmpty);

    await t.pumpWidget(
      english(CustomerRideScreen(api: api, rideId: 'ride-1', showMap: false)),
    );
    await t.pumpAndSettle();
    expect(find.text('The Rider is coming'), findsWidgets);
    expect(find.textContaining('code'), findsNothing);
    expect(left(), isEmpty);

    await t.pumpWidget(english(CustomerOrders(api: api)));
    await t.pumpAndSettle();
    expect(find.text('Rides'), findsOneWidget);
    expect(left(), isEmpty);
    await close(t, api);
  });

  testWidgets('a paused account is told so, and no new fare is asked for', (
    t,
  ) async {
    phone(t);
    var quotes = 0;
    final api = await logged((request) async {
      final path = request.url.path;
      if (path.endsWith('/customer/addresses')) return response(addresses);
      if (path.endsWith('/live/rides/quotes')) {
        quotes++;
        return response(quote(), 201);
      }
      if (path.endsWith('/live/rides') && request.method == 'POST') {
        return response({
          'message': 'New orders are paused on this account; contact support',
        }, 409);
      }
      return response({'items': []});
    });
    await t.pumpWidget(
      app(
        CustomerRideRequest(
          api: api,
          regionId: 'r1',
          status: open,
          showMap: false,
        ),
      ),
    );
    await t.pumpAndSettle();
    await choose(t, 'حدد نقطة الركوب', 'البيت');
    await choose(t, 'حدد الوجهة', 'الشغل');
    await t.tap(find.byType(Checkbox));
    await t.pumpAndSettle();
    await t.tap(askButton);
    await t.pumpAndSettle();
    expect(
      find.text('الطلبات الجديدة موقوفة على حسابك. كلّم خدمة العملاء.'),
      findsOneWidget,
    );
    expect(find.text('السعر اتحدّث. راجعه واطلب تاني.'), findsNothing);
    expect(quotes, 1);
    await close(t, api);
  });
}
