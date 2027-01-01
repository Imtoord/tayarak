import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_addresses.dart';
import 'package:tayarak_customer/customer_anything.dart';
import 'package:tayarak_customer/customer_quote_preview.dart';
import 'package:tayarak_customer/customer_ride.dart';
import 'package:tayarak_customer/ride_request.dart';
import 'package:tayarak_customer/customer_search.dart';
import 'package:tayarak_customer/customer_help.dart';
import 'package:tayarak_customer/customer_offers.dart';
import 'package:tayarak_customer/main.dart';
import 'package:tayarak_customer/order_tracking.dart';

import 'anything_test.dart' show anythingJson;
import 'connected_test.dart' show logged, response;

const _at = '2026-12-03T13:05:00.000Z';
const _long = 'مخبز وحلواني الأمانة الكبير • فرع شارع المحطة القديمة';
final _branch = {
  'id': 'b1',
  'regionId': 'r1',
  'label': _long,
  'vendor': {'id': 'v1', 'name': _long, 'category': 'BAKERY'},
};
final _ticket = {
  'id': 't1',
  'code': 'ABC123',
  'topic': 'ITEMS',
  'status': 'WAITING',
  'version': 1,
  'orderCode': 'XYZ789',
  'preview': 'المنتج وصل مكسور ومحتاج أعرف أعمل إيه علشان أرجعه',
  'lastMessageAt': _at,
  'unread': true,
};

/// A personal ride with a Rider on the way: long place names, a large fare, a start code.
Map<String, Object?> rideAnswer([Map<String, Object?> change = const {}]) => {
  'id': 'ride-1',
  'code': 'RD42XZ',
  'stage': 'ASSIGNED',
  'version': 3,
  'vehicleType': 'MOTORCYCLE',
  'currency': 'EGP',
  'farePiasters': 12345675,
  'paymentMethod': 'CASH',
  'pickup': {
    'text': 'قدام صيدلية الشفاء الكبيرة، شارع المحطة القديمة، جنب البوابة',
    'lat': 27.01,
    'lng': 31.01,
  },
  'destination': {
    'text': 'موقف الأتوبيس الجديد عند مدخل المدينة من ناحية الطريق الزراعي',
    'lat': 27.03,
    'lng': 31.03,
  },
  'routeMeters': 4200,
  'routeSeconds': 600,
  'createdAt': _at,
  'acceptedAt': _at,
  'arrivedAt': null,
  'startedAt': null,
  'completedAt': null,
  'cancelledAt': null,
  'cancelledBy': null,
  'startCode': '4821',
  'canCancel': true,
  'searchSlow': false,
  'rider': {'name': 'مندوب تجريبي باسم طويل شوية', 'vehicleType': 'MOTORCYCLE'},
  'riderPosition': null,
  'etaAt': '2026-12-03T13:15:00.000Z',
  'chatAvailable': true,
  'pollAfterSeconds': 5,
  ...change,
};

