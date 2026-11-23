import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';

class _ReceiptCommand {
  _ReceiptCommand(this.row) : key = mutationKey();
  final BeneficiaryAttempt row;
  final String key;
}

class BeneficiaryReceiptsScreen extends StatefulWidget {
  const BeneficiaryReceiptsScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<BeneficiaryReceiptsScreen> createState() =>
      _BeneficiaryReceiptsScreenState();
}

class _BeneficiaryReceiptsScreenState extends State<BeneficiaryReceiptsScreen> {
  List<BeneficiaryAttempt> rows = [];
  String? before, consent, error, notice, actorId;
  bool busy = false;
  int epoch = 0;
  _ReceiptCommand? pending;
  static const states = {
    'EXECUTED': 'قيد صرف تجريبي مسجل • مش تحويل بنك حقيقي',
    'EXECUTION_PENDING': 'النتيجة لسه مش محسومة',
    'OUTCOME_UNKNOWN': 'النتيجة غير معروفة • المستحقات تحت المراجعة',
    'PROVIDER_CONFIRMED': 'نتيجة تجريبية متحققة • راجع استلام المبلغ',
    'REJECTED_NO_FUNDS_MOVED': 'لم تتحرك فلوس حسب النتيجة التجريبية',
    'HELD_PROVIDER_CONFLICT': 'نتائج متعارضة • الاستلام تحت المراجعة',
  };
  bool get sameActor =>
      widget.api.authenticated &&
      widget.api.identity?.role == 'RIDER' &&
      widget.api.identity?.id == actorId;
  @override
  void initState() {
    super.initState();
    actorId = widget.api.identity?.id;
    WidgetsBinding.instance.addPostFrameCallback((_) => work(() => load()));
  }

  @override
  void didUpdateWidget(covariant BeneficiaryReceiptsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) {
      epoch++;
      rows = [];
      before = consent = error = notice = null;
      pending = null;
      busy = false;
      actorId = widget.api.identity?.id;
      WidgetsBinding.instance.addPostFrameCallback((_) => work(() => load()));
    }
  }

  @override
  void dispose() {
    epoch++;
    rows = [];
    pending = null;
    super.dispose();
  }

  void check(int ticket) {
    if (!mounted || ticket != epoch || !sameActor) {
      throw const ApiException(401, 'الجلسة اتغيّرت. سجّل دخولك من جديد.');
    }
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) {
      return;
    }
    final ticket = epoch;
    setState(() {
      busy = true;
      error = notice = consent = null;
    });
    try {
      check(ticket);
      await action();
      check(ticket);
    } on ApiException catch (e) {
      if (mounted && ticket == epoch) {
        setState(() {
          rows = [];
          before = consent = notice = null;
          error = e.message;
          if ([400, 401, 403, 404, 409, 429, 503].contains(e.status)) {
            pending = null;
          }
        });
      }
    } catch (_) {
      if (mounted && ticket == epoch) {
        setState(() {
          rows = [];
          before = consent = notice = null;
          error = 'تعذّر التحديث. لو رد الاستلام مش مؤكد، أعد نفس الإجراء.';
        });
      }
    } finally {
      if (mounted && ticket == epoch) {
        setState(() => busy = false);
      }
    }
  }

  Future<void> load({bool older = false}) async {
    final ticket = epoch;
    final page = await widget.api.beneficiaryAttempts(
      before: older ? before : null,
    );
    check(ticket);
    final combined = older ? [...rows, ...page.items] : page.items;
    if (combined.map((r) => r.id).toSet().length != combined.length) {
      throw const ApiException(502, 'سجل استلام مكرر. حدّث البيانات.');
    }
    setState(() {
      rows = combined;
      before = page.before;
      consent = null;
    });
  }

  Future<void> send() async {
    final command = pending;
    if (command == null) {
      return;
    }
    final ticket = epoch;
    await widget.api.acknowledgeBeneficiaryAttempt(command.row, command.key);
    check(ticket);
    pending = null;
    await load();
    check(ticket);
    setState(() {
      notice =
          'تأكيد الاستلام اتسجل. مفيش صرف جديد أو تسوية توصيل من الخطوة دي.';
    });
  }

  void acknowledge(BeneficiaryAttempt row) {
    if (busy || pending != null || consent != row.id) {
      return;
    }
    work(() async {
      pending = _ReceiptCommand(row);
      await send();
    });
  }

  @override
  Widget build(BuildContext context) => Directionality(
    textDirection: TextDirection.rtl,
    child: Scaffold(
      appBar: AppBar(title: const Text('استلام مستحقات البضاعة')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'راجع مستحقات البضاعة وأكد الاستلام بعد مراجعة المبلغ. الأجرة والعمولة منفصلين. العرض تجريبي؛ التأكيد مش تحويل جديد.',
          ),
          if (!sameActor)
            const Text('سجّل دخولك بحساب المندوب صاحب المستحقات.')
          else ...[
            OutlinedButton(
              onPressed: busy || pending != null
                  ? null
                  : () => work(() => load()),
              child: const Text('تحديث سجل الاستلام'),
            ),
            if (busy) const LinearProgressIndicator(),
            if (error != null) Text(error!),
            if (notice != null) Text(notice!),
            if (pending != null && !busy) ...[
              const Text(
                'رد الاستلام مش مؤكد. أعد نفس الإجراء. لو قفلت الصفحة، حدّث السجل قبل أي تأكيد جديد.',
              ),
              FilledButton(
                onPressed: () => work(send),
                child: const Text('إعادة تأكيد نفس الاستلام'),
              ),
            ],
            if (rows.isEmpty && !busy)
              const Text('مفيش مستحقات ظاهرة في الصفحة الحالية.'),
            for (final row in rows)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(row.merchantLabel),
                      Text('المستفيد: ${row.beneficiaryLabel}'),
                      Text(egp(row.piasters)),
                      Text(
                        row.acknowledged && row.state == 'PROVIDER_CONFIRMED'
                            ? 'تأكيد المستفيد مسجل • في انتظار المصالحة'
                            : states[row.state]!,
                      ),
                      Text('القاهرة: ${row.createdAtCairo}'),
                      if (row.acknowledged)
                        Text(
                          'تأكيد الاستلام مسجل • ${row.acknowledgedAtCairo}. التأكيد وحده مش قيد صرف.',
                        ),
                      if (row.canAcknowledge) ...[
                        CheckboxListTile(
                          value: consent == row.id,
                          onChanged: busy || pending != null
                              ? null
                              : (v) => setState(
                                  () => consent = v == true ? row.id : null,
                                ),
                          title: const Text(
                            'أقر باستلام مبلغ البضاعة المعروض من المنصة في التجربة بعد مراجعته. مش أجرة توصيل أو عمولة.',
                          ),
                        ),
                        FilledButton(
                          onPressed:
                              busy || pending != null || consent != row.id
                              ? null
                              : () => acknowledge(row),
                          child: const Text('تأكيد استلام المستحقات التجريبي'),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            if (before != null)
              OutlinedButton(
                onPressed: busy || pending != null
                    ? null
                    : () => work(() => load(older: true)),
                child: const Text('سجلات استلام أقدم'),
              ),
          ],
        ],
      ),
    ),
  );
}
