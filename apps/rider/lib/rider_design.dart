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
    final small = TextStyle(
      color: tayarakMuted,
      fontSize: 13,
      fontWeight: FontWeight.w600,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionTitle(tr('إنجازك النهارده')),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(tr('طلبات سلّمتها'), style: small),
                      Text(
                        '${value.completed}',
                        style: const TextStyle(
                          fontSize: 30,
                          fontWeight: FontWeight.w900,
                          height: 1.2,
                        ),
                      ),
                    ],
                  ),
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    SoftTag(
                      tr('نسبة القبول {value}', {
                        'value': value.acceptanceRateBps == null
                            ? '—'
                            : percentLabel(value.acceptanceRateBps!),
                      }),
                    ),
                    const SizedBox(height: 6),
                    SoftTag(
                      tr('تقييمك {value}', {
                        'value': value.rating.average == null
                            ? '—'
                            : value.rating.average!.toStringAsFixed(1),
                      }),
                      color: const Color(0xFF8A5A00),
                      background: const Color(0xFFFFF4D6),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ],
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

// ---- Design v4 (owner's mockups, 17 December 2026): home with the switch in the red bar, offer cards with the
// shop-to-customer line, the trip in hand, and today's figures. Only what the service sends is shown: no countdown
// on an offer (offers stay until a Rider accepts), no earnings or comparison the service does not give.

/// The red bar at the top of «الرئيسية»: photo, name, the receive-offers state, and the switch. The name, the
/// state and the switch are one control, so a tap anywhere on them toggles it and a screen reader hears one switch.
class RiderTopBar extends StatelessWidget {
  const RiderTopBar({
    super.key,
    required this.photo,
    required this.name,
    required this.status,
    required this.online,
    required this.onChanged,
    this.actions = const [],
    this.orders,
  });
  final Widget photo;
  final String name, status;

