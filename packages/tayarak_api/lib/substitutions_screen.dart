/// Missing items and substitutions (F10.9): the checkout choice, the card that asks the customer, and the order lines
/// with their history.
library;

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';
import 'l10n.dart';

/// What to do if a shop is missing an item. Shown at checkout; the default is to ask.
class SubstitutionPreferencePicker extends StatelessWidget {
  const SubstitutionPreferencePicker({
    super.key,
    required this.value,
    required this.onChanged,
    this.enabled = true,
    this.compact = false,
  });
  final String value;
  final ValueChanged<String> onChanged;
  final bool enabled;

  /// One drop-down instead of three long choices, for the short checkout.
  final bool compact;

  @override
  Widget build(BuildContext context) => compact
      ? DropdownButtonFormField<String>(
          initialValue: value,
          isExpanded: true,
          decoration: InputDecoration(
            labelText: tr('لو منتج ناقص عند المحل؟'),
            helperText: substitutionPreferenceHints[value],
            helperMaxLines: 2,
          ),
          items: [
            for (final e in substitutionPreferenceLabels.entries)
              DropdownMenuItem(value: e.key, child: Text(e.value)),
          ],
          onChanged: enabled
              ? (v) {
                  if (v != null) onChanged(v);
                }
              : null,
        )
      : Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              tr('لو منتج ناقص عند المحل؟'),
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
        ? tr('من غير فرق في السعر')
        : c.isIncrease
        ? tr('هتدفع {amount} زيادة', {'amount': egp(c.differencePiasters)})
        : tr('هتدفع {amount} أقل', {'amount': egp(-c.differencePiasters)});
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
                    replace
                        ? tr('المحل بيقترح بديل')
                        : tr('منتج ناقص عند المحل'),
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
              tr('كان: {name} × {qty} • {amount}', {
                'name': c.oldName,
                'qty': c.oldQty,
                'amount': egp(c.oldLinePiasters),
              }),
              style: const TextStyle(decoration: TextDecoration.lineThrough),
              semanticsLabel: tr('كان {name} عدد {qty} بسعر {amount}', {
                'name': c.oldName,
                'qty': c.oldQty,
                'amount': egp(c.oldLinePiasters),
              }),
            ),
            if (c.keptQty > 0)
              Text(
                tr('هيفضل: {name} × {qty}', {
                  'name': c.oldName,
                  'qty': c.keptQty,
                }),
              ),
            if (replace)
              Text(
                tr('البديل: {name} × {qty} • {amount}', {
                  'name': c.newName,
                  'qty': c.replacementQty,
                  'amount': egp(c.replacementQty! * c.newUnitPiasters!),
                }),
                style: const TextStyle(fontWeight: FontWeight.w700),
              )
            else
              Text(tr('مش موجود: {qty}', {'qty': c.missingQty})),
            Text(difference),
            Text(
              tr('الإجمالي الجديد عند الاستلام {amount}', {
                'amount': egp(newTotalPiasters),
              }),
              style: const TextStyle(fontWeight: FontWeight.w900),
            ),
            if (!replace)
              Text(
                tr(
                  'المنتج مش موجود، فمش هتدفع تمنه. أكّد إنك شفت التغيير عشان المحل يكمل.',
                ),
              ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                FilledButton(
                  onPressed: busy ? null : () => onAnswer(true),
                  child: Text(
                    replace ? tr('موافق على البديل') : tr('تمام، شفته'),
                  ),
                ),
                if (c.canReject)
                  OutlinedButton(
                    onPressed: busy ? null : () => onAnswer(false),
                    child: Text(tr('لأ، شيله من الطلب')),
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
  const OrderLinesList({super.key, required this.lines, this.onRemove});
  final List<OrderLine> lines;

  /// The customer's «شيل» action on each line still in the order (owner, 17 December 2026); null hides it.
  final void Function(OrderLine line)? onRemove;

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
                            text: tr('بديل {name}: ', {
                              'name': names[l.replacesItemId] ?? '',
                            }),
                            style: const TextStyle(fontWeight: FontWeight.w700),
                          ),
                        if (l.gone)
                          TextSpan(
                            text: '${l.label} × ${l.qty}',
                            style: const TextStyle(
                              decoration: TextDecoration.lineThrough,
                            ),
                          )
                        else ...[
                          TextSpan(text: '${l.label} × ${l.remaining}'),
                          if (l.removedQty > 0)
                            TextSpan(
                              text: '  (× ${l.qty})',
                              style: const TextStyle(
                                decoration: TextDecoration.lineThrough,
                              ),
                            ),
                        ],
                        if (l.gone) TextSpan(text: tr(' • اتشال')),
                      ],
                    ),
                    semanticsLabel: l.gone
                        ? tr('{name} اتشال', {'name': l.name})
                        : l.removedQty > 0
                        ? tr('{name} عدد {left} بدل {qty}', {
                            'name': l.name,
                            'left': l.remaining,
                            'qty': l.qty,
                          })
                        : tr('{name} عدد {left}', {
                            'name': l.name,
                            'left': l.remaining,
                          }),
                  ),
                ),
                Text(egp(l.totalPiasters)),
                if (onRemove != null && !l.gone)
                  IconButton(
                    tooltip: tr('شيل {name} من الطلب', {'name': l.name}),
                    onPressed: () => onRemove!(l),
                    icon: const Icon(Icons.remove_circle_outline),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}

/// «تشيل {item} من الطلب؟»: how many units leave the line (all of them, or one when more are left); null keeps it.
Future<int?> confirmLineRemoval(BuildContext context, OrderLine line) =>
    showDialog<int>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('تشيل {item} من الطلب؟', {'item': line.label})),
        content: Text(
          tr(
            'الإجمالي هيقل بسعر اللي هتشيله. رسوم التوصيل زي ما هي، والمحل والمندوب هيعرفوا.',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(tr('سيبه')),
          ),
          if (line.remaining > 1)
            OutlinedButton(
              onPressed: () => Navigator.pop(context, 1),
              child: Text(tr('شيل واحدة بس')),
            ),
          FilledButton(
            onPressed: () => Navigator.pop(context, line.remaining),
            child: Text(
              line.remaining > 1
                  ? tr('شيل الكل ({qty})', {'qty': line.remaining})
                  : tr('شيله'),
            ),
          ),
        ],
      ),
    );
