import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/customer_quote_preview.dart';

http.Response reply(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
Json quote() => {
  'id': 'quote-1',
  'isSandbox': true,
  'isMock': true,
  'checkoutEnabled': false,
  'finalCheckoutAvailable': false,
  'currency': 'EGP',
  'vehicleType': 'MOTORCYCLE',
  'vendorCount': 1,
  'productsTotalPiasters': 101,
  'deliveryFeePiasters': 999,
  'grandTotalPiasters': 1100,
  'routeMeters': 5000,
  'routeSeconds': 600,
  'expiresAt': DateTime.fromMillisecondsSinceEpoch(
    DateTime.now().millisecondsSinceEpoch + 180000,
    isUtc: true,
  ).toIso8601String(),
};
Future<TayarakApi> apiFor(
  Future<http.Response> Function(http.Request) handler, {
  bool enabled = true,
  bool funded = false,
  List<Json>? addresses,
  bool preview = true,
}) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
      if (r.url.path.endsWith('login')) {
        return reply({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (r.url.path.endsWith('me')) {
        return reply({
          'id': 'customer-1',
          'displayName': 'تجريبي',
          'role': 'CUSTOMER',
        });
      }
      if (r.url.path.endsWith('/cart')) {
        return reply({
          'id': 'cart-1',
          'regionId': 'region-1',
          'version': 4,
          'productsTotalPiasters': 101,
          'items': [
            {
              'productId': 'p1',
              'branchId': 'b1',
              'branchLabel': 'فرع تجريبي',
              'name': 'منتج تجريبي',
              'qty': 1,
              'observedUnitPricePiasters': 101,
              'currentUnitPricePiasters': 101,
              'available': true,
              'priceChanged': false,
            },
          ],
        });
      }
      // A problem with saved addresses never blocks an order.
      if (addresses != null && r.url.path.endsWith('/addresses')) {
        return reply({'items': addresses});
      }
      if (addresses == null &&
          r.method == 'GET' &&
          r.url.path.endsWith('/addresses') &&
          preview) {
        return reply({}, 503);
      }
      if (r.url.path.endsWith('capabilities')) {
        return reply({
          'isSandbox': true,
          'checkoutEnabled': false,
          'quoteEnabled': enabled,
          'sandboxCheckoutEnabled': enabled && funded,
          'providerMode': 'SYNTHETIC_ONLY',
          'cartVersion': enabled ? 4 : null,
          'configuredVehicles': enabled ? ['MOTORCYCLE'] : [],
        });
      }
      return handler(r);
    }),
  );
  await api.login(
    '+19950000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

Widget screen(TayarakApi api) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: CustomerQuotePreview(api: api),
);
Future<void> open(WidgetTester t, TayarakApi api) async {
  t.view.physicalSize = const Size(390, 2200);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(screen(api));
  await t.pumpAndSettle();
}

Future<void> submit(WidgetTester t) async {
  await t.tap(find.byType(CheckboxListTile));
  await t.pumpAndSettle();
  await t.tap(find.text('احسب سعر التوصيل'));
  await t.pumpAndSettle();
}

void main() {
  testWidgets(
    'RTL consented fixture and server totals, no checkout or unsupported vehicles',
    (t) async {
      final requests = <http.Request>[];
      final api = await apiFor((r) async {
        requests.add(r);
        return reply(quote());
      });
      addTearDown(api.close);
      await open(t, api);
      expect(
        Directionality.of(t.element(find.text('هتستلم فين؟'))),
        TextDirection.rtl,
      );
      expect(
        t
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'احسب سعر التوصيل'),
            )
            .onPressed,
        isNull,
      );
      expect(find.text('عربية'), findsNothing);
      await submit(t);
      expect(requests.length, 1);
      expect(jsonDecode(requests.single.body)['locationConsent'], true);
      expect(jsonDecode(requests.single.body)['destinationLat'], 27.008);
      expect(find.textContaining('11.00'), findsOneWidget);
      expect(find.text('سعر طلبك'), findsOneWidget);
      expect(
        t
            .widget<FilledButton>(
              find.widgetWithText(
                FilledButton,
                'الطلب والدفع الحقيقي لسه مقفولين',
              ),
            )
            .onPressed,
        isNull,
      );
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'uncertain request freezes inputs and retries exact command then clears private quote on changed choice',
    (t) async {
      final requests = <http.Request>[];
      final api = await apiFor((r) async {
        requests.add(r);
        if (requests.length == 1) {
          throw http.ClientException('synthetic disconnect');
        }
        return reply(quote());
      });
      addTearDown(api.close);
      await open(t, api);
      await submit(t);
      expect(find.text('احسب تاني'), findsOneWidget);
      expect(
        t
            .widget<ChoicePill>(
              find.widgetWithText(ChoicePill, 'نقطة تجريبية ب'),
            )
            .onTap,
        isNull,
      );
      await t.tap(find.text('احسب تاني'));
      await t.pumpAndSettle();
      expect(requests.length, 2);
      expect(find.text('سعر طلبك'), findsOneWidget);
      expect(requests[0].body, requests[1].body);
      expect(
        requests[0].headers['Idempotency-Key'],
        requests[1].headers['Idempotency-Key'],
      );
      await t.tap(find.text('نقطة تجريبية ب'));
      await t.pumpAndSettle();
      expect(find.textContaining('11.00'), findsNothing);
      expect(
        t.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value,
        isFalse,
      );
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'malformed successful receipt stays uncertain; expiry is explicit and definitive conflict requires refresh',
    (t) async {
      var attempts = 0;
      final api = await apiFor((r) async {
        attempts++;
        if (attempts == 1) return reply({...quote(), 'grandTotalPiasters': 1});
        if (attempts == 2) {
          return reply({...quote(), 'expiresAt': '2026-01-01T00:00:00.000Z'});
        }
        return reply({}, 409);
      });
      addTearDown(api.close);
      await open(t, api);
      await submit(t);
      expect(find.text('احسب تاني'), findsOneWidget);
      await t.tap(find.text('احسب تاني'));
      await t.pumpAndSettle();
      expect(find.text('السعر خلص وقته'), findsOneWidget);
      await submit(t);
      expect(attempts, 3);
      expect(find.text('احسب تاني'), findsNothing);
      expect(find.textContaining('11.00'), findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets('disabled capability offers no quote action and no POST', (
    t,
  ) async {
    var calls = 0;
    final api = await apiFor((r) async {
      calls++;
      return reply({});
    }, enabled: false);
    addTearDown(api.close);
    await open(t, api);
    expect(find.text('احسب سعر التوصيل'), findsNothing);
    expect(find.textContaining('التوصيل مش متاح'), findsOneWidget);
    expect(calls, 0);
    await t.pumpWidget(const SizedBox());
  });
  testWidgets(
    'in-flight logout and disposal cannot publish private amounts or retry in a new session',
    (t) async {
      final waiting = Completer<http.Response>();
      final api = await apiFor((r) async {
        if (r.url.path.endsWith('logout')) return reply({});
        return waiting.future;
      });
      addTearDown(api.close);
      await open(t, api);
      await t.tap(find.byType(CheckboxListTile));
      await t.pump();
      await t.tap(find.text('احسب سعر التوصيل'));
      await t.pump();
      await api.logout();
      waiting.complete(reply(quote()));
      await t.pumpAndSettle();
      expect(find.textContaining('الجلسة اتغيّرت'), findsOneWidget);
      expect(find.textContaining('11.00'), findsNothing);
      expect(find.text('احسب تاني'), findsNothing);
      await t.pumpWidget(const SizedBox());
      expect(t.takeException(), isNull);
    },
  );
  testWidgets('disposed preview discards an in-flight successful response', (
    t,
  ) async {
    final waiting = Completer<http.Response>();
    final api = await apiFor((r) => waiting.future);
    addTearDown(api.close);
    await open(t, api);
    await t.tap(find.byType(CheckboxListTile));
    await t.pump();
    await t.tap(find.text('احسب سعر التوصيل'));
    await t.pump();
    expect(find.text('بنحسب التوصيل…'), findsOneWidget);
    expect(find.text('احسب تاني'), findsNothing);
    await t.pumpWidget(const SizedBox());
    waiting.complete(reply(quote()));
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    expect(find.textContaining('11.00'), findsNothing);
  });
  testWidgets(
    'narrow large-text preview scrolls without overflow and still shows consent and disabled purchase',
    (t) async {
      final api = await apiFor((r) async => reply(quote()));
      addTearDown(api.close);
      t.view.physicalSize = const Size(320, 640);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      await t.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(1.8)),
            child: child!,
          ),
          home: CustomerQuotePreview(api: api),
        ),
      );
      await t.pumpAndSettle();
      await t.scrollUntilVisible(find.byType(CheckboxListTile), 250);
      expect(t.takeException(), isNull);
      await t.ensureVisible(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      await t.scrollUntilVisible(find.text('احسب سعر التوصيل'), 180);
      await t.ensureVisible(find.text('احسب سعر التوصيل'));
      await t.pumpAndSettle();
      await t.tap(find.text('احسب سعر التوصيل'));
      await t.pumpAndSettle();
      await t.scrollUntilVisible(find.textContaining('11.00'), 180);
      expect(find.textContaining('11.00'), findsOneWidget);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'test-order review action appears only after a quote and explicit owned-server capability',
    (t) async {
      for (final funded in [false, true]) {
        final api = await apiFor((r) async => reply(quote()), funded: funded);
        addTearDown(api.close);
        await open(t, api);
        expect(find.text('كمّل لطريقة الدفع'), findsNothing);
        await submit(t);
        expect(
          find.text('كمّل لطريقة الدفع'),
          funded ? findsOneWidget : findsNothing,
        );
        expect(
          t
              .widget<FilledButton>(
                find.widgetWithText(
                  FilledButton,
                  'الطلب والدفع الحقيقي لسه مقفولين',
                ),
              )
              .onPressed,
          isNull,
        );
        await t.pumpWidget(const SizedBox());
      }
    },
  );
}