  /// «طلبات معاك: …» when the Rider carries orders.
  final String? orders;
  final bool? online;
  final ValueChanged<bool>? onChanged;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top;
    final on = online == true;
    return Container(
      padding: EdgeInsetsDirectional.fromSTEB(16, top + 4, 12, 16),
      decoration: const BoxDecoration(
        borderRadius: BorderRadius.vertical(bottom: Radius.circular(28)),
        gradient: LinearGradient(
          begin: AlignmentDirectional.topStart,
          end: AlignmentDirectional.bottomEnd,
          colors: [tayarakRed, tayarakDeepRed],
        ),
      ),
      child: Theme(
        data: Theme.of(context).copyWith(
          iconTheme: const IconThemeData(color: Colors.white),
          iconButtonTheme: IconButtonThemeData(
            style: IconButton.styleFrom(foregroundColor: Colors.white),
          ),
          textButtonTheme: TextButtonThemeData(
            style: TextButton.styleFrom(foregroundColor: Colors.white),
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(alignment: WrapAlignment.end, children: actions),
            Row(
              children: [
                HeroAvatar(child: photo),
                const SizedBox(width: 12),
                Expanded(
                  child: MergeSemantics(
                    child: Material(
                      type: MaterialType.transparency,
                      child: InkWell(
                        borderRadius: BorderRadius.circular(16),
                        excludeFromSemantics: true,
                        onTap: onChanged == null || online == null
                            ? null
                            : () => onChanged!(!on),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 56),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      name,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 18,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                    Row(
                                      children: [
                                        Container(
                                          width: 8,
                                          height: 8,
                                          decoration: BoxDecoration(
                                            shape: BoxShape.circle,
                                            color: on
                                                ? const Color(0xFF6EE7A8)
                                                : const Color(0xFFFFC9C2),
                                          ),
                                        ),
                                        const SizedBox(width: 6),
                                        Flexible(
                                          child: Text(
                                            status,
                                            style: const TextStyle(
                                              color: Colors.white,
                                              fontSize: 13,
                                              fontWeight: FontWeight.w600,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                    if (orders != null)
                                      Text(
                                        orders!,
                                        style: const TextStyle(
                                          color: Color(0xFFFFE1DC),
                                          fontSize: 12.5,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                              if (online != null)
                                Switch(
                                  value: on,
                                  activeThumbColor: tayarakGold,
                                  activeTrackColor: Colors.white,
                                  inactiveThumbColor: Colors.white,
                                  inactiveTrackColor: const Color(0x55FFFFFF),
                                  trackOutlineColor:
                                      const WidgetStatePropertyAll(
                                        Colors.white,
                                      ),
                                  onChanged: onChanged,
                                ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// A section title with a short grey note at the far end, as «عرض جديد … » and «الرحلة الشغالة … طلب رقم».
class SectionTitle extends StatelessWidget {
  const SectionTitle(this.title, {super.key, this.note});
  final String title;
  final String? note;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 18, bottom: 8),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(
              title,
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
            ),
          ),
        ),
        if (note != null) ...[
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              note!,
              textAlign: TextAlign.end,
              style: const TextStyle(
                color: tayarakMuted,
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ],
    ),
  );
}

/// One place on an offer's or a trip's line: an icon in a soft square, a bold name, a grey line under it.
class PlaceLine extends StatelessWidget {
  const PlaceLine({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    this.color = tayarakRed,
    this.background = riderRedSoft,
    this.trailing,
  });
  final IconData icon;
  final String title;
  final String? subtitle;
  final Color color, background;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 5),
    child: Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w900,
                ),
              ),
              if (subtitle != null && subtitle!.isNotEmpty)
                Text(
                  subtitle!,
                  style: const TextStyle(color: tayarakMuted, fontSize: 13),
                ),
            ],
          ),
        ),
        const SizedBox(width: 10),
        ?trailing,
        IconBadge(icon, color: color, background: background, size: 34),
      ],
    ),
  );
}

/// One figure of an offer in a white box: the value bold, the label grey under it. [strong] paints it red.
class FigureBox extends StatelessWidget {
  const FigureBox({
    super.key,
    required this.value,
    required this.label,
    this.strong = false,
  });
  final String value, label;
  final bool strong;
  @override
  Widget build(BuildContext context) => Expanded(
    child: Container(
      margin: const EdgeInsets.symmetric(horizontal: 3),
      padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: tayarakLine),
      ),
      child: Column(
        children: [
          Text(
            value,
            textAlign: TextAlign.center,
            style: TextStyle(
              color: strong ? tayarakDeepRed : tayarakInk,
              fontSize: 16,
              fontWeight: FontWeight.w900,
            ),
          ),
          Text(
            label,
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: tayarakMuted,
              fontSize: 12,
              fontWeight: FontWeight.w600,
              height: 1.3,
            ),
          ),
        ],
      ),
    ),
  );
}

/// A small coloured tag, as «تسليم» and «استلام» on a stop.
class SoftTag extends StatelessWidget {
  const SoftTag(
    this.label, {
    super.key,
    this.color = riderGreen,
    this.background = riderGreenSoft,
  });
  final String label;
  final Color color, background;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
    decoration: BoxDecoration(
      color: background,
      borderRadius: BorderRadius.circular(8),
    ),
    child: Text(
      label,
      style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w800),
    ),
  );
}

/// At a real order's door: the cash to take from the customer, from the same answer as «الطلبات الحقيقية». Shown only
/// when every shop's goods are with the Rider; when the service does not answer, the line is simply not there.
class NextStopCash extends StatefulWidget {
  const NextStopCash({super.key, required this.api, required this.orderId});
  final TayarakApi api;
  final String orderId;
  @override
  State<NextStopCash> createState() => _NextStopCashState();
}

class _NextStopCashState extends State<NextStopCash> {
  int? amount;
  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void didUpdateWidget(NextStopCash old) {
    super.didUpdateWidget(old);
    if (old.orderId != widget.orderId) {
      amount = null;
      load();
    }
  }

  Future<void> load() async {
    final id = widget.orderId;
    try {
      final orders = await widget.api.liveRiderOrders();
      final order = orders.where((o) => o.id == id).firstOrNull;
      if (!mounted || id != widget.orderId) return;
      setState(
        () => amount = order != null && order.readyToDeliver
            ? order.goodsToCollect + order.feePiasters
            : null,
      );
    } catch (_) {
      // Informational only.
    }
  }

