part of 'tayarak_api.dart';

// Doctors and clinics (docs/production/CLINICS.md): finding a doctor, booking a turn for oneself or for one of one's
// people («ناسي»), following it from home, and what comes after the visit. Paying is at the clinic, never here.

/// Marks a push about a doctor's turn: its id is a booking's, not an order's (push.dart).
const doctorBookingChannel = 'doctor-booking';

/// A clinic's day is a calendar date («2026-12-31») that runs from 4 in the morning in Cairo to 4 the next one.
DateTime clinicDate(String day) => DateTime.parse('${day}T12:00:00Z');

/// «السبت».
String clinicWeekday(String day) => _weekdays[clinicDate(day).weekday - 1];

DateTime? _instant(Object? value) =>
    value is String ? DateTime.tryParse(value)?.toUtc() : null;
double? _number(Object? value) =>
    value is num ? value.toDouble() : double.tryParse('${value ?? ''}');

/// About when a turn comes: [at] in one word, or between [from] and [to]. Never a promise.
class TurnTime {
  TurnTime.fromJson(Json v)
    : at = DateTime.parse(text(v['at'])).toUtc(),
      from = DateTime.parse(text(v['from'])).toUtc(),
      to = DateTime.parse(text(v['to'])).toUtc(),
      afterClose = v['afterClose'] == true;
  static TurnTime? of(Object? v) => v is Json ? TurnTime.fromJson(v) : null;
  final DateTime at, from, to;

  /// The turn comes after the clinic's closing time, so the doctor may not get to it.
  final bool afterClose;
}

/// One working period of a week day (0 is Sunday), in minutes after its midnight; past 1440 is after midnight.
class ClinicHours {
  ClinicHours.fromJson(Json v)
    : weekday = integer(v['weekday']),
      openMinute = integer(v['openMinute']),
      closeMinute = integer(v['closeMinute']);
  final int weekday, openMinute, closeMinute;
}

/// A doctor as the list shows them. A booking carries the same card without how the day goes.
class Doctor {
  Doctor.fromJson(Json v)
    : id = text(v['id']),
      name = text(v['doctorName']),
      title = v['title'] as String?,
      specialty = v['specialty'] as String? ?? 'OTHER',
      address = v['addressText'] as String? ?? '',
      examPiasters = integer(v['examPricePiasters']),
      followUpPiasters = integer(v['followUpPricePiasters']),
      queueMode = v['queueMode'] as String? ?? 'MIXED',
      picture = PictureLinks.of(v['image']),
      meters = v['distanceMeters'] is int ? v['distanceMeters'] as int : null,
      state = v['state'] as String? ?? 'OPEN',
      opensAt = _instant(v['opensAt']),
      closesAt = _instant(v['closesAt']),
      delayUntil = _instant(v['delayUntil']),
      booked = v['booked'] is int ? v['booked'] as int : 0,
      waiting = v['waiting'] is int ? v['waiting'] as int : 0,
      reopens = v['reopens'] as String?,
      phone = v['phone'] as String?,
      latitude = _number(v['latitude']),
      longitude = _number(v['longitude']),
      followUpDays = v['followUpWindowDays'] is int
          ? v['followUpWindowDays'] as int
          : 0,
      maxFollowUps = v['maxFollowUps'] is int ? v['maxFollowUps'] as int : 1,
      hours = v['hours'] is List
          ? objects(v['hours']).map(ClinicHours.fromJson).toList()
          : const [],
      nextTurn = v['next'] is Json
          ? integer((v['next'] as Json)['turnNumber'])
          : null,
      nextTime = v['next'] is Json
          ? TurnTime.of((v['next'] as Json)['expected'])
          : null,
      bookable = v['bookable'] != false;
  final String id, name, specialty, address, queueMode;

  /// OPEN, LATE and SOON are days with work left; CLOSED, DAY_OFF and DONE are not.
  final String state;
  final String? title, phone;
  final int examPiasters, followUpPiasters, booked, waiting;
  final PictureLinks? picture;
  final int? meters;
  final DateTime? opensAt, closesAt, delayUntil;

  /// The next day the clinic works, when today has nothing left.
  final String? reopens;
  final double? latitude, longitude;
  final int followUpDays, maxFollowUps;
  final List<ClinicHours> hours;

  /// The turn that somebody who books now would get today.
  final int? nextTurn;
  final TurnTime? nextTime;

  /// False once the clinic stopped, or takes nobody through the app.
  final bool bookable;

  bool get worksToday => const ['OPEN', 'LATE', 'SOON'].contains(state);
  bool get openNow => const ['OPEN', 'LATE'].contains(state);
  bool get takesBookings => queueMode != 'WALK_IN' && bookable;
  Uri? get mapUri => latitude == null || longitude == null
      ? null
      : Uri.https('www.google.com', '/maps/search/', {
          'api': '1',
          'query': '$latitude,$longitude',
        });
}

