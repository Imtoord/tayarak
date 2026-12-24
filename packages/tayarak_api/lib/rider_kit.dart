/// The Rider's design v5 parts (owner, 19 December 2026: docs/design/v5/rider-01…12.png): white screens, one red for
/// the one main action and the selected tab, big numbers and big buttons a Rider can read standing in the street.
/// Shared by the Rider app and the Rider-only screens of this package. Presentation only: no figure here is made up.
library;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'ui.dart';

/// The height of the one main action on a screen.
const bigButtonHeight = 60.0;

/// The one main action: red, 60 high, big bold words. A FilledButton, so screen readers and tests know it.
Widget bigButton(String text, {IconData? icon, VoidCallback? onPressed}) {
  final style = FilledButton.styleFrom(
    backgroundColor: tayarakRed,
    foregroundColor: Colors.white,
    disabledBackgroundColor: tayarakTint,
    disabledForegroundColor: tayarakMuted,
    minimumSize: const Size.fromHeight(bigButtonHeight),
    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    textStyle: const TextStyle(
      fontFamily: 'Cairo',
      fontSize: 18,
      fontWeight: FontWeight.w800,
      height: 1.3,
    ),
  );
  final label = Text(text, textAlign: TextAlign.center);
  return icon == null
      ? FilledButton(style: style, onPressed: onPressed, child: label)
      : FilledButton.icon(
          style: style,
          onPressed: onPressed,
          icon: Icon(icon, size: 24),
          label: label,
        );
}

/// A second action under the main one: white with a grey edge, 56 high.
Widget plainButton(String text, {IconData? icon, VoidCallback? onPressed}) {
  final style = OutlinedButton.styleFrom(
    foregroundColor: tayarakInk,
    minimumSize: const Size.fromHeight(56),
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
    side: const BorderSide(color: tayarakField),
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    textStyle: const TextStyle(
      fontFamily: 'Cairo',
      fontSize: 15.5,
      fontWeight: FontWeight.w700,
      height: 1.3,
    ),
  );
  final label = Text(text, textAlign: TextAlign.center);
  return icon == null
      ? OutlinedButton(style: style, onPressed: onPressed, child: label)
      : OutlinedButton.icon(
          style: style,
          onPressed: onPressed,
          icon: Icon(icon, size: 20),
          label: label,
        );
}

/// The quiet «no» under a big button, as «مش هقدر».
Widget quietButton(String text, {VoidCallback? onPressed, IconData? icon}) {
  final style = TextButton.styleFrom(
    foregroundColor: tayarakMuted,
    minimumSize: const Size.fromHeight(48),
    textStyle: const TextStyle(
      fontFamily: 'Cairo',
      fontSize: 15,
      fontWeight: FontWeight.w700,
    ),
  );
  return icon == null
      ? TextButton(style: style, onPressed: onPressed, child: Text(text))
      : TextButton.icon(
          style: style,
          onPressed: onPressed,
          icon: Icon(icon, size: 20),
          label: Text(text),
        );
}

/// A round grey button with one icon and its name for screen readers, as the chat and call buttons.
class RoundAction extends StatelessWidget {
  const RoundAction({
    super.key,
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.color = tayarakInk,
    this.background = tayarakCanvas,
    this.size = 52,
    this.shadow = false,
  });
  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;
  final Color color, background;
  final double size;

  /// On the map: white with a soft shadow, so it stands off the streets.
  final bool shadow;
  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: shadow
        ? const BoxDecoration(
            shape: BoxShape.circle,
            boxShadow: [
              BoxShadow(
                color: Color(0x33000000),
                blurRadius: 10,
                offset: Offset(0, 3),
              ),
            ],
          )
        : null,
    child: IconButton(
      tooltip: tooltip,
      onPressed: onPressed,
      style: IconButton.styleFrom(
        backgroundColor: background,
        foregroundColor: color,
        disabledBackgroundColor: background,
        fixedSize: Size.square(size),
        minimumSize: const Size.square(48),
      ),
      icon: Icon(icon, size: 24),
    ),
  );
}

