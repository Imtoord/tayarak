// Screen tour for the shared screens (V4 phase 8): each in Arabic and English, checked for direction, layout,
// tap targets and text contrast; pictures with --dart-define=CAPTURE_DIR=<folder> (docs/UI_SCREEN_INVENTORY.md).
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/referral_screen.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/rider_performance_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart';

import 'returns_test.dart' show page, row;
import 'rider_performance_test.dart' show figures;
import 'tour.dart';
import 'tracking_test.dart' as tracking;

const _shop = 'مخبز وحلواني الأمانة الكبير';
const _branch = 'فرع شارع المحطة القديمة';
const _product = 'عيش بلدي بالردة طازة من الفرن كل ساعة';

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Json _vendorOrder(String status) => {
  'id': 'v1',
  'status': status,
  'version': 3,
  'itemTotalPiasters': 2469135,
  'branch': {
    'label': _branch,
    'addressText': 'شارع تجريبي طويل 125، جنب المدرسة',
    'vendor': {'name': _shop},
  },
  'items': [
    {
      'id': 'i1',
      'productNameSnapshot': _product,
      'qty': 2,
      'removedQty': 0,
      'unitPricePiasters': 1234567,
    },
  ],
};

/// One synthetic server for every screen in the tour; long names and large amounts on purpose.
Future<http.Response> _answer(http.Request request) async {
  final path = request.url.path;
  if (path.endsWith('customer/favorites')) {
    return _json({
      'items': [
        {
          'kind': 'PRODUCT',
          'id': 'p1',
          'name': _product,
          'pricePiasters': 1234567,
          'vendorName': _shop,
          'available': true,
        },
        {
          'kind': 'BRANCH',
          'id': 'b1',
          'label': _branch,
          'vendorName': _shop,
          'open': false,
          'available': false,
        },
      ],
    });
  }
  if (path.endsWith('customer/referral')) {
    return _json({
      'code': 'ABCD2345XY',
      'referredCount': 2,
      'rewardedCount': 1,
      'hasReferrer': false,
      'canAttach': true,
      'rewardsEnabled': true,
      'realOrdersEnabled': false,
      'credits': [
        {
          'id': 'r1',
          'code': 'RF-ABCDEFGHJKMN',
          'amountPiasters': 1500,
          'minGoodsPiasters': 5000,
          'expiresAt': '2027-01-05T10:00:00.000Z',
          'reason': 'YOU_JOINED',
          'state': 'AVAILABLE',
        },
      ],
      'currency': 'EGP',
    });
  }
  if (path.endsWith('live/customer/orders')) {
    return _json([
      {
        'id': 'o1',
        'status': 'CONFIRMED',
        'createdAt': '2026-12-06T10:00:00.000Z',
        'destinationText': 'شارع تجريبي طويل 125، الدور السابع، شقة 42',
        'deliveryFeePiasters': 2000,
        'toPayPiasters': 2471135,
        'substitutionPreference': 'CONTACT_ME',
        'vendorOrders': [_vendorOrder('PREPARING')],
        'substitutions': [],
      },
    ]);
  }
  if (path.endsWith('live/rider/orders')) {
    return _json([
      {
        'id': 'o1',
        'status': 'CONFIRMED',
        'destinationText': 'شارع تجريبي طويل 125، الدور السابع، شقة 42',
        'deliveryFeePiasters': 2000,
        'toCollectPiasters': 2471135,
        'vendorOrders': [_vendorOrder('READY')],
        'cashLedgerEntries': [],
      },
    ]);
  }
  if (path.endsWith('/tracking')) return _json(tracking.answer());
  if (path.endsWith('rider/performance')) return _json(figures());
  if (path.endsWith('return-cases')) return _json(page([row()]));
  return _json({'message': 'off'}, 503);
}

Future<TayarakApi> _signedIn(String role) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      final path = request.url.path;
      if (path.endsWith('login')) {
        return _json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('/me')) {
        return _json({'id': 'me', 'displayName': 'تجريبي', 'role': role});
      }
      return _answer(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: role);
  return api;
}

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);
  final screens = <String, (String, Widget Function(TayarakApi))>{
    'favorites': ('CUSTOMER', (api) => FavoritesScreen(api: api)),
    'referral': ('CUSTOMER', (api) => ReferralScreen(api: api)),
    'credits': ('CUSTOMER', (api) => CreditsScreen(api: api)),
    'live-orders': ('CUSTOMER', (api) => CustomerLiveOrdersScreen(api: api)),
    'tracking': (
      'CUSTOMER',
      (api) => OrderTrackingScreen(
        api: api,
        orderId: 'order-1',
        clock: () => tracking.now,
        showMap: false,
      ),
    ),
    'rider-live': ('RIDER', (api) => RiderLiveScreen(api: api)),
    'rider-performance': ('RIDER', (api) => RiderPerformanceScreen(api: api)),
    'rider-returns': ('RIDER', (api) => ReturnsScreen(api: api)),
  };
  for (final MapEntry(key: name, value: (role, build)) in screens.entries) {
    for (final language in AppLanguage.values) {
      final id = 'shared-$name-${language.name}';
      testWidgets('$id: direction, layout, targets and contrast', (t) async {
        await loadRealFonts(t);
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(1170, 2532);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        final api = await _signedIn(role);
        await t.pumpWidget(tourApp(build(api), language: language));
        await t.pumpAndSettle();
        await checkScreen(t, id);
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }
  }
}
