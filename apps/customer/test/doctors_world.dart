import 'dart:convert';
import 'dart:io' show HttpDate;

import 'package:http/http.dart' as http;

import 'connected_test.dart' show response;

/// A service with doctors for the tests: it answers as apps/api/src/clinics/doctors.ts does, and keeps what the app
/// sends. It is Thursday 31 December 2026, 6 in the evening in Cairo.
class DoctorsWorld {
  DoctorsWorld({this.open = true});

  static final now = DateTime.utc(2026, 12, 31, 16);
  static const today = '2026-12-31';
  static const brother = 'p-brother', self = 'p-self', mother = 'p-mother';
  static const sameh = 'c-sameh', mona = 'c-mona', fathy = 'c-fathy';

  /// Whether staff opened clinics in this area; [gate] is the switch of the whole service.
  bool open, gate = true, pharmacies = true;

  /// A refusal that the next change of a booking gets, once.
  (int, String)? refuse;

  /// The answer is lost once: the change is made, and the app does not hear of it.
  bool loseAnswer = false;
  bool offline = false;

  final sent = <({String method, String path, Map body, String? key})>[];
  final asked = <Uri>[];
  final _done = <String, Object?>{};
  int _ids = 0;

  late final people = <Map<String, Object?>>[
    person(brother, 'SIBLING', 'محمود حسن', 1992),
  ];
  static Map<String, Object?> person(
    String id,
    String relation,
    String name,
    int year, {
    String sex = 'MALE',
    String? phone,
    int openBookings = 0,
  }) => {
    'id': id,
    'relation': relation,
    'name': name,
    'birthYear': year,
    'sex': sex,
    'phone': phone,
    'age': 2026 - year,
    'openBookings': openBookings,
  };

  static String _at(int hour, int minute, [String day = today]) =>
      DateTime.parse('${day}T00:00:00Z')
          .add(Duration(hours: hour - 2, minutes: minute))
          .toIso8601String();
  static Map<String, Object?> time(
    int hour,
    int minute, [
    String day = today,
  ]) => {
    'at': _at(hour, minute + 5, day),
    'from': _at(hour, minute, day),
    'to': _at(hour, minute + 30, day),
  };

  static Map<String, Object?> card(
    String id,
    String name,
    String specialty,
    String address,
    int exam,
    int followUp, {
    String mode = 'MIXED',
    int? meters,
  }) => {
    'id': id,
    'doctorName': name,
    'title': null,
    'specialty': specialty,
    'addressText': address,
    'examPricePiasters': exam,
    'followUpPricePiasters': followUp,
    'queueMode': mode,
    'image': null,
    'distanceMeters': meters,
  };

  final samehCard = card(
    sameh,
    'د. سامح عبد العظيم',
    'INTERNAL',
    'شارع الجمهورية، فوق صيدلية النور',
    15000,
    0,
  );

  /// How each clinic stands now; a test changes what it needs.
  late final doctors = <Map<String, Object?>>[
    {
      ...samehCard,
      'state': 'OPEN',
      'opensAt': _at(17, 0),
      'closesAt': _at(23, 0),
      'delayUntil': null,
      'booked': 7,
      'waiting': 3,
      'reopens': null,
    },
    {
      ...card(mona, 'د. منى السيد', 'PEDIATRICS', 'شارع المحطة', 20000, 5000),
      'state': 'LATE',
      'opensAt': _at(17, 0),
      'closesAt': _at(22, 0),
      'delayUntil': _at(19, 0),
      'booked': 11,
      'waiting': 0,
      'reopens': null,
    },
    {
      ...card(
        fathy,
        'د. فتحي جاد',
        'DENTAL',
        'ميدان الساعة',
        10000,
        2500,
        mode: 'WALK_IN',
      ),
      'state': 'CLOSED',
      'opensAt': null,
      'closesAt': null,
      'delayUntil': null,
      'booked': 0,
      'waiting': 0,
      'reopens': '2027-01-02',
    },
  ];

  /// The next two weeks: today is open, tomorrow is Friday, and Sunday is full.
  late final days = <Map<String, Object?>>[
    for (var i = 0; i <= 14; i++)
      () {
        final date = DateTime.utc(2026, 12, 31 + i);
        final day = date.toIso8601String().substring(0, 10);
        final state = date.weekday == DateTime.friday
            ? 'DAY_OFF'
            : i == 3
            ? 'FULL'
            : 'OPEN';
        return {
          'day': day,
          'state': state,
          'turnNumber': i == 0 ? 8 : 1 + i,
          'expected': state == 'OPEN'
              ? time(i == 0 ? 18 : 17, i == 0 ? 30 : 10 * (i % 3), day)
              : null,
          'followUp': {'allowed': false, 'reason': 'NO_EXAM', 'until': null},
        };
      }(),
  ];