/// A page's own top bar: a big title and the page's buttons at the far end, on white.
class RiderPageBar extends StatelessWidget {
  const RiderPageBar({super.key, required this.title, this.actions = const []});
  final String title;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) => Material(
    color: tayarakSurface,
    child: Padding(
      padding: EdgeInsetsDirectional.fromSTEB(
        16,
        MediaQuery.paddingOf(context).top + 8,
        8,
        6,
      ),
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              header: true,
              child: OneLine(
                title,
                style: const TextStyle(
                  fontSize: 24,
                  fontWeight: FontWeight.w900,
                  height: 1.3,
                ),
              ),
            ),
          ),
          if (actions.isNotEmpty)
            Flexible(
              flex: 2,
              child: Wrap(alignment: WrapAlignment.end, children: actions),
            ),
        ],
      ),
    ),
  );
}

/// One figure in a grey tile: the value big, the label small under it. [good] paints it green, as «هتكسب».
class StatTile extends StatelessWidget {
  const StatTile({
    super.key,
    required this.value,
    required this.label,
    this.good = false,
  });
  final String value, label;
  final bool good;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
    decoration: BoxDecoration(
      color: good ? successSoft : tayarakCanvas,
      borderRadius: BorderRadius.circular(14),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // A long amount shrinks to fit; its line stays as tall as the tiles beside it, so the labels stay level.
        SizedBox(
          height: MediaQuery.textScalerOf(context).scale(19) * 1.35,
          child: OneLine(
            value,
            style: TextStyle(
              color: good ? successInk : tayarakInk,
              fontSize: 19,
              fontWeight: FontWeight.w800,
              height: 1.35,
            ),
          ),
        ),
        Text(
          label,
          style: TextStyle(
            color: good ? successInk : tayarakMuted,
            fontSize: 12.5,
            fontWeight: FontWeight.w600,
            height: 1.35,
          ),
        ),
      ],
    ),
  );
}

/// Tiles side by side, the same width and height with an even gap; one under the other when the text is so large
/// that three figures would not be readable side by side.
class TileRow extends StatelessWidget {
  const TileRow({super.key, required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    if (children.length > 2 &&
        MediaQuery.textScalerOf(context).scale(10) > 15) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (index, child) in children.indexed) ...[
            if (index > 0) const SizedBox(height: 8),
            child,
          ],
        ],
      );
    }
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (index, child) in children.indexed) ...[
            if (index > 0) const SizedBox(width: 8),
            Expanded(child: child),
          ],
        ],
      ),
    );
  }
}

/// A small soft tag, as «طلب جديد» on an offer.
class SoftTag extends StatelessWidget {
  const SoftTag(
    this.label, {
    super.key,
    this.color = tayarakDeepRed,
    this.background = tayarakRedSoft,
  });
  final String label;
  final Color color, background;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
    decoration: BoxDecoration(
      color: background,
      borderRadius: BorderRadius.circular(10),
    ),
    child: Text(
      label,
      style: TextStyle(color: color, fontSize: 13, fontWeight: FontWeight.w700),
    ),
  );
}

/// The time an offer has left, as «00:24», with a bar that empties. Only for an offer that can really run out.
class OfferCountdown extends StatelessWidget {
  const OfferCountdown({super.key, required this.seconds});
  final int seconds;

  String get clock =>
      '${(seconds ~/ 60).toString().padLeft(2, '0')}:${(seconds % 60).toString().padLeft(2, '0')}';
  @override
  Widget build(BuildContext context) => Semantics(
    label: tr('باقي {time} على العرض', {'time': secondsText(seconds)}),
    excludeSemantics: true,
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.timer_outlined, size: 20, color: tayarakInk),
        const SizedBox(width: 4),
        Text(
          clock,
          textDirection: TextDirection.ltr,
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
      ],
    ),
  );
}

/// The thin bar under an offer's top line that empties as its time runs out.
class TimeBar extends StatelessWidget {
  const TimeBar({super.key, required this.fraction, this.color = tayarakRed});

  /// Red for a shop offer, blue for a personal ride.
  final Color color;

