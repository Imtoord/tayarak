/// The words and small pieces that every page about doctors shares (docs/production/CLINICS.md): specialties, whose turn
/// it is, days and hours, and how a clinic stands now.
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/cuisines.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'customer_design.dart';

typedef Specialty = ({String label, String emoji, Color tint});

/// A specialty by the service's name (apps/api/src/domain/clinic.ts), on the same soft colours as the food types. One
/// that this app does not know yet still shows.
Specialty specialtyOf(String id) {
  Color tint(String cuisine) => Cuisine.of(cuisine)!.tint;
  final blue = tint('SEAFOOD'), yellow = tint('PIZZA'), green = tint('CREPE');
  final red = tint('GRILL'), orange = tint('KOSHARY');
  final leaf = tint('SHAWARMA');
  return switch (id) {
    'INTERNAL' => (label: tr('باطنة'), emoji: '🩺', tint: blue),
    'PEDIATRICS' => (label: tr('أطفال'), emoji: '🧸', tint: yellow),
    'DENTAL' => (label: tr('أسنان'), emoji: '🦷', tint: leaf),
    'WOMEN' => (label: tr('نسا وتوليد'), emoji: '🤰', tint: red),
    'BONES' => (label: tr('عظام'), emoji: '🦴', tint: orange),
    'SKIN' => (label: tr('جلدية'), emoji: '🧴', tint: yellow),
    'EYES' => (label: tr('عيون'), emoji: '👁️', tint: blue),
    'EAR_NOSE' => (label: tr('أنف وأذن'), emoji: '👂', tint: orange),
    'HEART' => (label: tr('قلب'), emoji: '🫀', tint: red),
    'CHEST' => (label: tr('صدر'), emoji: '🫁', tint: blue),
    'KIDNEY' => (label: tr('مسالك'), emoji: '💧', tint: blue),
    'NERVES' => (label: tr('مخ وأعصاب'), emoji: '🧠', tint: red),
    'MIND' => (label: tr('نفسية'), emoji: '🌿', tint: leaf),
    'SURGERY' => (label: tr('جراحة'), emoji: '🏥', tint: green),
    'PHYSIO' => (label: tr('علاج طبيعي'), emoji: '💪', tint: leaf),
    'NUTRITION' => (label: tr('تغذية'), emoji: '🥗', tint: leaf),
    'GENERAL' => (label: tr('ممارس عام'), emoji: '🩺', tint: leaf),
    _ => (label: tr('تخصص تاني'), emoji: '🏥', tint: green),
  };
}

/// The doctor's picture, or their specialty's on its soft colour.
class DoctorPicture extends StatelessWidget {
  const DoctorPicture({
    super.key,
    required this.api,
    required this.doctor,
    this.size = 72,
  });
  final TayarakApi api;
  final Doctor doctor;
  final double size;
  @override
  Widget build(BuildContext context) {
    final kind = specialtyOf(doctor.specialty), picture = doctor.picture;
    final drawn = Center(
      child: Text(
        kind.emoji,
        textScaler: TextScaler.noScaling,
        style: TextStyle(fontSize: size * .46, height: 1.1),
      ),
    );
    final link = picture == null
        ? null
        : api.pictureLink(size > 96 ? picture.imageUrl : picture.thumbUrl);
    return ExcludeSemantics(
      child: PicBox(
        size: size,
        radius: size * .24,
        fill: kind.tint,
        child: link == null
            ? drawn
            : Image.network(
                '$link',
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => drawn,
              ),
      ),
    );
  }
}

/// The name people are called by: the first word, or two where one is not a name yet («عبد الله», «أبو علي»).
String calledName(String name) {
  final words = name.trim().split(RegExp(r'\s+'));
  final halves = keepArabic('عبد أبو ابو أم ام سيف نور').split(' ');
  return words.length > 1 && halves.contains(words.first)
      ? '${words[0]} ${words[1]}'
      : words.first;
}

