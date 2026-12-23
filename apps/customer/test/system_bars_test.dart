import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/main.dart';

void main() {
  testWidgets('no grey strip over the page, and a white one under it', (
    tester,
  ) async {
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((_) async => http.Response('{}', 503)),
    );
    addTearDown(api.close);
    await tester.pumpWidget(TayarakCustomer(client: api));
    // The banners turn by themselves, so the page never settles.
    await tester.pump(const Duration(seconds: 3));
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    final bars = SystemChrome.latestStyle!;
    expect(bars.statusBarColor, const Color(0x00000000));
    expect(bars.statusBarIconBrightness, Brightness.dark);
    expect(bars.systemNavigationBarColor, tayarakSurface);
    expect(bars.systemNavigationBarIconBrightness, Brightness.dark);
    await tester.pumpWidget(const SizedBox());
  });
}
