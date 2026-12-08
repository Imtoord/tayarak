import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/l10n_audit.dart';

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  test('Arabic is the default and returns the key as written', () {
    expect(appLanguage.value, AppLanguage.ar);
    expect(
      tr('بيفتح {day} {time}', {'day': 'بكرة', 'time': '10:00'}),
      'بيفتح بكرة 10:00',
    );
  });

  test('English uses the map and fills the same placeholders', () {
    addEnglish({'تجربة {n}': 'Test {n}'});
    appLanguage.value = AppLanguage.en;
    expect(tr('تجربة {n}', {'n': 3}), 'Test 3');
    expect(appTextDirection, TextDirection.ltr);
    expect(appLocale, const Locale('en'));
  });

  test(
    'names from the data keep their own direction inside the other language',
    () {
      const fsi = '\u2068', pdi = '\u2069';
      expect(isolate('مخبز'), [fsi, 'مخبز', pdi].join());
      // Arabic comma in Arabic, an English comma in English, and every name isolated.
      expect(
        joinNames(['أ', 'ب']),
        [fsi, 'أ', pdi, '، ', fsi, 'ب', pdi].join(),
      );
      addEnglish({'، ': ', '});
      appLanguage.value = AppLanguage.en;
      expect(
        joinNames(['أ', 'B']),
        [fsi, 'أ', pdi, ', ', fsi, 'B', pdi].join(),
      );
    },
  );

  test('every Arabic text in this package is wrapped and translated', () {
    final problems = auditArabicText(['lib'], englishTexts);
    expect(
      problems.map((p) => '$p').toList(),
      isEmpty,
      reason: '${problems.length} problems',
    );
  });

  test('the English maps hold no Arabic and keep every placeholder', () {
    expect(auditEnglishMap(englishTexts), isEmpty);
  });
}