/// «أنا»، «أخويا محمود»، «والدتي سعاد»: how the customer says who it is.
String personTitle(String? relation, String? sex, String name) {
  final short = {'name': isolate(calledName(name))}, she = sex == 'FEMALE';
  return switch (relation) {
    'SELF' => tr('أنا'),
    'SIBLING' => she ? tr('أختي {name}', short) : tr('أخويا {name}', short),
    'PARENT' => she ? tr('والدتي {name}', short) : tr('والدي {name}', short),
    'CHILD' => she ? tr('بنتي {name}', short) : tr('ابني {name}', short),
    'SPOUSE' => she ? tr('مراتي {name}', short) : tr('جوزي {name}', short),
    _ => isolate(name),
  };
}

/// Whose turn a booking is, inside a sentence: «دورك» or «دور محمود».
String turnTitle(DoctorBooking booking) => booking.isSelf
    ? tr('دورك')
    : tr('دور {name}', {'name': isolate(calledName(booking.personName))});

/// How many are before them: «قدامك 3»، «قدامه 3»، «قدامها 3».
String aheadText(DoctorBooking booking, int ahead) => ahead == 0
    ? booking.isSelf
          ? tr('الدور عليك')
          : booking.sex == 'FEMALE'
          ? tr('الدور عليها')
          : tr('الدور عليه')
    : booking.isSelf
    ? tr('قدامك {n}', {'n': ahead})
    : booking.sex == 'FEMALE'
    ? tr('قدامها {n}', {'n': ahead})
    : tr('قدامه {n}', {'n': ahead});

String ageText(int years) => years == 0
    ? tr('أقل من سنة')
    : counted(
        years,
        one: tr('سنة واحدة'),
        two: tr('سنتين'),
        few: tr('{n} سنين', {'n': years}),
        many: tr('{n} سنة', {'n': years}),
      );

/// «تدفع 0» is never said: a free follow-up is free.
String visitPrice(int piasters) => piasters == 0 ? tr('مجانًا') : egp(piasters);

String visitName(bool followUp) => followUp ? tr('إعادة') : tr('كشف');
String visitOf(DoctorBooking one) =>
    one.urgent ? tr('كشف مستعجل') : visitName(one.isFollowUp);

/// «100 ج.م بدل 150 ج.م» when the clinic lowered the price.
String bookingPrice(DoctorBooking one) => one.fullPiasters == null
    ? visitPrice(one.pricePiasters)
    : tr('{price} بدل {full}', {
        'price': visitPrice(one.pricePiasters),
        'full': egp(one.fullPiasters!),
      });

/// The year that ages are counted in: a clinic's day turns at 4 in the morning (apps/api/src/domain/clinic.ts).
int clinicYear(DateTime now) =>
    cairoClock(now.subtract(const Duration(hours: 4))).year;

/// «2 يناير».
String dayOfMonth(String day) {
  final date = clinicDate(day);
  return cairoDay(date).replaceFirst(' ${date.year}', '');
}

/// «النهارده، الخميس 31 ديسمبر» or «السبت 2 يناير»; short leaves today at one word. The year is written only for a day
/// of another one that is long past.
String clinicDayText(String day, String today, {bool short = false}) {
  if (day == today && short) return tr('النهارده');
  final now = clinicDate(today), date = clinicDate(day);
  final old = now.difference(date).inDays > 300;
  final named = tr('{weekday} {date}', {
    'weekday': clinicWeekday(day),
    'date': old ? cairoDay(date) : dayOfMonth(day),
  });
  return day == today ? tr('النهارده، {day}', {'day': named}) : named;
}

String aroundText(TurnTime time) =>
    tr('حوالي {time}', {'time': hourText(time.at)});

/// «بين 6:30 و7:00 م»: the half of the day is written once when both have it.
String betweenText(TurnTime time) {
  final from = cairoClock(time.from), to = cairoClock(time.to);
  final hour = from.hour % 12 == 0 ? 12 : from.hour % 12;
  return tr('بين {from} و{to}', {
    'from': (from.hour < 12) == (to.hour < 12)
        ? '$hour:${from.minute.toString().padLeft(2, '0')}'
        : hourText(time.from),
    'to': hourText(time.to),
  });
}

