import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/delivery_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'delivery_test.dart' as data;

Widget shell(Widget child, {double scale = 1}) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  theme: ThemeData(
    fontFamily: 'Cairo',
    colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFFE60012)),
  ),
  builder: (context, child) => MediaQuery(
    data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
    child: child!,
  ),
  home: child,
);
void viewport(WidgetTester t, {double width = 390}) {
  t.view.physicalSize = Size(width, 900);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
}

Future<void> disposePage(WidgetTester t) async {
  await t.pumpWidget(const SizedBox.shrink());
  await t.pump();
}

void main() {
  testWidgets(
    'Rider RTL delivery requires explicit consent and records only its independent statement',
    (t) async {
      viewport(t);
      var version = 0;
      final posts = <http.Request>[];
      final api = await data.client('RIDER', (r) {
        if (r.url.path.endsWith('delivery-capabilities')) {
          return data.reply(data.caps('RIDER'));
        }
        if (r.method == 'POST') {
          posts.add(r);
          version = 1;
          return data.reply(data.event(1, 'RIDER'));
        }
        return data.reply(
          r.url.path.endsWith('completion')
              ? data.completion(version, 'RIDER')
              : data.statements(version, 'RIDER'),
        );
      });
      await t.pumpWidget(shell(DeliveryScreen(api: api, orderId: data.order)));
      await t.pumpAndSettle();
      expect(
        Directionality.of(t.element(find.text('طيارك • تسليم تجريبي'))),
        TextDirection.rtl,
      );
      expect(posts, isEmpty);
      await t.ensureVisible(find.text('تسجيل إفادة التسليم التجريبية'));
      await t.tap(find.text('تسجيل إفادة التسليم التجريبية'));
      await t.pumpAndSettle();
      expect(posts, isEmpty);
      await t.ensureVisible(find.byType(CheckboxListTile));
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      await t.ensureVisible(find.text('تسجيل إفادة التسليم التجريبية'));
      await t.tap(find.text('تسجيل إفادة التسليم التجريبية'));
      await t.pumpAndSettle();
      expect(posts.length, 1);
      expect(posts.single.url.path, contains('/rider/orders/'));
      expect(
        find.text('إفادتك اتسجلت. مستنيين تأكيد صاحب الطلب بشكل مستقل.'),
        findsOneWidget,
      );
      expect(t.takeException(), null);
      await disposePage(t);
    },
  );
  testWidgets(
    'Customer uncertain completion hides mutable consent and retries the exact command once',
    (t) async {
      viewport(t);
      final posts = <http.Request>[];
      final api = await data.client('CUSTOMER', (r) {
        if (r.url.path.endsWith('delivery-capabilities')) {
          return data.reply(data.caps('CUSTOMER'));
        }
        if (r.method == 'POST') {
          posts.add(r);
          return posts.length == 1
              ? data.reply({'message': 'synthetic unavailable'}, 503)
              : data.reply(data.receipt('CUSTOMER'));
        }
        return data.reply(
          r.url.path.endsWith('completion')
              ? data.completion(1, 'CUSTOMER')
              : data.statements(1, 'CUSTOMER'),
        );
      });
      await t.pumpWidget(shell(DeliveryScreen(api: api, orderId: data.order)));
      await t.pumpAndSettle();
      await t.ensureVisible(find.byType(CheckboxListTile));
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      await t.ensureVisible(find.text('تأكيد وإتمام الطلب التجريبي'));
      await t.tap(find.text('تأكيد وإتمام الطلب التجريبي'));
      await t.pumpAndSettle();
      expect(posts.length, 1);
      expect(find.byType(CheckboxListTile), findsNothing);
      expect(find.text('الاستعلام بنفس المحاولة'), findsOneWidget);
      await t.ensureVisible(find.text('الاستعلام بنفس المحاولة'));
      await t.tap(find.text('الاستعلام بنفس المحاولة'));
      await t.pumpAndSettle();
      expect(posts.length, 2);
      expect(posts[0].body, posts[1].body);
      expect(
        posts[0].headers['idempotency-key'],
        posts[1].headers['idempotency-key'],
      );
      expect(
        find.text(
          'إتمام الطلب التجريبي اتسجّل. مفيش إثبات دفع أو توصيل حقيقي.',
        ),
        findsOneWidget,
      );
      expect(t.takeException(), null);
      await disposePage(t);
    },
  );
  testWidgets(
    'narrow large Arabic type wraps the timeline and consent without overflow',
    (t) async {
      viewport(t, width: 320);
      final api = await data.client(
        'CUSTOMER',
        (r) => data.reply(
          r.url.path.endsWith('delivery-capabilities')
              ? data.caps('CUSTOMER')
              : r.url.path.endsWith('completion')
              ? data.completion(1, 'CUSTOMER')
              : data.statements(1, 'CUSTOMER'),
        ),
      );
      await t.pumpWidget(
        shell(DeliveryScreen(api: api, orderId: data.order), scale: 2),
      );
      await t.pumpAndSettle();
      await t.scrollUntilVisible(find.byType(CheckboxListTile), 400);
      await t.pumpAndSettle();
      expect(t.takeException(), null);
      expect(find.text('تأكيد وإتمام الطلب التجريبي'), findsOneWidget);
      await disposePage(t);
    },
  );
  testWidgets(
    'logout hides private delivery history and a late receipt cannot revive the screen',
    (t) async {
      viewport(t);
      final entered = Completer<void>(), release = Completer<http.Response>();
      final api = await data.client('CUSTOMER', (r) {
        if (r.url.path.endsWith('delivery-capabilities')) {
          return data.reply(data.caps('CUSTOMER'));
        }
        if (r.method == 'POST') {
          entered.complete();
          return release.future;
        }
        return data.reply(
          r.url.path.endsWith('completion')
              ? data.completion(1, 'CUSTOMER')
              : data.statements(1, 'CUSTOMER'),
        );
      });
      await t.pumpWidget(shell(DeliveryScreen(api: api, orderId: data.order)));
      await t.pumpAndSettle();
      await t.ensureVisible(find.byType(CheckboxListTile));
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      await t.ensureVisible(find.text('تأكيد وإتمام الطلب التجريبي'));
      await t.tap(find.text('تأكيد وإتمام الطلب التجريبي'));
      await t.pump();
      await entered.future;
      await api.logout();
      await t.pump(const Duration(milliseconds: 1100));
      release.complete(data.reply(data.receipt('CUSTOMER')));
      await t.pumpAndSettle();
      expect(
        find.text(
          'إتمام الطلب التجريبي اتسجّل. مفيش إثبات دفع أو توصيل حقيقي.',
        ),
        findsNothing,
      );
      expect(find.byType(CheckboxListTile), findsNothing);
      expect(
        find.text('سجّل دخولك بحساب صاحب الطلب أو المندوب الأصلي لعرض السجل.'),
        findsOneWidget,
      );
      expect(t.takeException(), null);
      await disposePage(t);
    },
  );
  testWidgets(
    'opening delivery with no session shows a safe login state instead of throwing',
    (t) async {
      viewport(t);
      final api = TayarakApi(base: Uri.parse('https://synthetic.example/api/'));
      addTearDown(api.close);
      await t.pumpWidget(shell(DeliveryScreen(api: api, orderId: data.order)));
      await t.pumpAndSettle();
      expect(
        find.text('سجّل الدخول بحساب صاحب الطلب أو المندوب الأصلي لعرض السجل.'),
        findsOneWidget,
      );
      expect(t.takeException(), null);
      await disposePage(t);
    },
  );
  testWidgets(
    'capability entries remain hidden by default and refresh explicitly without performing a command',
    (t) async {
      viewport(t);
      var enabled = false, posts = 0;
      final api = await data.client('CUSTOMER', (r) {
        if (r.method == 'POST') posts++;
        return data.reply(data.caps('CUSTOMER', enabled: enabled));
      });
      await t.pumpWidget(shell(DeliveryEntry(api: api, orderId: data.order)));
      await t.pumpAndSettle();
      expect(find.text('سجل التسليم • تجريبي'), findsNothing);
      enabled = true;
      await t.pumpWidget(
        shell(DeliveryEntry(api: api, orderId: data.order, refreshToken: 1)),
      );
      await t.pumpAndSettle();
      expect(find.text('سجل التسليم • تجريبي'), findsOneWidget);
      expect(posts, 0);
      await disposePage(t);
    },
  );
  testWidgets(
    'Rider history paginates twenty plus ten completed orders with scoped cursors and clears on session loss',
    (t) async {
      viewport(t);
      final reads = <http.Request>[];
      final api = await data.client('RIDER', (r) {
        if (r.url.path.endsWith('delivery-capabilities')) {
          return data.reply(data.caps('RIDER'));
        }
        reads.add(r);
        if (r.url.queryParameters['before'] == null) {
          return data.reply(data.targets(20, next: 'order-19'));
        }
        final page = data.targets(10);
        for (var i = 0; i < 10; i++) {
          page['items'][i]['orderId'] = 'order-${20 + i}';
        }
        return data.reply(page);
      });
      await t.pumpWidget(shell(RiderDeliveryHistoryScreen(api: api)));
      await t.pumpAndSettle();
      expect(find.text('السجلات المعروضة: ٢٠'), findsOneWidget);
      await t.scrollUntilVisible(find.text('تحميل سجلات أقدم'), 500);
      await t.tap(find.text('تحميل سجلات أقدم'));
      await t.pumpAndSettle();
      expect(reads.length, 2);
      expect(reads.last.url.queryParameters, {'before': 'order-19'});
      await t.scrollUntilVisible(
        find.byKey(const ValueKey('delivery-loaded-count')),
        -500,
      );
      expect(find.text('السجلات المعروضة: ٣٠'), findsOneWidget);
      await api.logout();
      await t.pump(const Duration(milliseconds: 1100));
      await t.pumpAndSettle();
      expect(find.text('السجلات المعروضة: ٣٠'), findsNothing);
      expect(
        find.text('ارجع وسجّل دخولك بحساب المندوب الأصلي.'),
        findsOneWidget,
      );
      expect(t.takeException(), null);
      await disposePage(t);
    },
  );
  testWidgets(
    'replacing the API instance cannot carry historical private rows into an equivalent new session',
    (t) async {
      viewport(t);
      final a = await data.client(
        'RIDER',
        (r) => data.reply(
          r.url.path.endsWith('delivery-capabilities')
              ? data.caps('RIDER')
              : data.targets(1),
        ),
      );
      final b = await data.client(
        'RIDER',
        (_) => throw StateError('Old screen must not adopt another session'),
      );
      await t.pumpWidget(shell(RiderDeliveryHistoryScreen(api: a)));
      await t.pumpAndSettle();
      expect(find.text('السجلات المعروضة: ١'), findsOneWidget);
      await t.pumpWidget(shell(RiderDeliveryHistoryScreen(api: b)));
      await t.pumpAndSettle();
      expect(find.text('السجلات المعروضة: ١'), findsNothing);
      expect(
        find.text('ارجع وسجّل دخولك بحساب المندوب الأصلي.'),
        findsOneWidget,
      );
      expect(t.takeException(), null);
      await disposePage(t);
    },
  );
}
