/// «حسابي» design v4 (owner, 17 December 2026): the Rider's card (photo, name, phone, state, rating, acceptance,
/// vehicle), one notice for the state that needs the Rider (waiting for approval, photo waiting or refused, paused,
/// commission overdue), then the links in groups. Every figure comes from the service; a part whose answer fails is
/// simply left out. The email and the region's name are not in any answer the app reads, so they are not shown.
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/rider_performance_screen.dart' show percentLabel;
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// What «حسابي» reads besides RiderSelf. Each part stays null when its answer fails.
class ProfileFacts {
  String? phone;
  RiderPhotoStatus? photo;
  RiderPerformance? month;
  bool commissionOverdue = false;
}

class RiderProfileTop extends StatefulWidget {
  const RiderProfileTop({
    super.key,
    required this.api,
    required this.rider,
    required this.photo,
    required this.facts,
    required this.onAccount,
    required this.onPhoto,
    required this.onSupport,
    required this.onStatement,
    this.clock,
  });
  final TayarakApi api;
  final RiderSelf? rider;
  final Widget photo;

  /// Shared with the «صورتي» line below, so it says the same as the notice.
  final ValueNotifier<ProfileFacts> facts;
  final VoidCallback? onAccount, onPhoto, onSupport, onStatement;
  final DateTime Function()? clock;
  @override
  State<RiderProfileTop> createState() => _RiderProfileTopState();
}

class _RiderProfileTopState extends State<RiderProfileTop> {
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    final facts = ProfileFacts();
    final now = cairoClock((widget.clock ?? DateTime.now)());
    Future<void> quietly(Future<void> Function() step) async {
      try {
        await step();
      } catch (_) {
        // Informational only.
      }
    }

