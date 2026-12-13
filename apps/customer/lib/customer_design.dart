/// The customer app's design v2 pieces (2026-12-12): presentation only. Actions and figures stay where they were.
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

/// The red card at the top of «حسابي» and «الدعم».
class RedHeader extends StatelessWidget {
  const RedHeader({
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
                      fontSize: 21,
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

/// A round white-framed badge with the first letter of a name, or an icon.
class InitialAvatar extends StatelessWidget {
  const InitialAvatar({super.key, this.name, this.icon = Icons.person});
  final String? name;
  final IconData icon;
  @override
  Widget build(BuildContext context) {
    final letter = name?.trim().isNotEmpty == true
        ? name!.trim().characters.first
        : null;
    return ExcludeSemantics(
      child: Container(
        width: 56,
        height: 56,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: const Color(0xFFFFE9E6),
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: 2.5),
        ),
        child: letter == null
            ? Icon(icon, color: tayarakDeepRed, size: 28)
            : Text(
                letter.toUpperCase(),
                style: const TextStyle(
                  color: tayarakDeepRed,
                  fontSize: 24,
                  fontWeight: FontWeight.w900,
                ),
              ),
      ),
    );
  }
}

/// A white pill that keeps a light-background control readable on the red card.
class WhitePill extends StatelessWidget {
  const WhitePill({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(999),
    ),
    child: child,
  );
}

/// One choice of a list's filter, in a single line that scrolls sideways when it does not fit.
class FilterChips<T> extends StatelessWidget {
  const FilterChips({
    super.key,
    required this.value,
    required this.options,
    required this.onSelected,
  });
  final T value;
  final List<(T, String)> options;
  final ValueChanged<T> onSelected;

  /// 40 px to look at, 48 px to touch.
  Widget choice(T option, String label) {
    final selected = value == option;
    return Semantics(
      button: true,
      selected: selected,
      child: InkWell(
        onTap: () => onSelected(option),
        borderRadius: BorderRadius.circular(12),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
          child: Center(
            widthFactor: 1,
            heightFactor: 1,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 7),
              decoration: BoxDecoration(
                color: selected ? tayarakRed : Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: selected ? tayarakRed : const Color(0xFFD8CBD0),
                ),
              ),
              child: Text(
                label,
                style: TextStyle(
                  color: selected ? Colors.white : tayarakInk,
                  fontSize: 14,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 4),
    child: SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      clipBehavior: Clip.none,
      child: Row(
        children: [
          for (final (index, (option, label)) in options.indexed) ...[
            if (index > 0) const SizedBox(width: 8),
            choice(option, label),
          ],
        ],
      ),
    ),
  );
}

/// The white button on a red card.
ButtonStyle whiteOnRed() => FilledButton.styleFrom(
  backgroundColor: Colors.white,
  foregroundColor: tayarakDeepRed,
);

/// What the service did with a real order's cancellation, in the customer's words.
String cancellationOutcome(Map<String, dynamic> answer) =>
    answer['needsSupport'] == true
    ? tr(
        'المندوب استلم حاجات من المحل، فطلب الإلغاء راح لخدمة العملاء. الطلب مكمّل لحد ما يردّوا عليك.',
      )
    : answer['status'] == 'CANCELLED'
    ? tr('الطلب اتلغى، ومفيش حاجة تدفعها.')
    : tr(
        'الإلغاء اتسجّل ومفيش حاجة تدفعها. الطلب هيتقفل لما المحل يرجّع للمندوب فلوسه.',
      );

/// The groups of «طلباتي»'s filter.
enum OrderFilter { all, active, delivered, cancelled }

/// Which group an order's status belongs to. Unknown statuses count as active, so nothing in progress is hidden.
OrderFilter orderGroup(String status) => switch (status) {
  'DELIVERED' || 'RETURNED' || 'RESOLVED' => OrderFilter.delivered,
  'CANCELLED' => OrderFilter.cancelled,
  _ => OrderFilter.active,
};

/// The icon beside an order's status.
IconData orderStatusIcon(String status) => switch (orderGroup(status)) {
  OrderFilter.delivered => Icons.check_circle_outline,
  OrderFilter.cancelled => Icons.cancel_outlined,
  _ => switch (status) {
    'OUT_FOR_DELIVERY' || 'PICKING_UP' || 'PICKED_UP' => Icons.delivery_dining,
    _ => Icons.schedule,
  },
};
