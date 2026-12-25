import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/live_signals.dart';
import 'package:tayarak_api/tayarak_api.dart';

void main() {
  late int reads;
  setUp(() => reads = 0);

  Widget app({
    Duration Function()? next,
    bool live = false,
    bool positions = false,
    bool Function()? idle,
    Future<void>? answer,
  }) => MaterialApp(
    home: _Page(
      read: () {
        reads++;
        return answer ?? Future.value();
      },
      next: next,
      live: live,
      positions: positions,
      idle: idle,
    ),
  );

  testWidgets(
    'reads while it is on screen, and at once when a page over it closes',
    (tester) async {
      await tester.pumpWidget(app());
      await tester.pump();
      await tester.pump(const Duration(seconds: 15));
      expect(reads, 1);

      final page = tester.state<NavigatorState>(find.byType(Navigator));
      page.push(MaterialPageRoute<void>(builder: (_) => const Text('فوقها')));
      await tester.pumpAndSettle();
      await tester.pump(const Duration(minutes: 1));
      expect(reads, 1, reason: 'covered');

      page.pop();
      await tester.pumpAndSettle();
      expect(reads, 2, reason: 'the customer is back');
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 1));
      expect(reads, 2, reason: 'gone');
    },
  );

  testWidgets('waits as long as it is told before each read', (tester) async {
    var wait = const Duration(seconds: 10);
    await tester.pumpWidget(app(next: () => wait));
    await tester.pump();
    wait = const Duration(seconds: 30);
    await tester.pump(const Duration(seconds: 10));
    expect(reads, 1);
    await tester.pump(const Duration(seconds: 20));
    expect(reads, 1);
    await tester.pump(const Duration(seconds: 10));
    expect(reads, 2);
    await tester.pumpWidget(const SizedBox());
  });

  group('with the open line', () {
    late _Line line;
    setUp(() => LiveSignals.current = line = _Line());
    tearDown(() => LiveSignals.current = null);

    testWidgets('reads when the service says so, and hardly by itself', (
      tester,
    ) async {
      await tester.pumpWidget(app(live: true));
      await tester.pump(const Duration(seconds: 90));
      expect(reads, 0);
      line.told.add(const LiveSignal());
      await tester.pump();
      expect(reads, 1);
      line.told.add(const LiveSignal(position: true));
      await tester.pump();
      expect(reads, 1, reason: 'a Rider who moved is not for this screen');
      await tester.pump(KeepFresh.whileLive);
      expect(reads, 2, reason: 'the safety net');
      // The line is down: as before there was one.
      line.connected = false;
      await tester.pump(const Duration(seconds: 15));
      expect(reads, 3);
      await tester.pumpWidget(const SizedBox());
      line.told.add(const LiveSignal());
      await tester.pump();
      expect(reads, 3);
    });

    testWidgets('a map also reads when the Rider moved', (tester) async {
      await tester.pumpWidget(app(live: true, positions: true));
      line.told.add(const LiveSignal(position: true));
      await tester.pump();
      expect(reads, 1);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
      'a change under a dialog or an action is read at the next tick',
      (tester) async {
        var idle = true;
        await tester.pumpWidget(app(live: true, idle: () => idle));
        await tester.pump();
        showDialog<void>(
          context: tester.element(find.text('تحت')),
          builder: (_) => const Text('سؤال'),
        ).ignore();
        await tester.pumpAndSettle();
        line.told.add(const LiveSignal());
        await tester.pump(const Duration(seconds: 20));
        expect(reads, 0, reason: 'the dialog is open');
        tester.state<NavigatorState>(find.byType(Navigator)).pop();
        await tester.pumpAndSettle();
        await tester.pump(const Duration(seconds: 15));
        expect(reads, 1);
        idle = false;
        line.told.add(const LiveSignal());
        await tester.pump(const Duration(seconds: 20));
        expect(reads, 1, reason: 'the screen is at work');
        idle = true;
        await tester.pump(const Duration(seconds: 15));
        expect(reads, 2);
        await tester.pump(const Duration(seconds: 45));
        expect(reads, 2, reason: 'nothing new');
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('a change during a read is read after it, once', (
      tester,
    ) async {
      final answer = Completer<void>();
      await tester.pumpWidget(app(live: true, answer: answer.future));
      for (var i = 0; i < 3; i++) {
        line.told.add(const LiveSignal());
      }
      await tester.pump();
      expect(reads, 1);
      answer.complete();
      await tester.pump();
      await tester.pump();
      expect(reads, 2);
      await tester.pumpWidget(const SizedBox());
    });
  });
}

class _Line implements LiveSignals {
  final told = StreamController<LiveSignal>.broadcast();
  @override
  Stream<LiveSignal> get signals => told.stream;
  @override
  bool connected = true;
  @override
  TayarakApi get api => throw UnimplementedError();
  @override
  void dispose() {}
}

class _Page extends StatefulWidget {
  const _Page({
    required this.read,
    this.next,
    this.live = false,
    this.positions = false,
    this.idle,
  });
  final bool Function()? idle;
  final Future<void> Function() read;
  final bool live, positions;
  final Duration Function()? next;
  @override
  State<_Page> createState() => _PageState();
}

class _PageState extends State<_Page> {
  late final KeepFresh fresh;
  @override
  void initState() {
    super.initState();
    fresh = KeepFresh(
      this,
      widget.read,
      next: widget.next,
      live: widget.live,
      positions: widget.positions,
      idle: widget.idle,
    );
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => const Scaffold(body: Text('تحت'));
}
