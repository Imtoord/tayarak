// Screen tour for the shared screens (V4 phase 8): each in Arabic and English, checked for direction, layout,
// tap targets and text contrast; pictures with --dart-define=CAPTURE_DIR=<folder> (docs/UI_SCREEN_INVENTORY.md).
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_return_screen.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:tayarak_api/referral_screen.dart';
import 'package:tayarak_api/rider_parcel_screen.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/rider_performance_screen.dart';
import 'package:tayarak_api/settlements_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart';

import 'order_page.dart';
import 'returns_test.dart' show page, row;
import 'rider_performance_test.dart' show figures;
import 'settlements_test.dart' as settlements;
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

Json _parcel() => {
  'id': 'cparcel000000000000001',
  'stage': 'RIDER_ASSIGNED',
  'status': 'CONFIRMED',
  'version': 2,
  'createdAt': '2026-12-10T10:00:00.000Z',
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
  'vehicleType': 'MOTORCYCLE',
  'routeMeters': 2400,
  'deliveryFeePiasters': 123456,
  'feePayer': 'RECIPIENT',
  'feeCollected': false,
  'handoverCode': '0427',
  'codeLocked': false,
  'riderName': 'سامي',
  'canCancel': true,
  'chatAvailable': true,
};

final _parcelArea = ParcelAvailability.fromJson({
  'regionId': 'r1',
  'available': true,
  'paused': false,
  'vehicles': [
    {
      'vehicleType': 'MOTORCYCLE',
      'sizes': ['SMALL', 'MEDIUM'],
    },
    {
      'vehicleType': 'CAR',
      'sizes': ['SMALL', 'MEDIUM', 'LARGE'],
    },
  ],
});

