import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/l10n_audit.dart';
import 'package:tayarak_customer/l10n_en.dart';

void main() {
  setUpAll(() => addEnglish(customerEnglish));

  test('every Arabic text in the customer app is wrapped and translated', () {
    final problems = auditArabicText(['lib'], englishTexts);
    expect(
      problems.map((p) => '$p').toList(),
      isEmpty,
      reason: '${problems.length} problems',
    );
  });

  test(
    'the customer English map holds no Arabic and keeps every placeholder',
    () {
      expect(auditEnglishMap(customerEnglish), isEmpty);
    },
  );
}