/// The doctors of a region: empty and closed where staff did not open clinics.
class DoctorList {
  DoctorList.fromJson(Json v)
    : open = v['open'] == true,
      specialties = [
        for (final one in v['specialties'] as List? ?? const []) text(one),
      ],
      items = objects(v['items']).map(Doctor.fromJson).toList();
  final bool open;
  final List<String> specialties;
  final List<Doctor> items;
}

/// Whether this person may come for a follow-up, and until which day; [reason] is NO_EXAM, EXPIRED or USED.
class FollowUpRight {
  FollowUpRight.fromJson(Json v)
    : allowed = v['allowed'] == true,
      reason = v['reason'] as String?,
      until = v['until'] as String?;
  final bool allowed;
  final String? reason, until;
}

/// One day to choose: OPEN, or why not (CLOSED, DAY_OFF, OVER, FULL).
class DoctorDay {
  DoctorDay.fromJson(Json v)
    : day = text(v['day']),
      state = text(v['state']),
      turnNumber = integer(v['turnNumber']),
      expected = TurnTime.of(v['expected']),
      followUp = FollowUpRight.fromJson(jsonObject(v['followUp']));
  final String day, state;
  final int turnNumber;
  final TurnTime? expected;
  final FollowUpRight followUp;
  bool get open => state == 'OPEN';
}

class DoctorDays {
  DoctorDays.fromJson(Json v)
    : today = text(v['today']),
      examPiasters = integer(v['examPricePiasters']),
      followUpPiasters = integer(v['followUpPricePiasters']),
      days = objects(v['days']).map(DoctorDay.fromJson).toList();
  final String today;
  final int examPiasters, followUpPiasters;
  final List<DoctorDay> days;
}

/// Somebody the customer books for: themselves (SELF) or one of their people.
class FamilyPerson {
  FamilyPerson.fromJson(Json v)
    : id = text(v['id']),
      relation = text(v['relation']),
      name = text(v['name']),
      birthYear = integer(v['birthYear']),
      sex = text(v['sex']),
      phone = v['phone'] as String?,
      age = integer(v['age']),
      openBookings = v['openBookings'] is int ? v['openBookings'] as int : 0;
  final String id, relation, name, sex;
  final String? phone;
  final int birthYear, age, openBookings;
  bool get isSelf => relation == 'SELF';
}

class FamilyList {
  FamilyList.fromJson(Json v)
    : myName = v['myName'] as String? ?? '',
      items = objects(v['items']).map(FamilyPerson.fromJson).toList();

  /// The name on the account, offered when the customer writes their own details.
  final String myName;
  final List<FamilyPerson> items;
}

/// Where the turn stands: who is inside, how many are before it and about when.
class TurnLine {
  TurnLine.fromJson(Json v)
    : insideTurn = v['insideTurn'] is int ? v['insideTurn'] as int : null,
      ahead = integer(v['ahead']),
      expected = TurnTime.of(v['expected']),
      delayUntil = _instant(v['delayUntil']);
  final int? insideTurn;
  final int ahead;
  final TurnTime? expected;
  final DateTime? delayUntil;
}

/// A turn the customer booked, for themselves or for one of their people.
class DoctorBooking {
  DoctorBooking.fromJson(Json v)
    : id = text(v['id']),
      code = v['code'] as String? ?? '',
      day = text(v['day']),
      turnNumber = integer(v['turnNumber']),
      status = text(v['status']),
      version = integer(v['version']),
      visitType = text(v['visitType']),
      pricePiasters = integer(v['pricePiasters']),
      fullPiasters = v['fullPricePiasters'] is int
          ? v['fullPricePiasters'] as int
          : null,
      urgent = v['urgent'] == true,
      closedByClinic = v['closedByClinic'] == true,
      cancelledByPatient = v['cancelledByPatient'] == true,
      moved = v['moved'] == true,
      personId = jsonObject(v['person'])['id'] as String?,
      personName = text(jsonObject(v['person'])['name']),
      relation = jsonObject(v['person'])['relation'] as String?,
      sex = jsonObject(v['person'])['sex'] as String?,
      doctor = Doctor.fromJson(jsonObject(v['clinic'])),
      line = v['line'] is Json ? TurnLine.fromJson(v['line'] as Json) : null,
      canCancel = v['canCancel'] == true,
      canMove = v['canMove'] == true,
      canComplain = v['canComplain'] == true,
      complaint = v['complaint'] is Json
          ? ClinicComplaint.fromJson(v['complaint'] as Json)
          : null,
      followUp = v['followUp'] is Json
          ? FollowUpRight.fromJson(v['followUp'] as Json)
          : null,
      followUpPiasters = v['followUpPricePiasters'] is int
          ? v['followUpPricePiasters'] as int
          : null,
      today = v['today'] as String?;
  final String id, code, day, status, visitType, personName;

