/// The Rider app's design v2 pieces (2026-12-12): presentation only. Every action and every figure still comes from
/// ConnectedRider and the service; nothing here invents a number the service did not send.
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/rider_performance_screen.dart' show percentLabel;
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

const riderGreen = Color(0xFF137A48), riderGreenSoft = Color(0xFFE6F6EE);
const riderRedSoft = Color(0xFFFFE9E6);

/// The red welcome card at the top of a tab.
class RiderHero extends StatelessWidget {
  const RiderHero({
    super.key,
    required this.title,
    this.subtitle,
    this.leading,
    this.trailing,
    this.child,
  });
  final String title;
  final String? subtitle;
  final Widget? leading, trailing, child;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(24),
      gradient: const LinearGradient(
        begin: AlignmentDirectional.topStart,
        end: AlignmentDirectional.bottomEnd,
        colors: [tayarakRed, tayarakDeepRed],
      ),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            if (leading != null) ...[leading!, const SizedBox(width: 12)],
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 20,
                      fontWeight: FontWeight.w900,
                      height: 1.4,
                    ),
                  ),
                  if (subtitle != null)
                    Text(
                      subtitle!,
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                ],
              ),
            ),
            ?trailing,
          ],
        ),
        if (child != null) ...[const SizedBox(height: 12), child!],
      ],
    ),
  );
}

