import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

/// The sizes and add-ons of a product on its sheet (F11.2c, docs/production/VARIANTS.md).
///
/// Sizes are round marks (one is always chosen); add-ons are check boxes with their extra price, never past the
/// group's maximum. A switched-off option shows «خلصان» and cannot be chosen. Every target is at least 48 px.
class OptionChoices extends StatelessWidget {
  const OptionChoices({
    super.key,
    required this.product,
    required this.chosen,
    required this.onChanged,
    this.enabled = true,
  });
  final Product product;
  final Set<String> chosen;
  final ValueChanged<Set<String>> onChanged;
  final bool enabled;

  String _rule(OptionGroup group) {
    if (group.size) return tr('اختار واحد');
    if (group.minChoices == 0) {
      return group.maxChoices == 1
          ? tr('اختياري')
          : tr('اختياري • لحد {count}', {'count': group.maxChoices});
    }
    return group.minChoices == group.maxChoices
        ? tr('لازم تختار {count}', {'count': group.minChoices})
        : tr('من {min} لـ {max}', {
            'min': group.minChoices,
            'max': group.maxChoices,
          });
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final group in product.optionGroups) ...[
        const SizedBox(height: 18),
        Row(
          children: [
            Expanded(
              child: Semantics(
                header: true,
                child: Text(
                  group.name,
                  style: const TextStyle(
                    fontSize: 16.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ),
            StatusChip(
              _rule(group),
              tone: group.required ? Tone.danger : Tone.neutral,
            ),
          ],
        ),
        const SizedBox(height: 4),
        for (final (i, option) in group.options.indexed) ...[
          if (i > 0) const Divider(height: 1),
          if (group.size)
            OptionRow(
              key: ValueKey('option-${option.id}'),
              name: option.name,
              price: option.available ? egp(option.piasters) : tr('خلصان'),
              selected: chosen.contains(option.id),
              onTap: !enabled || !option.available
                  ? null
                  : () =>
                        onChanged(toggleChoice(product, chosen, group, option)),
            )
          else
            CheckboxListTile(
              key: ValueKey('option-${option.id}'),
              contentPadding: EdgeInsets.zero,
              dense: false,
              minTileHeight: 52,
              controlAffinity: ListTileControlAffinity.leading,
              value: chosen.contains(option.id),
              onChanged: !enabled || !option.available
                  ? null
                  : (_) =>
                        onChanged(toggleChoice(product, chosen, group, option)),
              title: Text(
                option.name,
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                ),
              ),
              secondary: Text(
                option.available
                    ? (option.piasters == 0
                          ? tr('ببلاش')
                          : tr('+ {amount}', {'amount': egp(option.piasters)}))
                    : tr('خلصان'),
                style: TextStyle(
                  color: option.available && option.piasters > 0
                      ? tayarakInk
                      : tayarakMuted,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
        ],
      ],
    ],
  );
}

/// One size: a round mark, its name and its price; the chosen one is marked red. 52 points high.
class OptionRow extends StatelessWidget {
  const OptionRow({
    super.key,
    required this.name,
    required this.price,
    required this.selected,
    required this.onTap,
  });
  final String name, price;
  final bool selected;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final enabled = onTap != null;
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: selected,
      enabled: enabled,
      button: true,
      label: [name, price].join(tr('، ')),
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 52),
          child: Row(
            children: [
              Container(
                width: 22,
                height: 22,
                margin: const EdgeInsetsDirectional.only(start: 12, end: 16),
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: selected
                        ? tayarakRed
                        : enabled
                        ? tayarakField
                        : tayarakLine,
                    width: 2,
                  ),
                ),
                alignment: Alignment.center,
                child: selected
                    ? Container(
                        width: 11,
                        height: 11,
                        decoration: const BoxDecoration(
                          color: tayarakRed,
                          shape: BoxShape.circle,
                        ),
                      )
                    : null,
              ),
              Expanded(
                child: Text(
                  name,
                  style: TextStyle(
                    color: enabled ? tayarakInk : tayarakMuted,
                    fontSize: 15,
                    fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                  ),
                ),
              ),
              Text(
                price,
                style: TextStyle(
                  color: selected ? tayarakInk : tayarakMuted,
                  fontSize: 14.5,
                  fontWeight: selected ? FontWeight.w800 : FontWeight.w500,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
