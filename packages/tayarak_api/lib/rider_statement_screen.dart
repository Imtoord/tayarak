/// The Rider's statement for one week or calendar month (F11.6): trips, cash collected, what went to shops and the
/// commission, from the real cash ledger. The numbers are the service's `summary`, the same the portal and its
/// files show. The file is copied (CSV, or a short text), never shared through a plugin: the Rider pastes it where
/// they want (WhatsApp, e-mail, a notes app).
library;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';
import 'l10n.dart';

/// The short text a Rider can paste in a message.
String liveStatementText(LiveStatement s) => [
  tr('كشف حساب طيارك: من {from} لـ {to}', {
    'from': cairoDay(s.periodStart),
    'to': cairoDay(s.periodEnd.subtract(const Duration(seconds: 1))),
  }),
  for (final (label, value) in liveStatementLines(s)) '$label: $value',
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
  LiveStatement? statement;

  String get _weekOf =>
      '${day.year}-${day.month.toString().padLeft(2, '0')}-${day.day.toString().padLeft(2, '0')}';
  String get _monthOf => '${day.year}-${day.month.toString().padLeft(2, '0')}';

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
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
    setState(() => busy = true);
    try {
      await widget.api.liveAnswerReceived(
        entryId,
        confirmed: confirmed,
        key: mutationKey(),
      );
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
    await load();
  }

  void move(int step) {
    setState(() {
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

  @override
  Widget build(BuildContext context) {
    final s = statement;
    return Scaffold(
      appBar: AppBar(title: Text(tr('كشف حسابك'))),
      body: PageBody(
        onRefresh: load,
        children: [
          SegmentedButton<bool>(
            segments: [
              ButtonSegment(value: false, label: Text(tr('أسبوع'))),
              ButtonSegment(value: true, label: Text(tr('شهر'))),
            ],
            selected: {monthly},
            onSelectionChanged: busy
                ? null
                : (v) {
                    setState(() {
                      monthly = v.first;
                      statement = null;
                    });
                    load();
                  },
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              IconButton(
                tooltip: tr('الفترة اللي قبلها'),
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                onPressed: busy ? null : () => move(-1),
                icon: const Icon(Icons.chevron_right),
              ),
              Expanded(
                child: Text(
                  s == null
                      ? ''
                      : tr('من {from} لـ {to}', {
                          'from': cairoDay(s.periodStart),
                          'to': cairoDay(
                            s.periodEnd.subtract(const Duration(seconds: 1)),
                          ),
                        }),
                  textAlign: TextAlign.center,
                ),
              ),
              IconButton(
                tooltip: tr('الفترة اللي بعدها'),
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                onPressed: busy ? null : () => move(1),
                icon: const Icon(Icons.chevron_left),
              ),
            ],
          ),
          if (busy) const LinearProgressIndicator(),
          if (error != null) Notice(error!),
          if (s != null && s.summary == null)
            Notice(tr('الخدمة لسه ماتدعمش ملخص الكشف. حدّث التطبيق بعدين.')),
          if (s != null && s.summary != null) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  children: [
                    for (final (label, value) in liveStatementLines(s))
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Row(
                          children: [
                            Expanded(child: Text(label)),
                            Text(
                              '\u2066$value\u2069',
                              style: const TextStyle(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ),
            Text(
              tr(
                'المبالغ بالجنيه. القيود الملغية مش محسوبة في الملخص. البضاعة والتوصيل والعمولة كل واحد لوحده.',
              ),
            ),
            const SizedBox(height: 12),
            FilledButton.icon(
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(48),
              ),
              onPressed: () => copy(
                liveStatementCsv(s),
                tr('الكشف اتنسخ كملف CSV. الصقه في رسالة أو ملف.'),
              ),
              icon: const Icon(Icons.copy_all_outlined),
              label: Text(tr('انسخ الكشف (CSV)')),
            ),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size.fromHeight(48),
              ),
              onPressed: () => copy(
                liveStatementText(s),
                tr('الملخص اتنسخ. الصقه في رسالة.'),
              ),
              icon: const Icon(Icons.share_outlined),
              label: Text(tr('انسخ الملخص للمشاركة')),
            ),
            const SizedBox(height: 12),
            if (s.rows.isEmpty)
              EmptyState(
                icon: Icons.receipt_long_outlined,
                title: tr('مفيش حركات في الفترة دي'),
                message: tr('جرّب فترة تانية.'),
              ),
            for (final r in s.rows)
              ListTile(
                title: Text(liveKindLabels[r.kind] ?? r.kind),
                subtitle: Text(
                  [
                    if (r.recordedAt != null) cairoMoment(r.recordedAt!),
                    if (r.reversed) tr('اتلغى'),
                    if (r.kind == 'ANYTHING_REFUSAL_REIMBURSEMENT' &&
                        r.answer == 'CONFIRMED')
                      tr('أكدت إنك استلمتها'),
                  ].join(' • '),
                ),
                trailing: Text(egp(r.amountPiasters)),
              ),
            // D19: the platform paid the Rider back for goods a customer refused; the Rider confirms the cash arrived.
            for (final r in s.rows.where(
              (r) =>
                  r.kind == 'ANYTHING_REFUSAL_REIMBURSEMENT' &&
                  r.answer == null &&
                  !r.reversed,
            ))
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Wrap(
                  spacing: 8,
                  runSpacing: 8,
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
