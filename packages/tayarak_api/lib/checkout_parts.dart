/// The pieces of the cart page (owner, 31 December 2026, «تمام نفذ»): white cards on the grey page, one row for each
/// decision with its answer on it, the sheet behind each row, and the bill as a till receipt.
library;

import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// Words this large leave no room for two things side by side.
bool _large(BuildContext context) =>
    MediaQuery.textScalerOf(context).scale(10) > 15;

const _small = TextStyle(color: tayarakMuted, fontSize: 12.5, height: 1.45);
const _strong = TextStyle(
  fontSize: 15,
  height: 1.45,
  fontWeight: FontWeight.w700,
);

/// A white card of the cart page with its title. [foot] stands under a line from edge to edge.
class CheckoutCard extends StatelessWidget {
  const CheckoutCard({
    super.key,
    this.title,
    required this.children,
    this.foot,
  });
  final String? title;
  final List<Widget> children;
  final Widget? foot;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: Material(
      color: tayarakSurface,
      borderRadius: BorderRadius.circular(20),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: EdgeInsets.fromLTRB(16, 14, 16, foot == null ? 10 : 6),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [if (title != null) _CardTitle(title!), ...children],
            ),
          ),
          if (foot != null) ...[
            const Divider(height: 1),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 6),
              child: foot,
            ),
          ],
        ],
      ),
    ),
  );
}

class _CardTitle extends StatelessWidget {
  const _CardTitle(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Semantics(
    header: true,
    child: Text(
      text,
      style: const TextStyle(
        fontSize: 17,
        height: 1.45,
        fontWeight: FontWeight.w800,
      ),
    ),
  );
}

/// The colours of a row's picture box.
enum RowTint {
  red(tayarakRedSoft, tayarakDeepRed),
  gold(warningSoft, warningInk),
  blue(infoSoft, infoInk);

  const RowTint(this.fill, this.ink);
  final Color fill, ink;
}

/// One decision, already answered: what it is, the answer in bold, and an arrow to its sheet. Without [onOpen] it only
/// tells something.
class DecisionRow extends StatelessWidget {
  const DecisionRow({
    super.key,
    required this.icon,
    required this.tint,
    required this.label,
    required this.value,
    this.detail,
    this.warning,
    this.onOpen,
    this.enabled = true,
  });
  final IconData icon;
  final RowTint tint;
  final String label;

  /// The answer; null while it is being read.
  final String? value;

  /// A quiet line under the answer, and one that the customer should notice.
  final String? detail, warning;
  final VoidCallback? onOpen;
  final bool enabled;

  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Semantics(
      button: onOpen != null,
      enabled: onOpen == null ? null : enabled,
      child: InkWell(
        onTap: enabled ? onOpen : null,
        borderRadius: BorderRadius.circular(14),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 11),
          child: Row(
            children: [
              PicBox(icon: icon, size: 44, fill: tint.fill, color: tint.ink),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(label, style: _small),
                    if (value case final value?)
                      Text(value, style: _strong)
                    else
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 4),
                        child: WaitBar(width: 120),
                      ),
                    if (detail != null) Text(detail!, style: _small),
                    if (warning != null)
                      Text(
                        warning!,
                        style: _small.copyWith(
                          color: warningInk,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                  ],
                ),
              ),
              if (onOpen != null) ...[
                const SizedBox(width: 8),
                // It points to the end of the line in both languages.
                const Icon(Icons.chevron_right, color: tayarakField, size: 22),
              ],
            ],
          ),
        ),
      ),
    ),
  );
}

/// The line between two [DecisionRow]s: under the words, not under the pictures.
class RowDivider extends StatelessWidget {
  const RowDivider({super.key});
  @override
  Widget build(BuildContext context) => const Divider(height: 1, indent: 56);
}

/// «توصيل للبيت» or «هستلم بنفسي», the chosen one white in a grey track.
class ReceiveSwitch extends StatelessWidget {
  const ReceiveSwitch({
    super.key,
    required this.collecting,
    required this.canCollect,
    required this.onChanged,
  });
  final bool collecting, canCollect;

