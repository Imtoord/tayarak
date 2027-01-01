part of 'tayarak_api.dart';

// Scheduled orders (directive F10.7). Slots come from the service with their Africa/Cairo wall-clock labels, so the
// app shows the shop's local time whatever zone the phone is in. While the owner has not set the slot rules the
// service answers `enabled: false` and the apps offer "now" only.

/// One delivery slot. [available] is all the app learns about other orders: free or full.
class DeliverySlot {
  DeliverySlot.fromJson(Json v)
    : startsAt = text(v['startsAt']),
      day = text(v['day']),
      from = text(v['from']),
      to = text(v['to']),
      available = v['available'] == true;
  const DeliverySlot({
    required this.startsAt,
    required this.day,
    required this.from,
    required this.to,
    required this.available,
  });

  /// The exact instant sent back on checkout or reschedule (UTC, ISO 8601).
  final String startsAt;

  /// Cairo civil date, YYYY-MM-DD.
  final String day;
  final String from, to;
  final bool available;
}

class SlotList {
  SlotList.fromJson(Json v)
    : enabled = v['enabled'] == true,
      slots = v['enabled'] == true
          ? objects(v['slots']).map(DeliverySlot.fromJson).toList()
          : const [],
      orderVersion = v['orderVersion'] is int ? v['orderVersion'] as int : null;
  final bool enabled;
  final List<DeliverySlot> slots;
  final int? orderVersion;
}

List<String> get _slotWeekdays => [
  tr('الإتنين'),
  tr('التلات'),
  tr('الأربع'),
  tr('الخميس'),
  tr('الجمعة'),
  tr('السبت'),
  tr('الحد'),
];

/// "الخميس 10/12" for a Cairo date YYYY-MM-DD.
String slotDayLabel(String day) {
  final parts = day.split('-').map(int.tryParse).toList();
  if (parts.length != 3 || parts.contains(null)) return day;
  final date = DateTime.utc(parts[0]!, parts[1]!, parts[2]!);
  return '${_slotWeekdays[date.weekday - 1]} ${date.day}/${date.month}';
}

DateTime? _slotNoon(String day) {
  final parts = day.split('-').map(int.tryParse).toList();
  return parts.length != 3 || parts.contains(null)
      ? null
      : DateTime.utc(parts[0]!, parts[1]!, parts[2]!, 12);
}

/// How far a Cairo date is from today in Cairo; null when it cannot be read.
int? _slotDaysAway(String day, DateTime? now) {
  final at = _slotNoon(day), today = cairoClock(now ?? serviceNow());
  return at
      ?.difference(DateTime.utc(today.year, today.month, today.day, 12))
      .inDays;
}

/// A slot's day the way people say it: «النهاردة», «بكرة», «السبت». It starts a line, so in English it has a capital.
String slotDayName(String day, {DateTime? now}) {
  final name = switch (_slotDaysAway(day, now)) {
    null => day,
    0 => tr('النهاردة'),
    1 => tr('بكرة'),
    _ => _slotWeekdays[_slotNoon(day)!.weekday - 1],
  };
  return name.replaceRange(0, 1, name[0].toUpperCase());
}

/// «2 يناير» for a Cairo date.
String slotDayDate(String day) {
  final at = _slotNoon(day);
  return at == null ? day : cairoDay(at).replaceFirst(' ${at.year}', '');
}

/// «2:00 لـ 3:00 م», and «11:00 ص لـ 12:00 م» where the hours cross noon.
String slotHours(String from, String to) {
  final (a, b) = (_twelve(from), _twelve(to));
  if (a == null || b == null) return '$from – $to';
  return tr('{from} لـ {to}', {
    'from': a.half == b.half ? a.time : '${a.time} ${a.half}',
    'to': '${b.time} ${b.half}',
  });
}

({String time, String half})? _twelve(String clock) {
  final parts = clock.split(':'), hour = int.tryParse(parts.first);
  if (hour == null || parts.length < 2) return null;
  return (
    time: '${hour % 12 == 0 ? 12 : hour % 12}:${parts[1]}',
    half: hour % 24 < 12 ? tr('ص') : tr('م'),
  );
}

/// The whole of a slot in a few words: «بكرة من 2:00 لـ 3:00 م», «السبت 2 يناير من 2:00 لـ 3:00 م».
String slotText(DeliverySlot slot, {DateTime? now}) {
  final away = _slotDaysAway(slot.day, now),
      name = slotDayName(slot.day, now: now);
  return tr('{day} من {time}', {
    'day': away == 0 || away == 1 ? name : '$name ${slotDayDate(slot.day)}',
    'time': slotHours(slot.from, slot.to),
  });
}

/// "مجدول لـ الخميس 10/12 الساعة 14:00".
String scheduledLabel(String day, String time) => tr(
  'مجدول لـ {day} الساعة {time}',
  {'day': slotDayLabel(day), 'time': time},
);

extension ScheduledCalls on TayarakApi {
  /// Slots for the current basket.
  Future<SlotList> cartSlots() async => SlotList.fromJson(
    jsonObject(await _request('GET', 'customer/cart/slots')),
  );

  /// Slots an existing scheduled order may move to.
  Future<SlotList> orderSlots(String orderId) async => SlotList.fromJson(
    jsonObject(
      await _request(
        'GET',
        'customer/orders/${Uri.encodeComponent(orderId)}/slots',
      ),
    ),
  );

  Future<void> reschedule(
    String orderId, {
    required String scheduledFor,
    required int expectedVersion,
    required String key,
  }) => _request(
    'POST',
    'customer/orders/${Uri.encodeComponent(orderId)}/reschedule',
    key: key,
    body: {'scheduledFor': scheduledFor, 'expectedVersion': expectedVersion},
  );
}
