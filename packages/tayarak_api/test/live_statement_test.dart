import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

void main() {
  test('asks for a week or a calendar month, never both (FIN-02)', () async {
    final asked = <Map<String, String>>[];
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        if (request.url.path.endsWith('login')) {
          return json({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        }
        if (request.url.path.endsWith('auth/me')) {
          return json({'id': 'me', 'role': 'RIDER', 'displayName': 'تجريبي'});
        }
        asked.add(request.url.queryParameters);
        final month = request.url.queryParameters.containsKey('monthOf');
        return json({
          'period': month ? 'MONTH' : 'WEEK',
          'periodStart': '2026-11-30T22:00:00.000Z',
          'periodEnd': '2026-12-31T22:00:00.000Z',
          'rows': [],
          'position': {'net_cash_piasters': 0},
        });
      }),
    );
    await api.login(
      '+10000000000',
      'synthetic password',
      requiredRole: 'RIDER',
    );
    expect((await api.liveStatement(monthOf: '2026-12')).monthly, isTrue);
    expect((await api.liveStatement(weekOf: '2026-12-07')).monthly, isFalse);
    expect(asked, [
      {'monthOf': '2026-12'},
      {'weekOf': '2026-12-07'},
    ]);
    expect(
      () => api.liveStatement(weekOf: '2026-12-07', monthOf: '2026-12'),
      throwsArgumentError,
    );
  });

  test('reads the overdue commission state, and treats an older service as not overdue', () {
    Json base(Object? due) => {
      'period': 'WEEK',
      'periodStart': '2026-11-30T22:00:00.000Z',
      'periodEnd': '2026-12-07T22:00:00.000Z',
      'rows': [],
      'position': {'net_cash_piasters': 0},
      'commissionDue': ?due,
    };
    final overdue = LiveStatement.fromJson(
      base({'dueDays': 3, 'oldestUnpaidAt': null, 'overdue': true}),
    );
    expect(overdue.commissionOverdue, isTrue);
    expect(overdue.commissionDueDays, 3);
    expect(LiveStatement.fromJson(base(null)).commissionOverdue, isFalse);
    // No unpaid delivery, or no due days: no date.
    expect(overdue.commissionDueBy, isNull);
    expect(
      LiveStatement.fromJson(
        base({
          'dueDays': null,
          'oldestUnpaidAt': '2026-12-01T10:00:00.000Z',
          'overdue': false,
        }),
      ).commissionDueBy,
      isNull,
    );
    expect(LiveStatement.fromJson(base(null)).commissionDueBy, isNull);
  });

  test(
    'the oldest unpaid delivery plus the due days is the day it falls due',
    () {
      final s = LiveStatement.fromJson({
        'period': 'WEEK',
        'periodStart': '2026-11-30T22:00:00.000Z',
        'periodEnd': '2026-12-07T22:00:00.000Z',
        'rows': [],
        'position': {'net_cash_piasters': 0},
        'commissionDue': {
          'dueDays': 3,
          'oldestUnpaidAt': '2026-12-01T10:00:00.000Z',
          'overdue': false,
        },
      });
      expect(s.commissionDueBy, DateTime.utc(2026, 12, 4, 10));
    },
  );
}
