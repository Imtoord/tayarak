import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';

Tone returnTone(String state) => switch (state) {
  'CLOSED_RETURNED' || 'CLOSED_ACCEPTED' => Tone.success,
  'CLOSED_NOT_RETURNED' || 'CLOSED_WITHDRAWN' => Tone.neutral,
  'REFUSED' || 'DISPUTED' => Tone.danger,
  'AWAITING_GOODS' => Tone.info,
  _ => Tone.warning,
};

/// Binds private rows to one session and keeps an unknown write retryable.
mixin StepWork<T extends StatefulWidget> on State<T> {
  TayarakApi get api;
  late final int _revision = api.sessionRevision;
  Timer? _sessionTimer;
  final scroll = ScrollController();
  bool busy = false;
  String? error, done;
  StepCommand? pending;
  bool get current => api.authenticated && api.sessionRevision == _revision;
  void clearPrivate();

  @override
  void initState() {
    super.initState();
    _revision;
    _sessionTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && !current) {
        _sessionTimer?.cancel();
        setState(() {
          clearPrivate();
          pending = null;
        });
      }
    });
  }

  @override
  void dispose() {
    _sessionTimer?.cancel();
    scroll.dispose();
    super.dispose();
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy || !current) return;
    setState(() {
      busy = true;
      error = null;
      done = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          if ([401, 403, 404, 503].contains(e.status)) clearPrivate();
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() => error = 'تعذّر تحميل البيانات. حاول تاني.');
      }
    } finally {
      if (mounted) {
        setState(() => busy = false);
        // Outcomes are announced at the top, wherever the button was.
        if ((error ?? done) != null && scroll.hasClients) {
          scroll.jumpTo(0);
        }
      }
    }
  }

  /// Only an answer that proves nothing was recorded may drop the command.
  Future<R> deliver<R>(
    StepCommand command,
    Future<R> Function(StepCommand) send,
  ) async {
    pending = command;
    try {
      final result = await send(command);
      pending = null;
      return result;
    } on ApiException catch (e) {
      if ([400, 401, 403, 404, 409].contains(e.status)) pending = null;
      rethrow;
    }
  }

  Widget get lostSession => const EmptyState(
    icon: Icons.lock_outline,
    title: 'الجلسة انتهت',
    message: 'ارجع لحسابك وسجّل دخولك من جديد.',
  );
}

class ReturnsScreen extends StatefulWidget {
  const ReturnsScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<ReturnsScreen> createState() => _ReturnsScreenState();
}