  /// This person was examined lately: a follow-up until [until].
  void allowFollowUp(String until) {
    for (final day in days) {
      final allowed = (day['day']! as String).compareTo(until) <= 0;
      day['followUp'] = {
        'allowed': allowed,
        'reason': allowed ? null : 'EXPIRED',
        'until': allowed ? until : null,
      };
    }
  }

  late final bookings = <Map<String, Object?>>[];

  Map<String, Object?> booking(
    String id, {
    String personId = brother,
    String day = today,
    String status = 'CONFIRMED',
    int turn = 8,
    String visit = 'EXAM',
    int price = 15000,
    int ahead = 3,
    int? inside = 4,
    bool closedByClinic = false,
    bool cancelledByPatient = false,
    bool moved = false,
    bool canComplain = false,
    Map<String, Object?>? complaint,
    Map<String, Object?>? followUp,
  }) {
    final who = people.where((one) => one['id'] == personId).firstOrNull;
    final coming =
        const ['REQUESTED', 'CONFIRMED'].contains(status) &&
        day.compareTo(today) >= 0;
    final live = coming || const ['ARRIVED', 'IN_PROGRESS'].contains(status);
    return {
      'id': id,
      'code': 'A7K2Q9',
      'day': day,
      'turnNumber': turn,
      'status': status,
      'version': 1,
      'visitType': visit,
      'pricePiasters': price,
      'closedByClinic': closedByClinic,
      'cancelledByPatient': cancelledByPatient,
      'moved': moved,
      'person': who == null
          ? {
              'id': null,
              'name': 'محمود حسن',
              'relation': null,
              'sex': null,
              'phone': null,
            }
          : {
              for (final key in const [
                'id',
                'name',
                'relation',
                'sex',
                'phone',
              ])
                key: who[key],
            },
      'clinic': {
        ...samehCard,
        'phone': '+201000000111',
        'latitude': 27.5601,
        'longitude': 30.8102,
        'bookable': true,
      },
      'line': live
          ? {
              'insideTurn': day == today ? inside : null,
              'ahead': ahead,
              'expected': day == today ? time(19, 0) : time(17, 30, day),
              'delayUntil': null,
            }
          : null,
      'canCancel': coming,
      'canMove': coming || (closedByClinic && !moved),
      'canComplain': canComplain,
      'complaint': complaint,
      'followUp': followUp,
    };
  }

  bool _past(Map<String, Object?> one) =>
      !((one['day']! as String).compareTo(today) >= 0 &&
          (const [
                'REQUESTED',
                'CONFIRMED',
                'ARRIVED',
                'IN_PROGRESS',
              ].contains(one['status']) ||
              (one['closedByClinic'] == true && one['moved'] != true)));

  Object? _change(String method, List<String> path, Map body) {
    if (path[0] == 'people') {
      if (method == 'POST') {
        final id = 'p-new-${++_ids}';
        people.add(
          person(
            id,
            body['relation'] as String,
            body['name'] as String,
            body['birthYear'] as int,
            sex: body['sex'] as String,
            phone: body['phone'] as String?,
          ),
        );
        return {'id': id};
      }
      final at = people.indexWhere((one) => one['id'] == path[1]);
      if (method == 'DELETE') {
        if ((people[at]['openBookings']! as int) > 0 &&
            body['cancelBookings'] != true) {
          return (409, 'This person has a booking');
        }
        people.removeAt(at);
        return {'removed': true};
      }
      people[at] = person(
        path[1],
        body['relation'] as String,
        body['name'] as String,
        body['birthYear'] as int,
        sex: body['sex'] as String,
        phone: body['phone'] as String?,
        openBookings: people[at]['openBookings']! as int,
      );
      return {'id': path[1]};
    }
    if (path.length == 1) {
      final day = days.firstWhere((one) => one['day'] == body['day']);
      final id = 'b-new-${++_ids}';
      bookings.add(
        booking(
          id,
          personId: body['personId'] as String,
          day: body['day'] as String,
          status: 'REQUESTED',
          turn: day['turnNumber']! as int,
          visit: body['visitType'] as String,
          price: body['expectedPricePiasters'] as int,
        ),
      );
      return {'id': id};
    }
    final at = bookings.indexWhere((one) => one['id'] == path[1]);
    final old = bookings[at];
    if (path[2] == 'complaint') {
      bookings[at] = {
        ...old,
        'canComplain': false,
        'complaint': {
          'reason': body['reason'],
          'body': body['body'],
          'answer': null,
        },
      };
      return {'id': 'complaint-1'};
    }
    if (body['expectedVersion'] != old['version']) {
      return (409, 'The booking changed; refresh');
    }
    bookings[at] = {
      ...old,
      'status': 'CANCELLED',
      'version': 2,
      'cancelledByPatient': old['closedByClinic'] != true,
      'moved': path[2] == 'move',
      'line': null,
      'canCancel': false,
      'canMove': false,
    };
    if (path[2] == 'cancel') return {'id': old['id']};
    final day = days.firstWhere((one) => one['day'] == body['day']);
    final id = 'b-new-${++_ids}';
    bookings.add(
      booking(
        id,
        personId: (old['person']! as Map)['id'] as String,
        day: body['day'] as String,
        status: 'REQUESTED',
        turn: day['turnNumber']! as int,
        visit: old['visitType']! as String,
        price: old['pricePiasters']! as int,
      ),
    );
    return {'id': id};
  }

