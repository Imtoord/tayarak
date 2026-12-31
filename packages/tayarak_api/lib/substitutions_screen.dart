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
      ? TayarakSelect<String>(
          initialValue: value,
          decoration: InputDecoration(
            labelText: tr('لو منتج ناقص عند المحل؟'),
            helperText: substitutionPreferenceHints[value],
            helperMaxLines: 3,
          ),
          options: [
            for (final e in substitutionPreferenceLabels.entries)
              SelectOption(
                e.key,
                e.value,
                subtitle: substitutionPreferenceHints[e.key],
              ),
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
            GroupTitle(tr('لو منتج ناقص عند المحل؟')),
            RadioGroup<String>(
              groupValue: value,
              onChanged: (v) {
                if (enabled && v != null) onChanged(v);
              },
              child: Column(
                children: [
                  for (final e in substitutionPreferenceLabels.entries) ...[
                    if (e.key != substitutionPreferenceLabels.keys.first)
                      const Divider(height: 1),
                    RadioListTile<String>(
                      value: e.key,
                      enabled: enabled,
                      contentPadding: EdgeInsets.zero,
                      title: Text(
                        e.value,
                        style: TextStyle(
                          fontSize: 14.5,
                          fontWeight: e.key == value
                              ? FontWeight.w700
                              : FontWeight.w500,
                        ),
                      ),
                      subtitle: Text(
                        substitutionPreferenceHints[e.key]!,
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 12.5,
                        ),
                      ),
                    ),
                  ],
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
    const quiet = TextStyle(fontSize: 13.5, height: 1.6);
    return Panel(
      color: tayarakGoldSoft,
      edge: tayarakGoldSoft,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(Icons.swap_horiz_rounded, color: warningInk, size: 22),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      replace
                          ? tr('المحل بيقترح بديل')
                          : tr('منتج ناقص عند المحل'),
                      style: const TextStyle(
                        fontSize: 15,
                        height: 1.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      substitutionStatusLabels[c.status]!,
                      style: const TextStyle(
                        color: warningInk,
                        fontSize: 12.5,
                        height: 1.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            tr('كان: {name} × {qty} • {amount}', {
              'name': c.oldName,
              'qty': c.oldQty,
              'amount': egp(c.oldLinePiasters),
            }),
            style: quiet.copyWith(
              color: tayarakMuted,
              decoration: TextDecoration.lineThrough,
            ),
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
              style: quiet,
            ),
          if (replace)
            Text(
              tr('البديل: {name} × {qty} • {amount}', {
                'name': c.newName,
                'qty': c.replacementQty,
                'amount': egp(c.replacementQty! * c.newUnitPiasters!),
              }),
              style: quiet.copyWith(fontWeight: FontWeight.w700),
            )
          else
            Text(tr('مش موجود: {qty}', {'qty': c.missingQty}), style: quiet),
          Text(difference, style: quiet),
          const DashedLine(space: 6),
          TotalLine(
            tr('الإجمالي الجديد عند الاستلام {amount}', {
              'amount': egp(newTotalPiasters),
            }),
            amount: egp(newTotalPiasters),
          ),
          if (!replace)
            Text(
              tr(
                'المنتج مش موجود، فمش هتدفع تمنه. أكّد إنك شفت التغيير عشان المحل يكمل.',
              ),
              style: quiet,
            ),
          const SizedBox(height: 10),
          ButtonRow(
            children: [
              FilledButton(
                onPressed: busy ? null : () => onAnswer(true),
                child: Text(
                  replace ? tr('موافق على البديل') : tr('تمام، شفته'),
                ),
              ),
              if (c.canReject)
                OutlinedButton(
                  style: OutlinedButton.styleFrom(
                    backgroundColor: tayarakSurface,
                  ),
                  onPressed: busy ? null : () => onAnswer(false),
                  child: Text(tr('لأ، شيله من الطلب')),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// A shop's lines: removed units struck out, replacements marked, each with what it still costs.
class OrderLinesList extends StatelessWidget {
  const OrderLinesList({
    super.key,
    required this.lines,
    this.onRemove,
    this.onInvoice,
    this.refused = false,
  });
  final List<OrderLine> lines;

  /// The shop refused its part: none of these come, and nothing is paid for them. They stay, struck out.
  final bool refused;

  /// Opens the medicines of a pharmacy's invoice (its customer only); null leaves the line as it is.
  final void Function(String invoiceId)? onInvoice;

  /// The customer's «شيل» action on each line still in the order (owner, 17 December 2026); null hides it.
  final void Function(OrderLine line)? onRemove;

  @override
  Widget build(BuildContext context) {
    final names = {for (final l in lines) l.id: l.name};
    const struck = TextStyle(
      color: tayarakMuted,
      decoration: TextDecoration.lineThrough,
    );
    // At a large text size the price goes under the name, so the line never runs out of width.
    final big = MediaQuery.textScalerOf(context).scale(14) > 19;
    Widget price(OrderLine l) => Text(
      egp(l.totalPiasters),
      style: TextStyle(
        fontSize: 14,
        fontWeight: FontWeight.w700,
        color: l.gone || refused ? tayarakMuted : null,
        decoration: refused ? TextDecoration.lineThrough : null,
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final l in lines) ...[
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 5),
            child: Row(
              // Level with the button that takes the line out, where there is one.
              crossAxisAlignment: onRemove == null
                  ? CrossAxisAlignment.start
                  : CrossAxisAlignment.center,
              children: [
                // How many are still in the order, in a small grey box («2×»).
                ExcludeSemantics(
                  child: Container(
                    constraints: const BoxConstraints(minWidth: 34),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 7,
                      vertical: 2,
                    ),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: tayarakCanvas,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    child: Text(
                      '${l.remaining}×',
                      textDirection: TextDirection.ltr,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 12.5,
                        height: 1.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Semantics(
                    label: l.gone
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
                    excludeSemantics: true,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (l.replacesItemId != null)
                          Text(
                            tr('بديل {name}: ', {
                              'name': names[l.replacesItemId] ?? '',
                            }),
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 12,
                              height: 1.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        Text(
                          l.name,
                          style: TextStyle(
                            fontSize: 14,
                            height: 1.5,
                            fontWeight: FontWeight.w700,
                            color: l.gone || refused ? tayarakMuted : null,
                            decoration: l.gone || refused
                                ? TextDecoration.lineThrough
                                : null,
                          ),
                        ),
                        if (l.options.isNotEmpty)
                          Text(
                            l.options.join(' • '),
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 12,
                              height: 1.5,
                            ),
                          ),
                        if (l.gone)
                          Text(
                            tr('اتشال من الطلب (× {qty})', {'qty': l.qty}),
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 12,
                              height: 1.5,
                            ),
                          )
                        else if (l.removedQty > 0)
                          Text(
                            tr('كان × {qty}', {'qty': l.qty}),
                            style: struck.copyWith(fontSize: 12, height: 1.5),
                          ),
                        if (big) price(l),
                      ],
                    ),
                  ),
                ),
                if (!big) ...[
                  const SizedBox(width: 10),
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: price(l),
                  ),
                ],
                // An invoice is ordered whole; the shop's own page has no way to take a part of it out either.
                if (onRemove != null && !l.gone && l.invoiceId == null)
                  IconButton(
                    tooltip: tr('شيل {name} من الطلب', {'name': l.name}),
                    onPressed: () => onRemove!(l),
                    color: tayarakMuted,
                    icon: const Icon(Icons.remove_circle_outline),
                  ),
              ],
            ),
          ),
          if (l.invoiceId case final id? when onInvoice != null)
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton(
                onPressed: () => onInvoice!(id),
                child: Text(tr('شوف الأدوية')),
              ),
            ),
        ],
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
