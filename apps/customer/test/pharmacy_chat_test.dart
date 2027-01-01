import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/main.dart';

import 'connected_test.dart' show logged, response;

// «صيدليات» on the home page (owner, 17 and 24 December 2026; docs/production/PHARMACY_CHAT.md): the tile is always
// there and buying medicine stays off; where staff opened pharmacy chat, it lists the pharmacies to ask a question.

Future<TayarakApi> customer({required bool open}) => logged((
  http.Request r,
) async {
  final path = r.url.path;
  if (path.endsWith('/cart')) {
    return response({'id': 'c1', 'regionId': 'r1', 'version': 1, 'items': []});
  }
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'منطقة تجريبية'},
    ]);
  }
  if (path.endsWith('pharmacy-chats/pharmacies')) {
    return response({
      'open': open,
      'retentionDays': 30,
      'items': open
          ? [
              {
                'branchId': 'b1',
                'pharmacyName': 'صيدلية تجريبية',
                'branchLabel': 'فرع تجريبي',
                'addressText': '',
                'conversationId': null,
                'unread': 0,
              },
            ]
          : [],
    });
  }
  if (path.endsWith('/orders')) {
    return response({
      'items': [],
      'pageInfo': {'hasMore': false, 'nextCursor': null},
    });
  }
  return response({});
});

void phone(WidgetTester tester) {
  tester.view
    ..physicalSize = const Size(412, 2400)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  testWidgets('where pharmacy chat is open, «صيدليات» lists the pharmacies', (
    tester,
  ) async {
    phone(tester);
    final api = await customer(open: true);
    await tester.pumpWidget(MaterialApp(home: CustomerHome(client: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('صيدليات').first);
    await tester.pumpAndSettle();
    expect(find.byType(PharmacyListScreen), findsOneWidget);
    expect(find.text('كلّم الصيدلية'), findsOneWidget);
    // The conversation says what it is for, not the list.
    expect(find.textContaining('مش طلب دوا'), findsNothing);
  });

  testWidgets('where it is closed, pressing it says so', (tester) async {
    phone(tester);
    final api = await customer(open: false);
    await tester.pumpWidget(MaterialApp(home: CustomerHome(client: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('صيدليات').first);
    await tester.pumpAndSettle();
    expect(
      find.text(
        'الكلام مع الصيدليات لسه مش مفتوح في منطقة تجريبية. وشراء الأدوية من التطبيق مقفول لحد ما تخلص الموافقات القانونية.',
      ),
      findsOneWidget,
    );
    expect(find.byType(PharmacyListScreen), findsNothing);
  });
}