  /// Null once the customer took this person off «ناسي».
  final String? personId, relation, sex, today;
  final int turnNumber, version, pricePiasters;

  /// What the visit costs when the clinic lowered its price for this patient; null otherwise.
  final int? fullPiasters;

  /// The clinic lets this one in before those who wait.
  final bool urgent;
  final bool closedByClinic, cancelledByPatient, moved;
  final Doctor doctor;
  final TurnLine? line;
  final bool canCancel, canMove, canComplain;
  final ClinicComplaint? complaint;

  /// Only after a finished visit, and only on the booking's own page.
  final FollowUpRight? followUp;
  final int? followUpPiasters;
  bool get isFollowUp => visitType == 'FOLLOW_UP';
  bool get isSelf => relation == 'SELF';

  /// Still to come or going on: requested, confirmed, at the clinic or inside.
  bool get open => const [
    'REQUESTED',
    'CONFIRMED',
    'ARRIVED',
    'IN_PROGRESS',
  ].contains(status);
}

class ClinicComplaint {
  ClinicComplaint.fromJson(Json v)
    : reason = text(v['reason']),
      body = v['body'] as String?,
      answer = v['answer'] as String?;
  final String reason;
  final String? body, answer;
}

class DoctorBookings {
  const DoctorBookings._(this.today, this.items, this.nextBefore);
  DoctorBookings.fromJson(Json v)
    : today = text(v['today']),
      items = objects(v['items']).map(DoctorBooking.fromJson).toList(),
      nextBefore = v['nextBefore'] as String?;
  final String today;
  final List<DoctorBooking> items;

  /// The last one shown, when there are older ones; null when there are none.
  final String? nextBefore;
  bool has(String id) => items.any((booking) => booking.id == id);

  /// The same list with an older page under it.
  DoctorBookings followedBy(List<DoctorBooking> older, String? before) =>
      DoctorBookings._(today, [...items, ...older], before);
}

/// Why the service refused a step of a booking, in the customer's words.
String? _clinicRefusal(String message) => switch (message) {
  'Clinics are not open in this region' => tr(
    'حجز الدكاترة لسه مش مفتوح في المنطقة دي.',
  ),
  'Too many people in your list' => tr(
    'وصلت لأكبر عدد من ناسك. امسح حد مش محتاجه الأول.',
  ),
  'You are in your list already' => tr('إنت متسجل في ناسك قبل كده.'),
  'The visit has started; try again after it' => tr(
    'الزيارة شغالة دلوقتي. جرّب بعد ما تخلص.',
  ),
  'This person has a booking' => tr('الشخص ده عليه حجز شغال.'),
  'Too many open bookings' => tr(
    'معاك 6 حجوزات شغالة. خلّص واحد منهم أو الغيه الأول.',
  ),
  'This person already has a booking at this clinic' => tr(
    'الشخص ده محجوز له عند الدكتور ده. هتلاقي الحجز في «طلباتي».',
  ),
  'The price changed; refresh the clinic' => tr(
    'سعر الكشف اتغيّر. راجعه وأكّد تاني.',
  ),
  'This clinic takes people in the order they come' => tr(
    'العيادة دي بأسبقية الحضور، من غير حجز.',
  ),
  'Choose another day' ||
  'The clinic is done for today' ||
  'The clinic does not work on this day' ||
  'The clinic is closed on this day' => tr(
    'اليوم ده مابقاش متاح. اختار يوم تاني.',
  ),
  'The day is full' => tr('اليوم ده كمل. اختار يوم تاني.'),
  'This visit is an examination, not a follow-up' => tr(
    'الإعادة مش متاحة في اليوم ده. اختار كشف أو يوم تاني.',
  ),
  'The booking changed; refresh' ||
  'This day is over' => tr('الحجز اتغيّر. بص على حالته دلوقتي.'),
  'You already sent a complaint about this visit' => tr(
    'بعت بلاغ عن الزيارة دي قبل كده.',
  ),
  'A complaint is for a visit of the last month' => tr(
    'البلاغ بيبقى عن زيارة في آخر شهر بس.',
  ),
  'Write what happened' => tr('اكتب اللي حصل.'),
  'Cancel your doctor bookings first' => tr(
    'عندك حجز دكتور شغال. الغيه الأول من «طلباتي».',
  ),
  'Too many bookings; try again later' || 'Too many changes; try again later' =>
    tr('عملت محاولات كتير. جرّب بعد ساعة.'),
  _ => null,
};

