import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/message_text.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork;
import 'customer_design.dart';
import 'doctor_booking.dart';
import 'doctors_common.dart';
import 'phone_place.dart';
import 'pickup_map.dart';

typedef PhoneSpot = ({double lat, double lng});

/// About 100 metres: enough for «900 متر», and no more than the service needs to know of where somebody stands.
double _rough(double value) => (value * 1000).round() / 1000;

Future<void> openDoctor(
  BuildContext context,
  TayarakApi api,
  Doctor doctor, {
  PhoneSpot? at,
}) => Navigator.push<void>(
  context,
  MaterialPageRoute(
    builder: (_) => DoctorScreen(api: api, doctor: doctor, at: at),
  ),
);

/// One doctor of a list: the specialty, the place, both prices, and whether they work now.
class DoctorRow extends StatelessWidget {
  const DoctorRow({
    super.key,
    required this.api,
    required this.doctor,
    required this.onTap,
  });
  final TayarakApi api;
  final Doctor doctor;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final now = standing(doctor);
    const quiet = TextStyle(color: tayarakMuted, fontSize: 13, height: 1.5);
    return Semantics(
      button: true,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Faded, not greyed out: a closed clinic still takes bookings for its other days.
              Opacity(
                opacity: now.good ? 1 : .55,
                child: DoctorPicture(api: api, doctor: doctor),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      isolate(doctor.name),
                      style: const TextStyle(
                        fontSize: 15.5,
                        height: 1.4,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      [
                        specialtyOf(doctor.specialty).label,
                        isolate(doctor.address),
                        if (doctor.meters != null) distanceText(doctor.meters!),
                      ].join(' • '),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: quiet,
                    ),
                    Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(
                            text: tr('كشف {price}', {
                              'price': visitPrice(doctor.examPiasters),
                            }),
                            style: const TextStyle(
                              color: tayarakInk,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          TextSpan(
                            text:
                                ' • ${tr('إعادة {price}', {'price': visitPrice(doctor.followUpPiasters)})}',
                          ),
                        ],
                      ),
                      style: quiet,
                    ),
                    Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(
                            text: now.text,
                            style: TextStyle(
                              color: doctor.state == 'LATE'
                                  ? warningInk
                                  : now.good
                                  ? successInk
                                  : tayarakDeepRed,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          if (now.more != null)
                            TextSpan(text: ' • ${now.more}'),
                        ],
                      ),
                      style: quiet,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// «دكاترة وعيادات»: the doctors of the customer's area, by name, specialty, who works now and who is nearest.
class DoctorsScreen extends StatefulWidget {
  const DoctorsScreen({
    super.key,
    required this.api,
    required this.regionId,
    this.first,
    this.specialty,
  });
  final TayarakApi api;
  final String regionId;

  /// The list the caller read already; null reads it here.
  final DoctorList? first;

  /// Opens on one specialty («شوف دكتور باطنة تاني»).
  final String? specialty;
  @override
  State<DoctorsScreen> createState() => _DoctorsScreenState();
}

class _DoctorsScreenState extends State<DoctorsScreen> with ApiWork {
  final query = TextEditingController();
  late DoctorList? list = widget.first;
  late String? specialty = widget.specialty;
  bool openNow = false;

  /// Where the phone is, only after «الأقرب» was pressed. It stays in memory and is never kept.
  PhoneSpot? at;

  @override
  void initState() {
    super.initState();
    if (list == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => load());
    }
    keepFresh(() async {
      final next = await widget.api.doctors(widget.regionId, at: at);
      if (mounted) setState(() => list = next);
    });
  }

  @override
  void dispose() {
    query.dispose();
    super.dispose();
  }

  Future<void> load() => work(() async {
    final next = await widget.api.doctors(widget.regionId, at: at);
    if (mounted) setState(() => list = next);
  });

  Future<void> nearest() async {
    if (at != null) {
      setState(() => at = null);
      return load();
    }
    await work(() async {
      final place = await phonePlace(
        refused: tr(
          'لازم توافق على الموقع علشان نرتّب بالأقرب. تقدر تدوّر بالاسم أو التخصص.',
        ),
      );
      final spot = (
        lat: _rough(place.at.latitude),
        lng: _rough(place.at.longitude),
      );
      final next = await widget.api.doctors(widget.regionId, at: spot);
      if (mounted) {
        setState(() {
          at = spot;
          list = next;
        });
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final all = list, words = query.text;
    final shown = [
      for (final doctor in all?.items ?? const <Doctor>[])
        if ((specialty == null || doctor.specialty == specialty) &&
            (!openNow || doctor.openNow) &&
            matchesDoctor(doctor, words))
          doctor,
    ];
    // Somebody who asked for the nearest wants the nearest, also when the clinic opens tomorrow.
    if (at != null) {
      shown.sort(
        (a, b) => (a.meters ?? 1 << 30).compareTo(b.meters ?? 1 << 30),
      );
    }
    return Scaffold(
      appBar: tayarakBar(context, title: tr('دكاترة وعيادات')),
      body: RefreshIndicator(
        onRefresh: load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: EdgeInsets.only(
            bottom:
                24 +
                FootBarScope.roomOf(context) +
                MediaQuery.paddingOf(context).bottom,
          ),
          children: [
            if (all == null || all.open) ...[
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 6),
                child: TextField(
                  key: const Key('doctor-search'),
                  controller: query,
                  maxLength: 60,
                  onChanged: (_) => setState(() {}),
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(
                    hintText: tr('اسم الدكتور أو التخصص…'),
                    prefixIcon: const Icon(
                      Icons.search_rounded,
                      color: tayarakMuted,
                    ),
                    counterText: '',
                  ),
                ),
              ),
              if ((all?.specialties.length ?? 0) > 1)
                ChipRow(
                  children: [
                    V5Chip(
                      label: tr('الكل'),
                      selected: specialty == null,
                      onTap: () => setState(() => specialty = null),
                    ),
                    for (final id in all!.specialties)
                      V5Chip(
                        label: specialtyOf(id).label,
                        selected: specialty == id,
                        onTap: () => setState(() => specialty = id),
                      ),
                  ],
                ),
              ChipRow(
                children: [
                  V5Chip(
                    label: tr('مفتوح دلوقتي'),
                    icon: Icons.schedule,
                    outlined: true,
                    selected: openNow,
                    onTap: () => setState(() => openNow = !openNow),
                  ),
                  if (phonePlaceSupported)
                    V5Chip(
                      label: tr('الأقرب'),
                      icon: Icons.near_me_outlined,
                      outlined: true,
                      selected: at != null,
                      onTap: busy ? null : nearest,
                    ),
                ],
              ),
            ],
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: stateNotice(),
            ),
            if (all == null && error == null) const LoadingState(),
            if (all != null && !all.open)
              EmptyState(
                icon: Icons.medical_services_outlined,
                title: tr('حجز الدكاترة لسه مش مفتوح في منطقتك'),
                message: tr('أول ما يفتح هتلاقي الدكاترة هنا.'),
              )
            else if (all != null && all.items.isEmpty)
              EmptyState(
                icon: Icons.medical_services_outlined,
                title: tr('لسه مفيش دكاترة في منطقتك'),
                message: tr('أول ما دكتور يبدأ معانا هتلاقيه هنا.'),
              )
            else if (all != null && shown.isEmpty)
              EmptyState(
                icon: Icons.search_off_rounded,
                title: tr('مفيش دكتور بالاختيار ده'),
                message: tr('جرّب اسم أقصر أو تخصص تاني.'),
                action: OutlinedButton(
                  onPressed: () => setState(() {
                    query.clear();
                    specialty = null;
                    openNow = false;
                  }),
                  child: Text(tr('شوف كل الدكاترة')),
                ),
              ),
            for (final (i, doctor) in shown.indexed) ...[
              if (i > 0) const Divider(height: 1, indent: 102, endIndent: 16),
              DoctorRow(
                key: ValueKey('doctor-${doctor.id}'),
                api: widget.api,
                doctor: doctor,
                onTap: () => openDoctor(context, widget.api, doctor, at: at),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// A doctor's page: what a visit costs, how busy today is, the hours, the address, and «احجز دور».
class DoctorScreen extends StatefulWidget {
  const DoctorScreen({
    super.key,
    required this.api,
    required this.doctor,
    this.at,
  });
  final TayarakApi api;

  /// The card of the list: it shows at once, while the whole page is read.
  final Doctor doctor;
  final PhoneSpot? at;
  @override
  State<DoctorScreen> createState() => _DoctorScreenState();
}

class _DoctorScreenState extends State<DoctorScreen> with ApiWork {
  late Doctor doctor = widget.doctor;
  bool whole = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    keepFresh(read);
  }

  Future<void> read() async {
    final next = await widget.api.doctor(widget.doctor.id, at: widget.at);
    if (mounted) {
      setState(() {
        doctor = next;
        whole = true;
      });
    }
  }

  Future<void> load() => work(read);

  Future<void> share() => shareWords(
    context,
    [
      '${doctor.name} • ${doctor.title ?? specialtyOf(doctor.specialty).label}',
      doctor.address,
      if (doctor.mapUri case final map?) '$map',
      tr('احجز دورك من تطبيق طيارك.'),
    ].join('\n'),
  );

  @override
  Widget build(BuildContext context) {
    final now = standing(doctor), today = doctor.booked;
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: '',
        actions: [
          DiscButton(
            icon: Icons.share_outlined,
            tooltip: tr('ابعت الدكتور لحد'),
            onPressed: share,
          ),
        ],
      ),
      bottomNavigationBar: !whole
          ? null
          : BottomBar(
              child: doctor.takesBookings
                  ? FilledButton(
                      key: const Key('book-doctor'),
                      onPressed: () =>
                          openDoctorBooking(context, widget.api, doctor),
                      child: Text(tr('احجز دور')),
                    )
                  : OutlinedButton.icon(
                      onPressed: doctor.phone == null
                          ? null
                          : () => dialPhone(context, doctor.phone!),
                      icon: const Icon(Icons.call_outlined, size: 20),
                      label: Text(tr('اتصل بالعيادة')),
                    ),
            ),
      body: PageBody(
        onRefresh: load,
        children: [
          Row(
            children: [
              DoctorPicture(api: widget.api, doctor: doctor, size: 88),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Semantics(
                      header: true,
                      child: Text(
                        isolate(doctor.name),
                        style: const TextStyle(
                          fontSize: 20,
                          height: 1.4,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    Text(
                      doctor.title == null
                          ? specialtyOf(doctor.specialty).label
                          : isolate(doctor.title!),
                      style: const TextStyle(color: tayarakMuted, fontSize: 14),
                    ),
                    const SizedBox(height: 6),
                    StatusChip(
                      now.text,
                      tone: doctor.state == 'LATE'
                          ? Tone.warning
                          : now.good
                          ? Tone.success
                          : Tone.neutral,
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(child: _Price(tr('الكشف'), doctor.examPiasters)),
              const SizedBox(width: 10),
              Expanded(child: _Price(tr('الإعادة'), doctor.followUpPiasters)),
            ],
          ),
          const SizedBox(height: 4),
          stateNotice(),
          if (!whole && error == null)
            const LoadingState()
          else if (whole) ...[
            Hint(
              tr('{rule} الدفع في العيادة.', {'rule': followUpRule(doctor)}),
              icon: Icons.payments_outlined,
            ),
            const SizedBox(height: 6),
            if (doctor.worksToday)
              FactRow(
                icon: Icons.groups_outlined,
                title: today == 0
                    ? tr('لسه محدش حجز النهارده')
                    : counted(
                        today,
                        one: tr('محجوز واحد النهارده'),
                        two: tr('اتنين محجوزين النهارده'),
                        few: tr('{n} محجوزين النهارده', {'n': today}),
                        many: tr('{n} محجوز النهارده', {'n': today}),
                      ),
                line: doctor.nextTurn == null || doctor.nextTime == null
                    ? null
                    : tr('أقرب دور: رقم {n}، {time}', {
                        'n': doctor.nextTurn,
                        'time': aroundText(doctor.nextTime!),
                      }),
              ),
            FactRow(
              icon: Icons.format_list_numbered_rounded,
              title: switch (doctor.queueMode) {
                'WALK_IN' => tr('بأسبقية الحضور'),
                'BOOKING' => tr('بالحجز بس'),
                _ => tr('حجز وحضور مع بعض'),
              },
              line: switch (doctor.queueMode) {
                'WALK_IN' => tr('اللي ييجي الأول يدخل الأول، من غير حجز'),
                'BOOKING' => tr('الدور بالحجز، والوقت تقريبي'),
                _ => tr('ممكن حد ييجي من غير حجز، فالوقت تقريبي'),
              },
            ),
            for (final (i, line) in clinicWeek(doctor.hours).indexed)
              if (i == 0)
                FactRow(
                  icon: Icons.schedule,
                  title: line,
                  line: clinicWeek(doctor.hours).skip(1).join('\n').nullIfEmpty,
                ),
            FactRow(
              icon: Icons.place_outlined,
              title: isolate(doctor.address),
              line: doctor.meters == null
                  ? null
                  : tr('{distance} منك', {
                      'distance': distanceText(doctor.meters!),
                    }),
              action: doctor.mapUri == null ? null : tr('الخريطة'),
              onAction: () => openShopMap(doctor.mapUri!),
            ),
            if (doctor.phone != null && doctor.takesBookings)
              FactRow(
                icon: Icons.call_outlined,
                title: tr('تليفون العيادة'),
                line: isolate(shownPhone(doctor.phone!)),
                action: tr('اتصل'),
                onAction: () => dialPhone(context, doctor.phone!),
              ),
          ],
        ],
      ),
    );
  }
}

extension on String {
  String? get nullIfEmpty => isEmpty ? null : this;
}

class _Price extends StatelessWidget {
  const _Price(this.name, this.piasters);
  final String name;
  final int piasters;
  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      decoration: BoxDecoration(
        border: Border.all(color: tayarakLine),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        children: [
          Text(name, style: const TextStyle(color: tayarakMuted, fontSize: 13)),
          const SizedBox(height: 2),
          OneLine(
            visitPrice(piasters),
            alignment: Alignment.center,
            style: const TextStyle(
              fontSize: 19,
              height: 1.4,
              fontWeight: FontWeight.w800,
            ),
          ),
        ],
      ),
    ),
  );
}

/// «الإعادة خلال 14 يوم من الكشف، مرة واحدة.»
String followUpRule(Doctor doctor) =>
    tr('الإعادة خلال {days} يوم من الكشف، {times}.', {
      'days': doctor.followUpDays,
      'times': counted(
        doctor.maxFollowUps,
        one: tr('مرة واحدة'),
        two: tr('مرتين'),
        few: tr('{n} مرات', {'n': doctor.maxFollowUps}),
        many: tr('{n} مرة', {'n': doctor.maxFollowUps}),
      ),
    });

/// The week in as few lines as it takes: days with the same hours share one, and the days off come last. Saturday is
/// the first day of the week in Egypt.
List<String> clinicWeek(List<ClinicHours> hours) {
  String clock(int minute) {
    final hour = minute ~/ 60 % 24, half = hour % 12 == 0 ? 12 : hour % 12;
    return tr('{time} {period}', {
      'time': '$half:${(minute % 60).toString().padLeft(2, '0')}',
      'period': hour < 12 ? tr('ص') : tr('م'),
    });
  }

  // 3 January 2027 is a Sunday, the service's day 0.
  String name(int weekday) => clinicWeekday('2027-01-0${3 + weekday}');
  const order = [6, 0, 1, 2, 3, 4, 5];
  final byHours = <String, List<int>>{}, off = <int>[];
  for (final day in order) {
    final periods = hours.where((h) => h.weekday == day).toList()
      ..sort((a, b) => a.openMinute.compareTo(b.openMinute));
    if (periods.isEmpty) {
      off.add(day);
      continue;
    }
    final words = periods
        .map(
          (h) => h.closeMinute - h.openMinute >= 1440
              ? tr('طول اليوم')
              : tr('{from} – {to}', {
                  'from': clock(h.openMinute),
                  'to': clock(h.closeMinute),
                }),
        )
        .join(tr('، '));
    (byHours[words] ??= []).add(day);
  }
  // The hours of most days are «كل يوم»; the other days say their own.
  final groups = byHours.entries.toList()
    ..sort((a, b) => b.value.length.compareTo(a.value.length));
  return [
    for (final (i, group) in groups.indexed)
      i == 0 && group.value.length > 3
          ? tr('كل يوم {hours}', {'hours': group.key})
          : tr('{days} {hours}', {
              'days': joinNames(group.value.map(name)),
              'hours': group.key,
            }),
    if (off.isNotEmpty && off.length < 7)
      tr('{days} إجازة', {'days': joinNames(off.map(name))}),
  ];
}

/// The card under the services on the home (picture 10): it shows only where clinics are open.
class DoctorsCard extends StatelessWidget {
  const DoctorsCard({super.key, required this.onTap});
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
    child: Semantics(
      button: true,
      label: tr('دكاترة وعيادات، احجز دورك وانت في البيت'),
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: infoSoft,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          key: const Key('home-doctors'),
          borderRadius: BorderRadius.circular(18),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                const PicBox(
                  size: 52,
                  radius: 16,
                  fill: Colors.white,
                  child: Center(
                    child: Text(
                      '🩺',
                      textScaler: TextScaler.noScaling,
                      style: TextStyle(fontSize: 26, height: 1.1),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        tr('دكاترة وعيادات'),
                        style: const TextStyle(
                          fontSize: 16,
                          height: 1.4,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      Text(
                        tr('احجز دورك وانت في البيت'),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 13,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 7,
                  ),
                  decoration: BoxDecoration(
                    color: tayarakRed,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    tr('احجز'),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 14,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