  /// The answer to one request, or null when it is about something else.
  Future<http.Response?> answer(http.Request r) async {
    final path = r.url.pathSegments.skipWhile((one) => one != 'api').skip(1);
    final parts = path.where((one) => one != 'v1').toList();
    if (parts.isEmpty) return null;
    final mine = const ['doctors', 'people', 'doctor-bookings'];
    if (parts[0] == 'pharmacy-chats' && parts.last == 'pharmacies') {
      return response({
        'open': pharmacies,
        'retentionDays': 30,
        'items': [
          if (pharmacies)
            {
              'branchId': 'ph1',
              'pharmacyName': 'صيدلية النور',
              'branchLabel': 'الفرع الرئيسي',
              'addressText': '',
              'conversationId': null,
              'unread': 0,
            },
        ],
      });
    }
    if (!mine.contains(parts[0])) return null;
    asked.add(r.url);
    if (offline) throw http.ClientException('offline');
    http.Response say(Object? value, [int status = 200]) =>
        response(value, status)..headers['date'] = HttpDate.format(now);
    http.Response no(int status, String message) =>
        say({'statusCode': status, 'message': message}, status);
    if (!gate) return no(404, 'Not Found');
    if (r.method != 'GET') {
      final body = (r.body.isEmpty ? {} : jsonDecode(r.body)) as Map;
      final key = r.headers['idempotency-key'];
      sent.add((method: r.method, path: parts.join('/'), body: body, key: key));
      if (refuse case (final status, final message)?) {
        refuse = null;
        return no(status, message);
      }
      // The same key is the same request: it is answered again, not done again.
      final result = _done.containsKey(key)
          ? _done[key]
          : _change(r.method, parts, body);
      if (result case (final int status, final String message)) {
        return no(status, message);
      }
      _done[key!] = result;
      if (loseAnswer) {
        loseAnswer = false;
        throw http.ClientException('the answer was lost');
      }
      return say(result, r.method == 'POST' ? 201 : 200);
    }
    if (parts[0] == 'people') {
      return say({'myName': 'أحمد حسن', 'items': people});
    }
    if (parts[0] == 'doctor-bookings') {
      if (parts.length == 2) {
        final one = bookings.where((one) => one['id'] == parts[1]).firstOrNull;
        return one == null
            ? no(404, 'Not Found')
            : say({'today': today, ...one, 'followUpPricePiasters': 0});
      }
      final past = r.url.queryParameters['view'] == 'PAST';
      final before = r.url.queryParameters['before'];
      final all = bookings.where((one) => _past(one) == past).toList();
      final from = before == null
          ? 0
          : all.indexWhere((one) => one['id'] == before) + 1;
      final shown = all.skip(from).take(past ? 2 : 20).toList();
      return say({
        'today': today,
        'items': shown,
        'nextBefore': past && all.length > from + shown.length
            ? shown.last['id']
            : null,
      });
    }
    if (parts.length == 1) {
      if (!open) return say({'open': false, 'specialties': [], 'items': []});
      final near = r.url.queryParameters.containsKey('lat');
      return say({
        'open': true,
        'specialties': [for (final one in doctors) one['specialty']],
        'items': [
          for (final (i, one) in doctors.indexed)
            {...one, 'distanceMeters': near ? 2400 - i * 800 : null},
        ],
      });
    }
    if (!open) return no(503, 'Clinics are not open in this region');
    final one = doctors.firstWhere((one) => one['id'] == parts[1]);
    if (parts.length == 3) {
      return say({
        'today': today,
        'examPricePiasters': one['examPricePiasters'],
        'followUpPricePiasters': one['followUpPricePiasters'],
        'days': days,
      });
    }
    return say({
      ...one,
      'phone': '+201000000111',
      'latitude': 27.5601,
      'longitude': 30.8102,
      'followUpWindowDays': 15,
      'maxFollowUps': 1,
      'hours': [
        for (final day in [0, 1, 2, 3, 4, 6])
          {'weekday': day, 'openMinute': 17 * 60, 'closeMinute': 23 * 60},
      ],
      'next': one['queueMode'] == 'WALK_IN'
          ? null
          : {'turnNumber': 8, 'expected': time(18, 30)},
    });
  }
}
