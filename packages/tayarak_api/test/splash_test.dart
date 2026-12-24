import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/splash.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

Widget host(Widget child, {bool still = false}) => MaterialApp(
  home: MediaQuery(
    data: MediaQueryData(size: const Size(400, 800), disableAnimations: still),
    child: child,
  ),
);

/// A page that says when it is made and when it is thrown away.
class _Counted extends StatefulWidget {
  const _Counted({required this.made, required this.dropped});
  final VoidCallback made, dropped;
  @override
  State<_Counted> createState() => _CountedState();
}

class _CountedState extends State<_Counted> {
  @override
  void initState() {
    super.initState();
    widget.made();
  }

  @override
  void dispose() {
    widget.dropped();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => const Text('home');
}

/// A home like the ones of both apps: it owns its client and closes it, and shows [SessionStart] until the service has
/// answered for the session kept on the phone.
class _Home extends StatefulWidget {
  const _Home({required this.open});
  final TayarakApi Function() open;
  @override
  State<_Home> createState() => _HomeState();
}

class _HomeState extends State<_Home> {
  late final TayarakApi api = widget.open();
  Identity? me;
  bool answered = false;

  @override
  void dispose() {
    api.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: answered
        ? Text(me == null ? 'signed out' : 'signed in')
        : SessionStart(
            api: api,
            role: 'CUSTOMER',
            onDone: (found) => setState(() {
              me = found;
              answered = true;
            }),
          ),
  );
}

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

  for (final still in [false, true]) {
    testWidgets(
      'the page under the picture stays the same page when the picture ends${still ? ', with reduced motion too' : ''}',
      (tester) async {
        var made = 0, dropped = 0;
        await tester.pumpWidget(
          host(
            TayarakSplash(
              colors: SplashColors.customer,
              tagline: 'طلباتك، بكل عناية',
              child: _Counted(made: () => made++, dropped: () => dropped++),
            ),
            still: still,
          ),
        );
        await tester.pumpAndSettle();
        expect(find.bySemanticsLabel('طيارك'), findsNothing);
        expect(find.text('home'), findsOneWidget);
        expect((made, dropped), (1, 0));
      },
    );
  }

  testWidgets(
    'a session renewal that outlasts the picture is asked once, and the person stays signed in',
    (tester) async {
      final first = 'R' * 43, second = 'S' * 43;
      final store = MemorySessionStore()..value = first;
      var renewals = 0, current = first;
      http.Response json(Object? body, [int status = 200]) => http.Response(
        jsonEncode(body),
        status,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
      final service = MockClient((request) async {
        if (!request.url.path.endsWith('auth/refresh')) {
          return json({'id': 'u1', 'displayName': 'عميل', 'role': 'CUSTOMER'});
        }
        renewals++;
        final sent = (jsonDecode(request.body) as Map)['refreshToken'];
        if (sent != current) return json({}, 401);
        // The service swaps the token when the request reaches it; its answer is on the way for 3 seconds.
        current = second;
        await Future<void>.delayed(const Duration(seconds: 3));
        return json({
          'accessToken': 'A' * 43,
          'refreshToken': second,
          'expiresAt': DateTime.now()
              .add(const Duration(minutes: 15))
              .toUtc()
              .toIso8601String(),
        });
      });
      await tester.pumpWidget(
        host(
          TayarakSplash(
            colors: SplashColors.customer,
            tagline: 'طلباتك، بكل عناية',
            child: _Home(
              open: () => TayarakApi(
                base: Uri.parse('http://127.0.0.1:3001/api/'),
                transport: service,
                store: store,
              ),
            ),
          ),
        ),
      );
      for (var half = 0; half < 8; half++) {
        await tester.pump(const Duration(milliseconds: 500));
      }
      expect(find.bySemanticsLabel('طيارك'), findsNothing);
      expect(renewals, 1);
      expect(find.text('signed in'), findsOneWidget);
      expect(store.value, second);
      await tester.pumpWidget(const SizedBox());
    },
  );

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
