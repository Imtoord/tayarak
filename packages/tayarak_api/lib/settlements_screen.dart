import 'package:material_ui/material_ui.dart';

import 'funding_money.dart';
import 'returns_screen.dart';
import 'tayarak_api.dart';
import 'ui.dart';

Tone settlementTone(String state) => switch (state) {
  'SETTLED' => Tone.success,
  'DISPUTED' => Tone.danger,
  'IN_REVIEW' || 'RIDER_CREDIT' => Tone.info,
  _ => Tone.warning,
};

Widget _amount(String label, int piasters, {bool strong = false}) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 4),
  // Wraps the amount under its label when the reader enlarges text.
  child: Wrap(
    spacing: 12,
    alignment: WrapAlignment.spaceBetween,
    children: [
      Text(
        label,
        style: TextStyle(
          fontSize: strong ? 17 : 15,
          fontWeight: strong ? FontWeight.w800 : FontWeight.w500,
        ),
      ),
      Text(
        egp(piasters),
        style: TextStyle(
          fontSize: strong ? 17 : 15,
          fontWeight: strong ? FontWeight.w900 : FontWeight.w700,
        ),
      ),
    ],
  ),
);

Widget _card(List<Widget> children) => Card(
  child: Padding(
    padding: const EdgeInsets.all(16),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: children,
    ),
  ),
);

Widget _muted(String value) =>
    Text(value, style: const TextStyle(color: tayarakMuted, fontSize: 13.5));

Widget _title(String value) => Padding(
  padding: const EdgeInsets.only(top: 18, bottom: 8),
  child: Semantics(
    header: true,
    child: Text(
      value,
      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
    ),
  ),
);

Widget _balance(Settlement row) => _amount(
  row.balance < 0 ? 'رصيدك عند طيارك' : 'باقي عليك',
  row.balance.abs(),
  strong: true,
);

class _DeliveryRow extends StatelessWidget {
  const _DeliveryRow(this.line);
  final SettlementLine line;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _amount('نصيبك', line.money.earnings),
        _muted('${line.cairo} • ${shopsText(line.vendors)}'),
        _muted(
          'رسوم ${egp(line.money.fee)} • عمولة ${egp(line.money.commission)} (${line.commissionBps / 100}%)',
        ),
      ],
    ),
  );
}

/// «حسابي مع طيارك»: the running account, then closed statements.
class SettlementsScreen extends StatefulWidget {
  const SettlementsScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<SettlementsScreen> createState() => _SettlementsScreenState();
}

