import 'l10n.dart';
import 'tayarak_api.dart';

int parseFundingEgp(String input) {
  final normalized = input
      .trim()
      .replaceAllMapped(RegExp('[\u0660-\u0669\u06f0-\u06f9]'), (m) {
        final c = m[0]!.codeUnitAt(0);
        return '${c >= 0x6f0 ? c - 0x6f0 : c - 0x660}';
      })
      .replaceAll('\u066b', '.');
  if (!RegExp(r'^\d{1,8}(?:\.\d{1,2})?$').hasMatch(normalized)) {
    throw ApiException(
      400,
      tr('اكتب جنيه وقروش لحد رقمين بعد العلامة، بدون فواصل آلاف.'),
    );
  }
  final p = normalized.split('.');
  final value =
      int.parse(p[0]) * 100 +
      int.parse(p.length == 1 ? '0' : p[1].padRight(2, '0'));
  if (value > 2147483647) {
    throw ApiException(400, tr('المبلغ أكبر من الحد المدعوم.'));
  }
  return value;
}
