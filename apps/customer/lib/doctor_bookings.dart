import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'customer_design.dart';
import 'doctor_booking.dart';
import 'doctor_turn.dart';
import 'doctors_common.dart';

/// «حجوزات الدكاترة» in «طلباتي»: the turns to come of the customer and their people, and the visits that are over.
class DoctorBookingCards extends StatelessWidget {
  const DoctorBookingCards({
    super.key,
    required this.api,
    required this.next,
    required this.past,
    required this.onBack,
    this.onOlder,
  });
  final TayarakApi api;
  final DoctorBookings? next, past;

  /// Something may have changed on the page that closed.
  final VoidCallback onBack;

  /// Reads the visits before the last one shown; null when there are none.
  final VoidCallback? onOlder;

  Future<void> open(BuildContext context, DoctorBooking booking) async {
    await openDoctorTurn(context, api, booking.id);
    onBack();
  }

  Future<void> again(BuildContext context, DoctorBooking booking) async {
    await openDoctorBooking(
      context,
      api,
      booking.doctor,
      personId: booking.personId,
    );
    onBack();
  }

  @override
  Widget build(BuildContext context) {
    final coming = next?.items ?? const [], over = past?.items ?? const [];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (coming.isNotEmpty) SectionTitle(tr('الجاية')),
        for (final booking in coming)
          _BookingCard(
            booking: booking,
            today: next!.today,
            onTap: () => open(context, booking),
          ),
        if (over.isNotEmpty) SectionTitle(tr('اللي فاتت')),
        for (final booking in over)
          _BookingCard(
            booking: booking,
            today: past!.today,
            onTap: () => open(context, booking),
            onAgain: booking.personId == null || !booking.doctor.takesBookings
                ? null
                : () => again(context, booking),
          ),
        if (onOlder != null)
          Padding(
            padding: const EdgeInsets.all(16),
            child: OutlinedButton(
              onPressed: onOlder,
              child: Text(tr('حجوزات أقدم')),
            ),
          ),
      ],
    );
  }
}

class _BookingCard extends StatelessWidget {
  const _BookingCard({
    required this.booking,
    required this.today,
    required this.onTap,
    this.onAgain,
  });
  final DoctorBooking booking;
  final String today;
  final VoidCallback onTap;
  final VoidCallback? onAgain;
  @override
  Widget build(BuildContext context) {
    final line = booking.line, now = booking.day == today;
    final live = booking.open && line != null;
    final waits = live && now && booking.status == 'CONFIRMED';
    final (state, tone) = waits
        ? (aheadText(booking, line.ahead), Tone.warning)
        : bookingState(booking);
    final day = clinicDayText(booking.day, today, short: true);
    final done = booking.status == 'COMPLETED';
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 5, 16, 5),
      child: Material(
        key: ValueKey('booking-${booking.id}'),
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(
            color: live && now ? tayarakRed : tayarakLine,
            width: live && now ? 1.5 : 1,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: Semantics(
          button: true,
          child: InkWell(
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(14, 14, 14, 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      live
                          ? TurnSquare.number(booking.turnNumber, strong: now)
                          : TurnSquare(
                              Icon(
                                done
                                    ? Icons.check_rounded
                                    : Icons.close_rounded,
                                color: done ? tayarakInk : tayarakMuted,
                                size: 24,
                              ),
                            ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              personTitle(
                                booking.relation,
                                booking.sex,
                                booking.personName,
                              ),
                              style: const TextStyle(
                                fontSize: 15.5,
                                height: 1.4,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            Text(
                              '${isolate(booking.doctor.name)} • ${visitName(booking.isFollowUp)}',
                              style: const TextStyle(
                                color: tayarakMuted,
                                fontSize: 13,
                                height: 1.45,
                              ),
                            ),
                            const SizedBox(height: 4),
                            StatusChip(state, tone: tone),
                          ],
                        ),
                      ),
                    ],
                  ),
                  // The button goes under the time when both do not fit on a line.
                  Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        line?.expected == null
                            ? day
                            : '$day${tr('، ')}${aroundText(line!.expected!)}',
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 13.5,
                        ),
                      ),
                      TextButton(
                        onPressed: onAgain ?? onTap,
                        child: Text(
                          onAgain != null
                              ? tr('احجز تاني')
                              : live && now
                              ? tr('تابع الدور')
                              // The clinic closed that day, and the turn may go to another one.
                              : booking.closedByClinic && booking.canMove
                              ? tr('اختار يوم تاني')
                              : tr('التفاصيل'),
                        ),
                      ),
                    ],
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
