// Screen tour for the customer's orders, the cart's confirmation, the cancel sheet and the goods-payment screen in
// the design-v5 look (docs/design/v5, screens 5, 8, 19 and 20): each in Arabic and English, checked for direction,
// layout, tap targets and text contrast, and once more at twice the text size for overflow. Synthetic data only.
// Pictures with --dart-define=CAPTURE_DIR=<folder>.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/customer_funding_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'tour.dart';

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Json _shop(
  String id,
  String status, {
  String name = 'كشري أبو علي',
  int goods = 17000,
  int discount = 0,
  bool removable = false,
}) => {
  'id': id,
  'status': status,
  'version': 2,
  'itemTotalPiasters': goods + discount,
  'shopDiscountPiasters': discount,
  'cashPiasters': goods,
  'canRemoveItems': removable,
  'branch': {
    'label': 'فرع شارع الجمهورية',
    'addressText': 'شارع الجمهورية، ديروط',
    'vendor': {'name': name},
  },
  'items': [
    {
      'id': '$id-1',
      'productNameSnapshot': 'كشري أبو علي الخاص',
      'optionsSnapshot': [
        {'name': 'كبير'},
        {'name': 'بصل زيادة'},
      ],
      'qty': 1,
      'removedQty': 0,
      'unitPricePiasters': 5000,
    },
    {
      'id': '$id-2',
      'productNameSnapshot': 'طاجن مكرونة باللحمة',
      'qty': 3,
      'removedQty': 1,
      'unitPricePiasters': 6000,
    },
  ],
};

Json _order(
  String id,
  String status,
  List<Json> shops, {
  bool chat = false,
  Json? pickup,
  String? confirmedAt,
  Json? scheduled,
  List<Json> substitutions = const [],
}) => {
  'id': id,
  'status': status,
  'version': 3,
  'createdAt': '2026-12-17T13:25:00.000Z',
  'destinationText': 'البيت • شارع الجمهورية، عمارة 12',
  'deliveryFeePiasters': 1500,
  'toPayPiasters': 18500,
  'canCancel': true,
  'chatAvailable': chat,
  'riderAssigned': false,
  'returnsOpen': status == 'DELIVERED',
  'receivedConfirmedAt': confirmedAt,
  'pickup': pickup,
  'scheduledLocal': scheduled,
  'dispatchAt': scheduled == null
      ? null
      : DateTime.now().toUtc().add(const Duration(days: 2)).toIso8601String(),
  'vendorOrders': shops,
  'substitutions': substitutions,
};

Json _swap(String id, {bool waiting = true}) => {
  'id': id,
  'orderId': 'o-swap',
  'vendorOrderId': 'v6',
  'orderItemId': 'v6-1',
  'kind': 'REPLACE',
  'status': waiting ? 'PENDING' : 'APPLIED',
  'version': 0,
  'preference': 'CONTACT_ME',
  'oldNameSnapshot': 'لبن كامل الدسم',
  'oldUnitPricePiasters': 1000,
  'oldQty': 2,
  'oldLineTotalPiasters': 2000,
  'keptQty': 1,
  'replacementProductId': 'p2',
  'newNameSnapshot': 'لبن خالي الدسم',
  'newUnitPricePiasters': 1250,
  'replacementQty': 1,
  'newLineTotalPiasters': 2250,
  'differencePiasters': 250,
  'expiresAt': '2026-12-18T10:00:00.000Z',
  'needsCustomer': waiting,
  'canReject': true,
};

final _orders = [
  _order(
    'o-swap',
    'CONFIRMED',
    [_shop('v6', 'PREPARING', name: 'سوبر ماركت النور')],
    substitutions: [_swap('s1'), _swap('s2', waiting: false)],
    scheduled: {'day': '2026-12-20', 'time': '10:00'},
  ),
  _order('o-run', 'CONFIRMED', [
    _shop('v1', 'PREPARING', discount: 3400, removable: true),
  ], chat: true),
  _order(
    'o-pick',
    'CONFIRMED',
    [_shop('v4', 'READY', name: 'مخبز وحلواني الأمانة الكبير')],
    pickup: {
      'shopName': 'مخبز وحلواني الأمانة الكبير',
      'branchLabel': 'فرع شارع المحطة القديمة',
      'addressText': 'شارع المحطة القديمة، جنب المدرسة',
      'latitude': 27.5,
      'longitude': 30.8,
      'status': 'READY',
    },
  ),
  _order('o-done', 'DELIVERED', [
    _shop('v2', 'DELIVERED', name: 'بيتزا روما'),
  ], confirmedAt: '2026-12-17T14:25:00.000Z'),
  _order('o-off', 'CANCELLED', [
    _shop('v3', 'CANCELLED', name: 'برجر ستيشن'),
    _shop('v5', 'CANCELLED', name: 'مشويات الحاتي'),
  ]),
];