  /// Null while it cannot be changed.
  final ValueChanged<bool>? onChanged;

  Widget _side(BuildContext context, bool side, String label, IconData icon) {
    final on = side == collecting, possible = !side || canCollect;
    return Semantics(
      container: true,
      button: true,
      selected: on,
      enabled: possible && onChanged != null,
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: on || !possible || onChanged == null
            ? null
            : () => onChanged!(side),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 52),
          child: Padding(
            padding: const EdgeInsets.all(4),
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: on ? tayarakSurface : null,
                borderRadius: BorderRadius.circular(11),
                boxShadow: on
                    ? [
                        BoxShadow(
                          color: tayarakInk.withValues(alpha: .12),
                          blurRadius: 5,
                          offset: const Offset(0, 1),
                        ),
                      ]
                    : null,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 8),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      icon,
                      size: 20,
                      color: on ? tayarakDeepRed : tayarakMuted,
                    ),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(
                        label,
                        style: TextStyle(
                          fontSize: 14,
                          height: 1.4,
                          color: on ? tayarakInk : tayarakMuted,
                          fontWeight: on ? FontWeight.w800 : FontWeight.w700,
                        ),
                      ),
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

  @override
  Widget build(BuildContext context) {
    final sides = [
      _side(context, false, tr('توصيل للبيت'), Icons.home_outlined),
      _side(
        context,
        true,
        tr('هستلم بنفسي'),
        canCollect ? Icons.storefront_outlined : Icons.lock_outline,
      ),
    ];
    return Padding(
      padding: const EdgeInsets.only(top: 10, bottom: 4),
      child: Material(
        color: tayarakTint,
        borderRadius: BorderRadius.circular(14),
        clipBehavior: Clip.antiAlias,
        child: _large(context)
            ? Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: sides,
              )
            : IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [for (final side in sides) Expanded(child: side)],
                ),
              ),
      ),
    );
  }
}

/// The place of an answer that is on its way, so that the page does not move when it comes. It breathes while [moving],
/// unless the phone asks for less motion.
class WaitBar extends StatefulWidget {
  const WaitBar({super.key, required this.width, this.moving = true});
  final double width;
  final bool moving;
  @override
  State<WaitBar> createState() => _WaitBarState();
}

class _WaitBarState extends State<WaitBar> with SingleTickerProviderStateMixin {
  late final pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 900),
    value: 1,
  );
  void _follow() {
    if (widget.moving && !MediaQuery.disableAnimationsOf(context)) {
      if (!pulse.isAnimating) pulse.repeat(reverse: true);
    } else {
      pulse.value = 1;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _follow();
  }

  @override
  void didUpdateWidget(WaitBar old) {
    super.didUpdateWidget(old);
    _follow();
  }

  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Semantics(
    label: tr('جاري التحديث'),
    child: FadeTransition(
      opacity: Tween(begin: .45, end: 1.0).animate(pulse),
      child: Container(
        width: widget.width,
        height: 14,
        decoration: BoxDecoration(
          color: tayarakLine,
          borderRadius: BorderRadius.circular(7),
        ),
      ),
    ),
  );
}

/// The bill: a white till receipt, torn at its foot.
class ReceiptCard extends StatelessWidget {
  const ReceiptCard({super.key, required this.title, required this.children});
  final String title;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => ClipPath(
    clipper: const _TornEdge(),
    child: Material(
      color: tayarakSurface,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [_CardTitle(title), const SizedBox(height: 4), ...children],
        ),
      ),
    ),
  );
}