/// Long names and large numbers, because short samples hide layout problems.
Future<http.Response> answer(http.Request request) async {
  final path = request.url.path;
  if (path.endsWith('/live/rides/active')) return response({'ride': null});
  if (path.endsWith('live/customer/orders')) {
    return response([
      {
        'id': 'order-live-1',
        'status': 'OUT_FOR_DELIVERY',
        'createdAt': _at,
        'destinationText': 'بيت العيلة الكبير في البلد',
        'deliveryFeePiasters': 1500000,
        'toPayPiasters': 24691350,
        'riderAssigned': true,
        'chatAvailable': true,
        'vendorOrders': [
          {
            'id': 'vo1',
            'status': 'PICKED_UP',
            'version': 1,
            'itemTotalPiasters': 24691350,
            'branch': {
              'label': _long,
              'vendor': {'name': _long},
            },
          },
        ],
      },
    ]);
  }
  if (path.endsWith('/live/rides/ride-1')) return response(rideAnswer());
  if (path.endsWith('/live/rides')) {
    return response({
      'items': [
        rideAnswer(),
        rideAnswer({'id': 'ride-0', 'stage': 'COMPLETED', 'completedAt': _at}),
      ],
    });
  }
  if (path.endsWith('/cart')) {
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 3,
      'productsTotalPiasters': 24691350,
      'items': [
        {
          'productId': 'p1',
          'branchId': 'b1',
          'branchLabel': _long,
          'name': 'عيش بلدي بالردة طازة من الفرن كل ساعة',
          'qty': 2,
          'observedUnitPricePiasters': 12345675,
          'currentUnitPricePiasters': 12345675,
          'available': true,
          'priceChanged': false,
        },
      ],
    });
  }
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'مدينة تجريبية طويلة الاسم جدًا'},
    ]);
  }
  if (path.endsWith('/catalog/branches')) return response([_branch]);
  if (path.endsWith('/products')) {
    return response([
      for (var i = 0; i < 3; i++)
        {
          'id': 'p$i',
          'name': 'عيش بلدي بالردة طازة من الفرن رقم $i',
          'pricePiasters': 12345675,
          'imageId': null,
        },
    ]);
  }
  if (path.endsWith('/catalog/search')) {
    return response({
      'shops': [_branch],
      'products': [
        {
          'id': 'p1',
          'name': 'عيش بلدي بالردة طازة من الفرن',
          'pricePiasters': 12345675,
          'imageId': null,
          'branch': _branch,
        },
      ],
    });
  }
  if (path.endsWith('/customer/addresses')) {
    return response({
      'items': [
        {
          'id': 'a1',
          'label': 'بيت العيلة الكبير في البلد',
          'details': 'شارع تجريبي طويل 125، الدور السابع، شقة 42، جنب المدرسة',
          'latitude': 27.01,
          'longitude': 31.01,
          'version': 0,
        },
      ],
    });
  }
  if (path.endsWith('capabilities')) {
    return response({
      'isSandbox': true,
      'checkoutEnabled': false,
      'quoteEnabled': true,
      'sandboxCheckoutEnabled': true,
      'providerMode': 'SYNTHETIC_ONLY',
      'cartVersion': 3,
      'configuredVehicles': ['BICYCLE', 'MOTORCYCLE', 'TUKTUK', 'CAR'],
      'onlineVehicles': ['CAR'],
    });
  }
  if (path.endsWith('/support/tickets')) {
    return response({
      'items': [_ticket],
      'nextBefore': null,
    });
  }
  if (path.endsWith('/support/tickets/t1')) {
    return response({
      ..._ticket,
      'messages': [
        for (final staff in [false, true])
          {
            'id': '$staff',
            'body': 'كلام طويل شوية علشان نتأكد إنه بيلف على كذا سطر.',
            'fromStaff': staff,
            'mine': !staff,
            'createdAt': _at,
          },
      ],
    });
  }
  if (path.endsWith('/anything/regions/r1/status')) {
    return response({
      'available': true,
      'paused': false,
      'maxGoodsPiasters': 9999900,
      'pinRequired': false,
      'vehicles': [
        {'vehicleType': 'MOTORCYCLE', 'maxGoodsPiasters': 9999900},
        {'vehicleType': 'TUKTUK', 'maxGoodsPiasters': 9999900},
      ],
    });
  }
  if (path.endsWith('/anything/orders')) {
    return response([
      for (final status in ['ACCEPTED', 'DELIVERED'])
        anythingJson(status: status, extra: {'id': 'any-$status'}),
    ]);
  }
  if (path.endsWith('/anything/orders/any-1')) {
    return response(
      anythingJson(
        status: 'ACCEPTED',
        version: 2,
        extra: {
          'rider': {'name': 'محمد عبد الرحمن', 'vehicleType': 'MOTORCYCLE'},
          'requestedGoodsPiasters': 12345600,
          'requestedNote':
              'الأسعار زادت عن المكتوب، والمحل مفيهوش غير الحجم الكبير',
          'canAnswerBudget': true,
          'maxGoodsPiasters': 9999900,
        },
      ),
    );
  }
  return response({'items': [], 'nextBefore': null});
}

