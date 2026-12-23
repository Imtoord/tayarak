import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/promotion_field.dart';
import 'package:tayarak_api/tayarak_api.dart';

Json eligible(String code, {int goods = 125, int delivery = 0}) => {
  'code': code,
  'eligible': true,
  'reason': null,
  'kind': 'PERCENT_GOODS',
  'goodsDiscountPiasters': goods,
  'deliveryDiscountPiasters': delivery,
  'discountPiasters': goods + delivery,
  'deliveryNeedsQuote': false,
  'realOrdersEnabled': false,
};

Widget host(
  Future<PromotionPreview> Function(String) preview,
  List<PromotionPreview?> seen,
) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: Scaffold(
    body: Padding(
      padding: const EdgeInsets.all(16),
      child: PromotionCodeField(preview: preview, onChanged: seen.add),
    ),
  ),
);

void main() {
  testWidgets('applies a code, shows its discount, and removes it', (t) async {
    final asked = <String>[], seen = <PromotionPreview?>[];
    await t.pumpWidget(
      host((code) async {
        asked.add(code);
        return PromotionPreview.fromJson(eligible('SAVE-10'));
      }, seen),
    );
    expect(
      Directionality.of(t.element(find.text('كود الخصم'))),
      TextDirection.rtl,
    );
    await t.enterText(find.byType(TextField), ' save-١٠ ');
    await t.tap(find.text('تطبيق'));
    await t.pumpAndSettle();
    expect(asked, ['save-10']);
    expect(find.textContaining('الكود SAVE-10 اتطبّق: خصم'), findsOneWidget);
    expect(find.textContaining('1.25'), findsOneWidget);
    expect(seen.last?.discountPiasters, 125);
    expect(t.widget<TextField>(find.byType(TextField)).enabled, isFalse);
    await t.tap(find.text('شيل الكود'));
    await t.pumpAndSettle();
    expect(seen.last, isNull);
    expect(find.textContaining('اتطبّق'), findsNothing);
    expect(find.text('تطبيق'), findsOneWidget);
  });

  testWidgets('shows each refusal in Arabic and keeps nothing applied', (
    t,
  ) async {
    for (final entry in {
      'MIN_TOTAL': 'الطلب أقل من الحد الأدنى للعرض.',
      'NOT_FOUND': 'الكود ده مش موجود.',
      'CUSTOMER_LIMIT': 'إنت استخدمت العرض ده قبل كده.',
      'EXPIRED': 'العرض خلص.',
    }.entries) {
      final seen = <PromotionPreview?>[];
      await t.pumpWidget(
        host(
          (code) async => PromotionPreview.fromJson({
            'code': 'X1Y',
            'eligible': false,
            'reason': entry.key,
          }),
          seen,
        ),
      );
      await t.enterText(find.byType(TextField), 'x1y');
      await t.tap(find.text('تطبيق'));
      await t.pumpAndSettle();
      expect(find.text(entry.value), findsOneWidget, reason: entry.key);
      expect(seen.last, isNull);
      expect(find.text('تطبيق'), findsOneWidget);
    }
  });

  testWidgets('asks for a code first and shows a rate-limit refusal', (
    t,
  ) async {
    final seen = <PromotionPreview?>[];
    var calls = 0;
    await t.pumpWidget(
      host((code) async {
        calls++;
        throw const ApiException(429, 'محاولات كتير. استنى شوية وجرب تاني.');
      }, seen),
    );
    await t.tap(find.text('تطبيق'));
    await t.pumpAndSettle();
    expect(find.text('اكتب الكود الأول.'), findsOneWidget);
    expect(calls, 0);
    await t.enterText(find.byType(TextField), 'GUESS-1');
    await t.tap(find.text('تطبيق'));
    await t.pumpAndSettle();
    expect(find.text('محاولات كتير. استنى شوية وجرب تاني.'), findsOneWidget);
    expect(seen.last, isNull);
  });

  test('refuses a preview whose amounts do not add up', () {
    expect(
      () => PromotionPreview.fromJson({
        ...eligible('A12'),
        'discountPiasters': 999,
      }),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => PromotionPreview.fromJson({'eligible': false, 'reason': 'BOGUS'}),
      throwsA(isA<ApiException>()),
    );
    expect(
      PromotionPreview.fromJson({
        'code': 'FAR',
        'eligible': false,
        'reason': 'OTHER_REGION',
      }).message,
      PromotionPreview.fromJson({
        'code': 'NO',
        'eligible': false,
        'reason': 'NOT_FOUND',
      }).message,
      reason: 'another region reads like an unknown code',
    );
  });

  testWidgets(
    'a code chosen on the offers tab is written and checked at once',
    (t) async {
      final asked = <String>[], seen = <PromotionPreview?>[];
      var removed = 0;
      await t.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: Scaffold(
            body: PromotionCodeField(
              initialCode: 'SHOP-20',
              onRemoved: () => removed++,
              preview: (code) async {
                asked.add(code);
                return PromotionPreview.fromJson(eligible('SHOP-20'));
              },
              onChanged: seen.add,
            ),
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(asked, ['SHOP-20']);
      expect(seen.last?.code, 'SHOP-20');
      await t.tap(find.text('شيل الكود'));
      await t.pumpAndSettle();
      expect(removed, 1);
    },
  );

  test('a chosen code lives for its session only', () {
    final api = TayarakApi(base: Uri.parse('https://api.example.com/api/'));
    expect(ChosenPromotion.of(api), isNull);
    ChosenPromotion.remember(api, ' shop-20 ');
    expect(ChosenPromotion.of(api), 'SHOP-20');
    ChosenPromotion.forget(api);
    expect(ChosenPromotion.of(api), isNull);
  });

  test('offers: deals carry the old price, codes only while D12 allows', () {
    final branch = {
      'id': 'b1',
      'label': 'فرع',
      'vendor': {'name': 'محل', 'category': 'GROCERY'},
    };
    final deal = {
      'id': 'p1',
      'name': 'وجبة',
      'pricePiasters': 4000,
      'wasPricePiasters': 5500,
      'offerEndsAt': '2030-01-01T00:00:00.000Z',
      'maxQty': 3,
      'branch': branch,
    };
    final code = {
      'id': 'o1',
      'code': 'SHOP-20',
      'kind': 'PERCENT_GOODS',
      'percentBps': 2000,
      'maxDiscountPiasters': 5000,
      'minGoodsPiasters': 10000,
      'endsAt': '2030-01-01T00:00:00.000Z',
      'branch': branch,
    };
    final open = RegionOffers.fromJson({
      'deals': [deal],
      'discounts': [code],
      'discountsEnabled': true,
    });
    expect(open.deals.single.product.savingPiasters, 1500);
    expect(open.deals.single.maxQty, 3);
    expect(open.discounts.single.branch?.vendorName, 'محل');
    final closed = RegionOffers.fromJson({
      'deals': <Object>[],
      'discounts': [code],
      'discountsEnabled': false,
    });
    expect(closed.discounts, isEmpty);
    expect(closed.isEmpty, isTrue);
    expect(
      Product.fromJson({...deal, 'wasPricePiasters': 4000}).onOffer,
      isFalse,
      reason: 'never at the price',
    );
    expect(
      () => RegionOffers.fromJson({
        'deals': [
          {...deal, 'wasPricePiasters': null},
        ],
      }),
      throwsA(isA<ApiException>()),
    );
  });
}