  /// What is left of the time the app has seen, 0 to 1.
  final double fraction;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: ClipRRect(
      borderRadius: BorderRadius.circular(3),
      child: SizedBox(
        height: 5,
        child: Stack(
          children: [
            const Positioned.fill(child: ColoredBox(color: tayarakTint)),
            FractionallySizedBox(
              alignment: AlignmentDirectional.centerStart,
              widthFactor: fraction.clamp(0.0, 1.0),
              child: ColoredBox(color: color),
            ),
          ],
        ),
      ),
    ),
  );
}

/// One leg of an offer or a trip: a ring (ink for a pickup, red for the drop), the place in bold and a grey line
/// under it. [line] draws the dotted line down to the next leg.
class LegLine extends StatelessWidget {
  const LegLine({
    super.key,
    required this.title,
    this.subtitle,
    this.drop = false,
    this.line = false,
  });
  final String title;
  final String? subtitle;
  final bool drop, line;
  @override
  Widget build(BuildContext context) => IntrinsicHeight(
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          width: 16,
          child: Column(
            children: [
              const SizedBox(height: 7),
              Container(
                width: 14,
                height: 14,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: drop ? tayarakRed : tayarakInk,
                    width: 3.5,
                  ),
                ),
              ),
              if (line)
                const Expanded(
                  child: Padding(
                    padding: EdgeInsets.symmetric(vertical: 3),
                    child: CustomPaint(
                      painter: _Dots(),
                      child: SizedBox(width: 2),
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Padding(
            padding: EdgeInsets.only(bottom: line ? 12 : 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 16.5,
                    fontWeight: FontWeight.w800,
                    height: 1.4,
                  ),
                ),
                if (subtitle != null && subtitle!.isNotEmpty)
                  Text(
                    subtitle!,
                    style: const TextStyle(
                      color: tayarakMuted,
                      fontSize: 13,
                      height: 1.45,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ],
    ),
  );
}

/// The gold line of cash to hand over or take, as «ادفع للمحل كاش 105 ج.م».
class CashRow extends StatelessWidget {
  const CashRow({super.key, required this.label, required this.amount});
  final String label, amount;
  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: tayarakGoldSoft,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 10,
        runSpacing: 2,
        children: [
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.payments_outlined, color: warningInk),
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  label,
                  style: const TextStyle(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ],
          ),
          Text(
            amount,
            style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
          ),
        ],
      ),
    ),
  );
}

/// «1 استلم من المحل › 2 وصّل للعميل • باقي N»: where the Rider is in the trip. [onStops] opens every stop.
class StepChips extends StatelessWidget {
  const StepChips({
    super.key,
    required this.pickup,
    required this.left,
    this.parcel = false,
    this.returning = false,
    this.onStops,
  });

  /// True while the next stop is a pickup.
  final bool pickup;
  final int left;

  /// A parcel has a sender and a recipient, not a shop and a customer; [returning] when it goes back to its sender.
  final bool parcel, returning;
  final VoidCallback? onStops;
  @override
  Widget build(BuildContext context) {
    final (first, firstNow, second, spoken) = parcel
        ? (
            tr('استلم الطرد'),
            tr('1 استلم الطرد'),
            returning ? tr('2 رجّع الطرد للراسل') : tr('2 سلّم الطرد'),
            pickup
                ? tr('الخطوة 1 من 2: استلم الطرد')
                : returning
                ? tr('الخطوة 2 من 2: رجّع الطرد للراسل')
                : tr('الخطوة 2 من 2: سلّم الطرد'),
          )
        : (
            tr('استلم من المحل'),
            tr('1 استلم من المحل'),
            tr('2 وصّل للعميل'),
            pickup
                ? tr('الخطوة 1 من 2: استلم من المحل')
                : tr('الخطوة 2 من 2: وصّل للعميل'),
          );
    Widget chip(String text, {bool now = false, bool done = false}) =>
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
          decoration: BoxDecoration(
            color: done
                ? successSoft
                : now
                ? tayarakRedSoft
                : tayarakCanvas,
            borderRadius: BorderRadius.circular(10),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (done) ...[
                const Icon(Icons.check, size: 15, color: successInk),
                const SizedBox(width: 3),
              ],
              Flexible(
                child: Text(
                  text,
                  style: TextStyle(
                    color: done
                        ? successInk
                        : now
                        ? tayarakDeepRed
                        : tayarakMuted,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ],
          ),
        );
    return Row(
      children: [
        Expanded(
          child: Semantics(
            label: spoken,
            excludeSemantics: true,
            child: Wrap(
              spacing: 4,
              runSpacing: 4,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                pickup ? chip(firstNow, now: true) : chip(first, done: true),
                // Flutter mirrors a chevron in Arabic by itself.
                const Icon(Icons.chevron_right, size: 18, color: tayarakMuted),
                chip(second, now: !pickup),
              ],
            ),
          ),
        ),
        TextButton(
          style: TextButton.styleFrom(
            foregroundColor: tayarakMuted,
            minimumSize: const Size(48, 48),
            padding: const EdgeInsets.symmetric(horizontal: 8),
            textStyle: const TextStyle(
              fontFamily: 'Cairo',
              fontSize: 13.5,
              fontWeight: FontWeight.w700,
            ),
          ),
          onPressed: onStops,
          child: Text(tr('باقي {count}', {'count': left})),
        ),
      ],
    );
  }
}