  @override
  Widget build(BuildContext context) {
    final value = amount;
    if (value == null || value == 0) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.only(top: 10),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFFFFF8E6),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFF2D58A)),
      ),
      child: Row(
        children: [
          const Icon(Icons.payments_outlined, color: Color(0xFF8A5A00)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              tr('هتحصّل {amount} كاش من العميل عند التسليم', {
                'amount': egp(value),
              }),
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    );
  }
}

/// One line of a checklist: the label, its state, and a tick or a cross ([ok] null: not known yet).
class CheckRow extends StatelessWidget {
  const CheckRow({
    super.key,
    required this.label,
    required this.value,
    required this.ok,
  });
  final String label, value;
  final bool? ok;
  @override
  Widget build(BuildContext context) {
    final color = ok == null
        ? tayarakMuted
        : ok!
        ? riderGreen
        : tayarakDeepRed;
    return Container(
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: const Color(0xFFFAF7F8),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: tayarakLine),
      ),
      child: Row(
        children: [
          Icon(
            ok == true ? Icons.check_circle : Icons.cancel_outlined,
            color: color,
            size: 20,
          ),
          const SizedBox(width: 8),
          Text(label, style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: TextStyle(
                color: color,
                fontSize: 13,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// One place in the bottom bar.
class NavItem {
  const NavItem(this.icon, this.selectedIcon, this.label);
  final IconData icon, selectedIcon;
  final String label;
}

/// The floating bottom bar (owner, 17 December 2026): a white rounded bar with a soft red pill that slides to the
/// chosen place with a small bounce; the chosen icon grows a little and lifts. Still when the phone asks for less
/// motion.
class RiderNavBar extends StatelessWidget {
  const RiderNavBar({
    super.key,
    required this.items,
    required this.selected,
    required this.onSelected,
  });
  final List<NavItem> items;
  final int selected;
  final ValueChanged<int> onSelected;
  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    Duration ms(int value) =>
        still ? Duration.zero : Duration(milliseconds: value);
    return SafeArea(
      top: false,
      minimum: const EdgeInsets.fromLTRB(12, 0, 12, 10),
      child: Container(
        height: 68,
        padding: const EdgeInsets.all(6),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(24),
          boxShadow: const [
            BoxShadow(
              color: Color(0x242B2038),
              blurRadius: 24,
              offset: Offset(0, 8),
            ),
            BoxShadow(
              color: Color(0x142B2038),
              blurRadius: 3,
              offset: Offset(0, 1),
            ),
          ],
        ),
        child: Stack(
          children: [
            Positioned.fill(
              child: AnimatedAlign(
                duration: ms(380),
                curve: Curves.easeOutBack,
                alignment: AlignmentDirectional(
                  -1 + 2 * selected / (items.length - 1),
                  0,
                ),
                child: FractionallySizedBox(
                  widthFactor: 1 / items.length,
                  heightFactor: 1,
                  child: Container(
                    decoration: BoxDecoration(
                      color: riderRedSoft,
                      borderRadius: BorderRadius.circular(18),
                    ),
                  ),
                ),
              ),
            ),
            Row(
              children: [
                for (final (index, item) in items.indexed)
                  Expanded(
                    child: Semantics(
                      selected: index == selected,
                      button: true,
                      child: InkWell(
                        borderRadius: BorderRadius.circular(18),
                        onTap: () => onSelected(index),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            AnimatedSlide(
                              duration: ms(350),
                              curve: Curves.easeOutBack,
                              offset: index == selected
                                  ? const Offset(0, -0.08)
                                  : Offset.zero,
                              child: AnimatedScale(
                                duration: ms(350),
                                curve: Curves.easeOutBack,
                                scale: index == selected ? 1.12 : 1,
                                child: Icon(
                                  index == selected
                                      ? item.selectedIcon
                                      : item.icon,
                                  color: index == selected
                                      ? tayarakRed
                                      : tayarakMuted,
                                ),
                              ),
                            ),
                            AnimatedDefaultTextStyle(
                              duration: ms(250),
                              style: TextStyle(
                                fontFamily: DefaultTextStyle.of(context)
                                    .style
                                    .fontFamily,
                                color: index == selected
                                    ? tayarakRed
                                    : tayarakMuted,
                                fontSize: 11.5,
                                fontWeight: index == selected
                                    ? FontWeight.w900
                                    : FontWeight.w700,
                              ),
                              child: Text(
                                item.label,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
