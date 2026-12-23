import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/main.dart';

void main() {
  testWidgets('no grey strip over the page, and a white one under it', (
    tester,
  ) async {
    await tester.pumpWidget(const RiderApp());
    await tester.pumpAndSettle();
    final bars = SystemChrome.latestStyle!;
    expect(bars.statusBarColor, const Color(0x00000000));
    expect(bars.statusBarIconBrightness, Brightness.dark);
    expect(bars.systemNavigationBarColor, tayarakSurface);
    expect(bars.systemNavigationBarIconBrightness, Brightness.dark);
    await tester.pumpWidget(const SizedBox());
  });
}