class _SettlementsScreenState extends State<SettlementsScreen> with StepWork {
  @override
  TayarakApi get api => widget.api;
  SettlementAccrual? accrual;
  List<Settlement>? rows;
  String? before;
  @override
  void clearPrivate() {
    accrual = null;
    rows = null;
    before = null;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load({bool older = false}) => work(() async {
    final next = older ? accrual : await api.currentAccrual();
    final page = await api.settlements(before: older ? before : null);
    if (!mounted || !current) return;
    setState(() {
      accrual = next;
      rows = older ? [...?rows, ...page.items] : page.items;
      before = page.before;
    });
  });

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('حسابي مع طيارك'),
      actions: [
        IconButton(
          tooltip: 'تحديث الحساب',
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: !current
        ? lostSession
        : PageBody(
            controller: scroll,
            onRefresh: load,
            children: [
              const Notice(
                'حساب تجريبي. التطبيق بيسجل بس، ومش بيحوّل ولا بيستلم فلوس.',
                tone: Tone.info,
              ),
              if (busy)
                const LinearProgressIndicator(
                  semanticsLabel: 'جاري تحديث الحساب',
                ),
              if (error != null) Notice(error!),
              if (rows != null) ...[
                _title('الحساب الجاري'),
                if (accrual == null)
                  const EmptyState(
                    icon: Icons.account_balance_wallet_outlined,
                    title: 'مفيش توصيلات جديدة في الحساب',
                    message: 'أول ما العميل يأكد الاستلام، نصيبك هيظهر هنا.',
                  )
                else
                  _running(accrual!),
                _title('الكشوف المقفولة'),
                if (rows!.isEmpty)
                  const EmptyState(
                    icon: Icons.receipt_long_outlined,
                    title: 'لسه مفيش كشوف',
                    message: 'المالية بتقفل الكشف في آخر كل فترة.',
                  ),
                for (final row in rows!) _statement(row),
                if (before != null)
                  OutlinedButton(
                    onPressed: busy ? null : () => load(older: true),
                    child: const Text('كشوف أقدم'),
                  ),
              ],
            ],
          ),
  );

  Widget _running(SettlementAccrual value) => _card([
    const Text('نصيبك من رسوم التوصيل'),
    Text(
      egp(value.money.earnings),
      style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w900),
    ),
    _muted(
      'حساب ${settlementCycleLabels[value.cycle]} • من ${value.fromCairo} لحد ${value.toCairo}',
    ),
    const Divider(),
    _amount('رسوم توصيل ${ordersText(value.deliveries)}', value.money.fee),
    _amount('عمولة طيارك', value.money.commission),
    _muted(
      value.ended
          ? 'الفترة خلصت، والكشف مستني الإقفال.'
          : 'الأرقام بتزيد مع كل تسليم لحد ما الفترة تخلص.',
    ),
    if (value.lines.isNotEmpty)
      ExpansionTile(
        tilePadding: EdgeInsets.zero,
        shape: const Border(),
        title: const Text(
          'آخر التوصيلات',
          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
        ),
        children: [for (final line in value.lines) _DeliveryRow(line)],
      ),
  ]);

  Widget _statement(Settlement row) => _card([
    Wrap(
      spacing: 10,
      runSpacing: 6,
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Text(
          'كشف ${settlementCycleLabels[row.cycle]} • ${ordersText(row.deliveries)}',
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
        StatusChip(
          settlementStateLabels[row.state]!,
          tone: settlementTone(row.state),
        ),
      ],
    ),
    _muted('من ${row.fromCairo} لحد ${row.toCairo}'),
    const Divider(),
    _amount('نصيبك', row.money.earnings),
    _balance(row),
    const SizedBox(height: 8),
    OutlinedButton(
      onPressed: busy
          ? null
          : () async {
              await Navigator.push<void>(
                context,
                MaterialPageRoute(
                  builder: (_) => SettlementScreen(api: api, id: row.id),
                ),
              );
              if (mounted && current) await load();
            },
      child: const Text('تفاصيل الكشف'),
    ),
  ]);
}

class SettlementScreen extends StatefulWidget {
  const SettlementScreen({super.key, required this.api, required this.id});
  final TayarakApi api;
  final String id;
  @override
  State<SettlementScreen> createState() => _SettlementScreenState();
}

class _SettlementScreenState extends State<SettlementScreen> with StepWork {
  @override
  TayarakApi get api => widget.api;
  Settlement? row;
  List<SettlementLine> lines = const [];
  String? after;
  @override
  void clearPrivate() {
    row = null;
    lines = const [];
    after = null;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> read({bool more = false}) async {
    final detail = await api.settlement(widget.id, after: more ? after : null);
    if (!mounted || !current) return;
    setState(() {
      row = detail.settlement;
      lines = more ? [...lines, ...detail.lines] : detail.lines;
      after = detail.after;
    });
  }

  Future<void> load({bool more = false}) => work(() => read(more: more));

  Future<void> send(StepCommand command) => work(() async {
    try {
      await deliver(command, api.sendSettlement);
    } on ApiException catch (e) {
      // The refusal means this statement is stale, so show the current one.
      if (e.status == 409) await read();
      rethrow;
    }
    await read();
    if (mounted) setState(() => done = 'الخطوة اتسجلت في الكشف.');
  });

  Future<void> choose(Widget sheet) async {
    final command = await showModalBottomSheet<StepCommand>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => sheet,
    );
    if (command != null && mounted && current) await send(command);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('تفاصيل الكشف'),
      actions: [
        IconButton(
          tooltip: 'تحديث الكشف',
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: !current
        ? lostSession
        : PageBody(
            controller: scroll,
            onRefresh: load,
            children: [
              if (busy)
                const LinearProgressIndicator(
                  semanticsLabel: 'جاري تحديث الكشف',
                ),
              if (error != null) Notice(error!),
              if (pending != null)
                Notice(
                  'مش متأكدين إن الخطوة الأخيرة اتسجلت. التأكيد بيبعت نفس الخطوة ومش بيكررها.',
                  tone: Tone.warning,
                  action: FilledButton(
                    onPressed: busy ? null : () => send(pending!),
                    child: const Text('تأكيد نفس الخطوة'),
                  ),
                ),
              if (done != null) Notice(done!, tone: Tone.success),
              if (row != null) ..._content(row!),
            ],
          ),
  );

  List<Widget> _content(Settlement row) {
    final locked = busy || pending != null;
    return [
      _card([
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: StatusChip(
            settlementStateLabels[row.state]!,
            tone: settlementTone(row.state),
          ),
        ),
        const SizedBox(height: 8),
        _muted('من ${row.fromCairo} لحد ${row.toCairo}'),
        const Divider(),
        _amount('رسوم توصيل ${ordersText(row.deliveries)}', row.money.fee),
        _amount('نصيبك', row.money.earnings),
        _amount('عمولة طيارك', row.money.commission),
        if (row.adjustments != 0)
          _amount(
            row.adjustments < 0 ? 'تعديل قلل العمولة' : 'تعديل زوّد العمولة',
            row.adjustments.abs(),
          ),
        _amount('سداد اتأكد', row.paid),
        const Divider(),
        _balance(row),
        if (row.waiting > 0)
          _muted('منهم ${egp(row.waiting)} قلت إنك سددتهم ومستنيين التأكيد.'),
        if (row.balance < 0)
          _muted('الرصيد مسجل بس. مفيش تحويل بيتعمل من التطبيق.'),
        const SizedBox(height: 10),
        if (row.actions.contains('RIDER_DECLARED_PAYMENT'))
          FilledButton(
            onPressed: locked
                ? null
                : () => choose(_PaymentSheet(api: api, row: row)),
            child: const Text('سجّل إنك سددت'),
          ),
        if (row.actions.contains('RIDER_DISPUTED')) ...[
          const SizedBox(height: 8),
          OutlinedButton(
            onPressed: locked
                ? null
                : () => choose(_DisputeSheet(api: api, row: row)),
            child: const Text('في رقم غلط؟ اعترض'),
          ),
        ],
      ]),
      _title('سجل الكشف'),
      _card([for (final event in row.events) _event(event)]),
      _title('توصيلات الكشف'),
      _card([for (final line in lines) _DeliveryRow(line)]),
      if (after != null)
        OutlinedButton(
          onPressed: busy ? null : () => load(more: true),
          child: const Text('باقي التوصيلات'),
        ),
    ];
  }

  Widget _event(SettlementEvent event) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          settlementEventLabels[event.kind]!,
          style: const TextStyle(fontWeight: FontWeight.w700),
        ),
        if (event.amount != null)
          Text(
            '${event.amount! < 0 ? 'أقل بـ ' : ''}${egp(event.amount!.abs())}',
          ),
        if (event.reason != null) Text(settlementReasonLabels[event.reason]!),
        if (event.note != null) Text('«${event.note}»'),
        _muted(event.cairo),
      ],
    ),
  );
}