class _TornEdge extends CustomClipper<Path> {
  const _TornEdge();
  @override
  Path getClip(Size size) {
    const corner = Radius.circular(20), depth = 7.0;
    final teeth = math.max(1, (size.width / 14).round());
    final step = size.width / teeth;
    final path = Path()
      ..moveTo(0, size.height)
      ..lineTo(0, corner.y)
      ..arcToPoint(Offset(corner.x, 0), radius: corner)
      ..lineTo(size.width - corner.x, 0)
      ..arcToPoint(Offset(size.width, corner.y), radius: corner)
      ..lineTo(size.width, size.height);
    for (var i = teeth; i > 0; i--) {
      path
        ..lineTo((i - .5) * step, size.height - depth)
        ..lineTo((i - 1) * step, size.height);
    }
    return path..close();
  }

  @override
  bool shouldReclip(_TornEdge old) => false;
}

/// One line of the bill. Without an [amount] its place waits for it.
class BillLine extends StatelessWidget {
  const BillLine(
    this.label,
    this.amount, {
    super.key,
    this.total = false,
    this.color,
    this.moving = true,
  });
  final String label;
  final String? amount;

  /// What is paid in the end: larger than everything else on the page.
  final bool total;

  /// For a discount: its words and its amount share the colour.
  final Color? color;
  final bool moving;
  @override
  Widget build(BuildContext context) {
    final words = Text(
      label,
      style: total
          ? const TextStyle(
              fontSize: 16,
              height: 1.45,
              fontWeight: FontWeight.w800,
            )
          : TextStyle(
              fontSize: 15,
              height: 1.45,
              color: color ?? tayarakMuted,
              fontWeight: color == null ? FontWeight.w400 : FontWeight.w700,
            ),
    );
    final figure = amount == null
        ? WaitBar(width: total ? 104 : 64, moving: moving)
        : OneLine(
            amount!,
            alignment: AlignmentDirectional.centerEnd,
            style: TextStyle(
              fontSize: total ? 25 : 15,
              height: 1.35,
              color: color,
              fontWeight: total ? FontWeight.w800 : FontWeight.w700,
            ),
          );
    return MergeSemantics(
      child: ConstrainedBox(
        // The same height with an amount and with its waiting place.
        constraints: BoxConstraints(
          minHeight: MediaQuery.textScalerOf(context).scale(total ? 38 : 22),
        ),
        child: Padding(
          padding: EdgeInsets.symmetric(vertical: total ? 2 : 4),
          child: _large(context)
              ? SizedBox(
                  width: double.infinity,
                  child: Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 12,
                    children: [words, figure],
                  ),
                )
              : LayoutBuilder(
                  builder: (context, box) => Row(
                    children: [
                      Expanded(child: words),
                      const SizedBox(width: 12),
                      ConstrainedBox(
                        constraints: BoxConstraints(
                          maxWidth: box.maxWidth * .6,
                        ),
                        child: figure,
                      ),
                    ],
                  ),
                ),
        ),
      ),
    );
  }
}

// ---- The sheets behind the rows.

/// A sheet from the foot of the page: a question, what helps to answer it, and the choices. [foot] stays under them.
class CheckoutSheet extends StatelessWidget {
  const CheckoutSheet({
    super.key,
    required this.title,
    this.about,
    required this.children,
    this.foot,
  });
  final String title;
  final String? about;
  final List<Widget> children;
  final Widget? foot;

  static Future<T?> show<T>(BuildContext context, Widget sheet) =>
      showModalBottomSheet<T>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        backgroundColor: tayarakSurface,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
        ),
        builder: (_) => sheet,
      );

  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * .85,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SheetGrab(),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Semantics(
                    header: true,
                    child: Text(
                      title,
                      style: const TextStyle(
                        fontSize: 19,
                        height: 1.45,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  if (about != null)
                    Text(
                      about!,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 13.5,
                        height: 1.5,
                      ),
                    ),
                  ...children,
                ],
              ),
            ),
          ),
          if (foot != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
              child: foot,
            ),
        ],
      ),
    ),
  );
}

/// One choice of a sheet: a ring, its words, and something at the end.
class SheetOption extends StatelessWidget {
  const SheetOption({
    super.key,
    required this.label,
    required this.on,
    required this.onTap,
    this.detail,
    this.quiet = false,
    this.end,
  });
  final String label;
  final String? detail;
  final bool on;

