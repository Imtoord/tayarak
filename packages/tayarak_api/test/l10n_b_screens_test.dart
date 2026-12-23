// English mode for the part-B screens (roadmap F6.5): no Arabic left on screen and the layout runs left to right.
// Server data in these fixtures is written in English, so any Arabic found comes from the app's own text.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/beneficiary_receipts_screen.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/referral_screen.dart';
import 'package:tayarak_api/rider_custody_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

final _arabic = RegExp(r'[\u0600-\u06FF]');

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> signedIn(
  Future<http.Response> Function(http.Request) handler, {
  String role = 'CUSTOMER',
}) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('login')) {
        return json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (request.url.path.endsWith('/me')) {
        return json({'id': 'me', 'role': role, 'displayName': 'Test user'});
      }
      if (request.url.path.endsWith('logout')) {
        return http.Response('', 204);
      }
      return handler(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: role);
  return api;
}

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  locale: appLocale,
  supportedLocales: supportedAppLocales,
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  builder: (context, child) =>
      Directionality(textDirection: appTextDirection, child: child!),
  home: screen,
);

/// Every piece of text painted on screen, Arabic ones listed.
void expectEnglishOnly(WidgetTester tester) {
  final arabic = tester
      .widgetList<RichText>(find.byType(RichText))
      .map((r) => r.text.toPlainText())
      .where(_arabic.hasMatch)
      .toList();
  expect(arabic, isEmpty);
}

void expectLtr(WidgetTester tester, Finder finder) =>
    expect(Directionality.of(tester.element(finder.first)), TextDirection.ltr);

