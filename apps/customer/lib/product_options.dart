import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

/// The sizes and add-ons of a product on its sheet (F11.2c, docs/production/VARIANTS.md).
///
/// Sizes are choice chips (one is always chosen); add-ons are check boxes with their extra price, never past the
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
        const SizedBox(height: 14),
        Row(
          children: [
            Expanded(
              child: Text(
                group.name,
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ),
            StatusChip(
              _rule(group),
              tone: group.required ? Tone.warning : Tone.neutral,
            ),
          ],
        ),
        const SizedBox(height: 8),
        if (group.size)
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final option in group.options)
                ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 48),
                  child: ChoiceChip(
                    key: ValueKey('option-${option.id}'),
                    materialTapTargetSize: MaterialTapTargetSize.padded,
                    selected: chosen.contains(option.id),
                    onSelected: !enabled || !option.available
                        ? null
                        : (_) => onChanged(
                            toggleChoice(product, chosen, group, option),
                          ),
                    label: Text(
                      option.available
                          ? tr('{name} • {amount}', {
                              'name': option.name,
                              'amount': egp(option.piasters),
                            })
                          : tr('{name} • خلصان', {'name': option.name}),
                    ),
                  ),
                ),
            ],
          )
        else
          for (final option in group.options)
            CheckboxListTile(
              key: ValueKey('option-${option.id}'),
              contentPadding: EdgeInsets.zero,
              dense: false,
              minTileHeight: 48,
              controlAffinity: ListTileControlAffinity.leading,
              value: chosen.contains(option.id),
              onChanged: !enabled || !option.available
                  ? null
                  : (_) =>
                        onChanged(toggleChoice(product, chosen, group, option)),
              title: Text(option.name),
              secondary: Text(
                option.available
                    ? (option.piasters == 0
                          ? tr('ببلاش')
                          : tr('+ {amount}', {'amount': egp(option.piasters)}))
                    : tr('خلصان'),
                style: TextStyle(
                  color: option.available ? tayarakDeepRed : tayarakMuted,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
      ],
    ],
  );
}
