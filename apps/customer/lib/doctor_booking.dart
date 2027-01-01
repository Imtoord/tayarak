import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork;
import 'doctor_turn.dart';
import 'doctors_common.dart';
import 'my_people.dart';

/// «احجز دور»: who, which visit and day, and the last look before it is booked. [personId] and [followUp] are known
/// when it starts from a visit that ended («احجز الإعادة»، «احجز تاني»).
Future<void> openDoctorBooking(
  BuildContext context,
  TayarakApi api,
  Doctor doctor, {
  String? personId,
  bool followUp = false,
}) => Navigator.push<void>(
  context,
  MaterialPageRoute(
    builder: (_) => BookDoctorScreen(
      api: api,
      doctor: doctor,
      personId: personId,
      followUp: followUp,
    ),
  ),
);

/// One day to choose: its name, its number and its month, or why it cannot be chosen.
class DayCard extends StatelessWidget {
  const DayCard({
    super.key,
    required this.day,
    required this.today,
    required this.selected,
    required this.onTap,
    this.why,
  });
  final String day, today;
  final bool selected;
  final VoidCallback? onTap;

  /// «إجازة»، «كمل»: in the month's place.
  final String? why;
  @override
  Widget build(BuildContext context) {
    final date = clinicDate(day), month = dayOfMonth(day);
    final ink = selected
        ? tayarakDeepRed
        : onTap == null
        ? tayarakMuted
        : tayarakInk;
    TextStyle small(FontWeight weight) =>
        TextStyle(color: ink, fontSize: 12.5, height: 1.4, fontWeight: weight);
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: selected,
      enabled: onTap != null,
      button: true,
      label: [clinicDayText(day, today), ?why].join(tr('، ')),
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: selected
            ? const Color(0xFFFFF8F7)
            : onTap == null
            ? tayarakCanvas
            : Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: selected
              ? const BorderSide(color: tayarakRed, width: 1.5)
              : onTap == null
              ? BorderSide.none
              : const BorderSide(color: tayarakLine),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 78, minHeight: 84),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    day == today ? tr('النهارده') : clinicWeekday(day),
                    style: small(FontWeight.w600),
                  ),
                  Text(
                    '${date.day}',
                    style: TextStyle(
                      color: ink,
                      fontSize: 19,
                      height: 1.35,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    why ?? month.replaceFirst('${date.day}', '').trim(),
                    style: small(FontWeight.w600),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Why a day cannot be chosen, in one word; null for a day with room.
String? dayProblem(DoctorDay day) => switch (day.state) {
  'OPEN' => null,
  'FULL' => tr('كمل'),
  'OVER' => tr('خلص'),
  'CLOSED' => tr('مقفول'),
  _ => tr('إجازة'),
};

/// The turn that a day gives: its number in red, and about when.
class TurnCard extends StatelessWidget {
  const TurnCard({super.key, required this.title, required this.day});
  final String title;
  final DoctorDay day;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Panel(
        child: MergeSemantics(
          child: Row(
            children: [
              TurnSquare.number(day.turnNumber, strong: true),
              const SizedBox(width: 14),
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
                    if (day.expected != null)
                      Text(
                        tr('تقريبًا {time}', {
                          'time': betweenText(day.expected!),
                        }),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 13.5,
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
      Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Text(
          tr('الوقت تقريبي، وهنبلغك لو اتغير.'),
          style: const TextStyle(color: tayarakMuted, fontSize: 13),
        ),
      ),
      if (day.expected?.afterClose ?? false) ...[
        const SizedBox(height: 8),
        const LateTurnHint(),
      ],
    ],
  );
}

/// So many are before this turn that it comes after the clinic's closing time: said before the booking, not at the door.
class LateTurnHint extends StatelessWidget {
  const LateTurnHint({super.key});
  @override
  Widget build(BuildContext context) => Hint(
    tr('الدور ده ممكن ييجي بعد ميعاد قفل العيادة. يوم تاني هيبقى أضمن.'),
    icon: Icons.schedule,
    tone: Tone.warning,
  );
}

class BookDoctorScreen extends StatefulWidget {
  const BookDoctorScreen({
    super.key,
    required this.api,
    required this.doctor,
    this.personId,
    this.followUp = false,
  });
  final TayarakApi api;
  final Doctor doctor;
  final String? personId;
  final bool followUp;
  @override
  State<BookDoctorScreen> createState() => _BookDoctorScreenState();
}

class _BookDoctorScreenState extends State<BookDoctorScreen> with ApiWork {
  static const forWhom = 0, onDay = 1, review = 2;
  int step = forWhom;
  FamilyList? people;
  FamilyPerson? person;
  DoctorDays? days;
  DoctorDay? day;
  late bool followUp = widget.followUp;

  /// One key for one choice: a lost answer and a second press are one booking.
  String key = mutationKey();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => start());
  }

  Future<void> start() => work(() async {
    final list = await widget.api.myPeople();
    if (!mounted) return;
    final known = list.items
        .where((one) => one.id == widget.personId)
        .firstOrNull;
    setState(() {
      people = list;
      person = known ?? person;
    });
    if (known != null) await readDays();
  });

  /// The days for this person, and the first of them that can be taken for the visit in hand.
  Future<void> readDays() async {
    final next = await widget.api.doctorDays(widget.doctor.id, person!.id);
    if (!mounted) return;
    setState(() {
      days = next;
      if (followUp &&
          !next.days.any((one) => one.open && one.followUp.allowed)) {
        followUp = false;
      }
      final kept = next.days.where((one) => one.day == day?.day).firstOrNull;
      day = kept != null && fits(kept)
          ? kept
          : next.days.where(fits).firstOrNull;
      step = onDay;
      key = mutationKey();
    });
  }

  bool fits(DoctorDay one) => one.open && (!followUp || one.followUp.allowed);

  Future<void> add({bool self = false}) async {
    final id = await openPersonForm(
      context,
      widget.api,
      self: self,
      name: self ? people?.myName : null,
      save: tr('احفظ وكمّل'),
    );
    if (id == null || !mounted) return;
    await work(() async {
      final list = await widget.api.myPeople();
      if (!mounted) return;
      setState(() {
        people = list;
        person = list.items.where((one) => one.id == id).firstOrNull;
      });
      if (person != null) await readDays();
    });
  }

  void visit(bool value) => setState(() {
    followUp = value;
    if (day == null || !fits(day!)) {
      day = days!.days.where(fits).firstOrNull;
    }
    key = mutationKey();
  });

  int get price => followUp ? days!.followUpPiasters : days!.examPiasters;

  Future<void> book() => work(() async {
    try {
      final id = await widget.api.bookDoctor(
        clinicId: widget.doctor.id,
        personId: person!.id,
        visitType: followUp ? 'FOLLOW_UP' : 'EXAM',
        day: day!.day,
        pricePiasters: price,
        key: key,
      );
      if (!mounted) return;
      await Navigator.pushReplacement<void, void>(
        context,
        MaterialPageRoute(
          builder: (_) =>
              DoctorTurnScreen(api: widget.api, id: id, justBooked: true),
        ),
      );
    } on ApiException catch (e) {
      if (e.status == 409 && mounted) {
        // Something changed while they were choosing: they see how it is now before they confirm again.
        final said = e.message, chosen = day?.day;
        await readDays();
        // The day is still there, only the price or the turn moved: they stay at the last look.
        if (mounted && day?.day == chosen) setState(() => step = review);
        throw ApiException(e.status, said, known: true);
      }
      rethrow;
    }
  });

  void back() {
    // From a finished visit the person is known, so the first page there is the day.
    if (step == onDay && widget.personId != null && people != null) {
      Navigator.pop(context);
      return;
    }
    setState(() {
      error = null;
      step -= 1;
    });
  }

  @override
  Widget build(BuildContext context) {
    final known = widget.personId != null;
    return PopScope(
      canPop: step == forWhom || (known && step == onDay),
      onPopInvokedWithResult: (popped, _) {
        if (!popped && !busy) back();
      },
      child: Scaffold(
        appBar: tayarakBar(
          context,
          title: [
            tr('الحجز لمين؟'),
            tr('نوع الزيارة واليوم'),
            tr('راجع الحجز'),
          ][step],
        ),
        bottomNavigationBar: BottomBar(
          problem: error,
          child: FilledButton(
            key: const Key('booking-next'),
            onPressed: busy
                ? null
                : switch (step) {
                    forWhom when people == null => start,
                    forWhom when person == null => null,
                    forWhom => () => work(readDays),
                    onDay when day == null => null,
                    onDay => () => setState(() {
                      error = null;
                      step = review;
                    }),
                    _ => book,
                  },
            child: busy
                ? const ButtonBusy()
                : Text(switch (step) {
                    forWhom when people == null => tr('جرّب تاني'),
                    forWhom when person == null || person!.isSelf => tr('كمّل'),
                    forWhom => tr('كمّل الحجز لـ{name}', {
                      'name': isolate(calledName(person!.name)),
                    }),
                    onDay => tr('كمّل'),
                    _ => tr('أكّد الحجز'),
                  }),
          ),
        ),
        body: PageBody(
          children: [
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: ProgressBars(
                total: 3,
                done: step + 1,
                semanticsLabel: tr('الخطوة {n} من 3', {'n': step + 1}),
              ),
            ),
            ...switch (step) {
              forWhom => whoRows(),
              onDay => whenRows(),
              _ => reviewRows(),
            },
          ],
        ),
      ),
    );
  }

  List<Widget> whoRows() {
    final list = people;
    if (list == null) return [if (error == null) const LoadingState()];
    final self = list.items.where((one) => one.isSelf).firstOrNull;
    final chosen = person;
    return [
      if (self == null)
        ChoiceCard(
          key: const Key('book-self'),
          selected: false,
          leading: InitialDisc(list.myName),
          title: tr('أنا'),
          line: tr('هنسألك عن سنك مرة واحدة'),
          onTap: busy ? null : () => add(self: true),
        ),
      for (final one in list.items)
        ChoiceCard(
          key: ValueKey('person-${one.id}'),
          selected: chosen?.id == one.id,
          leading: InitialDisc(one.name),
          title: personTitle(one.relation, one.sex, one.name),
          line: one.isSelf
              ? '${isolate(one.name)} • ${ageText(one.age)}'
              : ageText(one.age),
          onTap: busy ? null : () => setState(() => person = one),
        ),
      const SizedBox(height: 5),
      OutlinedButton.icon(
        key: const Key('add-person'),
        onPressed: busy ? null : add,
        icon: const Icon(Icons.person_add_alt_1_outlined, size: 20),
        label: Text(
          list.items.length > (self == null ? 0 : 1)
              ? tr('ضيف حد تاني')
              : tr('ضيف حد من ناسك'),
        ),
      ),
      const SizedBox(height: 10),
      Hint(
        chosen == null || chosen.isSelf
            ? tr('الإشعارات والدور هيوصلوا على موبايلك إنت.')
            : tr(
                'الإشعارات والدور هيوصلوا على موبايلك إنت، وتقدر تبعتهم لـ{name}.',
                {'name': isolate(calledName(chosen.name))},
              ),
        icon: Icons.notifications_none_rounded,
      ),
    ];
  }

  List<Widget> whenRows() {
    final all = days!, chosen = day;
    final open = all.days.any((one) => one.open);
    // The reason belongs to the day in hand; the right itself to any day that is still ahead.
    final right = all.days
        .where((one) => one.open && one.followUp.allowed)
        .firstOrNull;
    final reason = (chosen ?? all.days.first).followUp.reason;
    Widget head(String words) => Padding(
      padding: const EdgeInsets.only(top: 6, bottom: 4),
      child: Semantics(
        header: true,
        child: Text(
          words,
          style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w800),
        ),
      ),
    );
    Widget price(int piasters, bool faded) => Text(
      visitPrice(piasters),
      style: TextStyle(
        color: faded ? tayarakMuted : tayarakInk,
        fontSize: 15.5,
        fontWeight: FontWeight.w800,
      ),
    );
    if (!open) {
      return [
        EmptyState(
          icon: Icons.event_busy_outlined,
          title: tr('مفيش أيام متاحة دلوقتي'),
          message: tr('الدكتور مش فاتح حجز في الأسبوعين الجايين.'),
        ),
      ];
    }
    return [
      head(tr('نوع الزيارة')),
      ChoiceCard(
        key: const Key('visit-exam'),
        selected: !followUp,
        title: tr('كشف'),
        line: tr('أول مرة أو مشكلة جديدة'),
        trailing: price(all.examPiasters, false),
        onTap: () => visit(false),
      ),
      ChoiceCard(
        key: const Key('visit-follow-up'),
        selected: followUp,
        title: tr('إعادة'),
        line: right != null
            ? tr('متاحة لحد {day}', {
                'day': clinicDayText(right.followUp.until!, all.today),
              })
            : switch (reason) {
                'EXPIRED' => tr('مدة الإعادة خلصت'),
                'USED' => tr('الإعادة اتاخدت قبل كده'),
                _ => tr('مفيش كشف قبل كده عند الدكتور ده'),
              },
        trailing: price(all.followUpPiasters, right == null),
        onTap: right == null ? null : () => visit(true),
      ),
      const SizedBox(height: 8),
      head(tr('اليوم')),
      SingleChildScrollView(
        key: const Key('booking-days'),
        scrollDirection: Axis.horizontal,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final (i, one) in all.days.indexed) ...[
              if (i > 0) const SizedBox(width: 8),
              DayCard(
                key: ValueKey('day-${one.day}'),
                day: one.day,
                today: all.today,
                selected: chosen?.day == one.day,
                why: dayProblem(one) ?? (fits(one) ? null : tr('كشف بس')),
                onTap: fits(one)
                    ? () => setState(() {
                        day = one;
                        key = mutationKey();
                      })
                    : null,
              ),
            ],
          ],
        ),
      ),
      const SizedBox(height: 10),
      if (chosen != null)
        TurnCard(
          title: person!.isSelf
              ? tr('دورك رقم {n}', {'n': chosen.turnNumber})
              : tr('دور {name} رقم {n}', {
                  'name': isolate(calledName(person!.name)),
                  'n': chosen.turnNumber,
                }),
          day: chosen,
        ),
    ];
  }

  List<Widget> reviewRows() {
    final doctor = widget.doctor, chosen = day!, one = person!;
    final expected = chosen.expected;
    return [
      Panel(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DoctorLine(api: widget.api, doctor: doctor),
            const Divider(height: 22),
            KvRow(
              tr('المريض'),
              tr('{name}، {age}', {
                'name': one.isSelf
                    ? isolate(one.name)
                    : personTitle(one.relation, one.sex, one.name),
                'age': ageText(one.age),
              }),
            ),
            KvRow(tr('الزيارة'), visitName(followUp)),
            KvRow(tr('اليوم'), clinicDayText(chosen.day, days!.today)),
            KvRow(
              tr('الدور'),
              expected == null
                  ? tr('رقم {n}', {'n': chosen.turnNumber})
                  : tr('رقم {n}، {time}', {
                      'n': chosen.turnNumber,
                      'time': betweenText(expected),
                    }),
            ),
            const DashedLine(),
            KvRow(
              tr('تدفع في العيادة'),
              visitPrice(price),
              total: true,
              color: tayarakDeepRed,
            ),
          ],
        ),
      ),
      const SizedBox(height: 6),
      if (expected?.afterClose ?? false) ...[
        const LateTurnHint(),
        const SizedBox(height: 8),
      ],
      Hint(
        one.isSelf
            ? tr('العيادة هتشوف: اسمك وسنك ونوعك وموبايلك.')
            : one.phone == null
            ? tr('العيادة هتشوف: الاسم والسن والنوع، وموبايلك إنت.')
            : tr(
                'العيادة هتشوف: الاسم والسن والنوع، وموبايلك وموبايل {name}.',
                {'name': isolate(calledName(one.name))},
              ),
        icon: Icons.visibility_outlined,
      ),
      const SizedBox(height: 8),
      Hint(
        tr('لو مش هتقدروا تروحوا، الغي الحجز عشان غيركم ياخد الدور.'),
        icon: Icons.event_available_outlined,
        tone: Tone.warning,
      ),
    ];
  }
}

/// The doctor of a booking: the picture, the name, the specialty and the place.
class DoctorLine extends StatelessWidget {
  const DoctorLine({super.key, required this.api, required this.doctor});
  final TayarakApi api;
  final Doctor doctor;
  @override
  Widget build(BuildContext context) => Row(
    children: [
      DoctorPicture(api: api, doctor: doctor, size: 52),
      const SizedBox(width: 12),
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
              '${specialtyOf(doctor.specialty).label} • ${isolate(doctor.address)}',
              style: const TextStyle(
                color: tayarakMuted,
                fontSize: 13,
                height: 1.45,
              ),
            ),
          ],
        ),
      ),
    ],
  );
}
