/// Scheduled orders (directive F10.7): "now" or "pick a time", and the slot picker grouped by day.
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

/// tr("دلوقتي") or tr("حدد ميعاد"), with the picker under the second. Loads the slots itself when it is chosen.
class DeliveryTimeChoice extends StatefulWidget {
  const DeliveryTimeChoice({
    super.key,
    required this.load,
    required this.onChanged,
    this.enabled = true,
  });

  /// Reads the slots (for the basket, or for an order being moved).
  final Future<SlotList> Function() load;

  /// Whether "pick a time" is chosen, and the chosen slot start (null until one is picked).
  final ValueChanged<({bool later, String? slot})> onChanged;
  final bool enabled;

  @override
  State<DeliveryTimeChoice> createState() => _DeliveryTimeChoiceState();
}

class _DeliveryTimeChoiceState extends State<DeliveryTimeChoice> {
  bool later = false, loading = false;
  SlotList? list;
  String? selected, error;

  Future<void> open() async {
    setState(() {
      later = true;
      loading = true;
      error = null;
    });
    widget.onChanged((later: true, slot: selected));
    try {
      final value = await widget.load();
      if (mounted) setState(() => list = value);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      SectionTitle(tr('عايزه يوصل إمتى؟')),
      Wrap(
        spacing: 8,
        children: [
          ChoicePill(
            label: tr('دلوقتي'),
            icon: Icons.bolt_outlined,
            selected: !later,
            onTap: !widget.enabled
                ? null
                : () {
                    if (!later) return;
                    setState(() {
                      later = false;
                      selected = null;
                    });
                    widget.onChanged((later: false, slot: null));
                  },
          ),
          ChoicePill(
            label: tr('حدد ميعاد'),
            icon: Icons.schedule,
            selected: later,
            onTap: !widget.enabled
                ? null
                : () {
                    if (!later) open();
                  },
          ),
        ],
      ),
      if (later) const SizedBox(height: 6),
      if (later && loading)
        LinearProgressIndicator(semanticsLabel: tr('بنجيب المواعيد')),
      if (later && error != null) Notice(error!),
      if (later && list != null && !list!.enabled)
        Notice(
          tr('تحديد ميعاد مش متاح دلوقتي. تقدر تطلب للتوصيل دلوقتي.'),
          tone: Tone.info,
        ),
      if (later && list != null && list!.enabled)
        SlotPicker(
          slots: list!.slots,
          selected: selected,
          enabled: widget.enabled,
          onChanged: (slot) {
            setState(() => selected = slot.startsAt);
            widget.onChanged((later: true, slot: slot.startsAt));
          },
        ),
    ],
  );
}
