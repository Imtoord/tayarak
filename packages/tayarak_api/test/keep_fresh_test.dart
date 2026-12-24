import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/keep_fresh.dart';

void main() {
  late int reads;
  setUp(() => reads = 0);

  Widget app({Duration Function()? next}) => MaterialApp(
    home: _Page(read: () => reads++, next: next),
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
}

class _Page extends StatefulWidget {
  const _Page({required this.read, this.next});
  final VoidCallback read;
  final Duration Function()? next;
  @override
  State<_Page> createState() => _PageState();
}

class _PageState extends State<_Page> {
  late final KeepFresh fresh;
  @override
  void initState() {
    super.initState();
    fresh = KeepFresh(this, () async => widget.read(), next: widget.next);
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => const Scaffold(body: Text('تحت'));
}
