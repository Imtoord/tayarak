import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';

Future<String?> check(
  WidgetTester tester,
  String text, {
  required bool fresh,
}) async {
  final form = GlobalKey<FormState>(),
      controller = TextEditingController(text: text);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: Form(
          key: form,
          child: PasswordField(controller, fresh: fresh),
        ),
      ),
    ),
  );
  form.currentState!.validate();
  await tester.pump();
  final error = find.textContaining('على الأقل');
  return error.evaluate().isEmpty
      ? null
      : (error.evaluate().first.widget as Text).data;
}

void main() {
  tearDown(() => newPasswordMinimum = 15);

  testWidgets(
    'a new password needs 15 characters unless the app allows 8 (D10)',
    (tester) async {
      expect(
        await check(tester, 'Nile2024', fresh: true),
        'كلمة المرور لازم تكون 15 حرف على الأقل',
      );
      newPasswordMinimum = 8;
      expect(await check(tester, 'Nile2024', fresh: true), isNull);
      expect(
        await check(tester, 'Nile202', fresh: true),
        'كلمة المرور 8 حروف على الأقل',
      );
      expect(
        find.text('8 حروف أو أكتر، وبلاش أرقام ورا بعض زي 12345678.'),
        findsOneWidget,
      );
    },
  );

  testWidgets('signing in accepts any password of 8 characters or more', (
    tester,
  ) async {
    expect(await check(tester, 'Nile2024', fresh: false), isNull);
    expect(
      await check(tester, 'short', fresh: false),
      'كلمة المرور 8 حروف على الأقل',
    );
  });
}
