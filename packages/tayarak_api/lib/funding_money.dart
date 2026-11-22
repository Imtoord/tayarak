import 'tayarak_api.dart';

int parseFundingEgp(String input) {
  final normalized = input
      .trim()
      .replaceAllMapped(RegExp('[٠-٩۰-۹]'), (m) {
        final c = m[0]!.codeUnitAt(0);
        return '${c >= 0x6f0 ? c - 0x6f0 : c - 0x660}';
      })
      .replaceAll('٫', '.');
  if (!RegExp(r'^\d{1,8}(?:\.\d{1,2})?$').hasMatch(normalized)) {
    throw const ApiException(
      400,
      'اكتب جنيه وقروش لحد رقمين بعد العلامة، بدون فواصل آلاف.',
    );
  }
  final p = normalized.split('.');
  final value =
      int.parse(p[0]) * 100 +
      int.parse(p.length == 1 ? '0' : p[1].padRight(2, '0'));
  if (value > 2147483647) {
    throw const ApiException(400, 'المبلغ أكبر من الحد المدعوم.');
  }
  return value;
}
