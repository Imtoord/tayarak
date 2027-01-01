import 'dart:async';
import 'dart:math' show min;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/message_text.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'clinics_here.dart';
import 'connected_customer.dart' show ApiWork, sessionLost;
import 'customer_design.dart';
import 'doctor_booking.dart';
import 'doctors_common.dart';
import 'doctors_list.dart';
import 'my_people.dart' show ButtonBusy;
import 'pickup_map.dart';

Future<void> openDoctorTurn(BuildContext context, TayarakApi api, String id) =>
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => DoctorTurnScreen(api: api, id: id),
      ),
    );

/// How a booking stands, in one word or two.
(String, Tone) bookingState(DoctorBooking booking) => switch (booking.status) {
  'REQUESTED' => (tr('مستني تأكيد العيادة'), Tone.warning),
  'CONFIRMED' => (tr('مأكد'), Tone.success),
  'ARRIVED' => (tr('في العيادة'), Tone.success),
  'IN_PROGRESS' => (tr('جوه دلوقتي'), Tone.success),
  'COMPLETED' => (tr('خلصت'), Tone.neutral),
  'NO_SHOW' => (tr('ماحضرش'), Tone.neutral),
  _ =>
    booking.closedByClinic
        ? (tr('العيادة قفلت'), Tone.danger)
        : (tr('اتلغى'), Tone.neutral),
};

/// One booking's page, whatever became of it: the turn while it is still to come, another day when the clinic closed,
/// and what follows a visit that ended. It changes by itself as the queue moves.
class DoctorTurnScreen extends StatefulWidget {
  const DoctorTurnScreen({
    super.key,
    required this.api,
    required this.id,
    this.justBooked = false,
  });
  final TayarakApi api;
  final String id;
  final bool justBooked;
  @override
  State<DoctorTurnScreen> createState() => _DoctorTurnScreenState();
}

class _DoctorTurnScreenState extends State<DoctorTurnScreen> with ApiWork {
  late String id = widget.id;
  DoctorBooking? booking;

  /// Other days for a visit whose day the clinic closed.
  DoctorDays? days;
  String? day;
  String moveKey = mutationKey();

