/// Scheduled orders (directive F10.7): "now" or "pick a time", and the slot picker grouped by day.
library;

import 'package:material_ui/material_ui.dart';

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
      return const Notice(
        'مفيش مواعيد متاحة للمحلات دي في الأيام الجاية.',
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
            padding: const EdgeInsets.only(top: 12, bottom: 6),
            child: Semantics(
              header: true,
              child: Text(
                slotDayLabel(day.key),
                style: const TextStyle(fontWeight: FontWeight.w800),
              ),
            ),
          ),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final slot in day.value)
                Semantics(
                  label: slot.available
                      ? '${slotDayLabel(slot.day)} من ${slot.from} لـ ${slot.to}'
                      : '${slotDayLabel(slot.day)} من ${slot.from} لـ ${slot.to}، مليان',
                  excludeSemantics: true,
                  selected: selected == slot.startsAt,
                  button: true,
                  enabled: enabled && slot.available,
                  child: ChoiceChip(
                    key: ValueKey('slot:${slot.startsAt}'),
                    label: Text(
                      slot.available
                          ? '${slot.from} – ${slot.to}'
                          : '${slot.from} • مليان',
                    ),
                    selected: selected == slot.startsAt,
                    onSelected: enabled && slot.available
                        ? (_) => onChanged(slot)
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

/// "دلوقتي" or "حدد ميعاد", with the picker under the second. Loads the slots itself when it is chosen.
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
      const Text(
        'عايزه يوصل إمتى؟',
        style: TextStyle(fontWeight: FontWeight.w800),
      ),
      const SizedBox(height: 8),
      SegmentedButton<bool>(
        segments: const [
          ButtonSegment(value: false, label: Text('دلوقتي')),
          ButtonSegment(value: true, label: Text('حدد ميعاد')),
        ],
        selected: {later},
        onSelectionChanged: widget.enabled
            ? (value) {
                if (value.first) {
                  open();
                } else {
                  setState(() {
                    later = false;
                    selected = null;
                  });
                  widget.onChanged((later: false, slot: null));
                }
              }
            : null,
      ),
      if (later && loading)
        const LinearProgressIndicator(semanticsLabel: 'بنجيب المواعيد'),
      if (later && error != null) Notice(error!),
      if (later && list != null && !list!.enabled)
        const Notice(
          'تحديد ميعاد مش متاح دلوقتي. تقدر تطلب للتوصيل دلوقتي.',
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