void tall(WidgetTester tester) {
  tester.view.physicalSize = const Size(1200, 3000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  setUp(() => appLanguage.value = AppLanguage.en);
  tearDown(() => appLanguage.value = AppLanguage.ar);

  test('money, dates, opening hours and label maps follow the language', () {
    expect(egp(1250), contains('EGP'));
    expect(egp(1250), isNot(contains('ج.م')));
    final now = DateTime(2026, 12, 7, 9);
    expect(opensText(DateTime(2026, 12, 8, 10), now), 'Opens tomorrow 10:00');
    expect(
      cairoMoment(DateTime.utc(2026, 12, 7, 8)),
      '7 December 2026, 10:00 AM',
    );
    expect(liveShopStatusLabels['READY'], 'Ready');
    expect(substitutionStatusLabels['PENDING'], 'Waiting for your answer');
    expect(supportTopics['LATE'], 'Order is late');
    expect(
      scheduledLabel('2026-12-10', '14:00'),
      'Scheduled for Thursday 10/12 at 14:00',
    );
    appLanguage.value = AppLanguage.ar;
    expect(liveShopStatusLabels['READY'], 'جاهز');
    expect(egp(1250), contains('ج.م'));
  });

  test('times from the server are written in the app language, not the server label', () {
    const label = '٧/١٢/٢٠٢٦ ١٠:٠٠ ص';
    expect(
      serverMoment('2026-12-07T08:00:00.000Z', label),
      '7 December 2026, 10:00 AM',
    );
    // Without a readable instant the server's own label is all there is.
    expect(serverMoment(null, label), label);
    expect(serverMoment('not a time', label), label);
    appLanguage.value = AppLanguage.ar;
    expect(
      serverMoment('2026-12-07T08:00:00.000Z', label),
      cairoMoment(DateTime.utc(2026, 12, 7, 8)),
    );
    expect(cairoMoment(DateTime.utc(2026, 12, 7, 8)), isNot(contains('٧')));
  });

  testWidgets('sign in card', (tester) async {
    tall(tester);
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((_) async => json({}, 404)),
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      app(
        Scaffold(
          body: ListView(
            children: [
              SignInCard(api: api, role: 'CUSTOMER', onSignedIn: () async {}),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Sign in'), findsWidgets);
    expect(find.text('Forgot password'), findsOneWidget);
    expectEnglishOnly(tester);
    expectLtr(tester, find.text('Forgot password'));
  });

  testWidgets('favorites', (tester) async {
    tall(tester);
    final api = await signedIn(
      (request) async => json({
        'items': [
          {
            'kind': 'PRODUCT',
            'id': 'p1',
            'name': 'Baladi bread',
            'pricePiasters': 1500,
            'vendorName': 'Al Nour Bakery',
            'available': true,
          },
          {
            'kind': 'BRANCH',
            'id': 'b1',
            'label': 'Maadi branch',
            'vendorName': 'Al Salam Market',
            'open': false,
            'available': false,
          },
        ],
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(app(FavoritesScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('Favorites'), findsOneWidget);
    // Shops and products each have a tab; shops come first.
    expect(
      find.byTooltip('Remove Al Salam Market from favorites'),
      findsOneWidget,
    );
    expectEnglishOnly(tester);
    await tester.tap(find.text('Products 1'));
    await tester.pumpAndSettle();
    expect(
      find.byTooltip('Remove Baladi bread from favorites'),
      findsOneWidget,
    );
    expectEnglishOnly(tester);
    expectLtr(tester, find.text('Favorites'));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('referral and credits', (tester) async {
    tall(tester);
    final api = await signedIn(
      (request) async => json({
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
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(app(ReferralScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('Invite your friends'), findsWidgets);
    expect(find.text('Friends used your code'), findsOneWidget);
    expectEnglishOnly(tester);
    expectLtr(tester, find.text('Copy code'));
    await tester.pumpWidget(app(CreditsScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.textContaining('off'), findsWidgets);
    expectEnglishOnly(tester);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('customer live order with a substitution', (tester) async {
    tall(tester);
    final api = await signedIn((request) async {
      if (request.url.path.endsWith('live/customer/orders')) {
        return json([
          {
            'id': 'o1',
            'status': 'CONFIRMED',
            'createdAt': '2026-12-06T10:00:00.000Z',
            'destinationText': 'Test address',
            'deliveryFeePiasters': 2000,
            'toPayPiasters': 4000,
            'substitutionPreference': 'CONTACT_ME',
            'vendorOrders': [
              {
                'id': 'v1',
                'status': 'PREPARING',
                'version': 3,
                'itemTotalPiasters': 2000,
                'branch': {
                  'label': 'Test branch',
                  'vendor': {'name': 'Test shop'},
                },
                'items': [
                  {
                    'id': 'i1',
                    'productNameSnapshot': 'Full cream milk',
                    'qty': 2,
                    'removedQty': 0,
                    'unitPricePiasters': 1000,
                  },
                ],
              },
            ],
            'substitutions': [
              {
                'id': 's1',
                'orderId': 'o1',
                'vendorOrderId': 'v1',
                'orderItemId': 'i1',
                'kind': 'REPLACE',
                'status': 'PENDING',
                'version': 0,
                'preference': 'CONTACT_ME',
                'oldNameSnapshot': 'Full cream milk',
                'oldUnitPricePiasters': 1000,
                'oldQty': 2,
                'oldLineTotalPiasters': 2000,
                'keptQty': 0,
                'replacementProductId': 'p2',
                'newNameSnapshot': 'Skimmed milk',
                'newUnitPricePiasters': 1250,
                'replacementQty': 2,
                'newLineTotalPiasters': 2500,
                'differencePiasters': 500,
                'expiresAt': '2026-12-08T10:00:00.000Z',
                'needsCustomer': true,
                'canReject': true,
              },
            ],
          },
        ]);
      }
      return json({'message': 'off'}, 503);
    });
    addTearDown(api.close);
    await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('The shop suggests a substitute'), findsOneWidget);
    expect(find.text('Accept the substitute'), findsOneWidget);
    expectEnglishOnly(tester);
    expectLtr(tester, find.text('Accept the substitute'));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('decided substitutions read in English, the new item first', (
    tester,
  ) async {
    tall(tester);
    Map<String, Object?> change(String id, String kind) => {
      'id': id,
      'orderId': 'o1',
      'vendorOrderId': 'v1',
      'orderItemId': 'i$id',
      'kind': kind,
      'status': 'APPLIED',
      'version': 1,
      'preference': 'CONTACT_ME',
      'oldNameSnapshot': kind == 'REPLACE' ? 'Full cream milk' : 'Bread',
      'oldUnitPricePiasters': 1000,
      'oldQty': 2,
      'oldLineTotalPiasters': 2000,
      'keptQty': 0,
      'replacementProductId': kind == 'REPLACE' ? 'p2' : null,
      'newNameSnapshot': kind == 'REPLACE' ? 'Skimmed milk' : null,
      'newUnitPricePiasters': kind == 'REPLACE' ? 1250 : null,
      'replacementQty': kind == 'REPLACE' ? 2 : 0,
      'newLineTotalPiasters': kind == 'REPLACE' ? 2500 : 0,
      'differencePiasters': kind == 'REPLACE' ? 500 : -2000,
      'expiresAt': '2026-12-08T10:00:00.000Z',
      'needsCustomer': false,
      'canReject': false,
    };
    final api = await signedIn((request) async {
      if (request.url.path.endsWith('live/customer/orders')) {
        return json([
          {
            'id': 'o1',
            'status': 'CONFIRMED',
            'createdAt': '2026-12-06T10:00:00.000Z',
            'destinationText': 'Test address',
            'deliveryFeePiasters': 2000,
            'toPayPiasters': 4000,
            'substitutionPreference': 'CONTACT_ME',
            'vendorOrders': [],
            'substitutions': [change('1', 'REPLACE'), change('2', 'REMOVE')],
          },
        ]);
      }
      return json({'message': 'off'}, 503);
    });
    addTearDown(api.close);
    await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
    await tester.pumpAndSettle();
    expect(
      find.text(
        '${isolate('Skimmed milk')} instead of ${isolate('Full cream milk')} • Order updated',
      ),
      findsOneWidget,
    );
    expect(
      find.text('${isolate('Bread')}: 2 missing • Order updated'),
      findsOneWidget,
    );
    expectEnglishOnly(tester);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('Rider live orders', (tester) async {
    tall(tester);
    final api = await signedIn((request) async {
      if (request.url.path.endsWith('live/rider/orders')) {
        return json([
          {
            'id': 'o1',
            'status': 'CONFIRMED',
            'destinationText': 'Test address',
            'deliveryFeePiasters': 2000,
            'toCollectPiasters': 2000,
            'vendorOrders': [
              {
                'id': 'v1',
                'status': 'READY',
                'version': 5,
                'itemTotalPiasters': 1000,
                'branch': {
                  'label': 'Branch',
                  'addressText': 'Test street',
                  'vendor': {'name': 'Shop'},
                },
                'items': [
                  {
                    'id': 'i1',
                    'productNameSnapshot': 'Milk',
                    'qty': 1,
                    'removedQty': 0,
                    'unitPricePiasters': 1000,
                  },
                ],
              },
            ],
            'cashLedgerEntries': [],
          },
        ]);
      }
      return json({'message': 'off'}, 503);
    }, role: 'RIDER');
    addTearDown(api.close);
    await tester.pumpWidget(app(RiderLiveScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('I paid ${egp(1000)} and took it'), findsOneWidget);
    expectEnglishOnly(tester);
    expectLtr(tester, find.textContaining('and took it'));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('beneficiary receipts set their own direction', (tester) async {
    tall(tester);
    final api = await signedIn(
      (request) async => json({
        'items': [
          {
            'id': 'attempt-1',
            'flow': 'PLATFORM_TO_RIDER',
            'currency': 'EGP',
            'amountPiasters': 1250,
            'beneficiaryLabel': 'Original Rider',
            'merchantLabel': 'Test shop • branch',
            'state': 'PROVIDER_CONFIRMED',
            'version': 4,
            'createdAt': '2026-11-22T06:00:00.000Z',
            'createdAtCairo': '22 November, 8 AM',
            'acknowledgedByBeneficiary': false,
            'acknowledgedAt': null,
            'acknowledgedAtCairo': null,
            'canAcknowledge': true,
            'isSandbox': true,
            'verifiedFunds': false,
            'financialPosting': false,
          },
        ],
        'nextBefore': null,
        'isSandbox': true,
        'verifiedFunds': false,
        'financialPosting': false,
      }),
      role: 'RIDER',
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        locale: appLocale,
        supportedLocales: supportedAppLocales,
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: BeneficiaryReceiptsScreen(api: api),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Beneficiary: Original Rider'), findsOneWidget);
    expectEnglishOnly(tester);
    expectLtr(tester, find.text('Beneficiary: Original Rider'));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('Rider custody list sets its own direction', (tester) async {
    tall(tester);
    final api = await signedIn((request) async {
      if (request.url.path.endsWith('custody-capabilities')) {
        return json({
          'protocolVersion': 1,
          'isSandboxOnly': true,
          'role': 'RIDER',
          'historyEnabled': true,
          'merchantDeclarationEnabled': false,
          'riderAcknowledgementEnabled': true,
          'realCustodyEnabled': false,
          'financialMovement': false,
          'providerRequestSent': false,
        });
      }
      return json({
        'items': [
          {
            'vendorOrderId': 'vendor-1',
            'merchantName': 'Test shop',
            'branchLabel': 'Test branch',
            'isSandbox': true,
          },
        ],
        'nextBefore': null,
        'isSandbox': true,
        'paymentInstructions': false,
      });
    }, role: 'RIDER');
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        locale: appLocale,
        supportedLocales: supportedAppLocales,
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: RiderCustodyScreen(api: api, preferredVendor: 'vendor-1'),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Goods pickup'), findsOneWidget);
    expect(find.textContaining('This is the next shop'), findsOneWidget);
    expectEnglishOnly(tester);
    expectLtr(tester, find.text('Goods pickup'));
    await tester.pumpWidget(const SizedBox());
  });
}