  /// Still possible, but not what most people want now (nobody with this vehicle is online).
  final bool quiet;
  final VoidCallback? onTap;
  final Widget? end;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Material(
      color: on ? tayarakRedSoft : tayarakSurface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: on
            ? const BorderSide(color: tayarakRed, width: 1.5)
            : const BorderSide(color: tayarakLine),
      ),
      clipBehavior: Clip.antiAlias,
      child: Semantics(
        container: true,
        inMutuallyExclusiveGroup: true,
        checked: on,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 52),
            child: Padding(
              padding: EdgeInsetsDirectional.fromSTEB(
                12,
                10,
                end == null ? 12 : 4,
                10,
              ),
              child: Row(
                children: [
                  Icon(
                    on ? Icons.radio_button_checked : Icons.radio_button_off,
                    color: on ? tayarakRed : tayarakField,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          label,
                          style: quiet
                              ? _strong.copyWith(color: tayarakMuted)
                              : _strong,
                        ),
                        if (detail != null)
                          Text(
                            detail!,
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 13,
                              height: 1.5,
                            ),
                          ),
                      ],
                    ),
                  ),
                  if (end != null) ...[const SizedBox(width: 4), end!],
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/// What the customer did in [showPlaceSheet]: chose a saved address, or asked to change one, or (neither) to add one.
typedef PlaceAnswer = ({CustomerAddress? pick, CustomerAddress? edit});

/// «هنوصّل فين؟»: the saved addresses, a pencil on each, and a new one under them. Null when it was only closed.
Future<PlaceAnswer?> showPlaceSheet(
  BuildContext context, {
  required List<CustomerAddress> places,
  required String? chosen,
  required bool canAdd,
  required bool canEdit,
}) => CheckoutSheet.show<PlaceAnswer>(
  context,
  Builder(
    builder: (context) {
      void answer({CustomerAddress? pick, CustomerAddress? edit}) =>
          Navigator.pop(context, (pick: pick, edit: edit));
      return CheckoutSheet(
        title: tr('هنوصّل فين؟'),
        foot: !canAdd
            ? null
            : OutlinedButton.icon(
                onPressed: answer,
                icon: const Icon(Icons.add_location_alt_outlined),
                label: Text(tr('ضيف عنوان جديد')),
              ),
        children: [
          for (final place in places)
            SheetOption(
              label: place.label,
              detail: place.details,
              on: place.id == chosen,
              onTap: () => answer(pick: place),
              end: !canEdit
                  ? null
                  : IconButton(
                      tooltip: tr('تعديل {address}', {'address': place.label}),
                      color: tayarakMuted,
                      onPressed: () => answer(edit: place),
                      icon: const Icon(Icons.edit_outlined, size: 21),
                    ),
            ),
        ],
      );
    },
  ),
);

/// «هنوصّل بإيه؟»: the vehicles the region has a price for. One with nobody online can still be chosen, and says so.
Future<String?> showVehicleSheet(
  BuildContext context, {
  required Map<String, String> vehicles,
  required String chosen,
  Set<String>? online,
}) => CheckoutSheet.show<String>(
  context,
  Builder(
    builder: (context) => CheckoutSheet(
      title: tr('هنوصّل بإيه؟'),
      about: tr('سعر التوصيل بيتغيّر حسب المركبة، وهتشوفه قبل ما تأكّد.'),
      children: [
        for (final vehicle in vehicles.entries)
          SheetOption(
            label: vehicle.value,
            detail: online == null || online.contains(vehicle.key)
                ? null
                : tr('مفيش مندوب متصل دلوقتي'),
            quiet: online != null && !online.contains(vehicle.key),
            on: vehicle.key == chosen,
            onTap: () => Navigator.pop(context, vehicle.key),
            end: Padding(
              padding: const EdgeInsetsDirectional.only(end: 8),
              child: Icon(vehicleIcons[vehicle.key], color: tayarakMuted),
            ),
          ),
      ],
    ),
  ),
);

