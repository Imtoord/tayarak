import 'package:material_ui/material_ui.dart';

import 'rider_kit.dart';
import 'tayarak_api.dart';
import 'l10n.dart';
import 'ui.dart';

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
  static Map<String, String> get states => {
    'EXECUTED': tr('قيد صرف تجريبي مسجل • مش تحويل بنك حقيقي'),
    'EXECUTION_PENDING': tr('النتيجة لسه مش محسومة'),
    'OUTCOME_UNKNOWN': tr('النتيجة غير معروفة • المستحقات تحت المراجعة'),
    'PROVIDER_CONFIRMED': tr('نتيجة تجريبية متحققة • راجع استلام المبلغ'),
    'REJECTED_NO_FUNDS_MOVED': tr('لم تتحرك فلوس حسب النتيجة التجريبية'),
    'HELD_PROVIDER_CONFLICT': tr('نتائج متعارضة • الاستلام تحت المراجعة'),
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
      throw ApiException(401, tr('الجلسة اتغيّرت. سجّل دخولك من جديد.'));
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
          error = tr('تعذّر التحديث. لو رد الاستلام مش مؤكد، أعد نفس الإجراء.');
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
      throw ApiException(502, tr('سجل استلام مكرر. حدّث البيانات.'));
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
      notice = tr(
        'تأكيد الاستلام اتسجل. مفيش صرف جديد أو تسوية توصيل من الخطوة دي.',
      );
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

  Widget receipt(BeneficiaryAttempt row, bool locked) => Panel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        KitRow(
          icon: Icons.storefront_outlined,
          title: row.merchantLabel,
          subtitle: tr('المستفيد: {name}', {'name': row.beneficiaryLabel}),
        ),
        KvRow(tr('تمن البضاعة'), egp(row.piasters), total: true),
        const SizedBox(height: 4),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: StatusChip(
            row.acknowledged && row.state == 'PROVIDER_CONFIRMED'
                ? tr('تأكيد المستفيد مسجل • في انتظار المصالحة')
                : states[row.state]!,
            tone: row.acknowledged ? Tone.success : Tone.info,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          row.createdAtCairo,
          style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
        ),
        if (row.acknowledged)
          Hint(
            tr('تأكيد الاستلام مسجل • {time}. التأكيد وحده مش قيد صرف.', {
              'time': row.acknowledgedAtCairo,
            }),
            icon: Icons.check_circle_outline,
            tone: Tone.success,
          ),
        if (row.canAcknowledge) ...[
          ConsentRow(
            value: consent == row.id,
            text: tr(
              'أقر باستلام مبلغ البضاعة المعروض من المنصة في التجربة بعد مراجعته. مش أجرة توصيل أو عمولة.',
            ),
            onChanged: locked
                ? null
                : (v) => setState(() => consent = v ? row.id : null),
          ),
          FilledButton(
            onPressed: locked || consent != row.id
                ? null
                : () => acknowledge(row),
            child: Text(tr('تأكيد استلام المستحقات التجريبي')),
          ),
        ],
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final locked = busy || pending != null;
    return Directionality(
      textDirection: appTextDirection,
      child: Scaffold(
        appBar: riderBar(
          context,
          tr('فلوس بضاعة راجعة لك'),
          actions: [
            if (sameActor)
              RoundAction(
                icon: Icons.refresh,
                tooltip: tr('تحديث سجل الاستلام'),
                size: 48,
                onPressed: locked ? null : () => work(() => load()),
              ),
          ],
        ),
        body: KitPage(
          children: [
            if (busy)
              LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
            Hint(
              tr(
                'راجع مستحقات البضاعة وأكد الاستلام بعد مراجعة المبلغ. الأجرة والعمولة منفصلين. العرض تجريبي؛ التأكيد مش تحويل جديد.',
              ),
            ),
            if (!sameActor)
              Notice(tr('سجّل دخولك بحساب المندوب صاحب المستحقات.'))
            else ...[
              if (error != null) Notice(error!),
              if (notice != null) Notice(notice!, tone: Tone.success),
              if (pending != null && !busy)
                Notice(
                  tr(
                    'رد الاستلام مش مؤكد. أعد نفس الإجراء. لو قفلت الصفحة، حدّث السجل قبل أي تأكيد جديد.',
                  ),
                  tone: Tone.warning,
                  action: TextButton(
                    onPressed: () => work(send),
                    child: Text(tr('إعادة تأكيد نفس الاستلام')),
                  ),
                ),
              if (rows.isEmpty && !busy && error == null && pending == null)
                QuietState(
                  icon: Icons.assignment_return_outlined,
                  title: tr('مفيش فلوس راجعة لك'),
                  message: tr('مفيش مستحقات ظاهرة في الصفحة الحالية.'),
                ),
              for (final row in rows) receipt(row, locked),
              if (before != null)
                plainButton(
                  tr('سجلات استلام أقدم'),
                  onPressed: locked
                      ? null
                      : () => work(() => load(older: true)),
                ),
            ],
          ],
        ),
      ),
    );
  }
}