/// How the clinic stands now, in one line of the list: what it says, whether that is good news, and what follows it.
({String text, bool good, String? more}) standing(Doctor doctor) {
  String booked(int n) => counted(
    n,
    one: tr('محجوز واحد'),
    two: tr('اتنين محجوزين'),
    few: tr('{n} محجوزين', {'n': n}),
    many: tr('{n} محجوز', {'n': n}),
  );
  String waiting(int n) => counted(
    n,
    one: tr('مستني واحد'),
    two: tr('اتنين مستنيين'),
    few: tr('{n} مستنيين', {'n': n}),
    many: tr('{n} مستني', {'n': n}),
  );
  final reopens = doctor.reopens;
  return switch (doctor.state) {
    'OPEN' => (
      text: tr('مفتوح دلوقتي'),
      good: true,
      more: doctor.waiting > 0 ? waiting(doctor.waiting) : null,
    ),
    'LATE' => (
      text: tr('الدكتور متأخر شوية'),
      good: true,
      more: doctor.booked > 0 ? booked(doctor.booked) : null,
    ),
    'SOON' => (
      text: doctor.opensAt == null
          ? tr('يفتح النهارده')
          : tr('يفتح النهارده {time}', {'time': hourText(doctor.opensAt!)}),
      good: true,
      more: doctor.booked > 0 ? booked(doctor.booked) : null,
    ),
    'DONE' => (
      text: reopens == null
          ? tr('خلص النهارده')
          : tr('خلص النهارده، يفتح {day}', {'day': clinicWeekday(reopens)}),
      good: false,
      more: null,
    ),
    _ => (
      text: reopens == null
          ? tr('مقفول دلوقتي')
          : tr('مقفول النهارده، يفتح {day}', {'day': clinicWeekday(reopens)}),
      good: false,
      more: null,
    ),
  };
}

/// Letters that people write in more than one way are the same letter to a search.
String plainWords(String words) => words
    .toLowerCase()
    .replaceAll(RegExp('[\u064b-\u0652\u0640]'), '')
    .replaceAll(
      RegExp('[\u0623\u0625\u0622]'),
      '\u0627',
    ) // hamza on or under alef
    .replaceAll('\u0629', '\u0647') // teh marbuta
    .replaceAll('\u0649', '\u064a') // alef maksura
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

/// Whether a doctor is meant by [words]: their name, title or specialty.
bool matchesDoctor(Doctor doctor, String words) {
  final wanted = plainWords(words);
  if (wanted.isEmpty) return true;
  final all = plainWords(
    '${doctor.name} ${doctor.title ?? ''} ${specialtyOf(doctor.specialty).label}',
  );
  return wanted.split(' ').every(all.contains);
}

/// The square with a turn's number: red for the one that is being followed.
class TurnSquare extends StatelessWidget {
  const TurnSquare(this.child, {super.key, this.strong = false});
  TurnSquare.number(int number, {super.key, this.strong = false})
    : child = OneLine(
        '$number',
        alignment: Alignment.center,
        style: TextStyle(
          color: strong ? Colors.white : tayarakInk,
          fontSize: 19,
          height: 1.3,
          fontWeight: FontWeight.w800,
        ),
      );
  final Widget child;
  final bool strong;
  @override
  Widget build(BuildContext context) => Container(
    width: 48,
    height: 48,
    alignment: Alignment.center,
    padding: const EdgeInsets.all(6),
    decoration: BoxDecoration(
      color: strong ? tayarakRed : tayarakCanvas,
      borderRadius: BorderRadius.circular(14),
    ),
    child: child,
  );
}

