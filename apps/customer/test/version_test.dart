import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_customer/connected_customer.dart';

void main() {
  test(
    'the version the settings screen shows is the version this build ships',
    () {
      final pubspec = File('pubspec.yaml').readAsStringSync();
      final line = pubspec
          .split('\n')
          .firstWhere((row) => row.startsWith('version:'));
      expect(line.split(':').last.trim(), appVersion);
    },
  );
}