  /// The pharmacies of the area, once a visit ended and only where they answer questions.
  ({String regionId, PharmacyList list})? pharmacies;
  bool asked = false;
  late bool justBooked = widget.justBooked;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    keepFresh(read);
  }

  bool closed(DoctorBooking one) =>
      one.status == 'CANCELLED' &&
      one.closedByClinic &&
      one.canMove &&
      one.doctor.bookable &&
      one.personId != null;

  /// Called today and nobody answered: whoever comes late still goes in with the same number.
  bool missed(DoctorBooking one) =>
      one.status == 'NO_SHOW' && one.day == one.today;

  Future<void> read() async {
    final next = await widget.api.doctorBooking(id);
    if (!mounted) return;
    setState(() => booking = next);
    if (closed(next)) await readDays(next);
    if (next.status == 'COMPLETED' && !asked) {
      asked = true;
      await findPharmacies();
    }
  }

  Future<void> load() => work(read);

  Future<void> readDays(DoctorBooking one) async {
    try {
      final next = await widget.api.doctorDays(
        one.doctor.id,
        one.personId!,
        moving: one.id,
      );
      if (!mounted) return;
      setState(() {
        days = next;
        final open = otherDays(next, one);
        if (!open.any((other) => other.day == day)) day = open.firstOrNull?.day;
      });
    } on ApiException {
      // The clinic stopped meanwhile: the page still says what happened, and offers another doctor.
      if (mounted) setState(() => days = null);
    }
  }

  /// The pharmacies are a help after the visit: when they cannot be read, the page is whole without them.
  Future<void> findPharmacies() async {
    try {
      final region = await areaOf(widget.api);
      if (region == null) return;
      final list = await widget.api.pharmacies(region);
      if (mounted && list.open && list.items.isNotEmpty) {
        setState(() => pharmacies = (regionId: region, list: list));
      }
    } on ApiException {
      asked = false;
    }
  }

  Map<String, String> get name => {
    'name': isolate(calledName(booking!.personName)),
  };

  Future<void> cancel() async {
    final one = booking!;
    final sure = await askSure(
      context,
      title: one.isSelf ? tr('تلغي حجزك؟') : tr('تلغي حجز {name}؟', name),
      message: tr('الدور رقم {n} هيروح لغيركم، ولو حجزت تاني هتاخد دور جديد.', {
        'n': one.turnNumber,
      }),
      yes: tr('أيوه، الغي الحجز'),
      no: tr('لأ، سيبه'),
    );
    if (!sure || !mounted) return;
    await work(() async {
      try {
        await widget.api.cancelDoctorBooking(one, key: mutationKey());
      } finally {
        await _again();
      }
    });
  }

  /// Done or refused, the page shows the booking as it is now.
  Future<void> _again() async {
    try {
      await read();
    } on ApiException {
      // The answer of the step itself matters more; the next refresh reads it.
    }
  }

  Future<void> postpone() async {
    final moved = await Navigator.push<String>(
      context,
      MaterialPageRoute(
        builder: (_) => MoveTurnScreen(api: widget.api, booking: booking!),
      ),
    );
    if (moved != null && mounted) await follow(moved);
  }

  /// The booking of the new day takes this page over.
  Future<void> follow(String next) async {
    setState(() {
      id = next;
      booking = null;
      days = null;
      day = null;
      justBooked = true;
      moveKey = mutationKey();
    });
    await load();
  }

  Future<void> move() => work(() async {
    try {
      final next = await widget.api.moveDoctorBooking(
        booking!,
        day!,
        key: moveKey,
      );
      if (mounted) unawaited(Future.microtask(() => follow(next)));
    } on ApiException catch (e) {
      if (e.status == 409) {
        moveKey = mutationKey();
        await _again();
      }
      rethrow;
    }
  });

  Future<void> share() {
    final one = booking!, line = one.line;
    return shareWords(
      context,
      [
        tr('دور {name} رقم {n} عند {doctor}', {
          ...name,
          'n': one.turnNumber,
          'doctor': isolate(one.doctor.name),
        }),
        [
          clinicDayText(one.day, one.today ?? one.day),
          if (line?.expected != null) aroundText(line!.expected!),
        ].join(tr('، ')),
        one.doctor.address,
        if (one.doctor.mapUri case final map?) '$map',
        tr('الوقت تقريبي، حسب الدور.'),
      ].join('\n'),
    );
  }

  @override
  Widget build(BuildContext context) {
    final one = booking;
    final ended = one?.status == 'COMPLETED';
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: one == null
            ? tr('حجز الدكتور')
            : !ended
            ? turnTitle(one)
            : one.isSelf
            ? tr('زيارتك')
            : tr('زيارة {name}', name),
        actions: [
          if (one != null && one.open && one.doctor.phone != null)
            DiscButton(
              icon: Icons.call_outlined,
              color: successInk,
              tooltip: tr('اتصل بالعيادة'),
              onPressed: () => dialPhone(context, one.doctor.phone!),
            ),
        ],
      ),
      bottomNavigationBar: one == null || !widget.api.authenticated
          ? null
          : foot(one),
      body: !widget.api.authenticated
          ? sessionLost(context)
          : PageBody(
              onRefresh: load,
              children: [
                if (one == null) ...[
                  stateNotice(),
                  if (error == null)
                    const LoadingState()
                  else
                    OutlinedButton(
                      onPressed: busy ? null : load,
                      child: Text(tr('جرّب تاني')),
                    ),
                ] else ...[
                  if (busy)
                    LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
                  if (error != null && !closed(one)) Notice(error!),
                  ...ended
                      ? endedRows(one)
                      : one.open && one.line != null
                      ? turnRows(one, one.line!)
                      : overRows(one),
                ],
              ],
            ),
    );
  }

  Widget? foot(DoctorBooking one) {
    if (one.status == 'COMPLETED') {
      return BottomBar(
        child: FilledButton(
          style: quietButton(),
          onPressed: () => Navigator.maybePop(context),
          child: Text(tr('تمام')),
        ),
      );
    }
    if (!closed(one)) return null;
    final chosen = days?.days.where((other) => other.day == day).firstOrNull;
    return BottomBar(
      problem: error,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (chosen != null) ...[
            FilledButton(
              key: const Key('move-turn'),
              onPressed: busy ? null : move,
              child: busy
                  ? const ButtonBusy()
                  : Text(
                      one.isSelf
                          ? tr('احجز {day}', {'day': clinicWeekday(chosen.day)})
                          : tr('احجز {day} لـ{name}', {
                              ...name,
                              'day': clinicWeekday(chosen.day),
                            }),
                    ),
            ),
            const SizedBox(height: 8),
          ],
          FilledButton(
            style: quietButton(),
            onPressed: () => Navigator.maybePop(context),
            child: Text(tr('مش عايز أحجز دلوقتي')),
          ),
        ],
      ),
    );
  }

  // ---- The turn is still to come ------------------------------------------------------------------------------------

  List<Widget> turnRows(DoctorBooking one, TurnLine line) {
    final today = one.day == one.today, inside = one.status == 'IN_PROGRESS';
    final expected = line.expected, doctor = one.doctor;
    // A quarter of an hour in the waiting room, and never a time that has gone.
    final arrive = expected?.at.subtract(const Duration(minutes: 15));
    final late = arrive != null && !arrive.isAfter(serviceNow());
    final advice =
        !today || inside || one.status == 'ARRIVED' || expected == null
        ? null
        : late
        ? tr('الدور قرّب. يفضل الوصول للعيادة دلوقتي.')
        : line.delayUntil != null
        ? tr('الدكتور متأخر شوية. يفضل الوصول على {time}.', {
            'time': hourText(arrive!),
          })
        : tr('يفضل الوصول على {time}.', {'time': hourText(arrive!)});
    return [
      // Old news once the patient is there.
      if (justBooked && const ['REQUESTED', 'CONFIRMED'].contains(one.status))
        Notice(
          one.status == 'REQUESTED'
              ? tr('الحجز اتبعت للعيادة، وهنبلغك أول ما تأكّده.')
              : tr('الحجز اتأكد. تابع الدور من هنا أو من «طلباتي».'),
          tone: Tone.success,
        ),
      Container(
        key: const Key('turn-card'),
        padding: const EdgeInsets.fromLTRB(14, 16, 14, 14),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(20),
          gradient: const LinearGradient(
            begin: AlignmentDirectional.topStart,
            end: AlignmentDirectional.bottomEnd,
            colors: [tayarakRed, tayarakDeepRed],
          ),
        ),
        child: Column(
          children: [
            MergeSemantics(
              child: Column(
                children: [
                  Text(
                    turnTitle(one),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.white, fontSize: 15),
                  ),
                  Text(
                    '${one.turnNumber}',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 58,
                      height: 1.25,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
            ),
            if (one.status != 'CONFIRMED')
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(
                  bookingState(one).$1,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 14,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            const SizedBox(height: 6),
            Container(
              padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 6),
              decoration: BoxDecoration(
                // Dark enough under white words (WCAG AA).
                color: const Color(0x33000000),
                borderRadius: BorderRadius.circular(16),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (today) ...[
                    _Cell(tr('جوه دلوقتي'), line.insideTurn?.toString() ?? '—'),
                    if (!inside)
                      _Cell(
                        one.isSelf
                            ? tr('قدامك')
                            : one.sex == 'FEMALE'
                            ? tr('قدامها')
                            : tr('قدامه'),
                        '${line.ahead}',
                      ),
                  ] else
                    _Cell(tr('اليوم'), clinicDayText(one.day, one.today!)),
                  if (expected != null)
                    _Cell(tr('حوالي'), hourText(expected.at)),
                ],
              ),
            ),
          ],
        ),
      ),
      if (advice != null) ...[
        const SizedBox(height: 10),
        Hint(
          advice,
          icon: Icons.schedule,
          tone: late || line.delayUntil != null ? Tone.warning : Tone.neutral,
        ),
      ],
      const SizedBox(height: 6),
      FactRow(
        icon: Icons.medical_services_outlined,
        title: isolate(doctor.name),
        line: one.pricePiasters == 0
            ? '${visitOf(one)} • ${bookingPrice(one)}'
            : tr('{visit} • تدفع {price} في العيادة', {
                'visit': visitOf(one),
                'price': bookingPrice(one),
              }),
      ),
      FactRow(
        icon: Icons.place_outlined,
        title: isolate(doctor.address),
        action: doctor.mapUri == null ? null : tr('الخريطة'),
        onAction: () => openShopMap(doctor.mapUri!),
      ),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        key: const Key('share-turn'),
        onPressed: share,
        icon: const Icon(Icons.share_outlined, size: 20),
        label: Text(
          one.isSelf ? tr('ابعت الدور لحد') : tr('ابعت الدور لـ{name}', name),
        ),
      ),
      if (one.canCancel || one.canMove) ...[
        const SizedBox(height: 10),
        ButtonRow(
          children: [
            if (one.canMove && doctor.bookable)
              FilledButton(
                key: const Key('postpone'),
                style: quietButton(),
                onPressed: busy ? null : postpone,
                child: Text(tr('أجّل الدور')),
              ),
            if (one.canCancel)
              FilledButton(
                key: const Key('cancel-turn'),
                style: quietButton(danger: true),
                onPressed: busy ? null : cancel,
                child: Text(tr('الغي الحجز')),
              ),
          ],
        ),
      ],
    ];
  }

  // ---- The visit ended ----------------------------------------------------------------------------------------------

  Future<void> bookFollowUp(DoctorBooking one) => openDoctorBooking(
    context,
    widget.api,
    one.doctor,
    personId: one.personId,
    followUp: true,
  );

  List<Widget> endedRows(DoctorBooking one) {
    final next = one.followUp, near = pharmacies;
    final fee = one.followUpPiasters ?? one.doctor.followUpPiasters;
    return [
      const SizedBox(height: 18),
      const Center(
        child: CircleAvatar(
          radius: 36,
          backgroundColor: successInk,
          child: Icon(Icons.check_rounded, color: Colors.white, size: 46),
        ),
      ),
      const SizedBox(height: 14),
      Semantics(
        header: true,
        child: Text(
          tr('الزيارة خلصت، ألف سلامة'),
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
        ),
      ),
      Text(
        [isolate(one.doctor.name), visitOf(one), bookingPrice(one)].join(' • '),
        textAlign: TextAlign.center,
        style: const TextStyle(color: tayarakMuted, fontSize: 14),
      ),
      const SizedBox(height: 14),
      if (next != null &&
          next.allowed &&
          one.personId != null &&
          one.doctor.takesBookings)
        _NextCard(
          leading: const PicBox(
            icon: Icons.event_repeat_rounded,
            fill: tayarakRedSoft,
            color: tayarakDeepRed,
          ),
          title: one.isSelf
              ? fee == 0
                    ? tr('إعادتك مجانًا')
                    : tr('إعادتك بـ{price}', {'price': egp(fee)})
              : fee == 0
              ? tr('إعادة {name} مجانًا', name)
              : tr('إعادة {name} بـ{price}', {...name, 'price': egp(fee)}),
          line: tr('متاحة لحد {day}', {
            'day': clinicDayText(next.until!, one.today!),
          }),
          button: FilledButton(
            key: const Key('book-follow-up'),
            onPressed: () => bookFollowUp(one),
            child: Text(tr('احجز الإعادة')),
          ),
        ),
      if (near != null)
        _NextCard(
          leading: PicBox(
            fill: specialtyOf('INTERNAL').tint,
            child: const Center(
              child: Text(
                '💊',
                textScaler: TextScaler.noScaling,
                style: TextStyle(fontSize: 24, height: 1.1),
              ),
            ),
          ),
          title: tr('محتاج تسأل عن الدوا؟'),
          line: tr('كلّم صيدلية في منطقتك'),
          button: OutlinedButton(
            key: const Key('ask-pharmacy'),
            onPressed: () => Navigator.push<void>(
              context,
              MaterialPageRoute(
                builder: (_) => PharmacyListScreen(
                  api: widget.api,
                  regionId: near.regionId,
                  first: near.list,
                ),
              ),
            ),
            child: Text(tr('كلّم الصيدلية')),
          ),
        ),
      ...complaintRows(one),
    ];
  }

  /// «عندك مشكلة في الزيارة؟ بلّغنا», or what became of the complaint that was sent.
  List<Widget> complaintRows(DoctorBooking one) {
    final sent = one.complaint;
    if (sent != null) {
      return [
        const SizedBox(height: 10),
        Hint(
          sent.answer == null
              ? tr('بلاغك وصل طيارك، وهنرد عليك هنا.')
              : tr('رد طيارك على بلاغك: {answer}', {
                  'answer': isolate(sent.answer!),
                }),
          icon: Icons.support_agent_rounded,
          tone: sent.answer == null ? Tone.neutral : Tone.success,
        ),
      ];
    }
    if (!one.canComplain) return const [];
    return [
      const SizedBox(height: 4),
      Center(
        child: TextButton(
          key: const Key('report-visit'),
          onPressed: busy ? null : report,
          child: Text.rich(
            TextSpan(
              children: [
                TextSpan(
                  text: '${tr('عندك مشكلة في الزيارة؟')} ',
                  style: const TextStyle(color: tayarakMuted),
                ),
                TextSpan(
                  text: tr('بلّغنا'),
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
              ],
            ),
            textAlign: TextAlign.center,
          ),
        ),
      ),
    ];
  }

  Future<void> report() async {
    final sent = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => ComplaintSheet(api: widget.api, id: booking!.id),
    );
    if (sent == true && mounted) await load();
  }

  // ---- It did not happen --------------------------------------------------------------------------------------------

  List<DoctorDay> otherDays(DoctorDays all, DoctorBooking one) => all.days
      .where((other) => other.open && other.day != one.day)
      .where((other) => !one.isFollowUp || other.followUp.allowed)
      .take(3)
      .toList();

  List<Widget> overRows(DoctorBooking one) {
    final today = one.today!, open = closed(one), all = days;
    final near = !open || all == null ? <DoctorDay>[] : otherDays(all, one);
    final doctor = {'doctor': isolate(one.doctor.name)};
    final (icon, title, line) = one.status == 'CANCELLED' && one.closedByClinic
        ? (
            Icons.event_busy_outlined,
            one.day == today
                ? tr('العيادة مقفولة النهارده')
                : tr('العيادة مقفولة {day}', {
                    'day': clinicDayText(one.day, today),
                  }),
            one.isSelf
                ? tr('دورك عند {doctor} اتلغى', doctor)
                : tr('دور {name} عند {doctor} اتلغى', {...name, ...doctor}),
          )
        : one.status == 'CANCELLED'
        ? (
            Icons.event_busy_outlined,
            one.moved
                ? tr('الحجز اتنقل ليوم تاني')
                : one.cancelledByPatient
                ? tr('الحجز اتلغى')
                : tr('العيادة لغت الحجز'),
            [
              isolate(one.doctor.name),
              clinicDayText(one.day, today),
            ].join(' • '),
          )
        : missed(one)
        ? (
            Icons.record_voice_over_outlined,
            tr('الدور اتنادى ومحدش رد'),
            tr('لو هتوصلوا متأخر، كلّموا العيادة. رقمكم {n} لسه محفوظ.', {
              'n': one.turnNumber,
            }),
          )
        : (
            Icons.event_busy_outlined,
            one.status == 'NO_SHOW'
                ? tr('العيادة سجّلت إن الزيارة ماتمتش')
                : tr('اليوم ده عدّى'),
            [
              isolate(one.doctor.name),
              clinicDayText(one.day, today),
            ].join(' • '),
          );
    return [
      Container(
        padding: const EdgeInsets.fromLTRB(16, 20, 16, 18),
        decoration: BoxDecoration(
          color: one.closedByClinic ? tayarakRedSoft : tayarakCanvas,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Column(
          children: [
            Icon(
              icon,
              color: one.closedByClinic ? tayarakDeepRed : tayarakMuted,
              size: 44,
            ),
            const SizedBox(height: 8),
            Semantics(
              header: true,
              liveRegion: true,
              child: Text(
                title,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: one.closedByClinic ? tayarakDeepRed : tayarakInk,
                  fontSize: 18,
                  height: 1.4,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            Text(
              line,
              textAlign: TextAlign.center,
              style: TextStyle(
                color: one.closedByClinic ? tayarakDeepRed : tayarakMuted,
                fontSize: 13.5,
              ),
            ),
          ],
        ),
      ),
      const SizedBox(height: 10),
      if (missed(one) && one.doctor.phone != null) ...[
        FilledButton.icon(
          key: const Key('call-clinic'),
          onPressed: () => dialPhone(context, one.doctor.phone!),
          icon: const Icon(Icons.call_outlined, size: 20),
          label: Text(tr('اتصل بالعيادة')),
        ),
        const SizedBox(height: 8),
      ],
      if (near.isNotEmpty) ...[
        GroupTitle(tr('أقرب يوم متاح')),
        for (final other in near)
          OtherDay(
            day: other,
            today: all!.today,
            selected: other.day == day,
            onTap: busy
                ? null
                : () => setState(() {
                    day = other.day;
                    moveKey = mutationKey();
                  }),
          ),
      ],
      if (!open &&
          one.personId != null &&
          one.doctor.takesBookings &&
          !one.moved)
        FilledButton(
          key: const Key('book-again'),
          style: missed(one) ? quietButton() : null,
          onPressed: () => openDoctorBooking(
            context,
            widget.api,
            one.doctor,
            personId: one.personId,
          ),
          child: Text(tr('احجز تاني')),
        ),
      if (one.closedByClinic && !one.moved)
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton.icon(
            key: const Key('other-doctor'),
            onPressed: busy ? null : () => otherDoctor(one.doctor.specialty),
            icon: const Icon(Icons.medical_services_outlined, size: 20),
            label: Text(
              tr('شوف دكتور {specialty} تاني', {
                'specialty': specialtyOf(one.doctor.specialty).label,
              }),
            ),
          ),
        ),
      ...complaintRows(one),
    ];
  }

  Future<void> otherDoctor(String specialty) => work(() async {
    final region = await areaOf(widget.api);
    if (region == null || !mounted) return;
    unawaited(
      Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => DoctorsScreen(
            api: widget.api,
            regionId: region,
            specialty: specialty,
          ),
        ),
      ),
    );
  });
}

