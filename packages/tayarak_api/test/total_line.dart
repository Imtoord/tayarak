import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/ui.dart';

/// The bill's last line: these words at its start and this amount at its end, in one row.
Finder totalLine(String words, String amount) => find.byWidgetPredicate(
  (w) => w is KvRow && w.total && w.label == words && w.value.contains(amount),
  description: 'the total line «$words» $amount',
);
