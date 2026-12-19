// Design-v5 tour of the parcel, tracking, delivery and favourites screens with real-looking data: each in Arabic and
// English, checked for direction, layout, tap targets and text contrast, and once more at twice the text size for
// overflow. Pictures with --dart-define=CAPTURE_DIR=<folder>, as in tour_test.dart.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/delivery_screen.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart';

import 'delivery_test.dart' as delivery;
import 'favorites_test.dart' as favorites;
import 'parcel_test.dart' as parcels;
import 'tour.dart';
import 'tracking_test.dart' as tracking;

typedef _Wrap = Widget Function(Widget home);

/// Brings one screen to the state to check. [wrap] is the app shell in the language and text size of the run.
typedef _Scene = Future<void> Function(WidgetTester t, _Wrap wrap);

Json _parcel([Json change = const {}]) => parcels.parcelJson({
  'pickup': {
    'text': 'البيت • شارع تجريبي طويل 125، الدور السابع، شقة 42',
    'lat': 27.002,
    'lng': 31.002,
    'note': 'الجرس التاني على الشمال',
  },
  'dropoff': {
    'text': 'بيت خالتي • شارع المحطة القديمة، جنب المدرسة',
    'lat': 27.009,
    'lng': 31.009,
  },
  'recipient': {'name': 'منى عبد الرحمن السيد', 'phone': '+201000000999'},
  'description': 'كرتونة كتب ومذكرات الكلية',
  'size': 'MEDIUM',
  'deliveryFeePiasters': 123456,
  'returnFeePiasters': 123456,
  ...change,
});

Future<void> _parcelHome(WidgetTester t, _Wrap wrap) async {
  final api = await parcels.signedIn(
    (r) async => parcels.json([
      _parcel({'stage': 'PICKED_UP', 'riderName': 'محمود علي عبد الرحمن'}),
      _parcel({
        'id': 'cparcel000000000000002',
        'stage': 'DELIVERED',
        'handoverCode': null,
        'canCancel': false,
      }),
    ]),
  );
  addTearDown(api.close);
  await t.pumpWidget(
    wrap(
      ParcelHomeScreen(
        api: api,
        availability: parcels.availability,
        addAddress: (_) async => null,
      ),
    ),
  );
  await t.pumpAndSettle();
}

/// The send form at [step] (0 where, 1 what, 2 review), filled as a person would fill it.
_Scene _parcelSend(int step) => (t, wrap) async {
  final api = await parcels.signedIn((r) async {
    if (r.url.path.endsWith('customer/addresses')) {
      return parcels.json({
        'items': [
          parcels.address('home', 'البيت'),
          parcels.address('work', 'الشغل'),
        ],
      });
    }
    return parcels.json({
      'id': 'cquote00000000000000001',
      'expiresAt': '2026-12-10T10:05:00.000Z',
      'regionId': 'region1',
      'vehicleType': 'CAR',
      'size': 'LARGE',
      'currency': 'EGP',
      'deliveryFeePiasters': 123456,
      'returnFeePiasters': 123456,
      'routeMeters': 2400,
      'routeSeconds': 400,
      'paymentMethod': 'CASH_ON_DELIVERY',
    });
  });
  addTearDown(api.close);
  await t.pumpWidget(
    wrap(
      SendParcelScreen(
        api: api,
        availability: parcels.availability,
        addAddress: (_) async => null,
      ),
    ),
  );
  await t.pumpAndSettle();
  if (step == 0) return;
  // Filled through the state: the sheets and the keyboard are covered by parcel_test.dart.
  final state = t.state(find.byType(SendParcelScreen)) as dynamic;
  state.to = (state.places as List<CustomerAddress>).last;
  (state.name as TextEditingController).text = 'منى عبد الرحمن السيد';
  (state.phone as TextEditingController).text = '01000000999';
  state.next();
  await t.pumpAndSettle();
  if (step == 1) return;
  (state.what as TextEditingController).text = 'كرتونة كتب ومذكرات الكلية';
  state.declared = true;
  state.next();
  await t.pumpAndSettle();
};