/// One synthetic server for every screen in the tour; long names and large amounts on purpose.
Future<http.Response> _answer(http.Request request) async {
  final path = request.url.path;
  if (path.endsWith('parcels/rider')) {
    return _json([
      {
        ..._parcel(),
        'stage': 'PICKED_UP',
        'sender': {'name': 'أحمد محمود عبد العزيز', 'phone': '+201000000111'},
        'collectAtPickupPiasters': 0,
        'collectAtDropoffPiasters': 123456,
        'earningsPiasters': 98765,
        'returnReason': null,
        'chatAvailable': true,
      },
    ]);
  }
  if (path.endsWith('/parcels')) return _json([_parcel()]);
  if (path.contains('/parcels/')) return _json(_parcel());
  if (path.endsWith('customer/addresses')) {
    return _json({
      'items': [
        {
          'id': 'home',
          'label': 'البيت',
          'details': 'شارع تجريبي طويل 125، الدور السابع، شقة 42',
          'version': 1,
          'latitude': 27.002,
          'longitude': 31.002,
        },
      ],
    });
  }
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
  if (path.endsWith('rider/settlements/current')) {
    return _json(settlements.accrual());
  }
  if (path.contains('rider/settlements')) {
    return _json({
      ...settlements.markers,
      'items': [settlements.statement()],
      'nextBefore': null,
    });
  }
  if (path.endsWith('/reviews')) {
    return _json({
      'average': 4.5,
      'count': 12,
      'recent': [
        {
          'rating': 5,
          'comment': 'العيش كان سخن ووصل بسرعة، والمندوب كان محترم جدًا',
          'month': '2026-11',
        },
        {'rating': 3, 'comment': 'كويس', 'month': '2026-10'},
      ],
    });
  }
  if (path.endsWith('orders/order-1/chat/rs-shop-1') &&
      request.method == 'GET') {
    Map<String, Object?> line(
      int n,
      String body, {
      bool mine = false,
      bool staff = false,
    }) => {
      'id': 's$n',
      'sequence': n,
      'body': body,
      'kind': 'TEXT',
      'mine': mine,
      'fromStaff': staff,
      'senderRole': staff
          ? 'SUPPORT'
          : mine
          ? 'RIDER'
          : 'MERCHANT',
      'createdAt': '2026-12-10T10:0$n:00.000Z',
      'createdAtCairo': '10/12/2026، 12:0$n م',
    };
    return _json({
      'items': [
        line(1, 'أنا وصلت الفرع', mine: true),
        line(2, 'الطلب جاهز، اتفضل من الباب الجانبي'),
        line(3, 'تمام، خمس دقايق', mine: true),
        line(
          4,
          'معاكم دعم طيارك: العميل طلب يضيف عيش، المحل هيأكد',
          staff: true,
        ),
      ],
      'kind': 'RIDER_SHOP',
      'isSandbox': false,
      'closed': false,
      'held': false,
      'staffCanRead': true,
      'unreadCount': 0,
      'peerReadSequence': 1,
      'nextBefore': null,
    });
  }
  if (path.endsWith('/chats') && request.method == 'GET') {
    return _json({
      'items': [
        {
          'orderId': 'order-1',
          'channel': 'rider',
          'kind': 'CUSTOMER_RIDER',
          'shopName': null,
          'closed': false,
          'isSandbox': false,
          'unread': 2,
          'last': {
            'id': 'm1',
            'sequence': 1,
            'body': 'أنا عند البوابة الرئيسية، العمارة اللي جنب الصيدلية',
            'mine': false,
            'fromStaff': false,
            'senderRole': 'RIDER',
            'createdAt': '2026-12-10T10:00:00.000Z',
            'createdAtCairo': '10/12/2026، 12:00 م',
          },
        },
        {
          'orderId': 'order-1',
          'channel': 'shop-1',
          'kind': 'CUSTOMER_SHOP',
          'shopName': 'مخبز الأمل',
          'closed': true,
          'isSandbox': false,
          'unread': 0,
          'last': null,
        },
      ],
      'unreadTotal': 2,
    });
  }
  if (path.endsWith('orders/order-1/chat/rider') && request.method == 'GET') {
    return _json({
      'items': [
        {
          'id': 'm1',
          'sequence': 1,
          'body': 'أنا عند البوابة الرئيسية، العمارة اللي جنب الصيدلية. لو مش لاقيني رن على 010 1234 5678',
          'mine': false,
          'senderRole': 'RIDER',
          'createdAt': '2026-12-08T10:00:00.000Z',
          'createdAtCairo': '12:00',
          'replyTo': null,
          'reactions': [
            {'emoji': '👍', 'count': 1, 'mine': true},
            {'emoji': '❤️', 'count': 2, 'mine': false},
          ],
        },
        {
          'id': 'm2',
          'sequence': 2,
          'body': 'نازل حالًا، دقيقتين',
          'mine': true,
          'senderRole': 'CUSTOMER',
          'createdAt': '2026-12-08T10:01:00.000Z',
          'createdAtCairo': '12:01',
          'replyTo': {
            'id': 'm1',
            'senderRole': 'RIDER',
            'body': 'لو مش لاقيني رن على 010 1234 5678',
            'kind': 'TEXT',
            'mine': false,
            'fromStaff': false,
          },
          'reactions': <Object>[],
        },
      ],
      'isSandbox': false,
      'closed': false,
      'unreadCount': 0,
      'nextBefore': null,
      'retentionHours': null,
    });
  }
  if (path.endsWith('live/orders/order-1/returns')) {
    return _json({
      'orderId': 'order-1',
      'windowHours': 48,
      'shops': [
        {
          'vendorOrderId': 'v1',
          'shop': '$_shop • $_branch',
          'hold': null,
          'items': [
            {
              'orderItemId': 'i1',
              'name': _product,
              'unitPricePiasters': 1234567,
              'returnableQty': 2,
            },
          ],
        },
        {
          'vendorOrderId': 'v2',
          'shop': 'صيدلية',
          'hold': 'NOT_RETURNABLE',
          'items': [],
        },
      ],
      'cases': [
        {
          'id': 'c1',
          'shop': '$_shop • $_branch',
          'state': 'APPROVED',
          'goodsPiasters': 1234567,
        },
      ],
    });
  }
  if (path.endsWith('notifications')) {
    return _json({
      'items': [
        {
          'id': 'n1',
          'kind': 'CHAT_MESSAGE',
          'title': 'رسالة جديدة من $_shop عن طلبك',
          'orderId': 'order-1',
          'channel': 'shop',
          'read': false,
        },
        {
          'id': 'n2',
          'kind': 'ORDER_STATUS',
          'title': 'طلبك اتسلّم للمندوب',
          'orderId': 'order-1',
          'read': true,
        },
      ],
      'nextBefore': null,
      'unreadOnPage': 1,
    });
  }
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
    'live-orders': ('CUSTOMER', (api) => OrderPage(api: api)),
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
    'shop-reviews': (
      'CUSTOMER',
      (api) => ShopReviewsScreen(api: api, branchId: 'b1', title: _shop),
    ),
    'notifications': ('CUSTOMER', (api) => NotificationsScreen(api: api)),
    'rider-settlements': ('RIDER', (api) => SettlementsScreen(api: api)),
    'parcel-home': (
      'CUSTOMER',
      (api) => ParcelHomeScreen(
        api: api,
        availability: _parcelArea,
        addAddress: (_) async => null,
      ),
    ),
    'parcel-send': (
      'CUSTOMER',
      (api) => SendParcelScreen(
        api: api,
        availability: _parcelArea,
        addAddress: (_) async => null,
      ),
    ),
    'rider-parcels': (
      'RIDER',
      (api) => RiderParcelsScreen(api: api, call: (_) async {}),
    ),
    'parcel-detail': (
      'CUSTOMER',
      (api) => ParcelDetailScreen(api: api, parcelId: 'cparcel000000000000001'),
    ),
    'live-chat': (
      'CUSTOMER',
      (api) => ChatScreen(
        api: api,
        orderId: 'order-1',
        channel: 'rider',
        title: tr('كلّم المندوب'),
      ),
    ),
    'rider-shop-chat': (
      'RIDER',
      (api) => ChatScreen(
        api: api,
        orderId: 'order-1',
        channel: 'rs-shop-1',
        title: tr('كلّم المحل'),
      ),
    ),
    'chat-inbox': ('CUSTOMER', (api) => ChatInboxScreen(api: api)),
    'live-return': (
      'CUSTOMER',
      (api) => LiveReturnScreen(api: api, orderId: 'order-1'),
    ),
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
        // Texts a screen is given (a title) are written in the language of the run, as the app does.
        appLanguage.value = language;
        await t.pumpWidget(tourApp(build(api), language: language));
        await t.pumpAndSettle();
        await checkScreen(t, id);
        if (name == 'live-chat') {
          // The menu of one message, then the message box while it answers it.
          await t.longPress(find.byKey(const ValueKey('message-m1')));
          await t.pumpAndSettle();
          await checkScreen(t, '$id-menu');
          await t.tap(find.text(tr('رد على الرسالة')));
          await t.pumpAndSettle();
          await checkScreen(t, '$id-reply');
        }
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }
  }
}
