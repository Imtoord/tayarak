/// «حسابي» design v5 (owner, 19 December 2026, rider-05.png ١٣): the Rider's photo in the middle with a camera to
/// change it, name, phone and state, three tiles (rating, acceptance, vehicle), one notice for the state that needs
/// the Rider (waiting for approval, photo waiting or refused, paused, commission overdue), then one clean list. Every figure comes from the service; a part whose answer fails is
/// simply left out. The email and the region's name are not in any answer the app reads, so they are not shown.
library;

import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/rider_performance_screen.dart' show percentLabel;
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/ui.dart';

String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// What the app knows about this Rider besides [RiderSelf]. Each part stays as it was last read until its next answer: a
/// network that is away takes nothing off the screen.
class ProfileFacts {
  ProfileFacts();
  ProfileFacts._of(ProfileFacts last)
    : phone = last.phone,
      face = last.face,
      month = last.month,
      commissionOverdue = last.commissionOverdue,
      _photo = last._photo;
  String? phone;

  /// The Rider's photo as customers see it.
  Uint8List? face;
  RiderPerformance? month;
  bool commissionOverdue = false;
  RiderPhotoStatus? _photo;
  RiderPhotoStatus? get photo => _photo;

  /// Where customers see no photo, the Rider sees none either.
  set photo(RiderPhotoStatus? value) {
    _photo = value;
    if (value?.inUse == false) face = null;
  }
}

extension KnownFacts on ValueNotifier<ProfileFacts> {
  /// One answer is here; the other parts stay.
  void put(void Function(ProfileFacts facts) answer) {
    final next = ProfileFacts._of(value);
    answer(next);
    value = next;
  }
}

/// The Rider's own photo in the round frame around it: the last one read, or a plain icon when there never was one. It is
/// kept only in memory.
class RiderFace extends StatefulWidget {
  const RiderFace({super.key, required this.api, required this.facts});
  final TayarakApi api;
  final ValueNotifier<ProfileFacts> facts;
  @override
  State<RiderFace> createState() => _RiderFaceState();
}

class _RiderFaceState extends State<RiderFace> {
  @override
  void initState() {
    super.initState();
    () async {
      try {
        final face = await widget.api.ownRiderPhoto();
        if (mounted && face != null) widget.facts.put((f) => f.face = face);
      } catch (_) {
        // Informational only.
      }
    }();
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<ProfileFacts>(
    valueListenable: widget.facts,
    builder: (context, facts, _) {
      const plain = ExcludeSemantics(
        child: ColoredBox(
          color: tayarakRedSoft,
          child: FractionallySizedBox(
            widthFactor: 0.54,
            heightFactor: 0.54,
            child: FittedBox(child: Icon(Icons.person, color: tayarakRed)),
          ),
        ),
      );
      final face = facts.face;
      if (face == null) return plain;
      return Image.memory(
        face,
        fit: BoxFit.cover,
        semanticLabel: tr('صورتك اللي العميل بيشوفها'),
        errorBuilder: (_, _, _) => plain,
      );
    },
  );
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
    final now = cairoClock((widget.clock ?? DateTime.now)());
    Future<void> read<T>(
      Future<T> Function() ask,
      void Function(ProfileFacts facts, T answer) put,
    ) async {
      try {
        final answer = await ask();
        if (mounted) widget.facts.put((facts) => put(facts, answer));
      } catch (_) {
        // Informational only.
      }
    }

    await Future.wait([
      read(widget.api.account, (facts, me) => facts.phone = me.phone),
      read(widget.api.riderPhotoStatus, (facts, now) => facts.photo = now),
      read(
        () => widget.api.myPerformance(
          _day(now.subtract(const Duration(days: 29))),
          _day(now),
        ),
        (facts, month) => facts.month = month,
      ),
      read(
        widget.api.liveStatement,
        (facts, account) => facts.commissionOverdue = account.commissionOverdue,
      ),
    ]);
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
          const SizedBox(height: 4),
          Center(
            child: SizedBox(
              width: 128,
              height: 128,
              child: Stack(
                children: [
                  Positioned.fill(
                    child: Container(
                      padding: const EdgeInsets.all(3),
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: photo?.inUse == true ? tayarakGold : tayarakLine,
                      ),
                      child: ClipOval(
                        child: ColoredBox(color: infoSoft, child: widget.photo),
                      ),
                    ),
                  ),
                  PositionedDirectional(
                    bottom: 0,
                    start: 0,
                    child: RoundAction(
                      icon: Icons.photo_camera_outlined,
                      tooltip: tr('صورتي'),
                      size: 48,
                      background: tayarakSurface,
                      shadow: true,
                      onPressed: widget.onPhoto,
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
          Text(
            widget.api.identity?.name ?? '',
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900),
          ),
          if (facts.phone != null)
            Text(
              shownPhone(facts.phone!),
              textAlign: TextAlign.center,
              textDirection: TextDirection.ltr,
              style: const TextStyle(color: tayarakMuted, fontSize: 14),
            ),
          const SizedBox(height: 6),
          Wrap(
            alignment: WrapAlignment.center,
            spacing: 6,
            runSpacing: 4,
            children: [
              if (active)
                StatusChip(tr('حساب شغّال'), tone: Tone.success)
              else if (waiting)
                StatusChip(tr('مستني موافقة الإدارة'), tone: Tone.info)
              else if (rider != null)
                StatusChip(tr('موقوف عن العروض'), tone: Tone.warning),
              if (reviewing)
                StatusChip(tr('الصورة بتتراجع'), tone: Tone.info)
              else if (refused)
                StatusChip(tr('الصورة اترفضت'), tone: Tone.warning),
              if (active && facts.commissionOverdue)
                StatusChip(tr('عمولة متأخرة'), tone: Tone.warning),
            ],
          ),
          const SizedBox(height: 14),
          TileRow(
            children: [
              StatTile(
                value: month?.rating.average == null
                    ? '—'
                    : '★ ${month!.rating.average!.toStringAsFixed(1)}',
                label: tr('تقييمك'),
              ),
              StatTile(
                value: month?.acceptanceRateBps == null
                    ? '—'
                    : percentLabel(month!.acceptanceRateBps!),
                label: tr('نسبة القبول'),
              ),
              if (rider?.vehicleType != null)
                StatTile(
                  value: liveVehicles[rider!.vehicleType] ?? rider.vehicleType!,
                  label: tr('مركبتك'),
                ),
            ],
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
      Tone.info => (infoSoft, infoInk),
      Tone.warning => (tayarakGoldSoft, warningInk),
      _ => (tayarakRedSoft, errorInk),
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

/// Rows on white with thin lines between them, under an optional bold title (design v5 lists). Shared tiles that
/// draw a card of their own draw none here.
class FlatGroup extends StatelessWidget {
  const FlatGroup({super.key, this.title, required this.children});
  final String? title;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    if (children.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (title != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Semantics(
              header: true,
              child: Text(
                title!,
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
          ),
        Theme(
          data: Theme.of(context).copyWith(
            cardTheme: const CardThemeData(
              margin: EdgeInsets.zero,
              elevation: 0,
              color: Colors.transparent,
              shape: RoundedRectangleBorder(),
            ),
          ),
          child: KitList(children: children),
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
