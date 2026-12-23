/// The Rider's statement for one week or calendar month (F11.6): trips, cash collected, what went to shops and the
/// commission, from the real cash ledger. The numbers are the service's `summary`, the same the portal and its
/// files show. The file is copied (CSV, or a short text), never shared through a plugin: the Rider pastes it where
/// they want (WhatsApp, e-mail, a notes app).
library;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'rider_kit.dart';
import 'tayarak_api.dart';
import 'ui.dart';
import 'l10n.dart';

/// The short text a Rider can paste in a message.
String liveStatementText(LiveStatement s) => [
  tr('كشف حساب طيارك: من {from} لـ {to}', {
    'from': cairoDay(s.periodStart),
    'to': cairoDay(s.periodEnd.subtract(const Duration(seconds: 1))),
  }),
  for (final line in liveStatementLines(s)) '${line.label}: ${line.value}',
].join('\n');

class RiderStatementScreen extends StatefulWidget {
  const RiderStatementScreen({super.key, required this.api, this.now});
  final TayarakApi api;

  /// For tests: the day the first week is taken from.
  final DateTime? now;
  @override
  State<RiderStatementScreen> createState() => _RiderStatementScreenState();
}

class _RiderStatementScreenState extends State<RiderStatementScreen> {
  late DateTime day = cairoClock(widget.now ?? DateTime.now());
  bool monthly = false, busy = false;
  String? error;

  /// Why the last answer about a payout did not go through, beside its buttons until the next try.
  String? refused;
  LiveStatement? statement;

  /// One key per answer until the service gives a definite result: a second tap is the same answer, not another one.
  final keys = <String, String>{};

  String get _weekOf =>
      '${day.year}-${day.month.toString().padLeft(2, '0')}-${day.day.toString().padLeft(2, '0')}';
  String get _monthOf => '${day.year}-${day.month.toString().padLeft(2, '0')}';

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    if (!mounted) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final s = monthly
          ? await widget.api.liveStatement(monthOf: _monthOf)
          : await widget.api.liveStatement(weekOf: _weekOf);
      if (mounted) setState(() => statement = s);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> received(String entryId, bool confirmed) async {
    final answer = '$entryId:$confirmed';
    setState(() {
      busy = true;
      refused = null;
    });
    try {
      await widget.api.liveAnswerReceived(
        entryId,
        confirmed: confirmed,
        key: keys[answer] ??= mutationKey(),
      );
      keys.remove(answer);
    } on ApiException catch (e) {
      if (e.status >= 400 && e.status < 500) keys.remove(answer);
      if (!mounted) return;
      setState(() => refused = e.message);
      // The service was not reached: another read would only wait on the same network.
      if (e.status == 0) return setState(() => busy = false);
    }
    await load();
  }

  void move(int step) {
    setState(() {
      refused = null;
      day = monthly
          ? DateTime.utc(day.year, day.month + step, 1)
          : day.add(Duration(days: 7 * step));
      statement = null;
    });
    load();
  }

  Future<void> copy(String content, String done) async {
    await Clipboard.setData(ClipboardData(text: content));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
  }

