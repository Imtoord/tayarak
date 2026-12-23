import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/splash.dart';
import 'package:tayarak_api/ui.dart';

Widget host(Widget child, {bool still = false}) => MaterialApp(
  home: MediaQuery(
    data: MediaQueryData(size: const Size(400, 800), disableAnimations: still),
    child: child,
  ),
);

void main() {
  testWidgets(
    'builds the app underneath at once, then fades away and leaves only the app',
    (tester) async {
      await tester.pumpWidget(
        host(
          const TayarakSplash(
            colors: SplashColors.customer,
            tagline: 'طلباتك، بكل عناية',
            child: Text('home'),
          ),
        ),
      );
      // The app's first screen is already built (its first reads are not delayed by the animation).
      expect(find.text('home'), findsOneWidget);
      expect(find.bySemanticsLabel('طيارك'), findsOneWidget);
      expect(find.byType(IgnorePointer), findsWidgets);
      await tester.pump(const Duration(milliseconds: 1200));
      expect(find.bySemanticsLabel('طيارك'), findsOneWidget);
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('طيارك'), findsNothing);
      expect(find.text('home'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('with reduced motion it skips the animation and only fades', (
    tester,
  ) async {
    await tester.pumpWidget(
      host(
        const TayarakSplash(
          colors: SplashColors.rider,
          tagline: 'كل مشوار، في أمان',
          child: Text('trip'),
        ),
        still: true,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 450));
    await tester.pump();
    expect(find.bySemanticsLabel('طيارك'), findsNothing);
    expect(find.text('trip'), findsOneWidget);
  });

  for (final (name, page) in <(String, Widget)>[
    ('no app bar', const Scaffold(body: Text('home'))),
    ('an app bar', Scaffold(appBar: AppBar(), body: const Text('home'))),
  ]) {
    testWidgets('$name: the phone\'s bars are the brand\'s, then the app\'s', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          builder: (_, child) => AnnotatedRegion<SystemUiOverlayStyle>(
            value: tayarakSystemBars,
            child: child!,
          ),
          home: TayarakSplash(
            colors: SplashColors.customer,
            tagline: 'طلباتك، بكل عناية',
            child: page,
          ),
        ),
      );
      await tester.pump();
      final brand = SystemChrome.latestStyle!;
      expect(brand.systemNavigationBarColor, tayarakRed);
      expect(brand.statusBarIconBrightness, Brightness.light);
      await tester.pumpAndSettle();
      final app = SystemChrome.latestStyle!;
      expect(app.statusBarColor, const Color(0x00000000));
      expect(app.statusBarIconBrightness, Brightness.dark);
      expect(app.systemNavigationBarColor, tayarakSurface);
      expect(app.systemNavigationBarIconBrightness, Brightness.dark);
    });
  }
}