/// A section title with a short grey note or a red link at the far end, as «رحلات النهارده … الكل».
class SectionTitle extends StatelessWidget {
  const SectionTitle(this.title, {super.key, this.note});
  final String title;
  final String? note;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 20, bottom: 10),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(
              title,
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
            ),
          ),
        ),
        if (note != null) ...[
          const SizedBox(width: 8),
          // Only the room its words need, so the title keeps the rest of the line.
          ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width * 0.4,
            ),
            child: Text(
              note!,
              textAlign: TextAlign.end,
              style: const TextStyle(
                color: tayarakMuted,
                fontSize: 13,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ],
    ),
  );
}

/// A white box with a thin grey edge: the one card shape of the app. [accent] draws the red edge of a new offer.
class RiderPanel extends StatelessWidget {
  const RiderPanel({
    super.key,
    required this.child,
    this.accent = false,
    this.padding = const EdgeInsets.all(16),
    this.margin = const EdgeInsets.only(bottom: 12),
    this.color = tayarakSurface,
    this.accentColor = tayarakRed,
  });
  final Widget child;
  final bool accent;

  /// The edge of an accented panel: red for a shop offer, blue for a personal ride.
  final Color accentColor;
  final EdgeInsets padding, margin;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
    margin: margin,
    padding: padding,
    decoration: BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(accent ? 22 : 18),
      border: Border.all(
        color: accent ? accentColor : tayarakLine,
        width: accent ? 2 : 1,
      ),
      boxShadow: accent
          ? [
              BoxShadow(
                color: accentColor.withValues(alpha: 0.12),
                blurRadius: 24,
                offset: const Offset(0, 10),
              ),
            ]
          : null,
    ),
    child: child,
  );
}