Json _address(String id, String label) => {
  'id': id,
  'label': label,
  'details': 'شارع الجمهورية، عمارة 12، الدور التالت',
  'version': 0,
  'latitude': 27.18,
  'longitude': 31.18,
};

final _cart = Cart.fromJson({
  'id': 'c1',
  'regionId': 'r1',
  'version': 4,
  'productsTotalPiasters': 17000,
  'items': [
    {
      'productId': 'p1',
      'branchId': 'b1',
      'branchLabel': 'كشري أبو علي • فرع شارع الجمهورية',
      'name': 'كشري أبو علي الخاص',
      'qty': 1,
      'observedUnitPricePiasters': 5000,
      'available': true,
      'optionIds': ['s1', 'x1'],
      'options': [
        {
          'optionId': 's1',
          'group': 'الحجم',
          'name': 'كبير',
          'kind': 'SIZE',
          'pricePiasters': 0,
        },
        {
          'optionId': 'x1',
          'group': 'إضافات',
          'name': 'بصل زيادة',
          'kind': 'EXTRA',
          'pricePiasters': 0,
        },
      ],
    },
    {
      'productId': 'p2',
      'branchId': 'b1',
      'branchLabel': 'كشري أبو علي • فرع شارع الجمهورية',
      'name': 'طاجن مكرونة باللحمة',
      'qty': 2,
      'observedUnitPricePiasters': 6000,
      'available': true,
    },
  ],
});

Json _funding(bool consent) => {
  'isSandbox': true,
  'termsVersion': 'SANDBOX_GOODS_V1',
  'snapshot': {'goodsPiasters': 125050, 'orderVersion': 3, 'currency': 'EGP'},
  'merchant': {
    'id': 'branch-1',
    'label': 'فرع شارع الجمهورية',
    'vendorName': 'كشري أبو علي',
  },
  'options': [
    {
      'mode': 'CUSTOMER_DIRECT',
      'rail': 'SANDBOX_MANUAL',
      'customerGoodsPayee': 'MERCHANT',
      'merchantInitialPayer': 'CUSTOMER',
    },
  ],
  'intent': consent
      ? {
          'id': 'intent-1',
          'currency': 'EGP',
          'mode': 'CUSTOMER_DIRECT',
          'consent': {'rail': 'SANDBOX_MANUAL'},
        }
      : null,
};

Future<TayarakApi> _signedIn({bool consent = true}) async {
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
        return _json({'id': 'me', 'displayName': 'تجريبي', 'role': 'CUSTOMER'});
      }
      if (path.endsWith('live/customer/orders')) return _json(_orders);
      if (path.endsWith('customer/addresses')) {
        return _json({
          'items': [_address('a1', 'البيت'), _address('a2', 'الشغل')],
        });
      }
      if (path.endsWith('/quotes')) {
        return _json({
          'id': 'q1',
          'isMock': false,
          'currency': 'EGP',
          'productsTotalPiasters': 17000,
          'deliveryFeePiasters': 1500,
          'expiresAt': DateTime.now()
              .add(const Duration(minutes: 5))
              .toUtc()
              .toIso8601String(),
        }, 201);
      }
      if (path.endsWith('cart/slots')) {
        Json slot(String at, String day, String from, String to, bool free) => {
          'startsAt': at,
          'endsAt': at,
          'day': day,
          'from': from,
          'to': to,
          'available': free,
        };
        return _json({
          'enabled': true,
          'timeZone': 'Africa/Cairo',
          'slotMinutes': 60,
          'slots': [
            slot(
              '2026-12-20T08:00:00.000Z',
              '2026-12-20',
              '10:00',
              '11:00',
              true,
            ),
            slot(
              '2026-12-20T09:00:00.000Z',
              '2026-12-20',
              '11:00',
              '12:00',
              false,
            ),
            slot(
              '2026-12-21T08:00:00.000Z',
              '2026-12-21',
              '10:00',
              '11:00',
              true,
            ),
          ],
        });
      }
      if (path.endsWith('funding-arrangement')) return _json(_funding(consent));
      if (path.endsWith('/claims')) {
        return _json({
          'items': [
            {
              'id': 'claim-1',
              'flow': 'CUSTOMER_TO_MERCHANT',
              'amountPiasters': 125050,
              'state': 'SUBMITTED',
              'version': 1,
              'canWithdraw': true,
              'createdAt': '2026-12-17T13:25:00.000Z',
              'createdAtCairo': 'تجريبي',
            },
          ],
          'nextBefore': null,
          'isSandbox': true,
        });
      }
      return _json({'message': 'unexpected'}, 404);
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