  /// Design v5 ١٢: the period with arrows, the summary in a few lines, each movement, and the copy buttons.
  @override
  Widget build(BuildContext context) {
    final s = statement;
    return Scaffold(
      appBar: riderBar(context, tr('كشف حسابك')),
      body: KitPage(
        onRefresh: () {
          refused = null;
          return load();
        },
        bottom: s == null || s.summary == null
            ? null
            : OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: tayarakDeepRed,
                  side: const BorderSide(color: tayarakRed, width: 1.5),
                  minimumSize: const Size.fromHeight(56),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(16),
                  ),
                ),
                onPressed: () => copy(
                  liveStatementText(s),
                  tr('الملخص اتنسخ. الصقه في رسالة.'),
                ),
                icon: const Icon(Icons.copy_all_outlined),
                label: Text(tr('انسخ الملخص للمشاركة')),
              ),
        children: [
          Row(
            children: [
              RoundAction(
                // Flutter mirrors a chevron in Arabic by itself.
                icon: Icons.chevron_left,
                tooltip: tr('الفترة اللي قبلها'),
                size: 48,
                onPressed: busy ? null : () => move(-1),
              ),
              Expanded(
                child: Text(
                  s == null
                      ? ''
                      : cairoDays(
                          s.periodStart,
                          s.periodEnd.subtract(const Duration(seconds: 1)),
                        ),
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              RoundAction(
                icon: Icons.chevron_right,
                tooltip: tr('الفترة اللي بعدها'),
                size: 48,
                onPressed: busy ? null : () => move(1),
              ),
            ],
          ),
          const SizedBox(height: 10),
          KitSegments(
            labels: [tr('أسبوع'), tr('شهر')],
            selected: monthly ? 1 : 0,
            onChanged: busy
                ? null
                : (v) {
                    setState(() {
                      monthly = v == 1;
                      statement = null;
                      refused = null;
                    });
                    load();
                  },
          ),
          const SizedBox(height: 12),
          if (busy) const LinearProgressIndicator(),
          if (error != null) Notice(error!),
          if (s != null && s.summary == null)
            Notice(tr('الخدمة لسه ماتدعمش ملخص الكشف. حدّث التطبيق بعدين.')),
          if (s != null && s.summary != null) ...[
            // This period, and apart from it what stands over all of them.
            for (final overall in [false, true])
              RiderPanel(
                child: Column(
                  children: [
                    for (final line in liveStatementLines(s))
                      if (line.overall == overall && !line.empty)
                        KvLine(
                          label: line.label,
                          value: '\u2066${line.value}\u2069',
                        ),
                  ],
                ),
              ),
            Text(
              tr(
                'المبالغ بالجنيه. القيود الملغية مش محسوبة في الملخص. البضاعة والتوصيل والعمولة كل واحد لوحده.',
              ),
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
            const SizedBox(height: 8),
            plainButton(
              tr('انسخ الكشف (CSV)'),
              icon: Icons.table_view_outlined,
              onPressed: () => copy(
                liveStatementCsv(s),
                tr('الكشف اتنسخ كملف CSV. الصقه في رسالة أو ملف.'),
              ),
            ),
            SectionTitle(tr('الحركات')),
            if (s.rows.isEmpty)
              EmptyState(
                icon: Icons.receipt_long_outlined,
                title: tr('مفيش حركات في الفترة دي'),
                message: tr('جرّب فترة تانية.'),
              ),
            KitList(
              children: [
                for (final r in s.rows)
                  KitRow(
                    icon: switch (r.kind) {
                      'CUSTOMER_FEE_COLLECTION' => Icons.delivery_dining,
                      'RIDER_COMMISSION_ACCRUAL' ||
                      'RIDER_COMMISSION_PAYMENT' =>
                        Icons.account_balance_outlined,
                      _ => Icons.receipt_long_outlined,
                    },
                    title: liveKindLabels[r.kind] ?? r.kind,
                    subtitle: [
                      if (r.orderId != null)
                        tr('طلب {code}', {
                          'code': isolate(orderCode(r.orderId!)),
                        }),
                      if (r.recordedAt != null) cairoMoment(r.recordedAt!),
                      if (r.reversed) tr('اتلغى'),
                      if (r.kind == 'ANYTHING_REFUSAL_REIMBURSEMENT' &&
                          r.answer == 'CONFIRMED')
                        tr('أكدت إنك استلمتها'),
                    ].join(' • '),
                    trailing: Text(
                      egp(r.amountPiasters),
                      style: TextStyle(
                        color: r.reversed ? tayarakMuted : tayarakInk,
                        fontWeight: FontWeight.w800,
                        decoration: r.reversed
                            ? TextDecoration.lineThrough
                            : null,
                      ),
                    ),
                  ),
              ],
            ),
            // D19: the platform paid the Rider back for goods a customer refused; the Rider confirms the cash arrived.
            if (refused != null) Notice(refused!),
            for (final r in s.rows.where(
              (r) =>
                  r.kind == 'ANYTHING_REFUSAL_REIMBURSEMENT' &&
                  r.answer == null &&
                  !r.reversed,
            ))
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: ButtonRow(
                  children: [
                    FilledButton(
                      onPressed: busy ? null : () => received(r.id, true),
                      child: Text(
                        tr('استلمت {amount} من المنصة', {
                          'amount': egp(r.amountPiasters),
                        }),
                      ),
                    ),
                    OutlinedButton(
                      onPressed: busy ? null : () => received(r.id, false),
                      child: Text(tr('مستلمتش الفلوس')),
                    ),
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }
}
