/// Crash reports to Tayarak's own server (roadmap F6e). Off unless the build sets --dart-define=CRASH_REPORTS=true.
/// Nothing personal is sent: no account, session, address or position, and the text is scrubbed here and again on
/// the server (apps/api/src/telemetry/client-errors.ts).
library;

import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

const crashReportsEnabled = bool.fromEnvironment('CRASH_REPORTS');

String scrubReport(String value) => value
    .replaceAll(
      RegExp(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'),
      '[email]',
    )
    .replaceAll(
      RegExp(r'Bearer\s+[A-Za-z0-9._~+/=-]+', caseSensitive: false),
      'Bearer [token]',
    )
    .replaceAll(RegExp(r'\b[A-Za-z0-9_-]{32,}\b'), '[token]')
    .replaceAll(RegExp(r'[+]?\d[\d\s-]{7,}\d'), '[number]')
    .replaceAll(RegExp(r'-?\d{1,3}\.\d{4,}'), '[coordinate]');

/// Call first thing in main(). [base] is the API address the app already uses.
void installCrashReports({
  required Uri base,
  required String app,
  required String version,
}) {
  if (!crashReportsEnabled) return;
  var sent = 0;
  Future<void> send(Object error, StackTrace? stack) async {
    // A loop of failures sends five reports, not thousands.
    if (sent++ >= 5) {
      return;
    }
    try {
      await http
          .post(
            base.resolve('client-errors'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'app': app,
              'version': version,
              'platform': kIsWeb
                  ? 'web'
                  : defaultTargetPlatform == TargetPlatform.android
                  ? 'android'
                  : defaultTargetPlatform == TargetPlatform.iOS
                  ? 'ios'
                  : 'other',
              'message': scrubReport('${error.runtimeType}: $error')
                  .characters500,
              'stack': stack == null
                  ? null
                  : scrubReport(stack.toString()).characters8000,
            }),
          )
          .timeout(const Duration(seconds: 10));
    } on Object {
      /* A report that cannot be sent is dropped. */
    }
  }

  final previous = FlutterError.onError;
  FlutterError.onError = (details) {
    previous?.call(details);
    unawaited(send(details.exception, details.stack));
  };
  PlatformDispatcher.instance.onError = (error, stack) {
    unawaited(send(error, stack));
    return false;
  };
}

extension on String {
  String get characters500 => length > 500 ? substring(0, 500) : this;
  String get characters8000 => length > 8000 ? substring(0, 8000) : this;
}