_Scene _parcelDetail(Json change) => (t, wrap) async {
  final api = await parcels.signedIn(
    (r) async => parcels.json(_parcel(change)),
  );
  addTearDown(api.close);
  await t.pumpWidget(
    wrap(ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001')),
  );
  await t.pumpAndSettle();
};

/// The report sheet of a delivered parcel, opened from its page.
Future<void> _parcelClaim(WidgetTester t, _Wrap wrap) async {
  await _parcelDetail({
    'stage': 'DELIVERED',
    'handoverCode': null,
    'feeCollected': true,
    'claimUntil': '2026-12-13T11:05:00.000Z',
    'canCancel': false,
  })(t, wrap);
  await t.scrollUntilVisible(
    find.text(tr('الطرد وصل بايظ أو ناقص؟')),
    200,
    scrollable: find.byType(Scrollable).first,
  );
  await t.pumpAndSettle();
  await t.tap(find.text(tr('الطرد وصل بايظ أو ناقص؟')));
  await t.pumpAndSettle();
}

Future<void> _parcelEmpty(WidgetTester t, _Wrap wrap) async {
  final api = await parcels.signedIn((r) async => parcels.json([]));
  addTearDown(api.close);
  await t.pumpWidget(
    wrap(
      ParcelHomeScreen(
        api: api,
        availability: parcels.availability,
        addAddress: (_) async => null,
      ),
    ),
  );
  await t.pumpAndSettle();
}

Future<void> _parcelRules(WidgetTester t, _Wrap wrap) async {
  await t.pumpWidget(
    wrap(Scaffold(body: ParcelRules(policy: parcels.availability.policy!))),
  );
  await t.pumpAndSettle();
}

_Scene _tracking(Json change, {bool map = false, bool photo = false}) =>
    (t, wrap) async {
      final face = File('test/fixtures/rider-face.jpg').readAsBytesSync();
      final api = await parcels.signedIn((r) async {
        if (r.url.path.endsWith('rider-photo')) {
          return photo
              ? http.Response.bytes(
                  face,
                  200,
                  headers: {'content-type': 'image/jpeg'},
                )
              : http.Response('', 404);
        }
        return parcels.json(tracking.answer(change));
      });
      addTearDown(api.close);
      await t.pumpWidget(
        wrap(
          OrderTrackingScreen(
            api: api,
            orderId: 'order-1',
            clock: () => tracking.now,
            showMap: map,
          ),
        ),
      );
      await t.pump();
      await t.pump();
      await t.pump(const Duration(milliseconds: 300));
    };

Json _shop(String id, String name, {bool open = true}) => {
  'kind': 'BRANCH',
  'id': id,
  'label': 'فرع شارع المحطة القديمة',
  'vendorName': name,
  'open': open,
  'available': open,
  'shop': {
    'id': id,
    'regionId': 'r1',
    'label': 'فرع شارع المحطة القديمة',
    'vendor': {
      'name': name,
      'category': 'RESTAURANT',
      'cuisines': ['KOSHARY', 'PASTA', 'ORIENTAL'],
    },
    'rating': {'average': 4.7, 'count': 230},
    'openNow': open,
    'nextOpensAt': null,
  },
};

_Scene _favorites({bool products = false}) => (t, wrap) async {
  final api = await parcels.signedIn(
    (r) async => parcels.json({
      'items': [
        _shop('b1', 'كشري أبو علي'),
        _shop('b2', 'مخبز وحلواني الأمانة الكبير', open: false),
        favorites.product('p1', {
          'name': 'عيش بلدي بالردة طازة من الفرن كل ساعة',
          'pricePiasters': 2469135,
        }),
        {'kind': 'PRODUCT', 'id': 'p2', 'available': false},
      ],
    }),
  );
  addTearDown(api.close);
  await t.pumpWidget(wrap(FavoritesScreen(api: api)));
  await t.pumpAndSettle();
  if (!products) return;
  await t.tap(find.text(tr('منتجات {n}', {'n': 2})));
  await t.pumpAndSettle();
};

Future<void> _reorder(WidgetTester t, _Wrap wrap) async {
  final api = await parcels.signedIn(
    (r) async => parcels.json(
      favorites.preview([
        favorites.line('a', {
          'name': 'بيتزا مارجريتا وسط',
          'currentUnitPricePiasters': 2469135,
          'reason': 'PRICE_CHANGED',
        }),
        favorites.line('b', {
          'name': 'بيبسي كانز',
          'orderable': false,
          'reason': 'OUT_OF_STOCK',
          'addableQty': 0,
        }),
        favorites.line('c', {'name': 'عيش بلدي', 'addableQty': 2}),
      ]),
    ),
  );
  addTearDown(api.close);
  await t.pumpWidget(wrap(ReorderScreen(api: api, orderId: 'order-1')));
  await t.pumpAndSettle();
}

_Scene _delivery(String role, int version) => (t, wrap) async {
  final api = await delivery.client(role, (r) {
    if (r.url.path.endsWith('delivery-capabilities')) {
      return delivery.reply(delivery.caps(role));
    }
    return delivery.reply(
      r.url.path.endsWith('completion')
          ? delivery.completion(version, role)
          : delivery.statements(version, role),
    );
  });
  await t.pumpWidget(wrap(DeliveryScreen(api: api, orderId: delivery.order)));
  await t.pumpAndSettle();
};

Future<void> _history(WidgetTester t, _Wrap wrap) async {
  final api = await delivery.client('RIDER', (r) {
    if (r.url.path.endsWith('delivery-capabilities')) {
      return delivery.reply(delivery.caps('RIDER'));
    }
    return delivery.reply(delivery.targets(20, next: 'order-19'));
  });
  await t.pumpWidget(wrap(RiderDeliveryHistoryScreen(api: api)));
  await t.pumpAndSettle();
}

final _scenes = <String, _Scene>{
  'parcel-home': _parcelHome,
  'parcel-send-where': _parcelSend(0),
  'parcel-send-what': _parcelSend(1),
  'parcel-send-review': _parcelSend(2),
  'parcel-detail': _parcelDetail({
    'stage': 'RIDER_ASSIGNED',
    'riderName': 'محمود علي عبد الرحمن',
    'chatAvailable': true,
  }),
  'parcel-detail-returning': _parcelDetail({
    'stage': 'RETURNING',
    'riderName': 'محمود علي عبد الرحمن',
    'returnReason': 'المستلم مش بيرد على التليفون',
    'pickedUpAt': '2026-12-10T10:30:00.000Z',
    'codeLocked': true,
    'canCancel': false,
  }),
  'parcel-detail-delivered': _parcelDetail({
    'stage': 'DELIVERED',
    'handoverCode': null,
    'feeCollected': true,
    'pickedUpAt': '2026-12-10T10:30:00.000Z',
    'deliveredAt': '2026-12-10T11:05:00.000Z',
    'claimUntil': '2026-12-13T11:05:00.000Z',
    'canCancel': false,
  }),
  'parcel-claim': _parcelClaim,
  'parcel-home-empty': _parcelEmpty,
  'parcel-rules': _parcelRules,
  'tracking': _tracking({}, photo: true),
  'tracking-map': _tracking({}, map: true),
  'tracking-stale': _tracking({
    'state': 'LOCATION_STALE',
    'rider': null,
    'eta': null,
    'etaState': 'UNKNOWN',
  }),
  'tracking-waiting': _tracking({
    'state': 'WAITING_FOR_RIDER',
    'rider': null,
    'pickups': <Object>[],
    'stopsBeforeYou': null,
  }),
  'favorites-shops': _favorites(),
  'favorites-products': _favorites(products: true),
  'reorder': _reorder,
  'delivery-customer': _delivery('CUSTOMER', 1),
  'delivery-rider': _delivery('RIDER', 0),
  'delivery-history': _history,
};

Future<void> _close(WidgetTester t) async {
  await t.pumpWidget(const SizedBox());
  // Lets the polling timers of the closed screens run out.
  await t.pump(const Duration(minutes: 2));
}

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  for (final MapEntry(key: name, value: scene) in _scenes.entries) {
    for (final language in AppLanguage.values) {
      final id = 'v5-$name-${language.name}';
      testWidgets('$id: direction, layout, targets and contrast', (t) async {
        await loadRealFonts(t);
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(1170, 2532);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        appLanguage.value = language;
        await scene(t, (home) => tourApp(home, language: language));
        await checkScreen(t, id);
        await _close(t);
        handle.dispose();
      });
    }

    testWidgets('v5-$name: nothing overflows at twice the text size', (
      t,
    ) async {
      // Tall, so the whole screen is laid out, and as narrow as a small phone.
      t.view.physicalSize = const Size(360, 5000);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      for (final language in AppLanguage.values) {
        appLanguage.value = language;
        await scene(t, (home) => tourApp(home, language: language, scale: 2));
        expect(t.takeException(), isNull, reason: '$name ${language.name}');
        await _close(t);
      }
    });
  }
}