class _ReturnsScreenState extends State<ReturnsScreen> with StepWork {
  @override
  TayarakApi get api => widget.api;
  bool closed = false;
  List<ReturnCase>? rows;
  String? before;
  late final bool rider = widget.api.identity?.role == 'RIDER';
  @override
  void clearPrivate() {
    rows = null;
    before = null;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> read({bool older = false}) async {
    final page = await api.returnCases(
      closed: closed,
      before: older ? before : null,
    );
    if (!mounted || !current) return;
    setState(() {
      rows = older ? [...?rows, ...page.items] : page.items;
      before = page.before;
    });
  }

  Future<void> load({bool older = false}) => work(() => read(older: older));

  Future<void> send(StepCommand command) => work(() async {
    try {
      await deliver(command, api.sendReturn);
    } on ApiException catch (e) {
      // The refusal means this list is stale, so show the current one.
      if (e.status == 409) await read();
      rethrow;
    }
    await read();
    if (mounted) setState(() => done = 'الخطوة اتسجلت في سجل المرتجع.');
  });

  Future<void> choose(ReturnCase row, String action) async {
    final step = await showModalBottomSheet<(String?, String?)>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _StepSheet(action: action),
    );
    if (step != null && mounted && current) {
      await send(api.returnStep(row, action, reason: step.$1, note: step.$2));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(rider ? 'بضاعة لازم ترجع' : 'المرتجعات والبلاغات'),
      actions: [
        IconButton(
          tooltip: 'تحديث المرتجعات',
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
              SegmentedButton<bool>(
                segments: const [
                  ButtonSegment(value: false, label: Text('مفتوحة')),
                  ButtonSegment(value: true, label: Text('مقفولة')),
                ],
                selected: {closed},
                onSelectionChanged: busy
                    ? null
                    : (value) {
                        setState(() {
                          closed = value.single;
                          clearPrivate();
                        });
                        load();
                      },
              ),
              const SizedBox(height: 10),
              if (busy)
                const LinearProgressIndicator(
                  semanticsLabel: 'جاري تحديث المرتجعات',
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
              if (rider && rows?.any((r) => r.state == 'WITH_RIDER') == true)
                const Notice(
                  'العميل لغى الطلب. رجّع البضاعة للفرع وسجّلها هنا، وبعدها تقدر تستلم طلبات جديدة.',
                  tone: Tone.info,
                ),
              if (rows != null && rows!.isEmpty && !busy)
                EmptyState(
                  icon: Icons.assignment_return_outlined,
                  title: closed
                      ? 'مفيش مرتجعات مقفولة'
                      : rider
                      ? 'مفيش بضاعة معاك محتاجة ترجع'
                      : 'مفيش بلاغات مفتوحة',
                  message: !closed && !rider
                      ? 'لو في مشكلة في طلب اتسلم، افتح الطلب واختار «بلّغ عن مشكلة».'
                      : null,
                ),
              for (final row in rows ?? const <ReturnCase>[])
                _ReturnCard(
                  key: ValueKey('${row.id}:${row.version}'),
                  row: row,
                  onStep: busy || pending != null
                      ? null
                      : (action) => choose(row, action),
                ),
              if (before != null)
                OutlinedButton(
                  onPressed: busy ? null : () => load(older: true),
                  child: const Text('مرتجعات أقدم'),
                ),
            ],
          ),
  );
}

const _stepLabels = {
  'RIDER_HANDED_BACK': 'سلّمت البضاعة للفرع',
  'RIDER_REPORTED_PROBLEM': 'في مشكلة',
  'CUSTOMER_DISPUTED': 'الاعتراض على الرد',
  'CUSTOMER_WITHDREW': 'سحب البلاغ',
};
const _stepMeaning = {
  'RIDER_HANDED_BACK': 'أكد بس لو البضاعة المكتوبة في السجل بقت في الفرع فعلًا. الفرع هيأكد استلامها من ناحيته.',
  'RIDER_REPORTED_PROBLEM': 'الإدارة هتراجع البلاغ وتقرر الخطوة الجاية. البلاغ مش بيحدد مين يتحمل قيمة البضاعة.',
  'CUSTOMER_DISPUTED': 'الإدارة هتراجع السجل وتاخد قرار.',
  'CUSTOMER_WITHDREW': 'البلاغ هيتقفل ومش هتقدر تفتحه تاني لنفس المحل.',
};

class _ReturnCard extends StatelessWidget {
  const _ReturnCard({super.key, required this.row, required this.onStep});
  final ReturnCase row;
  final ValueChanged<String>? onStep;
  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 6,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                row.branch == row.vendor
                    ? row.vendor
                    : '${row.vendor} • ${row.branch}',
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                ),
              ),
              StatusChip(
                returnStateLabels[row.state]!,
                tone: returnTone(row.state),
              ),
            ],
          ),
          if (row.address != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Row(
                children: [
                  const Icon(
                    Icons.location_on_outlined,
                    color: tayarakRed,
                    size: 20,
                  ),
                  const SizedBox(width: 6),
                  Expanded(child: Text(row.address!)),
                ],
              ),
            ),
          Text(
            returnReasonLabels[row.reason]!,
            style: const TextStyle(color: tayarakMuted),
          ),
          const Divider(),
          for (final item in row.items) Text('${item.$1} × ${item.$2}'),
          if (row.goodsPiasters != null) ...[
            const SizedBox(height: 6),
            Text(
              'قيمة المنتجات: ${egp(row.goodsPiasters!)}',
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            const Text(
              'القيمة للتعريف بس، ومش وعد باسترداد.',
              style: TextStyle(color: tayarakMuted, fontSize: 13),
            ),
          ],
          ExpansionTile(
            initiallyExpanded: !row.closed,
            tilePadding: EdgeInsets.zero,
            shape: const Border(),
            title: const Text(
              'سجل الخطوات',
              style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
            ),
            children: [for (final event in row.events) _EventRow(event)],
          ),
          if (row.actions.any(_stepLabels.containsKey))
            Wrap(
              spacing: 10,
              runSpacing: 8,
              children: [
                for (final (index, action)
                    in row.actions.where(_stepLabels.containsKey).indexed)
                  index == 0
                      ? FilledButton(
                          onPressed: onStep == null
                              ? null
                              : () => onStep!(action),
                          child: Text(_stepLabels[action]!),
                        )
                      : OutlinedButton(
                          onPressed: onStep == null
                              ? null
                              : () => onStep!(action),
                          child: Text(_stepLabels[action]!),
                        ),
              ],
            ),
        ],
      ),
    ),
  );
}