/// Every customer screen the checks cover; the screen tour (tour_test.dart) uses the same list.
final customerScreens = <String, Widget Function(TayarakApi)>{
  'home': (api) => CustomerHome(client: api),
  'account': (api) => Scaffold(body: CustomerAccount(api: api)),
  'shops': (api) => CustomerMarket(api: api),
  'products': (api) =>
      CustomerProducts(api: api, branch: Branch.fromJson(_branch)),
  'cart': (api) => CustomerCart(api: api),
  'search': (api) => CustomerSearch(api: api),
  'addresses': (api) => CustomerAddresses(api: api),
  'address form': (api) => AddressForm(api: api),
  'checkout': (api) => CustomerQuotePreview(api: api),
  'help list': (api) => SupportScreen(api: api),
  'ask for help': (api) => SupportRequestScreen(api: api, orderId: 'order-1'),
  'help thread': (api) => SupportThreadScreen(api: api, ticketId: 't1'),
  'order anything': (api) => AnythingRequestScreen(api: api),
  'order anything request': (api) => AnythingOrderScreen(api: api, id: 'any-1'),
  'order anything list': (api) => AnythingOrdersScreen(api: api),
  'ride request': (api) => CustomerRideRequest(
    api: api,
    regionId: 'r1',
    status: const RideRegionStatus(
      open: true,
      paused: false,
      vehicles: ['MOTORCYCLE', 'TUKTUK', 'CAR'],
    ),
    showMap: false,
  ),
  'ride point': (api) =>
      RidePointPicker(api: api, regionId: 'r1', isPickup: true, showMap: false),
  'ride': (api) =>
      CustomerRideScreen(api: api, rideId: 'ride-1', showMap: false),
  'orders tab': (api) => Scaffold(
    body: CustomerOrders(api: api, onSignIn: () {}),
  ),
  'offers tab': (api) => Scaffold(
    body: CustomerOffersPage(
      api: api,
      region: 'r1',
      onSignIn: () {},
      onBrowseShops: () {},
    ),
  ),
  'help': (api) => CustomerHelpScreen(api: api),
  'tracking': (api) =>
      CustomerOrderTracking(api: api, orderId: 'order-live-1', showMap: false),
};

void main() {
  final screens = customerScreens;
  for (final MapEntry(key: name, value: build) in screens.entries) {
    // A narrow phone with the largest common text size, then the normal size.
    for (final scale in [2.0, 1.0]) {
      testWidgets('$name at text size $scale fits and can be used', (t) async {
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(360, 780);
        t.view.devicePixelRatio = 1;
        addTearDown(t.view.reset);
        final api = await logged(answer);
        await t.pumpWidget(
          MaterialApp(
            theme: tayarakTheme(),
            locale: const Locale('ar'),
            supportedLocales: const [Locale('ar')],
            localizationsDelegates: GlobalMaterialLocalizations.delegates,
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context)
                  .copyWith(textScaler: TextScaler.linear(scale)),
              child: child!,
            ),
            home: build(api),
          ),
        );
        await t.pumpAndSettle();
        if (name == 'search') {
          await t.enterText(find.byType(TextField), 'عيش');
          await t.pump(const Duration(milliseconds: 400));
          await t.pumpAndSettle();
        }
        // Everything below the first screen is laid out too.
        final page = find.byType(Scrollable).first;
        for (var i = 0; i < 12; i++) {
          await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
          await expectLater(t, meetsGuideline(androidTapTargetGuideline));
          await t.drag(page, const Offset(0, -500), warnIfMissed: false);
          await t.pumpAndSettle();
        }
        expect(t.takeException(), isNull);
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }
  }
}
