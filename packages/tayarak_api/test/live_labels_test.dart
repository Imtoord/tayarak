import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  test(
    'a one-shop order reads in the singular, several shops in the plural',
    () {
      expect(liveStatusLabel('PENDING_CONFIRMATION', 1), 'مستني المحل');
      expect(liveStatusLabel('CONFIRMED', 1), 'المحل قبل');
      expect(liveStatusLabel('PENDING_CONFIRMATION', 2), 'مستني المحلات');
      expect(liveStatusLabel('CONFIRMED', 3), 'المحلات قبلت');
      expect(liveStatusLabel('OUT_FOR_DELIVERY', 1), 'في الطريق ليك');
      expect(liveStatusLabel('SOMETHING_NEW', 1), 'SOMETHING_NEW');
      appLanguage.value = AppLanguage.en;
      expect(
        liveStatusLabel('PENDING_CONFIRMATION', 1),
        'Waiting for the shop',
      );
    },
  );
}