/// «لو منتج ناقص عند المحل؟»: the three answers with what each one means.
Future<String?> showMissingSheet(
  BuildContext context, {
  required String chosen,
}) => CheckoutSheet.show<String>(
  context,
  Builder(
    builder: (context) => CheckoutSheet(
      title: tr('لو منتج ناقص عند المحل؟'),
      children: [
        for (final choice in substitutionPreferenceLabels.entries)
          SheetOption(
            label: choice.value,
            detail: substitutionPreferenceHints[choice.key],
            on: choice.key == chosen,
            onTap: () => Navigator.pop(context, choice.key),
          ),
      ],
    ),
  ),
);

/// «عايزه يوصل إمتى؟»: now, or a day and an hour. The answer's slot is null for now; no answer when it was only closed.
/// [onGone] hears at once that the time chosen before cannot be had any more, and whether another one can.
Future<({DeliverySlot? slot})?> showTimeSheet(
  BuildContext context, {
  required Future<SlotList> Function() load,
  required int shops,
  required ValueChanged<bool> onGone,
  DeliverySlot? chosen,
  bool later = false,
}) => CheckoutSheet.show<({DeliverySlot? slot})>(
  context,
  _TimeSheet(
    load: load,
    shops: shops,
    onGone: onGone,
    chosen: chosen,
    later: later || chosen != null,
  ),
);

class _TimeSheet extends StatefulWidget {
  const _TimeSheet({
    required this.load,
    required this.shops,
    required this.onGone,
    required this.chosen,
    required this.later,
  });
  final Future<SlotList> Function() load;
  final int shops;
  final ValueChanged<bool> onGone;
  final DeliverySlot? chosen;
  final bool later;
  @override
  State<_TimeSheet> createState() => _TimeSheetState();
}

class _TimeSheetState extends State<_TimeSheet> {
  late bool later = widget.later;
  late DeliverySlot? slot = widget.chosen;
  SlotList? list;
  String? day, error;
  bool loading = false;

  @override
  void initState() {
    super.initState();
    if (later) read();
  }

  /// The times as they are now: one that was chosen before and is gone is not kept.
  Future<void> read() async {
    setState(() {
      later = loading = true;
      error = null;
    });
    try {
      final value = await widget.load();
      if (!mounted) return;
      final free = value.slots.where((s) => s.available);
      if (slot != null && !free.any((s) => s.startsAt == slot!.startsAt)) {
        widget.onGone(value.enabled);
      }
      setState(() {
        list = value;
        // Only «دلوقتي» is possible: the notice under the choices says so.
        later = value.enabled;
        slot = free.where((s) => s.startsAt == slot?.startsAt).firstOrNull;
        day = (slot ?? free.firstOrNull ?? value.slots.firstOrNull)?.day;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Widget _tile({
    Key? key,
    required String label,
    String? small,
    required String says,
    required bool on,
    required bool dark,
    required VoidCallback? onTap,
  }) => Semantics(
    key: key,
    container: true,
    button: true,
    selected: on,
    enabled: onTap != null,
    label: says,
    excludeSemantics: true,
    onTap: onTap,
    child: Material(
      color: dark
          ? (on ? tayarakInk : tayarakTint)
          : on
          ? tayarakRedSoft
          : onTap == null
          ? tayarakTint
          : tayarakSurface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: dark || onTap == null
            ? BorderSide.none
            : on
            ? const BorderSide(color: tayarakRed, width: 1.5)
            : const BorderSide(color: tayarakLine),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48, minWidth: 92),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  label,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 14,
                    height: 1.4,
                    color: dark && on
                        ? Colors.white
                        : on
                        ? tayarakDeepRed
                        : onTap == null
                        ? tayarakMuted
                        : tayarakInk,
                    fontWeight: onTap == null
                        ? FontWeight.w500
                        : FontWeight.w700,
                  ),
                ),
                if (small != null)
                  Text(
                    small,
                    style: TextStyle(
                      fontSize: 12,
                      height: 1.4,
                      color: on ? Colors.white : tayarakMuted,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    ),
  );

  /// The days: they share the line when there are few, and slide when there are more.
  Widget days(List<String> all) => Padding(
    padding: const EdgeInsets.only(top: 14, bottom: 10),
    child: LayoutBuilder(
      builder: (context, box) {
        final tiles = [
          for (final d in all)
            _tile(
              key: ValueKey('day:$d'),
              label: slotDayName(d),
              small: slotDayDate(d),
              says: '${slotDayName(d)} ${slotDayDate(d)}',
              on: d == day,
              dark: true,
              onTap: () => setState(() => day = d),
            ),
        ];
        final each = MediaQuery.textScalerOf(context).scale(96) + 8;
        return tiles.length * each <= box.maxWidth
            ? Row(
                children: [
                  for (final (i, tile) in tiles.indexed) ...[
                    if (i > 0) const SizedBox(width: 8),
                    Expanded(child: tile),
                  ],
                ],
              )
            : SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    for (final (i, tile) in tiles.indexed) ...[
                      if (i > 0) const SizedBox(width: 8),
                      tile,
                    ],
                  ],
                ),
              );
      },
    ),
  );

