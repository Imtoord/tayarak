/// Missing items and substitutions (F10.9): the checkout choice, the card that asks the customer, and the order lines
/// with their history.
library;

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';

/// What to do if a shop is missing an item. Shown at checkout; the default is to ask.
class SubstitutionPreferencePicker extends StatelessWidget {
  const SubstitutionPreferencePicker({
    super.key,
    required this.value,
    required this.onChanged,
    this.enabled = true,
  });
  final String value;
  final ValueChanged<String> onChanged;
  final bool enabled;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const Text(
        'لو منتج ناقص عند المحل؟',
        style: TextStyle(fontWeight: FontWeight.w800),
      ),
      RadioGroup<String>(
        groupValue: value,
        onChanged: (v) {
          if (enabled && v != null) onChanged(v);
        },
        child: Column(
          children: [
            for (final e in substitutionPreferenceLabels.entries)
              RadioListTile<String>(
                value: e.key,
                enabled: enabled,
                title: Text(e.value),
                subtitle: Text(substitutionPreferenceHints[e.key]!),
              ),
          ],
        ),
      ),
    ],
  );
}

/// A change waiting for the customer: the old and the new item, the price difference, the new total, and the answer.
class SubstitutionCard extends StatelessWidget {
  const SubstitutionCard({
    super.key,
    required this.change,
    required this.newTotalPiasters,
    required this.onAnswer,
    this.busy = false,
  });
  final Substitution change;

  /// What the customer would pay at the door if this change is approved.
  final int newTotalPiasters;
  final ValueChanged<bool> onAnswer;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final c = change, replace = c.kind == 'REPLACE';
    final difference = c.differencePiasters == 0
        ? 'من غير فرق في السعر'
        : c.isIncrease
        ? 'هتدفع ${egp(c.differencePiasters)} زيادة'
        : 'هتدفع ${egp(-c.differencePiasters)} أقل';
    return Card(
      color: const Color(0xFFFFF7E8),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    replace ? 'المحل بيقترح بديل' : 'منتج ناقص عند المحل',
                    style: const TextStyle(fontWeight: FontWeight.w900),
                  ),
                ),
                StatusChip(
                  substitutionStatusLabels[c.status]!,
                  tone: Tone.warning,
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              'كان: ${c.oldName} × ${c.oldQty} • ${egp(c.oldLinePiasters)}',
              style: const TextStyle(decoration: TextDecoration.lineThrough),
              semanticsLabel:
                  'كان ${c.oldName} عدد ${c.oldQty} بسعر ${egp(c.oldLinePiasters)}',
            ),
            if (c.keptQty > 0) Text('هيفضل: ${c.oldName} × ${c.keptQty}'),
            if (replace)
              Text(
                'البديل: ${c.newName} × ${c.replacementQty} • ${egp(c.replacementQty! * c.newUnitPiasters!)}',
                style: const TextStyle(fontWeight: FontWeight.w700),
              )
            else
              Text('مش موجود: ${c.missingQty}'),
            Text(difference),
            Text(
              'الإجمالي الجديد عند الاستلام ${egp(newTotalPiasters)}',
              style: const TextStyle(fontWeight: FontWeight.w900),
            ),
            if (!replace)
              const Text(
                'المنتج مش موجود، فمش هتدفع تمنه. أكّد إنك شفت التغيير عشان المحل يكمل.',
              ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                FilledButton(
                  onPressed: busy ? null : () => onAnswer(true),
                  child: Text(replace ? 'موافق على البديل' : 'تمام، شفته'),
                ),
                if (c.canReject)
                  OutlinedButton(
                    onPressed: busy ? null : () => onAnswer(false),
                    child: const Text('لأ، شيله من الطلب'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// A shop's lines: removed units struck out, replacements marked, each with what it still costs.
class OrderLinesList extends StatelessWidget {
  const OrderLinesList({super.key, required this.lines});
  final List<OrderLine> lines;

  @override
  Widget build(BuildContext context) {
    final names = {for (final l in lines) l.id: l.name};
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final l in lines)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 2),
            child: Row(
              children: [
                Expanded(
                  child: Text.rich(
                    TextSpan(
                      children: [
                        if (l.replacesItemId != null)
                          TextSpan(
                            text: 'بديل ${names[l.replacesItemId] ?? ''}: ',
                            style: const TextStyle(fontWeight: FontWeight.w700),
                          ),
                        if (l.gone)
                          TextSpan(
                            text: '${l.name} × ${l.qty}',
                            style: const TextStyle(
                              decoration: TextDecoration.lineThrough,
                            ),
                          )
                        else ...[
                          TextSpan(text: '${l.name} × ${l.remaining}'),
                          if (l.removedQty > 0)
                            TextSpan(
                              text: '  (× ${l.qty})',
                              style: const TextStyle(
                                decoration: TextDecoration.lineThrough,
                              ),
                            ),
                        ],
                        if (l.gone) const TextSpan(text: ' • اتشال'),
                      ],
                    ),
                    semanticsLabel: l.gone
                        ? '${l.name} اتشال'
                        : l.removedQty > 0
                        ? '${l.name} عدد ${l.remaining} بدل ${l.qty}'
                        : '${l.name} عدد ${l.remaining}',
                  ),
                ),
                Text(egp(l.totalPiasters)),
              ],
            ),
          ),
      ],
    );
  }
}
