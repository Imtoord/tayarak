/// Scheduled orders (directive F10.7): the slot picker grouped by day, for an order that moves to another time.
library;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// The slots grouped by Cairo day. A full slot is shown but cannot be chosen.
class SlotPicker extends StatelessWidget {
  const SlotPicker({
    super.key,
    required this.slots,
    required this.selected,
    required this.onChanged,
    this.enabled = true,
  });
  final List<DeliverySlot> slots;

  /// The chosen slot's [DeliverySlot.startsAt], or null.
  final String? selected;
  final ValueChanged<DeliverySlot> onChanged;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    if (slots.isEmpty) {
      return Notice(
        tr('مفيش مواعيد متاحة للمحلات دي في الأيام الجاية.'),
        tone: Tone.warning,
      );
    }
    final days = <String, List<DeliverySlot>>{};
    for (final slot in slots) {
      (days[slot.day] ??= []).add(slot);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final day in days.entries) ...[
          Padding(
            padding: const EdgeInsets.only(top: 10, bottom: 2),
            child: Semantics(
              header: true,
              child: Text(
                slotDayLabel(day.key),
                style: const TextStyle(
                  color: tayarakMuted,
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
          Wrap(
            spacing: 8,
            children: [
              for (final slot in day.value)
                Semantics(
                  label: slot.available
                      ? tr('{day} من {from} لـ {to}', {
                          'day': slotDayLabel(slot.day),
                          'from': slot.from,
                          'to': slot.to,
                        })
                      : tr('{day} من {from} لـ {to}، مليان', {
                          'day': slotDayLabel(slot.day),
                          'from': slot.from,
                          'to': slot.to,
                        }),
                  excludeSemantics: true,
                  onTap: enabled && slot.available
                      ? () => onChanged(slot)
                      : null,
                  selected: selected == slot.startsAt,
                  button: true,
                  enabled: enabled && slot.available,
                  child: ChoicePill(
                    key: ValueKey('slot:${slot.startsAt}'),
                    label: slot.available
                        ? '${slot.from} – ${slot.to}'
                        : tr('{from} • مليان', {'from': slot.from}),
                    selected: selected == slot.startsAt,
                    onTap: enabled && slot.available
                        ? () => onChanged(slot)
                        : null,
                  ),
                ),
            ],
          ),
        ],
      ],
    );
  }
}