/// A calm empty state inside the page: an icon in a soft circle, a title, a line, and what comes under them.
class QuietState extends StatelessWidget {
  const QuietState({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.good = false,
    this.children = const [],
  });
  final IconData icon;
  final String title, message;
  final bool good;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => RiderPanel(
    margin: const EdgeInsets.only(top: 16, bottom: 12),
    padding: const EdgeInsets.fromLTRB(18, 22, 18, 18),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Center(
          child: Container(
            width: 72,
            height: 72,
            decoration: BoxDecoration(
              color: good ? successSoft : tayarakRedSoft,
              shape: BoxShape.circle,
            ),
            child: Icon(
              icon,
              size: 34,
              color: good ? successInk : tayarakDeepRed,
            ),
          ),
        ),
        const SizedBox(height: 12),
        Text(
          title,
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 4),
        Text(
          message,
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted, fontSize: 14.5),
        ),
        ...children,
      ],
    ),
  );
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
        ? successInk
        : tayarakDeepRed;
    return Container(
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      decoration: BoxDecoration(
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        children: [
          Icon(
            ok == true ? Icons.check_circle : Icons.cancel_outlined,
            color: color,
            size: 22,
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
                fontSize: 13.5,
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

/// The bottom bar (design v5): white with a thin line on top; the chosen place red, with its filled icon.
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
  Widget build(BuildContext context) => DecoratedBox(
    decoration: const BoxDecoration(
      color: tayarakSurface,
      border: Border(top: BorderSide(color: tayarakLine)),
    ),
    child: SafeArea(
      top: false,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (index, item) in items.indexed)
              Expanded(
                child: Semantics(
                  selected: index == selected,
                  button: true,
                  child: InkWell(
                    onTap: () => onSelected(index),
                    child: Container(
                      constraints: const BoxConstraints(minHeight: 64),
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            index == selected ? item.selectedIcon : item.icon,
                            size: 26,
                            color: index == selected
                                ? tayarakRed
                                : tayarakMuted,
                          ),
                          Text(
                            item.label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: index == selected
                                  ? tayarakDeepRed
                                  : tayarakMuted,
                              fontSize: 12.5,
                              fontWeight: index == selected
                                  ? FontWeight.w800
                                  : FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    ),
  );
}

/// Blue for a personal ride's edge and bar (the design's ride colour), the palette's info ink.
const rideBlue = infoInk;

/// The top bar of a screen opened from a tab: a round back button, a big title and the screen's own buttons.
PreferredSizeWidget riderBar(
  BuildContext context,
  String title, {
  List<Widget> actions = const [],
  Widget? trailing,
}) => AppBar(
  backgroundColor: tayarakSurface,
  surfaceTintColor: Colors.transparent,
  scrolledUnderElevation: 0,
  toolbarHeight: 68,
  leadingWidth: Navigator.of(context).canPop() ? 68 : 0,
  automaticallyImplyLeading: false,
  titleSpacing: Navigator.of(context).canPop() ? 4 : 16,
  leading: Navigator.of(context).canPop()
      ? Padding(
          padding: const EdgeInsetsDirectional.only(start: 12),
          child: Center(
            child: RoundAction(
              icon: Icons.arrow_back,
              tooltip: MaterialLocalizations.of(context).backButtonTooltip,
              size: 48,
              onPressed: () => Navigator.of(context).maybePop(),
            ),
          ),
        )
      : null,
  title: Text(
    title,
    style: const TextStyle(
      fontFamily: 'Cairo',
      color: tayarakInk,
      fontSize: 21,
      fontWeight: FontWeight.w900,
    ),
  ),
  actions: [...actions, ?trailing, const SizedBox(width: 8)],
);

/// One row of a list (design v5): an icon in a soft square, a bold title, a grey line under it, and a chip or an
/// arrow at the far end. A whole-row button when [onTap] is set.
class KitRow extends StatelessWidget {
  const KitRow({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    this.trailing,
    this.onTap,
    this.iconColor = tayarakInk,
    this.iconBackground = tayarakCanvas,
    this.titleColor = tayarakInk,
  });
  final IconData icon;
  final String title;
  final String? subtitle;
  final Widget? trailing;
  final VoidCallback? onTap;
  final Color iconColor, iconBackground, titleColor;
  @override
  Widget build(BuildContext context) {
    final row = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 64),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: iconBackground,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: iconColor, size: 23),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(
                      color: titleColor,
                      fontSize: 15.5,
                      fontWeight: FontWeight.w700,
                      height: 1.4,
                    ),
                  ),
                  if (subtitle != null && subtitle!.isNotEmpty)
                    Text(
                      subtitle!,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 13,
                        height: 1.45,
                      ),
                    ),
                ],
              ),
            ),
            if (trailing != null) ...[
              const SizedBox(width: 8),
              ConstrainedBox(
                constraints: BoxConstraints(
                  maxWidth: MediaQuery.sizeOf(context).width * 0.42,
                ),
                child: trailing!,
              ),
            ],
            // Flutter mirrors a chevron in Arabic by itself.
            if (onTap != null && trailing == null)
              const Icon(Icons.chevron_right, color: tayarakMuted),
          ],
        ),
      ),
    );
    if (onTap == null) return MergeSemantics(child: row);
    return MergeSemantics(
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(14),
          child: row,
        ),
      ),
    );
  }
}

/// Rows with thin lines between them.
class KitList extends StatelessWidget {
  const KitList({super.key, required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final (index, child) in children.indexed) ...[
        if (index > 0) const Divider(height: 1, color: tayarakDivider),
        child,
      ],
    ],
  );
}