/// One day of a few under each other: its number, its name, and the turn it gives.
class OtherDay extends StatelessWidget {
  const OtherDay({
    super.key,
    required this.day,
    required this.today,
    required this.selected,
    required this.onTap,
  });
  final DoctorDay day;
  final String today;
  final bool selected;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => ChoiceCard(
    key: ValueKey('other-${day.day}'),
    selected: selected,
    leading: TurnSquare.number(clinicDate(day.day).day, strong: selected),
    title: clinicDayText(day.day, today),
    line: day.expected == null
        ? tr('دور رقم {n}', {'n': day.turnNumber})
        : tr('دور رقم {n}، {time}', {
            'n': day.turnNumber,
            'time': betweenText(day.expected!),
          }),
    onTap: onTap,
  );
}

class _Cell extends StatelessWidget {
  const _Cell(this.name, this.value);
  final String name, value;
  @override
  Widget build(BuildContext context) => Expanded(
    child: MergeSemantics(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: Column(
          children: [
            OneLine(
              name,
              alignment: Alignment.center,
              style: const TextStyle(color: Colors.white, fontSize: 13),
            ),
            OneLine(
              value,
              alignment: Alignment.center,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 18,
                height: 1.5,
                fontWeight: FontWeight.w800,
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// What can follow a visit: one line of words and one button.
class _NextCard extends StatelessWidget {
  const _NextCard({
    required this.leading,
    required this.title,
    required this.line,
    required this.button,
  });
  final Widget leading, button;
  final String title, line;
  @override
  Widget build(BuildContext context) => Panel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            ExcludeSemantics(child: leading),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 15.5,
                      height: 1.4,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    line,
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        button,
      ],
    ),
  );
}

/// «أجّل الدور»: the same visit at the same price on another day. Answers with the new booking's id.
class MoveTurnScreen extends StatefulWidget {
  const MoveTurnScreen({super.key, required this.api, required this.booking});
  final TayarakApi api;
  final DoctorBooking booking;
  @override
  State<MoveTurnScreen> createState() => _MoveTurnScreenState();
}

class _MoveTurnScreenState extends State<MoveTurnScreen> with ApiWork {
  DoctorDays? days;
  String? day;
  String key = mutationKey();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => work(read));
  }

  Future<void> read() async {
    final one = widget.booking;
    final next = await widget.api.doctorDays(
      one.doctor.id,
      one.personId!,
      moving: one.id,
    );
    if (!mounted) return;
    setState(() {
      days = next;
      if (!next.days.any((other) => other.day == day && fits(other))) {
        day = next.days.where(fits).firstOrNull?.day;
      }
    });
  }

  bool fits(DoctorDay other) =>
      other.open &&
      other.day != widget.booking.day &&
      (!widget.booking.isFollowUp || other.followUp.allowed);

  Future<void> move() => work(() async {
    try {
      final id = await widget.api.moveDoctorBooking(
        widget.booking,
        day!,
        key: key,
      );
      if (mounted) Navigator.pop(context, id);
    } on ApiException catch (e) {
      if (e.status == 409) {
        key = mutationKey();
        await read();
      }
      rethrow;
    }
  });

  @override
  Widget build(BuildContext context) {
    final all = days, one = widget.booking;
    final chosen = all?.days.where((other) => other.day == day).firstOrNull;
    return Scaffold(
      appBar: tayarakBar(context, title: tr('أجّل الدور')),
      bottomNavigationBar: BottomBar(
        problem: error,
        child: FilledButton(
          key: const Key('confirm-move'),
          onPressed: busy
              ? null
              : all == null
              ? () => work(read)
              : chosen == null
              ? null
              : move,
          child: busy
              ? const ButtonBusy()
              : Text(all == null ? tr('جرّب تاني') : tr('انقل الحجز لليوم ده')),
        ),
      ),
      body: PageBody(
        children: [
          if (all == null && error == null) const LoadingState(),
          if (all != null && chosen == null)
            EmptyState(
              icon: Icons.event_busy_outlined,
              title: tr('مفيش يوم تاني متاح'),
              message: tr('الحجز لسه في يومه زي ما هو.'),
            ),
          if (all != null && chosen != null) ...[
            Panel(
              child: DoctorLine(api: widget.api, doctor: one.doctor),
            ),
            const SizedBox(height: 8),
            GroupTitle(tr('اختار يوم تاني')),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final (i, other) in all.days.indexed) ...[
                    if (i > 0) const SizedBox(width: 8),
                    DayCard(
                      key: ValueKey('day-${other.day}'),
                      day: other.day,
                      today: all.today,
                      selected: other.day == day,
                      why: other.day == one.day
                          ? tr('حجزك')
                          : dayProblem(other) ??
                                (fits(other) ? null : tr('كشف بس')),
                      onTap: fits(other) && !busy
                          ? () => setState(() {
                              day = other.day;
                              key = mutationKey();
                            })
                          : null,
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 10),
            TurnCard(
              title: tr('الدور الجديد رقم {n}', {'n': chosen.turnNumber}),
              day: chosen,
            ),
            const SizedBox(height: 8),
            Hint(
              one.urgent
                  // Urgent was for its own day (clinics/doctors.ts, move).
                  ? tr(
                      'هيبقى كشف عادي بـ{price}. والدور القديم رقم {n} هيروح لغيركم.',
                      {
                        'price': egp(
                          min(one.pricePiasters, one.doctor.examPiasters),
                        ),
                        'n': one.turnNumber,
                      },
                    )
                  : tr(
                      'السعر زي ما هو: {price}. والدور القديم رقم {n} هيروح لغيركم.',
                      {
                        'price': visitPrice(one.pricePiasters),
                        'n': one.turnNumber,
                      },
                    ),
            ),
          ],
        ],
      ),
    );
  }
}

/// «بلّغنا»: what went wrong with a visit, in one choice and a few words. Tayarak reads it, not the clinic.
class ComplaintSheet extends StatefulWidget {
  const ComplaintSheet({super.key, required this.api, required this.id});
  final TayarakApi api;
  final String id;
  @override
  State<ComplaintSheet> createState() => _ComplaintSheetState();
}

class _ComplaintSheetState extends State<ComplaintSheet> with ApiWork {
  final words = TextEditingController();
  String? reason;
  String key = mutationKey();

