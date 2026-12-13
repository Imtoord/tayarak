import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_customer/chat.dart';

import 'connected_test.dart' show app, logged, response;

/// The customer's thread with a shop: one thread per shop, messages both ways, and the service says when it hid
/// something the customer typed.
void main() {
  testWidgets('opens the thread, shows what the shop said, and sends a reply', (
    tester,
  ) async {
    final posts = <Map<String, dynamic>>[];
    final api = await logged((request) async {
      if (request.url.path.endsWith('/conversations')) {
        return response({
          'id': 'c-1',
          'vendorId': 'v-1',
          'updatedAt': DateTime.now().toIso8601String(),
          'vendor': {'name': 'صيدلية النور'},
        }, 201);
      }
      if (request.method == 'POST') {
        posts.add(jsonDecode(request.body) as Map<String, dynamic>);
        return response({
          'id': 'm-2',
          'body': 'تمام يا فندم',
          'createdAt': DateTime.now().toIso8601String(),
        }, 201);
      }
      return response({
        'items': [
          {
            'id': 'm-1',
            'body': 'الفاتورة جاهزة',
            'kind': 'OFFER',
            'mine': false,
            'payload': {'totalPiasters': 15500},
            'createdAt': DateTime.now().toIso8601String(),
          },
        ],
      }, 200);
    });
    await tester.pumpWidget(app(ConversationScreen(api: api, vendorId: 'v-1')));
    await tester.pumpAndSettle();
    expect(find.text('الفاتورة جاهزة'), findsOneWidget);
    expect(
      find.text('155.00 جنيه'),
      findsOneWidget,
      reason: 'the invoice total is shown',
    );
    await tester.enterText(
      find.byKey(const Key('conversation-draft')),
      'تمام يا فندم',
    );
    await tester.tap(find.text('إرسال'));
    await tester.pumpAndSettle();
    expect(posts.single['text'], 'تمام يا فندم');
  });

  testWidgets('says when the service hid a number', (tester) async {
    final api = await logged((request) async {
      if (request.url.path.endsWith('/conversations')) {
        return response({
          'id': 'c-1',
          'vendorId': 'v-1',
          'updatedAt': DateTime.now().toIso8601String(),
          'vendor': {'name': 'صيدلية النور'},
        }, 201);
      }
      if (request.method == 'POST') {
        return response({
          'id': 'm-2',
          'body': 'كلمني على •••',
          'notice': 'اتشالت من الرسالة: رقم موبايل',
          'createdAt': DateTime.now().toIso8601String(),
        }, 201);
      }
      return response({'items': []}, 200);
    });
    await tester.pumpWidget(app(ConversationScreen(api: api, vendorId: 'v-1')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('conversation-draft')),
      'كلمني على 01012345678',
    );
    await tester.tap(find.text('إرسال'));
    await tester.pumpAndSettle();
    expect(find.text('اتشالت من الرسالة: رقم موبايل'), findsOneWidget);
  });
}
