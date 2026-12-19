import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';

import 'connected_test.dart' show app, logged, response;

/// The shop screen reports the order funnel (F13.13) in the background: once when the shop opens, once when the
/// first unit of a product goes into the cart. The screen never waits for it, and a refusal shows nothing.
void main() {
  testWidgets(
    'a shop reports "shop viewed" and "added to cart" once, without blocking',
    (tester) async {
      final events = <Object?>[];
      var qty = 0;
      Map<String, Object?> cart() => {
        'id': 'cart',
        'regionId': 'region',
        'version': 4 + qty,
        'productsTotalPiasters': 1500 * qty,
        'items': [
          if (qty > 0)
            {
              'productId': 'p1',
              'branchId': 'b1',
              'branchLabel': 'فرع تجريبي',
              'name': 'عيش بلدي',
              'qty': qty,
              'observedUnitPricePiasters': 1500,
              'currentUnitPricePiasters': 1500,
              'available': true,
              'priceChanged': false,
            },
        ],
      };
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('funnel/events')) {
          events.add(jsonDecode(request.body));
          return http.Response('', 503); // refused: the screen must not care
        }
        if (path.endsWith('/products')) {
          return response([
            {'id': 'p1', 'name': 'عيش بلدي', 'pricePiasters': 1500},
          ]);
        }
        if (path.contains('cart/items/')) {
          qty = (jsonDecode(request.body) as Map)['qty'] as int;
          return response(cart());
        }
        if (path.endsWith('/cart')) return response(cart());
        return response({'items': [], 'nextBefore': null});
      });
      await tester.pumpWidget(
        app(
          CustomerProducts(
            api: api,
            branch: Branch.fromJson({
              'id': 'b1',
              'label': 'فرع تجريبي',
              'vendor': {'id': 'v1', 'name': 'مخبز', 'category': 'BAKERY'},
            }),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('عيش بلدي'), findsWidgets);
      expect(events, [
        {'step': 'SHOP_VIEWED', 'branchId': 'b1'},
      ]);
      await tester.ensureVisible(find.byTooltip('إضافة عيش بلدي للسلة').first);
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('إضافة عيش بلدي للسلة').first);
      await tester.pumpAndSettle();
      expect(qty, 1);
      expect(events.last, {'step': 'CART_ADDED', 'branchId': 'b1'});
      expect(events.length, 2);
      expect(find.byType(SnackBar), findsNothing);
    },
  );
}