    await Future.wait([
      quietly(() async => facts.phone = (await widget.api.account()).phone),
      quietly(() async => facts.photo = await widget.api.riderPhotoStatus()),
      quietly(
        () async => facts.month = await widget.api.myPerformance(
          _day(now.subtract(const Duration(days: 29))),
          _day(now),
        ),
      ),
      quietly(
        () async => facts.commissionOverdue =
            (await widget.api.liveStatement()).commissionOverdue,
      ),
    ]);
    if (mounted) widget.facts.value = facts;
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<ProfileFacts>(
    valueListenable: widget.facts,
    builder: (context, facts, _) {
      final rider = widget.rider;
      final active = rider?.status == 'ACTIVE';
      final waiting = rider?.awaitingApproval == true;
      final photo = facts.photo;
      final refused =
          photo?.refusedBecause != null && photo?.waitingSince == null;
      final reviewing = photo?.waitingSince != null;
      final month = facts.month;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Card(
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                InkWell(
                  onTap: widget.onAccount,
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Row(
                      children: [
                        Container(
                          width: 66,
                          height: 66,
                          padding: const EdgeInsets.all(2.5),
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: photo?.inUse == true
                                ? tayarakGold
                                : const Color(0xFFCFC3C6),
                          ),
                          child: ClipOval(
                            child: ColoredBox(
                              color: const Color(0xFFFFD9D2),
                              child: widget.photo,
                            ),
                          ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                widget.api.identity?.name ?? '',
                                style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                              if (facts.phone != null)
                                Text(
                                  facts.phone!,
                                  textDirection: TextDirection.ltr,
                                  style: const TextStyle(
                                    color: tayarakMuted,
                                    fontSize: 13,
                                  ),
                                ),
                              const SizedBox(height: 4),
                              Wrap(
                                spacing: 6,
                                runSpacing: 4,
                                children: [
                                  if (active)
                                    StatusChip(
                                      tr('حساب شغّال'),
                                      tone: Tone.success,
                                    )
                                  else if (waiting)
                                    StatusChip(
                                      tr('مستني موافقة الإدارة'),
                                      tone: Tone.info,
                                    )
                                  else if (rider != null)
                                    StatusChip(
                                      tr('موقوف عن العروض'),
                                      tone: Tone.warning,
                                    ),
                                  if (reviewing)
                                    StatusChip(
                                      tr('الصورة بتتراجع'),
                                      tone: Tone.info,
                                    )
                                  else if (refused)
                                    StatusChip(
                                      tr('الصورة اترفضت'),
                                      tone: Tone.warning,
                                    ),
                                  if (active && facts.commissionOverdue)
                                    StatusChip(
                                      tr('عمولة متأخرة'),
                                      tone: Tone.warning,
                                    ),
                                ],
                              ),
                            ],
                          ),
                        ),
                        const Icon(Icons.chevron_right, color: tayarakMuted),
                      ],
                    ),
                  ),
                ),
                const Divider(height: 1, color: Color(0xFFF3ECEE)),
                IntrinsicHeight(
                  child: Row(
                    children: [
                      _Fact(
                        value: month?.rating.average == null
                            ? '—'
                            : '★ ${month!.rating.average!.toStringAsFixed(1)}',
                        label: tr('تقييمك'),
                      ),
                      const VerticalDivider(width: 1, color: Color(0xFFF3ECEE)),
                      _Fact(
                        value: month?.acceptanceRateBps == null
                            ? '—'
                            : percentLabel(month!.acceptanceRateBps!),
                        label: tr('نسبة القبول'),
                      ),
                      if (rider?.vehicleType != null) ...[
                        const VerticalDivider(
                          width: 1,
                          color: Color(0xFFF3ECEE),
                        ),
                        _Fact(
                          value:
                              liveVehicles[rider!.vehicleType] ??
                              rider.vehicleType!,
                          label: tr('مركبتك'),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
          ?_notice(
            rider: rider,
            waiting: waiting,
            active: active,
            reviewing: reviewing,
            refused: refused ? photo!.refusedBecause : null,
            overdue: facts.commissionOverdue,
          ),
        ],
      );
    },
  );

  Widget? _notice({
    required RiderSelf? rider,
    required bool waiting,
    required bool active,
    required bool reviewing,
    required String? refused,
    required bool overdue,
  }) {
    if (rider == null) return null;
    if (waiting) {
      return ProfileNotice(
        tone: Tone.info,
        icon: Icons.schedule,
        title: tr('حسابك اتعمل ومستني الموافقة'),
        message: tr(
          'هنكلمك على رقمك ونتأكد من بطاقتك، وهيوصلك إيميل أول ما يتفعّل.',
        ),
      );
    }
    if (!active) {
      return ProfileNotice(
        tone: Tone.danger,
        icon: Icons.warning_amber_rounded,
        title: tr('الإدارة موقفة حسابك عن العروض'),
        message: tr(
          'تقدر تكمّل الطلبات اللي معاك وتشوف كشوفك. كلّم الإدارة علشان ترجع تستقبل.',
        ),
        action: tr('كلّم المساعدة'),
        onAction: widget.onSupport,
      );
    }
    if (overdue) {
      return ProfileNotice(
        tone: Tone.warning,
        icon: Icons.receipt_long_outlined,
        title: tr('عليك عمولة عدّى ميعادها'),
        message: tr(
          'مش هتجيلك عروض جديدة لحد ما تدفع العمولة المتأخرة ويتسجّل الدفع.',
        ),
        action: tr('افتح كشف حسابك'),
        onAction: widget.onStatement,
      );
    }
    if (refused != null) {
      return ProfileNotice(
        tone: Tone.danger,
        icon: Icons.photo_camera_outlined,
        title: tr('الصورة اترفضت'),
        message: tr('السبب: {reason}', {'reason': refused}),
        action: tr('صوّر من جديد'),
        onAction: widget.onPhoto,
      );
    }
    if (reviewing) {
      return ProfileNotice(
        tone: Tone.warning,
        icon: Icons.photo_camera_outlined,
        title: tr('صورتك الجديدة بتتراجع'),
        message: tr('العميل هيشوفها أول ما الإدارة توافق عليها.'),
      );
    }
    return null;
  }
}

class _Fact extends StatelessWidget {
  const _Fact({required this.value, required this.label});
  final String value, label;
  @override
  Widget build(BuildContext context) => Expanded(
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
      child: Column(
        children: [
          Text(
            value,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900),
          ),
          Text(
            label,
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: tayarakMuted,
              fontSize: 12,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    ),
  );
}

/// The coloured box under the card that says what the account's state means and the one thing to do.
class ProfileNotice extends StatelessWidget {
  const ProfileNotice({
    super.key,
    required this.tone,
    required this.icon,
    required this.title,
    required this.message,
    this.action,
    this.onAction,
  });
  final Tone tone;
  final IconData icon;
  final String title, message;
  final String? action;
  final VoidCallback? onAction;
  @override
  Widget build(BuildContext context) {
    final (background, foreground) = switch (tone) {
      Tone.info => (const Color(0xFFEAF2FF), const Color(0xFF1E4B8F)),
      Tone.warning => (const Color(0xFFFFF4D6), const Color(0xFF6B4200)),
      _ => (const Color(0xFFFFE9E6), const Color(0xFF8E0010)),
    };
    return Container(
      margin: const EdgeInsets.only(top: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: foreground),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    color: foreground,
                    fontSize: 15,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                Text(
                  message,
                  style: TextStyle(
                    color: foreground,
                    fontWeight: FontWeight.w600,
                    height: 1.6,
                  ),
                ),
                if (action != null && onAction != null) ...[
                  const SizedBox(height: 6),
                  FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: foreground,
                      minimumSize: const Size(0, 44),
                    ),
                    onPressed: onAction,
                    child: Text(action!),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Links in one white box with thin lines between them, under a small grey title.
class TileGroup extends StatelessWidget {
  const TileGroup({super.key, required this.title, required this.children});
  final String title;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    if (children.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(6, 16, 6, 6),
          child: Semantics(
            header: true,
            child: Text(
              title,
              style: const TextStyle(
                color: tayarakMuted,
                fontSize: 13.5,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
        ),
        Card(
          clipBehavior: Clip.antiAlias,
          child: Theme(
            // The links inside draw no card of their own.
            data: Theme.of(context).copyWith(
              cardTheme: const CardThemeData(
                margin: EdgeInsets.zero,
                elevation: 0,
                color: Colors.transparent,
                shape: RoundedRectangleBorder(),
              ),
            ),
            child: Column(
              children: [
                for (final (index, child) in children.indexed) ...[
                  if (index > 0)
                    const Divider(
                      height: 1,
                      indent: 14,
                      endIndent: 14,
                      color: Color(0xFFF3ECEE),
                    ),
                  child,
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// The «صورتي» line: what the photo's state is, from the same answer as the notice.
String photoLine(RiderPhotoStatus? photo) {
  if (photo == null) return tr('الصورة اللي العميل بيشوفها وانت شايل طلبه');
  if (photo.waitingSince != null) return tr('بتتراجع');
  if (photo.refusedBecause != null) return tr('اترفضت • صوّر من جديد');
  if (!photo.inUse) return tr('حط صورتك علشان العميل يعرفك');
  return tr('الصورة اللي العميل بيشوفها وانت شايل طلبه');
}