  @override
  void dispose() {
    words.dispose();
    super.dispose();
  }

  bool get ready =>
      reason != null && (reason != 'OTHER' || words.text.trim().isNotEmpty);

  Future<void> send() => work(() async {
    try {
      await widget.api.complainAboutVisit(
        widget.id,
        reason: reason!,
        words: plainMessage(words.text).isEmpty ? null : words.text.trim(),
        key: key,
      );
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (e.status >= 400 && e.status < 500) key = mutationKey();
      rethrow;
    }
  });

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              tr('إيه اللي حصل في الزيارة؟'),
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              children: [
                for (final (id, label) in [
                  ('LONG_WAIT', tr('استنينا كتير')),
                  ('CLOSED', tr('العيادة كانت مقفولة')),
                  ('PRICE', tr('السعر مختلف')),
                  ('TREATMENT', tr('المعاملة')),
                  ('OTHER', tr('حاجة تانية')),
                ])
                  V5Chip(
                    label: label,
                    outlined: true,
                    selected: reason == id,
                    onTap: () => setState(() {
                      reason = id;
                      key = mutationKey();
                    }),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            TextField(
              key: const Key('complaint-words'),
              controller: words,
              minLines: 2,
              maxLines: 5,
              maxLength: 1000,
              buildCounter: lateCounter,
              onChanged: (_) => setState(() => key = mutationKey()),
              decoration: InputDecoration(
                labelText: reason == 'OTHER'
                    ? tr('اكتب اللي حصل')
                    : tr('تحب تقول حاجة تانية؟ (اختياري)'),
              ),
            ),
            const SizedBox(height: 4),
            Hint(
              tr('البلاغ بيوصل طيارك بس. ماتكتبش تفاصيل المرض.'),
              icon: Icons.lock_outline,
            ),
            if (error != null) Notice(error!),
            const SizedBox(height: 10),
            FilledButton(
              key: const Key('send-complaint'),
              onPressed: busy || !ready ? null : send,
              child: busy ? const ButtonBusy() : Text(tr('ابعت البلاغ')),
            ),
          ],
        ),
      ),
    ),
  );
}