class _EventRow extends StatelessWidget {
  const _EventRow(this.event);
  final ReturnEvent event;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 8),
          child: Icon(Icons.circle, size: 10, color: tayarakRed),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '${returnEventLabels[event.kind]!}${event.byMe ? ' • أنت' : ''}',
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
              if (event.reason != null) Text(returnReasonLabels[event.reason]!),
              if (event.note != null) Text('«${event.note}»'),
              Text(
                event.cairo,
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}

class _StepSheet extends StatefulWidget {
  const _StepSheet({required this.action});
  final String action;
  @override
  State<_StepSheet> createState() => _StepSheetState();
}

class _StepSheetState extends State<_StepSheet> {
  String? reason;
  String note = '';
  bool agreed = false;
  bool get needsReason => widget.action == 'RIDER_REPORTED_PROBLEM';
  @override
  Widget build(BuildContext context) => SafeArea(
    child: SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(
        20,
        0,
        20,
        20 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            _stepLabels[widget.action]!,
            style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Text(_stepMeaning[widget.action]!),
          const SizedBox(height: 14),
          if (needsReason)
            RadioGroup<String>(
              groupValue: reason,
              onChanged: (value) => setState(() => reason = value),
              child: Column(
                children: [
                  for (final value in riderReturnProblems)
                    RadioListTile(
                      value: value,
                      contentPadding: EdgeInsets.zero,
                      title: Text(returnReasonLabels[value]!),
                    ),
                ],
              ),
            ),
          TextField(
            maxLength: 500,
            minLines: 2,
            maxLines: 4,
            onChanged: (value) => note = value,
            decoration: const InputDecoration(
              labelText: 'ملاحظة (اختياري)',
              helperText: 'من غير أرقام أو بيانات شخصية',
            ),
          ),
          CheckboxListTile(
            value: agreed,
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            title: const Text('راجعت السجل وموافق أسجّل الخطوة دي باسمي.'),
            onChanged: (value) => setState(() => agreed = value ?? false),
          ),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: !agreed || needsReason && reason == null
                ? null
                : () => Navigator.pop(context, (
                    reason,
                    note.trim().isEmpty ? null : note.trim(),
                  )),
            child: const Text('تسجيل الخطوة'),
          ),
        ],
      ),
    ),
  );
}

const _holds = {
  'NOT_DELIVERED': 'البلاغ بيتفتح بعد ما الطلب يتسلم كله.',
  'NO_POLICY': 'البلاغات بعد التسليم لسه مش متاحة في منطقتك.',
  'WINDOW_CLOSED': 'مدة البلاغ بعد التسليم خلصت.',
  'READ_ONLY': 'البلاغات متوقفة مؤقتًا.',
};

/// The original customer reports items from one branch of a delivered order.
class ReturnRequestScreen extends StatefulWidget {
  const ReturnRequestScreen({
    super.key,
    required this.api,
    required this.orderId,
  });
  final TayarakApi api;
  final String orderId;
  @override
  State<ReturnRequestScreen> createState() => _ReturnRequestScreenState();
}