/// The grey band between groups of a page (design v5 «.band»).
class KitBand extends StatelessWidget {
  const KitBand({super.key});
  @override
  Widget build(BuildContext context) => Container(
    height: 8,
    margin: const EdgeInsets.symmetric(vertical: 12),
    color: tayarakCanvas,
  );
}

/// The dark summary card (design v5 «فلوسي» and «حسابي مع طيارك»): a grey title, one big white figure, and what
/// comes under it.
class DarkCard extends StatelessWidget {
  const DarkCard({
    super.key,
    required this.title,
    required this.amount,
    this.note,
    this.children = const [],
  });
  final String title, amount;
  final String? note;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(18),
    decoration: BoxDecoration(
      color: tayarakInk,
      borderRadius: BorderRadius.circular(22),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          title,
          style: TextStyle(
            color: Colors.white.withValues(alpha: 0.8),
            fontSize: 14,
            fontWeight: FontWeight.w600,
          ),
        ),
        Text(
          amount,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 34,
            fontWeight: FontWeight.w900,
            height: 1.3,
          ),
        ),
        if (note != null)
          Text(
            note!,
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.8),
              fontSize: 13,
            ),
          ),
        if (children.isNotEmpty) ...[const SizedBox(height: 12), ...children],
      ],
    ),
  );
}

/// A small figure inside a [DarkCard].
class DarkFigure extends StatelessWidget {
  const DarkFigure({super.key, required this.value, required this.label});
  final String value, label;
  @override
  Widget build(BuildContext context) => Expanded(
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          OneLine(
            value,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 18,
              fontWeight: FontWeight.w800,
            ),
          ),
          Text(
            label,
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.8),
              fontSize: 12.5,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    ),
  );
}