/// A round frame for the Rider's own photo on the red card.
class HeroAvatar extends StatelessWidget {
  const HeroAvatar({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => Container(
    width: 48,
    height: 48,
    padding: const EdgeInsets.all(2),
    decoration: const BoxDecoration(
      color: Colors.white,
      shape: BoxShape.circle,
    ),
    child: ClipOval(
      child: ColoredBox(color: const Color(0xFFFFD9D2), child: child),
    ),
  );
}

/// The big receive-offers switch: green when on, dashed-looking white when off. The whole card is one switch.
class OnlineCard extends StatelessWidget {
  const OnlineCard({
    super.key,
    required this.online,
    required this.onChanged,
    required this.title,
    required this.note,
  });
  final bool online;
  final ValueChanged<bool>? onChanged;
  final String title, note;
  @override
  Widget build(BuildContext context) {
    final foreground = online ? Colors.white : tayarakInk;
    return MergeSemantics(
      child: Material(
        color: online ? riderGreen : Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: online
              ? BorderSide.none
              : const BorderSide(color: Color(0xFFCFC3C6), width: 1.5),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          excludeFromSemantics: true,
          onTap: onChanged == null ? null : () => onChanged!(!online),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 64),
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(16, 10, 10, 10),
              child: Row(
                children: [
                  Icon(
                    online ? Icons.wifi_tethering : Icons.wifi_tethering_off,
                    color: online ? Colors.white : tayarakMuted,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: TextStyle(
                            color: foreground,
                            fontSize: 17,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        Text(
                          note,
                          style: TextStyle(
                            color: online
                                ? const Color(0xFFE6F6EE)
                                : tayarakMuted,
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Switch(
                    value: online,
                    activeThumbColor: riderGreen,
                    activeTrackColor: Colors.white,
                    onChanged: onChanged,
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

/// One figure in a row of three.
class StatBox extends StatelessWidget {
  const StatBox({super.key, required this.value, required this.label});
  final String value, label;
  @override
  Widget build(BuildContext context) => Expanded(
    child: Container(
      margin: const EdgeInsets.symmetric(horizontal: 4),
      padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: tayarakLine),
      ),
      child: Column(
        children: [
          Text(
            value,
            style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900),
          ),
          Text(
            label,
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: tayarakMuted,
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              height: 1.3,
            ),
          ),
        ],
      ),
    ),
  );
}

String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// Today's own figures (Cairo day), from the same service answer as «أدائي». A courtesy: when the service does not
/// answer, the row is simply not shown, and the work screen never waits for it.
class RiderTodayStats extends StatefulWidget {
  const RiderTodayStats({super.key, required this.api, this.clock});
  final TayarakApi api;
  final DateTime Function()? clock;
  @override
  State<RiderTodayStats> createState() => _RiderTodayStatsState();
}

class _RiderTodayStatsState extends State<RiderTodayStats> {
  RiderPerformance? data;
  @override
  void initState() {
    super.initState();
    () async {
      try {
        final now = cairoClock((widget.clock ?? DateTime.now)());
        final today = _day(now);
        final value = await widget.api.myPerformance(today, today);
        if (mounted) setState(() => data = value);
      } catch (_) {
        // Informational only.
      }
    }();
  }

  @override
  Widget build(BuildContext context) {
    final value = data;
    if (value == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            header: true,
            child: Text(
              tr('النهاردة'),
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900),
            ),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              StatBox(value: '${value.completed}', label: tr('طلبات سلّمتها')),
              StatBox(
                value: value.acceptanceRateBps == null
                    ? '—'
                    : percentLabel(value.acceptanceRateBps!),
                label: tr('نسبة القبول'),
              ),
              StatBox(
                value: value.rating.average == null
                    ? '—'
                    : value.rating.average!.toStringAsFixed(1),
                label: tr('تقييمك'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// The top of an offer: the Rider's share, big, and the time left.
class OfferHeader extends StatelessWidget {
  const OfferHeader({
    super.key,
    required this.title,
    required this.share,
    required this.timer,
  });
  final String title, share;
  final Widget timer;
  @override
  // A Wrap, not a Row: at large text sizes the time left moves under the share instead of overflowing.
  Widget build(BuildContext context) => Wrap(
    alignment: WrapAlignment.spaceBetween,
    crossAxisAlignment: WrapCrossAlignment.start,
    spacing: 10,
    runSpacing: 6,
    children: [
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          Text(
            share,
            style: const TextStyle(
              color: tayarakDeepRed,
              fontSize: 28,
              fontWeight: FontWeight.w900,
              height: 1.3,
            ),
          ),
        ],
      ),
      timer,
    ],
  );
}

/// A soft grey box with one figure of an offer.
class OfferFact extends StatelessWidget {
  const OfferFact({
    super.key,
    required this.icon,
    required this.value,
    required this.label,
  });
  final IconData icon;
  final String value, label;
  @override
  Widget build(BuildContext context) => Expanded(
    child: Container(
      margin: const EdgeInsets.symmetric(horizontal: 3),
      padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
      decoration: BoxDecoration(
        color: const Color(0xFFF7F4F5),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        children: [
          Icon(icon, color: tayarakRed, size: 20),
          Text(
            value,
            textAlign: TextAlign.center,
            style: const TextStyle(fontWeight: FontWeight.w900),
          ),
          Text(
            label,
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: tayarakMuted,
              fontSize: 12,
              height: 1.3,
            ),
          ),
        ],
      ),
    ),
  );
}

/// A small rounded square holding an icon, as in the design's lists.
class IconBadge extends StatelessWidget {
  const IconBadge(
    this.icon, {
    super.key,
    this.color = tayarakRed,
    this.background = riderRedSoft,
    this.size = 36,
  });
  final IconData icon;
  final Color color, background;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(
      color: background,
      borderRadius: BorderRadius.circular(size / 3),
    ),
    child: Icon(icon, color: color, size: size * 0.55),
  );
}

/// The profile card at the top of «حسابي»: photo, name, and the account's real state.
class ProfileHeader extends StatelessWidget {
  const ProfileHeader({
    super.key,
    required this.photo,
    required this.name,
    required this.subtitle,
    required this.onTap,
    this.badges = const [],
  });
  final Widget photo;
  final String name, subtitle;
  final VoidCallback? onTap;
  final List<Widget> badges;
  @override
  Widget build(BuildContext context) => Card(
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(
          children: [
            Container(
              width: 62,
              height: 62,
              padding: const EdgeInsets.all(2.5),
              decoration: const BoxDecoration(
                color: tayarakGold,
                shape: BoxShape.circle,
              ),
              child: ClipOval(
                child: ColoredBox(color: const Color(0xFFFFD9D2), child: photo),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    name,
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  Text(
                    subtitle,
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
                  if (badges.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Wrap(spacing: 6, runSpacing: 4, children: badges),
                  ],
                ],
              ),
            ),
            const Icon(Icons.chevron_right, color: tayarakMuted),
          ],
        ),
      ),
    ),
  );
}
