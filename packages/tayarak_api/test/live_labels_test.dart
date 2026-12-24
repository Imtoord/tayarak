import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart' show cairoListDay;

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  test(
    'a one-shop order reads in the singular, several shops in the plural',
    () {
      expect(liveStatusLabel('PENDING_CONFIRMATION', 1), 'مستني المحل');
      expect(liveStatusLabel('CONFIRMED', 1), 'المحل قبل');
      expect(liveStatusLabel('PENDING_CONFIRMATION', 2), 'مستني المحلات');
      expect(shopsAnswerFirst(1), startsWith('المحل هيأكّد'));
      expect(shopsAnswerFirst(2), startsWith('المحلات هتأكّد'));
      expect(liveStatusLabel('CONFIRMED', 3), 'المحلات قبلت');
      expect(liveStatusLabel('OUT_FOR_DELIVERY', 1), 'في الطريق ليك');
      expect(liveStatusLabel('SOMETHING_NEW', 1), 'SOMETHING_NEW');
      // The Rider reads the same order from their own side.
      expect(riderLiveStatusLabel('OUT_FOR_DELIVERY', 1), 'في الطريق للعميل');
      expect(riderLiveStatusLabel('PICKING_UP', 2), 'بتستلم الطلب');
      expect(riderLiveStatusLabel('CONFIRMED', 1), 'المحل قبل');
      appLanguage.value = AppLanguage.en;
      expect(
        liveStatusLabel('PENDING_CONFIRMATION', 1),
        'Waiting for the shop',
      );
    },
  );

  LiveCustomerOrder order(
    List<(String, String)> shops, {
    String status = 'OUT_FOR_DELIVERY',
    bool pickup = false,
  }) => LiveCustomerOrder.fromJson({
    'id': 'order-1',
    'status': status,
    'createdAt': '2026-12-23T17:55:00.000Z',
    'deliveryFeePiasters': 2900,
    'toPayPiasters': 7900,
    if (pickup)
      'pickup': {'shopName': shops.first.$1, 'branchLabel': shops.first.$1},
    'vendorOrders': [
      for (final (i, (name, state)) in shops.indexed)
        {
          'id': 'part-$i',
          'status': state,
          'version': 1,
          'itemTotalPiasters': 5000,
          'branch': {
            'label': '$name - الفرع الرئيسي',
            'vendor': {'name': name},
          },
        },
    ],
  });

  test('an order names the shops whose goods are coming, each name once', () {
    final some = order([
      ('سوبر ماركت الهدى', 'CANCELLED'),
      ('مخبز النور', 'PICKED_UP'),
      ('مطعم أبو علي', 'RETURNED'),
    ]);
    expect(some.shopsLine, isolate('مخبز النور'));
    expect(some.shops.last.name, 'مطعم أبو علي • الفرع الرئيسي');
    expect(
      order([
        ('مخبز النور', 'READY'),
        ('مطعم أبو علي', 'READY'),
        ('مخبز النور', 'READY'),
      ]).shopsLine,
      '${isolate('مخبز النور')} + ${isolate('مطعم أبو علي')}',
    );
    // Nothing is left: the order is still called by what it was.
    expect(
      order([('مخبز النور', 'CANCELLED')], status: 'CANCELLED').shopsLine,
      isolate('مخبز النور'),
    );
  });

  test('a day in a list carries its year only when it is another one', () {
    final now = DateTime.utc(2026, 12, 23, 20);
    expect(cairoListDay(DateTime.utc(2026, 12, 1, 10), now: now), '1 ديسمبر');
    expect(
      cairoListDay(DateTime.utc(2025, 12, 1, 10), now: now),
      '1 ديسمبر 2025',
    );
    // Half past ten in the evening of the last day in London is already the new year in Cairo.
    expect(
      cairoListDay(DateTime.utc(2026, 12, 31, 22, 30), now: now),
      '1 يناير 2027',
    );
  });

  test('what the Rider picked up is with the Rider, not with the customer', () {
    final delivered = order([('مخبز النور', 'PICKED_UP')]),
        collected = order([('مخبز النور', 'PICKED_UP')], pickup: true);
    expect(delivered.shopState(delivered.shops.single), 'مع المندوب');
    expect(collected.shopState(collected.shops.single), 'استلمته');
    final ready = order([('مخبز النور', 'READY')]);
    expect(ready.shopState(ready.shops.single), 'جاهز');
  });

  test(
    'the orders list names its shops, or counts them for an older service',
    () {
      OrderSummary listed(Object? shops) => OrderSummary.fromJson({
        'id': 'order-1',
        'status': 'DELIVERED',
        'createdAt': '2026-12-23T17:55:00.000Z',
        'productsTotalPiasters': 5000,
        'vendorOrderCount': 2,
        'shops': ?shops,
      });
      expect(
        listed([
          {'branchId': 'a', 'name': 'مخبز النور', 'rating': null},
          {'branchId': 'b', 'name': 'مطعم أبو علي', 'rating': null},
        ]).shops,
        '${isolate('مخبز النور')} + ${isolate('مطعم أبو علي')}',
      );
      expect(listed(null).shops, isEmpty);
      expect(listed(null).vendors, 2);
    },
  );

  test('a listed order is the shops that came and their goods', () {
    OrderSummary listed(List<bool?> billed, {int? goods}) =>
        OrderSummary.fromJson({
          'id': 'order-1',
          'status': 'DELIVERED',
          'createdAt': '2026-12-23T17:55:00.000Z',
          'productsTotalPiasters': 96800,
          'goodsPiasters': ?goods,
          'vendorOrderCount': billed.length,
          'shops': [
            for (final (i, flag) in billed.indexed)
              {'branchId': '$i', 'name': 'محل $i', 'billed': ?flag},
          ],
        });
    final order = listed([false, true, false], goods: 5000);
    expect(order.shops, isolate('محل 1'));
    expect(order.goodsPiasters, 5000);
    // None left, or a service that does not say: the shops it was for, and the whole order's goods.
    final all = '${isolate('محل 0')} + ${isolate('محل 1')}';
    expect(listed([false, false]).shops, all);
    expect(listed([null, null]).shops, all);
    expect(listed([null, null]).goodsPiasters, 96800);
  });
}
