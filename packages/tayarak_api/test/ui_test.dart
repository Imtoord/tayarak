// The design-v5 parts every screen shares (lib/ui.dart): what they do, not how they look.
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/ui.dart';

Widget _app(Widget child, {double scale = 1}) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, page) => MediaQuery(
    data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
    child: Directionality(textDirection: TextDirection.rtl, child: page!),
  ),
  home: Scaffold(
    body: Padding(padding: const EdgeInsets.all(16), child: child),
  ),
);

void main() {
  testWidgets(
    'code boxes are one field: digits only, six at most, checked by the form',
    (tester) async {
      final form = GlobalKey<FormState>(), code = TextEditingController();
      addTearDown(code.dispose);
      await tester.pumpWidget(
        _app(
          Form(
            key: form,
            child: CodeBoxes(
              fieldKey: const ValueKey('code'),
              controller: code,
              validator: (value) => value?.length == 6 ? null : 'الكود 6 أرقام',
            ),
          ),
        ),
      );
      await tester.enterText(find.byKey(const ValueKey('code')), '12x34');
      await tester.pump();
      expect(code.text, '1234');
      expect(form.currentState!.validate(), isFalse);
      await tester.pump();
      expect(find.text('الكود 6 أرقام'), findsOneWidget);
      await tester.enterText(find.byKey(const ValueKey('code')), '12345678');
      await tester.pump();
      expect(code.text, '123456');
      expect(
        find.text('الكود 6 أرقام'),
        findsNothing,
        reason: 'the red words leave with the last digit',
      );
      // Whatever digits the keyboard writes.
      for (final typed in ['١٢٣٤٥٦', '۱۲۳۴۵۶']) {
        await tester.enterText(find.byKey(const ValueKey('code')), '');
        await tester.enterText(find.byKey(const ValueKey('code')), typed);
        await tester.pump();
        expect(code.text, '123456');
      }
      expect(form.currentState!.validate(), isTrue);
      await tester.pump();
      expect(find.text('الكود 6 أرقام'), findsNothing);
      // Each digit sits in its own box.
      for (final digit in ['1', '2', '3', '4', '5', '6']) {
        expect(find.text(digit), findsOneWidget);
      }
    },
  );

  test(
    'typed Arabic digits become 0-9, ٫ the decimal point, and the cursor stays',
    () {
      const typed = TextEditingValue(
        text: 'A٠٩۰۹٫5',
        selection: TextSelection.collapsed(offset: 3),
      );
      final value = latinDigits.formatEditUpdate(TextEditingValue.empty, typed);
      expect(value.text, 'A0909.5');
      expect(value.selection, typed.selection);
    },
  );

  testWidgets(
    'the segmented control and the pills are 48 high and report a tap',
    (tester) async {
      final handle = tester.ensureSemantics();
      var view = 'a', picked = '';
      await tester.pumpWidget(
        _app(
          StatefulBuilder(
            builder: (context, setState) => Column(
              children: [
                ViewSwitch<String>(
                  options: const [('a', 'محلات'), ('b', 'منتجات')],
                  value: view,
                  onChanged: (value) => setState(() => view = value),
                ),
                Wrap(
                  children: [
                    for (final label in ['ناقص', 'بايظ'])
                      ChoicePill(
                        label: label,
                        selected: picked == label,
                        onTap: () => setState(() => picked = label),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await tester.tap(find.text('منتجات'));
      await tester.pump();
      expect(view, 'b');
      await tester.tap(find.text('بايظ'));
      await tester.pump();
      expect(picked, 'بايظ');
      expect(
        tester
            .widget<ChoicePill>(find.widgetWithText(ChoicePill, 'بايظ'))
            .selected,
        isTrue,
      );
      handle.dispose();
    },
  );

  testWidgets(
    'the bar shows a back button only when there is somewhere to go back to',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          home: Builder(
            builder: (context) => Scaffold(
              appBar: tayarakBar(context, title: 'الأولى'),
              body: TextButton(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (context) => Scaffold(
                      appBar: tayarakBar(
                        context,
                        title: 'التانية',
                        subtitle: 'سطر تحت العنوان',
                      ),
                    ),
                  ),
                ),
                child: const Text('افتح'),
              ),
            ),
          ),
        ),
      );
      expect(find.byType(DiscButton), findsNothing);
      await tester.tap(find.text('افتح'));
      await tester.pumpAndSettle();
      expect(find.text('سطر تحت العنوان'), findsOneWidget);
      await tester.tap(find.byType(DiscButton));
      await tester.pumpAndSettle();
      expect(find.text('الأولى'), findsOneWidget);
      expect(find.text('التانية'), findsNothing);
    },
  );

  testWidgets('large words put an amount under its name, both whole', (
    tester,
  ) async {
    tester.view
      ..physicalSize = const Size(320, 640)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    const label = 'المنتجات', amount = '185.00 ج.م';
    Offset at(String text) => tester.getTopLeft(find.text(text));
    await tester.pumpWidget(_app(const KvRow(label, amount)));
    expect(at(label).dy, at(amount).dy);
    await tester.pumpWidget(_app(const KvRow(label, amount), scale: 2));
    expect(at(amount).dy, greaterThan(at(label).dy));
    final word = tester.renderObject<RenderParagraph>(find.text(label));
    expect(
      word.getBoxesForSelection(
        const TextSelection(baseOffset: 0, extentOffset: label.length),
      ),
      hasLength(1),
    );
  });

  testWidgets('the shared parts do not overflow at twice the text size', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1170, 2532);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    var retried = false;
    await tester.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        builder: (context, page) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: const TextScaler.linear(2)),
          child: Directionality(textDirection: TextDirection.rtl, child: page!),
        ),
        home: Builder(
          builder: (context) => Scaffold(
            appBar: tayarakBar(
              context,
              title: 'عنوان طويل جداً لشاشة من شاشات طيارك',
              subtitle: 'سطر تحت العنوان طويل برضه علشان نتأكد',
              besideTitle: const RatingBeside(average: '4.7', count: 12345),
            ),
            bottomNavigationBar: BottomBar(
              note: 'المحل هيأكّد الطلب الأول، وبعدها المندوب يتحرك.',
              child: FilledButton(onPressed: () {}, child: const Text('أكّد')),
            ),
            body: PageBody(
              children: [
                const ProgressBars(
                  total: 4,
                  done: 2,
                  labels: ['المحل وافق', 'بيتجهز', 'في الطريق', 'وصل'],
                ),
                const StepHeading('اكتب الكود', message: 'بعتناه على رقمك'),
                const GroupTitle('طلبات قبل كده'),
                const KvRow('خصم المحل على كل المنتجات', '2,469,135.00 ج.م'),
                const DashedLine(),
                const KvRow('هتدفع كاش', '2,469,135.00 ج.م', total: true),
                const Band(),
                const PersonRow(
                  name: 'محمود علي عبد الرحمن السيد',
                  subtitle: 'موتوسيكل',
                  rating: RatingBeside(average: '4.9', count: 512),
                ),
                const RouteLeg(
                  label: 'هنستلم الطرد منين؟',
                  text: 'البيت • شارع تجريبي طويل 125، الدور السابع',
                  more: true,
                ),
                const RouteLeg(text: 'شارع المحطة القديمة', destination: true),
                const Wrap(
                  children: [
                    StatusChip('مستني رد المحل', tone: Tone.warning),
                    StarLine(4),
                  ],
                ),
                const Hint('الرصيد بيتستخدم على الطلبات التجريبية بس دلوقتي.'),
                ErrorState(
                  message: 'اتأكد من النت وجرّب تاني',
                  onRetry: () => retried = true,
                ),
                const LoadingState(),
                LinkTile(
                  icon: Icons.delete_outline,
                  title: 'امسح حسابي',
                  subtitle: 'اسمك ورقمك وعناوينك بيتمسحوا',
                  danger: true,
                  onTap: () {},
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(tester.takeException(), isNull);
    // Down the whole list, so every part is laid out once.
    for (var i = 0; i < 8; i++) {
      await tester.drag(find.byType(Scrollable).first, const Offset(0, -300));
      await tester.pump();
      expect(tester.takeException(), isNull);
    }
    await tester.ensureVisible(find.text('جرّب تاني'));
    await tester.pump();
    await tester.tap(find.text('جرّب تاني'));
    expect(retried, isTrue);
  });
}