class _ReturnRequestScreenState extends State<ReturnRequestScreen>
    with StepWork {
  @override
  TayarakApi get api => widget.api;
  ReturnOptions? options;
  ReturnableBranch? branch;
  String? reason;
  String note = '';
  bool agreed = false;
  Map<String, int> quantities = {};
  @override
  void clearPrivate() {
    options = null;
    branch = null;
    reason = null;
    quantities = {};
    agreed = false;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    clearPrivate();
    final value = await api.returnOptions(widget.orderId);
    if (mounted && current) setState(() => options = value);
  });
  Future<void> send(StepCommand command) => work(() async {
    await deliver(command, api.sendReturn);
    if (!mounted) return;
    await Navigator.pushReplacement<void, void>(
      context,
      MaterialPageRoute(builder: (_) => ReturnsScreen(api: api)),
    );
  });
  bool get ready =>
      agreed && reason != null && quantities.values.any((qty) => qty > 0);

  @override
  Widget build(BuildContext context) {
    final open = options?.branches.where((b) => b.canRequest).toList() ?? [];
    return Scaffold(
      appBar: AppBar(title: const Text('بلّغ عن مشكلة')),
      body: !current
          ? lostSession
          : PageBody(
              controller: scroll,
              children: [
                if (busy)
                  const LinearProgressIndicator(
                    semanticsLabel: 'جاري مراجعة الطلب',
                  ),
                if (error != null)
                  Notice(
                    error!,
                    action: pending != null
                        ? null
                        : OutlinedButton(
                            onPressed: busy ? null : load,
                            child: const Text('تحديث'),
                          ),
                  ),
                if (pending != null)
                  Notice(
                    'مش متأكدين إن البلاغ اتسجل. التأكيد بيبعت نفس البلاغ ومش بيكرره.',
                    tone: Tone.warning,
                    action: FilledButton(
                      onPressed: busy ? null : () => send(pending!),
                      child: const Text('تأكيد نفس البلاغ'),
                    ),
                  ),
                if (options?.hold != null)
                  EmptyState(
                    icon: Icons.event_busy_outlined,
                    title: 'مش متاح دلوقتي',
                    message:
                        _holds[options!.hold] ?? 'البلاغ مش متاح للطلب ده.',
                  )
                else if (options != null && open.isEmpty)
                  const EmptyState(
                    icon: Icons.assignment_turned_in_outlined,
                    title: 'كل محلات الطلب ليها بلاغ بالفعل',
                  )
                else if (options != null) ...[
                  Text(
                    'تقدر تبلّغ لحد ${options!.openUntilCairo}',
                    style: const TextStyle(color: tayarakMuted),
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<ReturnableBranch>(
                    initialValue: branch,
                    isExpanded: true,
                    decoration: const InputDecoration(
                      labelText: 'المشكلة من أنهي محل؟',
                    ),
                    items: [
                      for (final value in open)
                        DropdownMenuItem(
                          value: value,
                          child: Text(value.label),
                        ),
                    ],
                    onChanged: busy || pending != null
                        ? null
                        : (value) => setState(() {
                            branch = value;
                            reason = null;
                            agreed = false;
                            quantities = {
                              for (final item in value!.items) item.id: 0,
                            };
                          }),
                  ),
                  if (branch != null) ...[
                    const SizedBox(height: 18),
                    const Text(
                      'اختار المنتجات والكمية',
                      style: TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    for (final item in branch!.items) quantityRow(item),
                    const SizedBox(height: 14),
                    const Text(
                      'إيه المشكلة؟',
                      style: TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 8,
                      runSpacing: 4,
                      children: [
                        for (final value in branch!.reasons)
                          ChoiceChip(
                            label: Text(returnReasonLabels[value]!),
                            selected: reason == value,
                            onSelected: pending != null
                                ? null
                                : (_) => setState(() => reason = value),
                          ),
                      ],
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      enabled: pending == null,
                      maxLength: 500,
                      minLines: 2,
                      maxLines: 4,
                      onChanged: (value) => note = value,
                      decoration: const InputDecoration(
                        labelText: 'تفاصيل تساعد المراجعة (اختياري)',
                      ),
                    ),
                    CheckboxListTile(
                      value: agreed,
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      title: const Text(
                        'فاهم إن البلاغ بيوصل للفرع للمراجعة، ومش وعد باسترداد فلوس.',
                      ),
                      onChanged: pending != null
                          ? null
                          : (value) => setState(() => agreed = value ?? false),
                    ),
                    const SizedBox(height: 8),
                    FilledButton(
                      onPressed: busy || pending != null || !ready
                          ? null
                          : () => send(
                              StepCommand.request(
                                widget.orderId,
                                options!,
                                branch!,
                                reason!,
                                quantities,
                                note: note.trim().isEmpty ? null : note.trim(),
                              ),
                            ),
                      child: const Text('إرسال البلاغ للفرع'),
                    ),
                  ],
                ],
              ],
            ),
    );
  }

  Widget quantityRow(ReturnableItem item) {
    final qty = quantities[item.id] ?? 0, locked = busy || pending != null;
    return Row(
      children: [
        Expanded(child: Text('${item.name} (من ${item.qty})')),
        IconButton(
          tooltip: 'تقليل ${item.name}',
          onPressed: locked || qty == 0
              ? null
              : () => setState(() => quantities[item.id] = qty - 1),
          icon: const Icon(Icons.remove_circle_outline),
        ),
        Text(
          '$qty',
          semanticsLabel: 'الكمية $qty',
          style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
        ),
        IconButton(
          tooltip: 'زيادة ${item.name}',
          onPressed: locked || qty >= item.qty
              ? null
              : () => setState(() => quantities[item.id] = qty + 1),
          icon: const Icon(Icons.add_circle_outline),
        ),
      ],
    );
  }
}
