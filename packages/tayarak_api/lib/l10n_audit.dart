/// For tests only: finds Arabic text that would stay Arabic in English (roadmap F6.5). Each app and this package run
/// it over their own `lib` folder, so a new screen cannot ship half translated.
library;

import 'dart:io';

final _arabic = RegExp(r'[\u0600-\u06FF]');
final _placeholder = RegExp(r'\{(\w+)\}');

class L10nProblem {
  const L10nProblem(this.file, this.line, this.kind, this.text);
  final String file;
  final int line;

  /// unwrapped (not passed straight to tr), interpolated (uses $ instead of a {placeholder}) or untranslated.
  final String kind;
  final String text;
  @override
  String toString() => '$file:$line $kind: $text';
}

class _Literal {
  _Literal(this.start, this.line, this.text);
  final int start, line;
  final String text;
}

/// String literals of a Dart source, with comments skipped. Adjacent literals are reported separately.
List<_Literal> _literals(String s) {
  final out = <_Literal>[];
  var i = 0, line = 1;
  while (i < s.length) {
    final c = s[i];
    if (c == '\n') {
      line++;
      i++;
    } else if (s.startsWith('//', i)) {
      while (i < s.length && s[i] != '\n') {
        i++;
      }
    } else if (s.startsWith('/*', i)) {
      final end = s.indexOf('*/', i + 2);
      final stop = end < 0 ? s.length : end + 2;
      line += '\n'.allMatches(s.substring(i, stop)).length;
      i = stop;
    } else if (c == "'" || c == '"') {
      final raw = i > 0 && s[i - 1] == 'r';
      final quote = s.startsWith(c * 3, i) ? c * 3 : c;
      final start = raw ? i - 1 : i, from = line;
      var j = i + quote.length;
      final text = StringBuffer();
      while (j < s.length && !s.startsWith(quote, j)) {
        if (!raw && s[j] == r'\' && j + 1 < s.length) {
          text.write(s.substring(j, j + 2));
          j += 2;
          continue;
        }
        if (s[j] == '\n') line++;
        text.write(s[j]);
        j++;
      }
      out.add(_Literal(start, from, text.toString()));
      i = j + quote.length;
    } else {
      i++;
    }
  }
  return out;
}

bool _wrapped(String source, int start) {
  final before = source.substring(0, start).trimRight();
  for (final call in const ['tr(', 'keepArabic(']) {
    if (!before.endsWith(call)) continue;
    final at = before.length - call.length;
    if (at == 0 || !RegExp(r'[\w$.]').hasMatch(before[at - 1])) return true;
  }
  return false;
}

bool _interpolates(String text) {
  for (var k = 0; k < text.length; k++) {
    if (text[k] == r'\') {
      k++;
    } else if (text[k] == r'$') {
      return true;
    }
  }
  return false;
}

/// Problems in the Dart files under [dirs], judged against [english]. Files whose name starts with `en_` or ends
/// with `l10n_en.dart` are the English maps themselves and are skipped.
List<L10nProblem> auditArabicText(
  List<String> dirs,
  Map<String, String> english,
) {
  final problems = <L10nProblem>[];
  for (final dir in dirs) {
    final files =
        Directory(dir)
            .listSync(recursive: true)
            .whereType<File>()
            .where((f) => f.path.endsWith('.dart'))
            .toList()
          ..sort((a, b) => a.path.compareTo(b.path));
    for (final file in files) {
      final name = file.uri.pathSegments.last;
      if (name.startsWith('en_') || name.endsWith('l10n_en.dart')) continue;
      final source = file.readAsStringSync().replaceAll('\r\n', '\n');
      final path = file.path.replaceAll(r'\', '/');
      for (final lit in _literals(source)) {
        if (!_arabic.hasMatch(lit.text)) continue;
        if (_interpolates(lit.text)) {
          problems.add(L10nProblem(path, lit.line, 'interpolated', lit.text));
        } else if (!_wrapped(source, lit.start)) {
          problems.add(L10nProblem(path, lit.line, 'unwrapped', lit.text));
        } else if (source.substring(0, lit.start).trimRight().endsWith('tr(') &&
            !english.containsKey(lit.text)) {
          problems.add(L10nProblem(path, lit.line, 'untranslated', lit.text));
        }
      }
    }
  }
  return problems;
}

/// Problems in the English map itself: Arabic left in a value, or placeholders that differ from the key's.
List<String> auditEnglishMap(Map<String, String> english) => [
  for (final MapEntry(:key, :value) in english.entries) ...[
    if (value.trim().isEmpty) 'empty English for: $key',
    if (_arabic.hasMatch(value)) 'Arabic left in English for: $key',
    if (_names(key) != _names(value))
      'placeholders differ for: $key (${_names(key)} vs ${_names(value)})',
  ],
];

String _names(String text) =>
    (_placeholder.allMatches(text).map((m) => m[1]!).toSet().toList()..sort())
        .join(',');