Widget _checkout(TayarakApi api, {bool pickup = false}) => LiveCheckoutScreen(
  api: api,
  cart: _cart,
  pickupAvailable: pickup,
  promotionCodes: true,
  addAddress: (_) async => null,
  editAddress: (_, _) async => null,
);

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  /// Each screen, and what to tap (if anything) to reach the state the tour looks at.
  final screens =
      <
        String,
        (
          Widget Function(TayarakApi),
          Future<void> Function(WidgetTester)?,
          bool,
        )
      >{
        'v5-orders': ((api) => CustomerLiveOrdersScreen(api: api), null, true),
        'v5-order-alone': (
          (api) => CustomerLiveOrdersScreen(api: api, onlyOrderId: 'o-run'),
          null,
          true,
        ),
        'v5-order-substitution': (
          (api) => CustomerLiveOrdersScreen(api: api, onlyOrderId: 'o-swap'),
          null,
          true,
        ),
        'v5-order-delivered': (
          (api) => CustomerLiveOrdersScreen(api: api, onlyOrderId: 'o-done'),
          null,
          true,
        ),
        'v5-cancel-sheet': (
          (api) => CustomerLiveOrdersScreen(api: api, onlyOrderId: 'o-run'),
          (t) async {
            final cancel = find.text(tr('إلغاء الطلب'));
            await t.scrollUntilVisible(
              cancel,
              200,
              scrollable: find.byType(Scrollable).first,
            );
            await t.pumpAndSettle();
            await t.tap(cancel);
            await t.pumpAndSettle();
          },
          true,
        ),
        'v5-checkout': ((api) => _checkout(api), null, true),
        'v5-checkout-time': (
          (api) => _checkout(api),
          (t) async {
            final later = find.text(tr('حدد ميعاد'));
            await t.scrollUntilVisible(
              later,
              200,
              scrollable: find.byType(Scrollable).first,
            );
            await t.pumpAndSettle();
            await t.tap(later);
            await t.pumpAndSettle();
            await t.drag(
              find.byType(Scrollable).first,
              const Offset(0, -400),
              warnIfMissed: false,
            );
            await t.pumpAndSettle();
          },
          true,
        ),
        'v5-checkout-pickup': (
          (api) => _checkout(api, pickup: true),
          (t) async {
            final collect = find.text(tr('هستلم من المحل بنفسي'));
            await t.scrollUntilVisible(
              collect,
              200,
              scrollable: find.byType(Scrollable).first,
            );
            await t.pumpAndSettle();
            await t.tap(collect);
            await t.pumpAndSettle();
          },
          true,
        ),
        'v5-funding': (
          (api) => CustomerFundingScreen(api: api, vendorOrderId: 'vendor-1'),
          null,
          true,
        ),
        'v5-funding-choice': (
          (api) => CustomerFundingScreen(api: api, vendorOrderId: 'vendor-1'),
          null,
          false,
        ),
      };

  for (final MapEntry(key: name, value: (build, reach, consent))
      in screens.entries) {
    for (final language in AppLanguage.values) {
      final id = 'shared-$name-${language.name}';
      testWidgets('$id: direction, layout, targets and contrast', (t) async {
        await loadRealFonts(t);
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(1170, 2532);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        final api = await _signedIn(consent: consent);
        appLanguage.value = language;
        await t.pumpWidget(tourApp(build(api), language: language));
        await t.pumpAndSettle();
        if (reach != null) await reach(t);
        // The screen itself, not a refusal of the synthetic data.
        expect(find.byIcon(Icons.error_outline), findsNothing, reason: id);
        await checkScreen(t, id);
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }

    testWidgets('shared-$name: nothing overflows at twice the text size', (
      t,
    ) async {
      t.view.physicalSize = const Size(1170, 2532);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      final api = await _signedIn(consent: consent);
      await t.pumpWidget(
        tourApp(build(api), language: AppLanguage.ar, scale: 2),
      );
      await t.pumpAndSettle();
      if (reach != null) await reach(t);
      // Down the whole screen, so every part of it is laid out once.
      // The one in front: the screen's list, or the sheet's when a sheet is open.
      final list = find.byType(Scrollable).last;
      for (var i = 0; i < 12; i++) {
        await t.drag(list, const Offset(0, -500), warnIfMissed: false);
        await t.pump();
        expect(t.takeException(), isNull, reason: 'shared-$name after $i');
      }
      expect(t.takeException(), isNull, reason: 'shared-$name');
      await t.pumpWidget(const SizedBox());
      api.close();
    });
  }
}