/// One fact of a page: an icon, the fact, a quiet line under it, and at most one red word to press.
class FactRow extends StatelessWidget {
  const FactRow({
    super.key,
    required this.icon,
    required this.title,
    this.line,
    this.action,
    this.onAction,
  });
  final IconData icon;
  final String title;
  final String? line, action;
  final VoidCallback? onAction;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 9),
    child: Row(
      children: [
        Icon(icon, color: tayarakMuted, size: 24),
        const SizedBox(width: 14),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 15,
                  height: 1.45,
                  fontWeight: FontWeight.w600,
                ),
              ),
              if (line != null)
                Text(
                  line!,
                  style: const TextStyle(
                    color: tayarakMuted,
                    fontSize: 13,
                    height: 1.45,
                  ),
                ),
            ],
          ),
        ),
        if (action != null && onAction != null)
          TextButton(
            style: TextButton.styleFrom(
              foregroundColor: tayarakDeepRed,
              minimumSize: const Size(48, 48),
              padding: const EdgeInsetsDirectional.only(start: 12),
              textStyle: const TextStyle(
                fontFamily: 'Cairo',
                fontSize: 14,
                fontWeight: FontWeight.w800,
              ),
            ),
            onPressed: onAction,
            child: Text(action!),
          ),
      ],
    ),
  );
}

/// One choice of a few, as a card: a red edge and a filled mark when it is the chosen one, faded when it cannot be.
class ChoiceCard extends StatelessWidget {
  const ChoiceCard({
    super.key,
    required this.selected,
    required this.onTap,
    required this.title,
    this.line,
    this.leading,
    this.trailing,
  });
  final bool selected;
  final VoidCallback? onTap;
  final String title;
  final String? line;
  final Widget? leading;

  /// Instead of the round mark: the price of a kind of visit.
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 5),
    child: Semantics(
      inMutuallyExclusiveGroup: true,
      checked: selected,
      enabled: onTap != null,
      button: true,
      child: Material(
        color: selected ? const Color(0xFFFFF8F7) : Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(
            color: selected ? tayarakRed : tayarakLine,
            width: selected ? 1.5 : 1,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 64),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Row(
                children: [
                  if (leading != null) ...[leading!, const SizedBox(width: 12)],
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          title,
                          style: TextStyle(
                            color: onTap == null ? tayarakMuted : tayarakInk,
                            fontSize: 15.5,
                            height: 1.4,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        if (line != null)
                          Text(
                            line!,
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 13,
                              height: 1.45,
                            ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 10),
                  // A long price at a large text size gets smaller before it pushes the words out.
                  if (trailing != null)
                    ConstrainedBox(
                      constraints: BoxConstraints(
                        maxWidth: MediaQuery.sizeOf(context).width * .36,
                      ),
                      child: FittedBox(fit: BoxFit.scaleDown, child: trailing),
                    )
                  else
                    Icon(
                      selected
                          ? Icons.radio_button_checked
                          : Icons.radio_button_unchecked,
                      color: selected ? tayarakRed : tayarakMuted,
                      size: 24,
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/// The quieter of two buttons: grey, or red words for the one that takes something away.
ButtonStyle quietButton({bool danger = false}) => FilledButton.styleFrom(
  backgroundColor: tayarakCanvas,
  foregroundColor: danger ? tayarakDeepRed : tayarakInk,
);

/// Asks before something that cannot be taken back. True only for the red button.
Future<bool> askSure(
  BuildContext context, {
  required String title,
  required String message,
  required String yes,
  required String no,
}) async =>
    await showModalBottomSheet<bool>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (sheet) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 20,
                  height: 1.4,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 4),
              Text(message, style: const TextStyle(color: tayarakMuted)),
              const SizedBox(height: 18),
              ButtonRow(
                children: [
                  FilledButton(
                    onPressed: () => Navigator.pop(sheet, true),
                    child: Text(yes, textAlign: TextAlign.center),
                  ),
                  FilledButton(
                    style: quietButton(),
                    onPressed: () => Navigator.pop(sheet, false),
                    child: Text(no, textAlign: TextAlign.center),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    ) ??
    false;
