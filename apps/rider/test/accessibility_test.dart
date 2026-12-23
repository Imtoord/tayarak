import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/connected_rider.dart';

import 'connected_test.dart' show response;

const _shop = 'مخبز وحلواني الأمانة الكبير • فرع شارع المحطة القديمة';
Json _stop(String id, String kind) => {
  'key': id,
  'kind': kind,
  'orderId': 'order-abc123',
  'lat': 27.0,
  'lng': 31.0,
  'title': kind == 'PICKUP' ? _shop : 'العميل',
  'address': 'شارع تجريبي طويل 125، الدور السابع، شقة 42، جنب المدرسة',
};
Future<http.Response> answer(http.Request request) async {
  final path = request.url.path;
  if (path.endsWith('login')) {
    return response({
      'accessToken': 'A' * 43,
      'expiresAt': DateTime.now()
          .add(const Duration(hours: 1))
          .toIso8601String(),
    });
  }
  if (path.endsWith('auth/me')) {
    return response({
      'id': 'rider',
      'displayName': 'كريم عبد الرحمن عبد الله محمد',
      'role': 'RIDER',
    });
  }
  if (path.endsWith('rider/self')) {
    return response({
      'activeMasterOrderCount': 2,
      'rider': {'status': 'ACTIVE', 'online': true},
      'offers': [
        {
          'id': 'offer',
          'job': {'orderId': 'order-2'},
          'expiresAt': DateTime.now()
              .add(const Duration(minutes: 4))
              .toIso8601String(),
          'shops': [_shop, _shop, _shop],
          'shopCount': 3,
          'routeMeters': 12450,
          'earningsPiasters': 12400,
          'cashNeededPiasters': 12345675,
        },
      ],
    });
  }
  if (path.endsWith('auth/account')) {
    return response({
      'phone': '+201001234567',
      'displayName': 'كريم عبد الرحمن عبد الله محمد',
      'role': 'RIDER',
      'sessions': [],
    });
  }
  if (path.endsWith('rider/photo/status')) {
    return response({'inUse': false, 'refusedBecause': 'الوش مش واضح'});
  }
  if (path.endsWith('live/rider/statement')) {
    final now = DateTime.now().toUtc();
    Map<String, Object?> fee(String id, int amount, int minutes) => {
      'id': 'fee-$id',
      'kind': 'CUSTOMER_FEE_COLLECTION',
      'orderId': 'order-$id',
      'amountPiasters': amount,
      'recordedAt': now.subtract(Duration(minutes: minutes)).toIso8601String(),
    };
    return response({
      'period': request.url.queryParameters.containsKey('monthOf')
          ? 'MONTH'
          : 'WEEK',
      'periodStart': now.subtract(const Duration(days: 3)).toIso8601String(),
      'periodEnd': now.add(const Duration(days: 4)).toIso8601String(),
      'position': <String, Object?>{},
      'rows': [
        fee('45821', 3800, 5),
        fee('45807', 3200, 40),
        fee('45790', 4400, 90),
      ],
    });
  }
  if (path.endsWith('rider/route')) {
    return response({
      'geometryState': 'DISABLED',
      'route': {
        'id': 'route',
        'version': 1,
        'mode': 'SANDBOX',
        'activeMasterOrderCount': 2,
        'maxOrders': 3,
        'isFrozen': false,
        'geometry': null,
        'riderLocation': null,
        'stops': [_stop('a', 'PICKUP'), _stop('order-abc123', 'DROPOFF')],
      },
    });
  }
  return http.Response('{}', 503);
}

void main() {
  for (final scale in [2.0, 1.0]) {
    // Design v5: three tabs, and the trip's full-screen map opened from «الطلبات».
    for (final tab in ['الطلبات', 'الخريطة', 'فلوسي', 'حسابي']) {
      testWidgets('$tab at text size $scale fits and can be used', (t) async {
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(360, 780);
        t.view.devicePixelRatio = 1;
        addTearDown(t.view.reset);
        final api = TayarakApi(
          base: Uri.parse('https://synthetic.example/api/'),
          transport: MockClient(answer),
        );
        await api.login(
          '+10000000000',
          'synthetic password',
          requiredRole: 'RIDER',
        );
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
            home: ConnectedRider(client: api),
          ),
        );
        await t.pumpAndSettle();
        final refresh = find.byTooltip('تحديث الرحلة والعروض');
        if (refresh.evaluate().isNotEmpty) {
          await t.ensureVisible(refresh);
          await t.tap(refresh);
          await t.pumpAndSettle();
        }
        if (tab == 'الخريطة') {
          final map = find.text('افتح الخريطة');
          await t.scrollUntilVisible(
            map,
            300,
            scrollable: find.byType(Scrollable).first,
          );
          await t.ensureVisible(map);
          await t.pumpAndSettle();
          await t.tap(map);
          await t.pumpAndSettle();
          expect(find.byType(FlutterMap), findsOneWidget);
        } else {
          await t.tap(find.text(tab).last);
        }
        await t.pumpAndSettle();
        final page = find.byType(Scrollable).first;
        var offerSeen = false;
        for (var i = 0; i < 14; i++) {
          await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
          await expectLater(t, meetsGuideline(androidTapTargetGuideline));
          offerSeen |= find.textContaining('123,456.75').evaluate().isNotEmpty;
          // 460, not 500: the shared list rows are shorter since design v5, and a 500 step stopped with a row cut
          // inside a group card, where the framework keeps the row's old bounds while the card's visible size
          // stays the same.
          await t.drag(page, const Offset(0, -460), warnIfMissed: false);
          await t.pumpAndSettle();
        }
        expect(t.takeException(), isNull);
        expect(offerSeen, tab == 'الطلبات');
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }
  }
}