/// One line of a money summary: the label at the start, the amount at the end. [strong] is the total under a
/// dashed line.
class KvLine extends StatelessWidget {
  const KvLine({
    super.key,
    required this.label,
    required this.value,
    this.color = tayarakInk,
    this.strong = false,
  });
  final String label, value;
  final Color color;
  final bool strong;
  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Padding(
      padding: EdgeInsets.symmetric(vertical: strong ? 8 : 4),
      child: LayoutBuilder(
        builder: (context, box) => Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Text(
                label,
                style: TextStyle(
                  color: color,
                  fontSize: strong ? 17 : 14.5,
                  fontWeight: strong ? FontWeight.w800 : FontWeight.w500,
                ),
              ),
            ),
            const SizedBox(width: 10),
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: box.maxWidth * 0.6),
              child: Text(
                value,
                textAlign: TextAlign.end,
                style: TextStyle(
                  color: color,
                  fontSize: strong ? 18 : 14.5,
                  fontWeight: strong ? FontWeight.w900 : FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// The tick that must be there before a button works: the box at the start, the sentence beside it.
class ConsentRow extends StatelessWidget {
  const ConsentRow({
    super.key,
    required this.value,
    required this.text,
    required this.onChanged,
  });
  final bool value;
  final String text;
  final ValueChanged<bool>? onChanged;
  @override
  Widget build(BuildContext context) => CheckboxListTile(
    value: value,
    onChanged: onChanged == null ? null : (v) => onChanged!(v == true),
    contentPadding: EdgeInsets.zero,
    controlAffinity: ListTileControlAffinity.leading,
    title: Text(text, style: const TextStyle(fontSize: 14, height: 1.5)),
  );
}

/// The yellow «نسخة تجريبية» strip of a synthetic screen.
class SandboxStrip extends StatelessWidget {
  const SandboxStrip(this.message, {super.key});
  final String message;
  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(bottom: 12),
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: tayarakGoldSoft,
      borderRadius: BorderRadius.circular(16),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Icon(Icons.science_outlined, color: warningInk),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            message,
            style: const TextStyle(
              color: warningInk,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    ),
  );
}

/// A page's own list with the even side gutter of design v5, a pull to refresh, and room for a bottom button.
class KitPage extends StatelessWidget {
  const KitPage({
    super.key,
    required this.children,
    this.onRefresh,
    this.bottom,
    this.controller,
  });
  final List<Widget> children;
  final ScrollController? controller;
  final Future<void> Function()? onRefresh;

  /// The one big button fixed under the list, above the keyboard and the system bar.
  final Widget? bottom;
  @override
  Widget build(BuildContext context) {
    final width =
        MediaQuery.sizeOf(context).width -
        MediaQuery.paddingOf(context).horizontal;
    final side = 16 + ((width - 720) / 2).clamp(0.0, double.infinity);
    final list = ListView(
      controller: controller,
      padding: EdgeInsets.fromLTRB(side, 4, side, 24),
      physics: const AlwaysScrollableScrollPhysics(),
      children: children,
    );
    return RiderLook(
      child: SafeArea(
        top: false,
        child: Column(
          children: [
            Expanded(
              child: onRefresh == null
                  ? list
                  : RefreshIndicator(onRefresh: onRefresh!, child: list),
            ),
            if (bottom != null)
              DecoratedBox(
                decoration: const BoxDecoration(
                  color: tayarakSurface,
                  border: Border(top: BorderSide(color: tayarakLine)),
                ),
                child: Padding(
                  padding: EdgeInsets.fromLTRB(side, 12, side, 12),
                  child: bottom,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// The dotted line between two legs.
class _Dots extends CustomPainter {
  const _Dots();
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = tayarakField
      ..strokeWidth = 2;
    final x = size.width / 2;
    for (var y = 0.0; y + 4 <= size.height; y += 7) {
      canvas.drawLine(Offset(x, y), Offset(x, y + 4), paint);
    }
  }

  @override
  bool shouldRepaint(_Dots oldDelegate) => false;
}

/// Two or three choices in a soft grey bar; the chosen one is white (design v5 «.seg»).
class KitSegments extends StatelessWidget {
  const KitSegments({
    super.key,
    required this.labels,
    required this.selected,
    required this.onChanged,
  });
  final List<String> labels;
  final int selected;

  /// Null while the page is busy.
  final ValueChanged<int>? onChanged;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(4),
    decoration: BoxDecoration(
      color: tayarakCanvas,
      borderRadius: BorderRadius.circular(14),
    ),
    child: Row(
      children: [
        for (final (index, label) in labels.indexed)
          Expanded(
            child: Semantics(
              selected: index == selected,
              button: true,
              child: Material(
                color: index == selected ? tayarakSurface : Colors.transparent,
                elevation: index == selected ? 1 : 0,
                borderRadius: BorderRadius.circular(10),
                child: InkWell(
                  borderRadius: BorderRadius.circular(10),
                  onTap: onChanged == null ? null : () => onChanged!(index),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
                    child: Center(
                      child: OneLine(
                        label,
                        alignment: Alignment.center,
                        style: TextStyle(
                          color: index == selected ? tayarakInk : tayarakMuted,
                          fontWeight: index == selected
                              ? FontWeight.w800
                              : FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
      ],
    ),
  );
}

/// The v5 look for a Rider screen built from the shared parts: 56-high buttons with the red one main action, white
/// cards with a thin edge and an even gap. Wraps a screen's body.
class RiderLook extends StatelessWidget {
  const RiderLook({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(16),
    );
    const label = TextStyle(
      fontFamily: 'Cairo',
      fontSize: 16,
      fontWeight: FontWeight.w800,
    );
    return Theme(
      data: theme.copyWith(
        cardTheme: CardThemeData(
          color: tayarakSurface,
          surfaceTintColor: Colors.transparent,
          elevation: 0,
          margin: const EdgeInsets.only(bottom: 12),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(18),
            side: const BorderSide(color: tayarakLine),
          ),
        ),
        filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(
            backgroundColor: tayarakRed,
            foregroundColor: Colors.white,
            minimumSize: const Size(64, 56),
            shape: shape,
            textStyle: label,
          ),
        ),
        outlinedButtonTheme: OutlinedButtonThemeData(
          style: OutlinedButton.styleFrom(
            foregroundColor: tayarakInk,
            minimumSize: const Size(64, 52),
            side: const BorderSide(color: tayarakField),
            shape: shape,
            textStyle: label.copyWith(fontWeight: FontWeight.w700),
          ),
        ),
      ),
      child: child,
    );
  }
}
