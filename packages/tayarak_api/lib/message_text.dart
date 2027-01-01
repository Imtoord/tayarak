import 'dart:async';

import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'l10n.dart';

/// A phone number inside a message: where it is written, and what the phone dials.
typedef PhoneInText = ({int start, int end, String dial});

/// An Egyptian mobile (01…, +20 1…, 0020 1…), an Egyptian landline with its code, or any number with a country code.
/// Spaces and dashes between the digits are allowed. A longer run of digits (a card, a national ID) is not a phone.
final _phone = RegExp(
  r'(?<![\d+])(?:'
  r'(?:(?:\+|00)?20[ -]?0?|0)1[0125](?:[ -]?\d){8}'
  r'|0[2-9](?:[ -]?\d){8}'
  r'|(?:\+|00)[1-9](?:[ -]?\d){7,13}'
  r')(?!\d)',
);

/// Arabic and Persian digits as Latin ones, letter for letter, so places in the text stay the same.
String _latinDigits(String value) => String.fromCharCodes([
  for (final c in value.codeUnits)
    if (c >= 0x0660 && c <= 0x0669)
      c - 0x0660 + 0x30
    else if (c >= 0x06F0 && c <= 0x06F9)
      c - 0x06F0 + 0x30
    else
      c,
]);

List<PhoneInText> phonesIn(String message) => [
  for (final match in _phone.allMatches(_latinDigits(message)))
    (start: match.start, end: match.end, dial: _dial(match[0]!)),
];

String _dial(String written) {
  var number = written.replaceAll(RegExp('[ -]'), '');
  if (number.startsWith('00')) number = '+${number.substring(2)}';
  if (number.startsWith('20')) number = '+$number';
  // +20 010… is typed with the 0 that only a call inside Egypt has.
  return number.startsWith('+200') ? '+20${number.substring(4)}' : number;
}

/// A number as it is drawn inside Arabic words: left to right, or its parts would change places, and on one line.
String _drawn(String number) =>
    '\u2066${number.replaceAll(' ', '\u00A0')}\u2069';

/// [message] with its phone numbers drawn in order, where they are only read (an answered message).
String readablePhones(String message) {
  final out = StringBuffer();
  var at = 0;
  for (final phone in phonesIn(message)) {
    out
      ..write(message.substring(at, phone.start))
      ..write(_drawn(message.substring(phone.start, phone.end)));
    at = phone.end;
  }
  out.write(message.substring(at));
  return out.toString();
}

void _say(BuildContext context, String words) => ScaffoldMessenger.of(context)
  ..hideCurrentSnackBar()
  // Short: it stands over the newest message.
  ..showSnackBar(
    SnackBar(
      content: Text(words),
      duration: const Duration(milliseconds: 1500),
    ),
  );

/// Opens the phone's dialer with [number] written in it. The person presses call.
Future<void> dialPhone(BuildContext context, String number) async {
  var opened = false;
  try {
    opened = await launchUrl(Uri(scheme: 'tel', path: number));
  } catch (_) {}
  if (!opened && context.mounted) {
    _say(context, tr('مقدرناش نفتح الاتصال على الموبايل ده.'));
  }
}

Future<void> copyWords(BuildContext context, String words, String done) async {
  await Clipboard.setData(ClipboardData(text: words));
  if (context.mounted) _say(context, done);
}

const _share = MethodChannel('tayarak/share');

/// The phone's own share sheet (MainActivity). A phone without one gets the words copied instead.
Future<void> shareWords(BuildContext context, String words) async {
  try {
    await _share.invokeMethod<void>('text', words);
  } catch (_) {
    if (context.mounted) {
      await copyWords(
        context,
        words,
        tr('المشاركة مش متاحة هنا، فالرسالة اتنسخت.'),
      );
    }
  }
}

/// A message's words. A phone number in them is underlined, and a tap on it opens the dialer.
class MessageText extends StatefulWidget {
  const MessageText(
    this.message, {
    super.key,
    required this.style,
    required this.linkColor,
  });
  final String message;
  final TextStyle style;
  final Color linkColor;
  @override
  State<MessageText> createState() => _MessageTextState();
}

class _MessageTextState extends State<MessageText> {
  List<PhoneInText> phones = const [];
  List<TapGestureRecognizer> taps = const [];

  @override
  void initState() {
    super.initState();
    _read();
  }

  @override
  void didUpdateWidget(MessageText old) {
    super.didUpdateWidget(old);
    if (old.message != widget.message) {
      _release();
      _read();
    }
  }

  @override
  void dispose() {
    _release();
    super.dispose();
  }

  void _release() {
    for (final tap in taps) {
      tap.dispose();
    }
  }

  void _read() {
    phones = phonesIn(widget.message);
    taps = [
      for (final phone in phones)
        TapGestureRecognizer()
          ..onTap = () => unawaited(dialPhone(context, phone.dial)),
    ];
  }

  @override
  Widget build(BuildContext context) {
    if (phones.isEmpty) return Text(widget.message, style: widget.style);
    final spans = <InlineSpan>[];
    var at = 0;
    for (final (i, phone) in phones.indexed) {
      final written = widget.message.substring(phone.start, phone.end);
      spans
        ..add(TextSpan(text: widget.message.substring(at, phone.start)))
        ..add(
          TextSpan(
            text: _drawn(written),
            semanticsLabel: tr('اتصل بـ {phone}', {'phone': written}),
            recognizer: taps[i],
            style: TextStyle(
              color: widget.linkColor,
              fontWeight: FontWeight.w700,
              decoration: TextDecoration.underline,
              decorationColor: widget.linkColor,
            ),
          ),
        );
      at = phone.end;
    }
    spans.add(TextSpan(text: widget.message.substring(at)));
    return Text.rich(TextSpan(children: spans), style: widget.style);
  }
}