extension ClinicCalls on TayarakApi {
  static Map<String, String> _place(({double lat, double lng})? at) =>
      at == null ? const {} : {'lat': '${at.lat}', 'lng': '${at.lng}'};
  static String _booking(String id) =>
      'doctor-bookings/${Uri.encodeComponent(id)}';

  /// The doctors of [regionId]. [at] is where the phone is, only when the customer asked for the nearest.
  Future<DoctorList> doctors(
    String regionId, {
    ({double lat, double lng})? at,
  }) async => DoctorList.fromJson(
    jsonObject(
      await _request(
        'GET',
        'doctors',
        query: {'regionId': regionId, ..._place(at)},
      ),
    ),
  );

  Future<Doctor> doctor(String id, {({double lat, double lng})? at}) async =>
      Doctor.fromJson(
        jsonObject(
          await _request(
            'GET',
            'doctors/${Uri.encodeComponent(id)}',
            query: _place(at),
          ),
        ),
      );

  /// The next two weeks for one person. [moving] is the booking that is being moved to another day.
  Future<DoctorDays> doctorDays(
    String id,
    String personId, {
    String? moving,
  }) async => DoctorDays.fromJson(
    jsonObject(
      await _request(
        'GET',
        'doctors/${Uri.encodeComponent(id)}/days',
        query: {'personId': personId, 'moving': ?moving},
      ),
    ),
  );

  Future<FamilyList> myPeople() async =>
      FamilyList.fromJson(jsonObject(await _request('GET', 'people')));

  /// Adds somebody, or changes [id]. Returns the id. [phone] must already be E.164 (see [phoneNumber]).
  Future<String> savePerson({
    String? id,
    required String relation,
    required String name,
    required int birthYear,
    required String sex,
    String? phone,
    required String key,
  }) async => text(
    jsonObject(
      await _request(
        id == null ? 'POST' : 'PUT',
        id == null ? 'people' : 'people/${Uri.encodeComponent(id)}',
        key: key,
        body: {
          'relation': relation,
          'name': name,
          'birthYear': birthYear,
          'sex': sex,
          'phone': phone,
        },
      ),
    )['id'],
  );

  /// Takes somebody off the list, from the clinics' records too. An open booking stops it unless [cancelBookings].
  Future<void> removePerson(
    String id, {
    bool cancelBookings = false,
    required String key,
  }) async {
    await _request(
      'DELETE',
      'people/${Uri.encodeComponent(id)}',
      key: key,
      body: {'cancelBookings': cancelBookings},
    );
  }

  /// Books a turn. [pricePiasters] is the price that was on the screen: the service refuses another one.
  Future<String> bookDoctor({
    required String clinicId,
    required String personId,
    required String visitType,
    required String day,
    required int pricePiasters,
    required String key,
  }) async => text(
    jsonObject(
      await _request(
        'POST',
        'doctor-bookings',
        key: key,
        body: {
          'clinicId': clinicId,
          'personId': personId,
          'visitType': visitType,
          'day': day,
          'expectedPricePiasters': pricePiasters,
        },
      ),
    )['id'],
  );

  /// What is still to come, or with [past] what is over; [before] is the last one already shown.
  Future<DoctorBookings> doctorBookings({
    bool past = false,
    String? before,
  }) async => DoctorBookings.fromJson(
    jsonObject(
      await _request(
        'GET',
        'doctor-bookings',
        query: {'view': past ? 'PAST' : 'NEXT', 'before': ?before},
      ),
    ),
  );

  Future<DoctorBooking> doctorBooking(String id) async =>
      DoctorBooking.fromJson(jsonObject(await _request('GET', _booking(id))));

  Future<void> cancelDoctorBooking(
    DoctorBooking booking, {
    required String key,
  }) async {
    await _request(
      'POST',
      '${_booking(booking.id)}/cancel',
      key: key,
      body: {'expectedVersion': booking.version},
    );
  }

  /// The same visit at the same price on another [day]. Returns the new booking's id.
  Future<String> moveDoctorBooking(
    DoctorBooking booking,
    String day, {
    required String key,
  }) async => text(
    jsonObject(
      await _request(
        'POST',
        '${_booking(booking.id)}/move',
        key: key,
        body: {'expectedVersion': booking.version, 'day': day},
      ),
    )['id'],
  );

  Future<void> complainAboutVisit(
    String id, {
    required String reason,
    String? words,
    required String key,
  }) async {
    await _request(
      'POST',
      '${_booking(id)}/complaint',
      key: key,
      body: {'reason': reason, 'body': ?words},
    );
  }
}