  Widget hours(List<DeliverySlot> all) => LayoutBuilder(
    builder: (context, box) {
      final width = _large(context) ? box.maxWidth : (box.maxWidth - 8) / 2;
      return Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final s in all)
            SizedBox(
              width: width,
              child: _tile(
                key: ValueKey('slot:${s.startsAt}'),
                label: s.available
                    ? slotHours(s.from, s.to)
                    : tr('{time}، مليان', {'time': slotHours(s.from, s.to)}),
                says: s.available
                    ? slotText(s)
                    : tr('{time}، مليان', {'time': slotText(s)}),
                on: s.startsAt == slot?.startsAt,
                dark: false,
                onTap: s.available ? () => setState(() => slot = s) : null,
              ),
            ),
        ],
      );
    },
  );

  @override
  Widget build(BuildContext context) {
    final slots = list?.slots ?? const <DeliverySlot>[];
    final open = later && list != null && !loading && error == null;
    return CheckoutSheet(
      title: tr('عايزه يوصل إمتى؟'),
      foot: !later
          ? null
          : FilledButton(
              onPressed: slot == null || loading
                  ? null
                  : () => Navigator.pop(context, (slot: slot)),
              child: Text(
                slot == null ? tr('اختار الميعاد') : slotText(slot!),
                textAlign: TextAlign.center,
              ),
            ),
      children: [
        SheetOption(
          label: tr('دلوقتي'),
          detail: widget.shops > 1
              ? tr('أول ما المحلات تجهّزه')
              : tr('أول ما المحل يجهّزه'),
          on: !later,
          onTap: () => Navigator.pop(context, (slot: null)),
        ),
        SheetOption(
          label: tr('حدد ميعاد'),
          on: later,
          onTap: loading || open ? null : read,
        ),
        if (loading)
          Padding(
            padding: const EdgeInsets.only(top: 14),
            child: LinearProgressIndicator(
              semanticsLabel: tr('بنجيب المواعيد'),
            ),
          ),
        if (error != null)
          Notice(
            error!,
            action: TextButton(onPressed: read, child: Text(tr('جرّب تاني'))),
          ),
        if (list?.enabled == false && !loading)
          Notice(
            tr('تحديد ميعاد مش متاح دلوقتي. تقدر تطلب للتوصيل دلوقتي.'),
            tone: Tone.info,
          ),
        if (open && slots.isEmpty)
          Notice(
            tr('مفيش مواعيد متاحة للمحلات دي في الأيام الجاية.'),
            tone: Tone.warning,
          ),
        if (open && slots.isNotEmpty) ...[
          days({for (final s in slots) s.day}.toList()),
          hours([
            for (final s in slots)
              if (s.day == day) s,
          ]),
        ],
      ],
    );
  }
}