Widget _sheet(BuildContext context, List<Widget> children) => SafeArea(
  child: SingleChildScrollView(
    padding: EdgeInsets.fromLTRB(
      20,
      0,
      20,
      20 + MediaQuery.viewInsetsOf(context).bottom,
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: children,
    ),
  ),
);

class _PaymentSheet extends StatefulWidget {
  const _PaymentSheet({required this.api, required this.row});
  final TayarakApi api;
  final Settlement row;
  @override
  State<_PaymentSheet> createState() => _PaymentSheetState();
}

class _PaymentSheetState extends State<_PaymentSheet> {
  late final amount = TextEditingController(
    text:
        '${widget.row.payable ~/ 100}.${(widget.row.payable % 100).toString().padLeft(2, '0')}',
  );
  String? method, problem;
  bool agreed = false;
  @override
  void dispose() {
    amount.dispose();
    super.dispose();
  }

  void submit() {
    try {
      Navigator.pop(
        context,
        widget.api.declarePayment(
          widget.row,
          parseFundingEgp(amount.text),
          method!,
        ),
      );
    } on ApiException catch (e) {
      setState(() => problem = e.message);
    }
  }

  @override
  Widget build(BuildContext context) => _sheet(context, [
    const Text(
      'سجّل إنك سددت',
      style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
    ),
    const SizedBox(height: 6),
    Text(
      'أقصى مبلغ ${egp(widget.row.payable)}. التسجيل مش تحويل، والمالية هتأكد لما المبلغ يوصل.',
    ),
    const SizedBox(height: 14),
    TextField(
      controller: amount,
      keyboardType: const TextInputType.numberWithOptions(decimal: true),
      textDirection: TextDirection.ltr,
      maxLength: 12,
      decoration: InputDecoration(
        labelText: 'المبلغ بالجنيه',
        counterText: '',
        errorText: problem,
        errorMaxLines: 3,
      ),
    ),
    const SizedBox(height: 12),
    RadioGroup<String>(
      groupValue: method,
      onChanged: (value) => setState(() => method = value),
      child: Column(
        children: [
          for (final value in settlementPaymentMethods)
            RadioListTile<String>(
              contentPadding: EdgeInsets.zero,
              value: value,
              title: Text(settlementReasonLabels[value]!),
            ),
        ],
      ),
    ),
    CheckboxListTile(
      contentPadding: EdgeInsets.zero,
      controlAffinity: ListTileControlAffinity.leading,
      value: agreed,
      onChanged: (value) => setState(() => agreed = value == true),
      title: const Text('سددت المبلغ ده فعلًا بره التطبيق.'),
    ),
    const SizedBox(height: 10),
    FilledButton(
      onPressed: agreed && method != null ? submit : null,
      child: const Text('تسجيل السداد'),
    ),
  ]);
}

class _DisputeSheet extends StatefulWidget {
  const _DisputeSheet({required this.api, required this.row});
  final TayarakApi api;
  final Settlement row;
  @override
  State<_DisputeSheet> createState() => _DisputeSheetState();
}

class _DisputeSheetState extends State<_DisputeSheet> {
  String note = '';
  @override
  Widget build(BuildContext context) => _sheet(context, [
    const Text(
      'الاعتراض على الكشف',
      style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
    ),
    const SizedBox(height: 6),
    const Text('اكتب أنهي توصيلة أو رقم غلط. المالية هترد عليك في سجل الكشف.'),
    const SizedBox(height: 14),
    TextField(
      minLines: 3,
      maxLines: 6,
      maxLength: 500,
      onChanged: (value) => setState(() => note = value.trim()),
      decoration: const InputDecoration(
        labelText: 'إيه الغلط؟',
        helperText: 'من غير أرقام حسابات أو بيانات شخصية',
      ),
    ),
    const SizedBox(height: 10),
    FilledButton(
      onPressed: note.isEmpty
          ? null
          : () => Navigator.pop(
              context,
              widget.api.disputeSettlement(widget.row, note),
            ),
      child: const Text('إرسال الاعتراض'),
    ),
  ]);
}
