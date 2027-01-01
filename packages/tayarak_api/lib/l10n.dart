/// Arabic and English for the customer and Rider apps (roadmap F6.5, F10.12).
///
/// The Arabic text is the key. Code writes `tr('مقفول دلوقتي')`; in English the text comes from the English maps that
/// the package and each app register, and in Arabic it is returned as written. Variable parts are named
/// placeholders, never Dart interpolation: `tr('بيفتح {day} {time}', {'day': day, 'time': time})`, so that the key
/// is a fixed string the English map can hold.
///
/// Arabic stays the default. A choice made in the app is kept on the phone. Changing it rebuilds the whole app
/// (see [LanguageScope]), so text computed outside a build also follows; for the same reason, never keep the result
/// of [tr] in a top-level or static `final` (use a getter).
library;

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:material_ui/material_ui.dart';

import 'l10n/design_v5.dart';
import 'l10n/en_a.dart';
import 'l10n/en_b.dart';
import 'l10n/en_c.dart';
import 'l10n/en_h.dart';
import 'l10n/en_j.dart';
import 'l10n/en_k.dart';
import 'l10n/en_r.dart';

enum AppLanguage { ar, en }

/// The language on screen now. Tests may set it directly.
final appLanguage = ValueNotifier<AppLanguage>(AppLanguage.ar);

bool get isEnglish => appLanguage.value == AppLanguage.en;
Locale get appLocale => Locale(appLanguage.value.name);
TextDirection get appTextDirection =>
    isEnglish ? TextDirection.ltr : TextDirection.rtl;
const supportedAppLocales = [Locale('ar'), Locale('en')];

final Map<String, String> _english = {
  ...enA,
  ...enB,
  ...enC,
  ...enH,
  ...enJ,
  ...enK,
  ...enR,
};

/// Adds an app's own English texts (each app calls this once at start).
void addEnglish(Map<String, String> texts) => _texts.addAll(texts);

/// The same map with the design-v5 screens' English (l10n/design_v5.dart) joined to it, the first time a text is
/// asked for or added; an app's own texts always come after both.
final Map<String, String> _texts = _english..addAll(enV5);

/// Every English text known now; for tests.
Map<String, String> get englishTexts => Map.unmodifiable(_texts);

/// The text in the current language. [arabic] must be a fixed string; see the library comment.
String tr(String arabic, [Map<String, Object?> args = const {}]) {
  var text = isEnglish ? (_texts[arabic] ?? arabic) : arabic;
  args.forEach((name, value) => text = text.replaceAll('{$name}', '$value'));
  return text;
}

/// Wraps a name or other text from the data (shop, product, person) in a first-strong isolate, so it keeps its own
/// direction inside a sentence of the other language and does not reorder the punctuation around it.
String isolate(String text) => '\u2068$text\u2069';

/// Joins names from the data with the language's comma, each one isolated (see [isolate]).
String joinNames(Iterable<String> names) => names.map(isolate).join(tr('، '));

/// Marks text that is the same in both languages on purpose, such as the name of the other language on the switch.
String keepArabic(String text) => text;

/// Remembers the choice on Android (Keystore-backed storage, like the session). Elsewhere nothing is kept and the
/// app starts in Arabic.
class LanguageStore {
  static const _storage = FlutterSecureStorage();
  static const _key = 'tayarak.language';
  static bool get _kept =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Sets [appLanguage] from the phone; Arabic when nothing (or nothing readable) is kept.
  static Future<void> load() async {
    if (!_kept) return;
    try {
      final saved = await _storage.read(key: _key);
      appLanguage.value = saved == 'en' ? AppLanguage.en : AppLanguage.ar;
    } on Exception {
      appLanguage.value = AppLanguage.ar;
    }
  }

  static Future<void> choose(AppLanguage language) async {
    appLanguage.value = language;
    if (!_kept) return;
    try {
      await _storage.write(key: _key, value: language.name);
    } on Exception {
      /* Not kept: the app starts in Arabic next time. */
    }
  }
}

/// Rebuilds [builder]'s whole tree when the language changes; the app opens again at its first screen.
class LanguageScope extends StatelessWidget {
  const LanguageScope({super.key, required this.builder});
  final Widget Function(BuildContext context, AppLanguage language) builder;
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<AppLanguage>(
    valueListenable: appLanguage,
    builder: (context, language, _) => KeyedSubtree(
      key: ValueKey(language),
      child: builder(context, language),
    ),
  );
}

/// A small button that switches to the other language. Its label is always written in that other language.
class LanguageSwitch extends StatelessWidget {
  const LanguageSwitch({super.key});
  @override
  Widget build(BuildContext context) => TextButton(
    key: const ValueKey('language-switch'),
    onPressed: () =>
        LanguageStore.choose(isEnglish ? AppLanguage.ar : AppLanguage.en),
    // The label is in the other language, so a screen reader is told which one.
    child: Text(
      isEnglish ? keepArabic('عربي') : 'English',
      locale: isEnglish ? const Locale('ar') : const Locale('en'),
    ),
  );
}
