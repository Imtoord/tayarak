import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'keep_fresh.dart';
import 'l10n.dart';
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
        setState(() => error = tr('تعذّر تحميل البيانات. حاول تاني.'));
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

  Widget get lostSession => EmptyState(
    icon: Icons.lock_outline,
    title: tr('الجلسة انتهت'),
    message: tr('ارجع لحسابك وسجّل دخولك من جديد.'),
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

  /// Older pages were added below: a quiet read of the first page would drop them, so it waits for a pull.
  bool older = false;
  late final KeepFresh fresh;
  @override
  void clearPrivate() {
    rows = null;
    before = null;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    // A decision on a return shows without pulling down, also after the app was in the background (QA 1.0.0 re-test).
    fresh = KeepFresh(
      this,
      read,
      idle: () => !busy && pending == null && current && !older,
    );
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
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
      this.older = older;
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
    if (mounted) setState(() => done = tr('الخطوة اتسجلت في سجل المرتجع.'));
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
    appBar: tayarakBar(
      context,
      title: rider ? tr('بضاعة لازم ترجع') : tr('المرتجعات والبلاغات'),
      actions: [
        RoundIconButton(
          icon: Icons.refresh,
          tooltip: tr('تحديث المرتجعات'),
          onPressed: busy ? null : load,
        ),
      ],
    ),
    body: !current
        ? lostSession
        : PageBody(
            controller: scroll,
            onRefresh: load,
            children: [
              _Views(
                closed: closed,
                onChanged: busy
                    ? null
                    : (value) {
                        setState(() {
                          closed = value;
                          clearPrivate();
                        });
                        load();
                      },
              ),
              const SizedBox(height: 10),
              if (busy)
                LinearProgressIndicator(
                  semanticsLabel: tr('جاري تحديث المرتجعات'),
                ),
              if (error != null) Notice(error!),
              if (pending != null)
                Notice(
                  tr(
                    'مش متأكدين إن الخطوة الأخيرة اتسجلت. التأكيد بيبعت نفس الخطوة ومش بيكررها.',
                  ),
                  tone: Tone.warning,
                  action: FilledButton(
                    onPressed: busy ? null : () => send(pending!),
                    child: Text(tr('تأكيد نفس الخطوة')),
                  ),
                ),
              if (done != null) Notice(done!, tone: Tone.success),
              if (rider && rows?.any((r) => r.state == 'WITH_RIDER') == true)
                Notice(
                  tr(
                    'العميل لغى الطلب. رجّع البضاعة للفرع وسجّلها هنا، وبعدها تقدر تستلم طلبات جديدة.',
                  ),
                  tone: Tone.info,
                ),
              if (rows != null && rows!.isEmpty && !busy)
                EmptyState(
                  icon: Icons.assignment_return_outlined,
                  title: closed
                      ? tr('مفيش مرتجعات مقفولة')
                      : rider
                      ? tr('مفيش بضاعة معاك محتاجة ترجع')
                      : tr('مفيش بلاغات مفتوحة'),
                  message: !closed && !rider
                      ? tr(
                          'لو في مشكلة في طلب اتسلم، افتح الطلب واختار «بلّغ عن مشكلة».',
                        )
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
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: FilledButton.tonal(
                    onPressed: busy ? null : () => load(older: true),
                    child: Text(tr('مرتجعات أقدم')),
                  ),
                ),
            ],
          ),
  );
}

/// «مفتوحة» and «مقفولة» side by side in a grey track; the chosen one is the white one. Each side is 48 high to
/// the finger, and the white part is drawn a little inside it.
class _Views extends StatelessWidget {
  const _Views({required this.closed, required this.onChanged});
  final bool closed;
  final ValueChanged<bool>? onChanged;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: tayarakCanvas,
      borderRadius: BorderRadius.circular(12),
    ),
    child: IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (value, label) in [
            (false, tr('مفتوحة')),
            (true, tr('مقفولة')),
          ])
            Expanded(
              child: Semantics(
                button: true,
                selected: value == closed,
                child: InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: onChanged == null || value == closed
                      ? null
                      : () => onChanged!(value),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
                    child: Padding(
                      padding: const EdgeInsets.all(4),
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: value == closed
                              ? tayarakSurface
                              : tayarakCanvas,
                          borderRadius: BorderRadius.circular(9),
                          border: Border.all(
                            color: value == closed
                                ? tayarakLine
                                : tayarakCanvas,
                          ),
                        ),
                        child: Center(
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 4,
                            ),
                            child: Text(
                              label,
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 13.5,
                                height: 1.4,
                                fontWeight: FontWeight.w700,
                                color: value == closed
                                    ? tayarakInk
                                    : tayarakMuted,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    ),
  );
}

Map<String, String> get _stepLabels => {
  'RIDER_HANDED_BACK': tr('سلّمت البضاعة للفرع'),
  'RIDER_REPORTED_PROBLEM': tr('في مشكلة'),
  'CUSTOMER_DISPUTED': tr('الاعتراض على الرد'),
  'CUSTOMER_WITHDREW': tr('سحب البلاغ'),
};
Map<String, String> get _stepMeaning => {
  'RIDER_HANDED_BACK': tr(
    'أكد بس لو البضاعة المكتوبة في السجل بقت في الفرع فعلًا. الفرع هيأكد استلامها من ناحيته.',
  ),
  'RIDER_REPORTED_PROBLEM': tr(
    'الإدارة هتراجع البلاغ وتقرر الخطوة الجاية. البلاغ مش بيحدد مين يتحمل قيمة البضاعة.',
  ),
  'CUSTOMER_DISPUTED': tr('الإدارة هتراجع السجل وتاخد قرار.'),
  'CUSTOMER_WITHDREW': tr('البلاغ هيتقفل ومش هتقدر تفتحه تاني لنفس المحل.'),
};

/// One case: the shop and its state, what the problem is and with which items, then what each side wrote, in a grey
/// strip, and what can be done now.
class _ReturnCard extends StatelessWidget {
  const _ReturnCard({super.key, required this.row, required this.onStep});
  final ReturnCase row;
  final ValueChanged<String>? onStep;
  @override
  Widget build(BuildContext context) => Panel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const PicBox(icon: Icons.storefront_outlined, size: 44, radius: 12),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        row.branch == row.vendor
                            ? row.vendor
                            : '${row.vendor} • ${row.branch}',
                        style: const TextStyle(
                          fontSize: 15,
                          height: 1.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      StatusChip(
                        returnStateLabels[row.state]!,
                        tone: returnTone(row.state),
                      ),
                    ],
                  ),
                  Text(
                    returnReasonLabels[row.reason]!,
                    style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                  ),
                ],
              ),
            ),
          ],
        ),
        if (row.address != null)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Padding(
                  padding: EdgeInsets.only(top: 2),
                  child: Icon(
                    Icons.location_on_outlined,
                    color: tayarakMuted,
                    size: 18,
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    row.address!,
                    style: const TextStyle(fontSize: 13.5),
                  ),
                ),
              ],
            ),
          ),
        const SizedBox(height: 10),
        for (final item in row.items)
          Text(
            '${item.$1} × ${item.$2}',
            style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
          ),
        if (row.goodsPiasters != null) ...[
          const DashedLine(),
          KvRow(tr('قيمة المنتجات'), egp(row.goodsPiasters!)),
          Text(
            tr('القيمة للتعريف بس، ومش وعد باسترداد.'),
            style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
          ),
        ],
        Theme(
          data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
          child: ExpansionTile(
            initiallyExpanded: !row.closed,
            tilePadding: EdgeInsets.zero,
            childrenPadding: EdgeInsets.zero,
            shape: const Border(),
            collapsedShape: const Border(),
            iconColor: tayarakMuted,
            collapsedIconColor: tayarakMuted,
            title: Text(
              tr('سجل الخطوات'),
              style: const TextStyle(
                color: tayarakInk,
                fontSize: 14,
                fontWeight: FontWeight.w700,
              ),
            ),
            children: [
              Container(
                width: double.infinity,
                padding: const EdgeInsets.fromLTRB(12, 10, 12, 2),
                decoration: BoxDecoration(
                  color: tayarakCanvas,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [for (final event in row.events) _EventRow(event)],
                ),
              ),
            ],
          ),
        ),
        if (row.actions.any(_stepLabels.containsKey)) ...[
          const SizedBox(height: 6),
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
      ],
    ),
  );
}

/// What one side did or wrote, and when.
class _EventRow extends StatelessWidget {
  const _EventRow(this.event);
  final ReturnEvent event;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          event.byMe
              ? tr('{event} • أنت', {'event': returnEventLabels[event.kind]!})
              : returnEventLabels[event.kind]!,
          style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700),
        ),
        if (event.reason != null)
          Text(
            returnReasonLabels[event.reason]!,
            style: const TextStyle(fontSize: 13),
          ),
        if (event.note != null)
          Text('«${event.note}»', style: const TextStyle(fontSize: 13)),
        Text(
          event.cairo,
          style: const TextStyle(color: tayarakMuted, fontSize: 12),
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
        16,
        0,
        16,
        16 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            header: true,
            child: Text(
              _stepLabels[widget.action]!,
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
            ),
          ),
          const SizedBox(height: 4),
          Text(
            _stepMeaning[widget.action]!,
            style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
          ),
          const SizedBox(height: 10),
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
                      title: Text(
                        returnReasonLabels[value]!,
                        style: const TextStyle(
                          fontSize: 14.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          const SizedBox(height: 4),
          TextField(
            maxLength: 500,
            minLines: 2,
            maxLines: 4,
            onChanged: (value) => note = value,
            decoration: InputDecoration(
              labelText: tr('ملاحظة (اختياري)'),
              helperText: tr('من غير أرقام أو بيانات شخصية'),
            ),
          ),
          CheckboxListTile(
            value: agreed,
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            title: Text(
              tr('راجعت السجل وموافق أسجّل الخطوة دي باسمي.'),
              style: const TextStyle(fontSize: 13.5),
            ),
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
            child: Text(tr('تسجيل الخطوة')),
          ),
        ],
      ),
    ),
  );
}

Map<String, String> get _holds => {
  'NOT_DELIVERED': tr('البلاغ بيتفتح بعد ما الطلب يتسلم كله.'),
  'NO_POLICY': tr('البلاغات بعد التسليم لسه مش متاحة في منطقتك.'),
  'WINDOW_CLOSED': tr('مدة البلاغ بعد التسليم خلصت.'),
  'READ_ONLY': tr('البلاغات متوقفة مؤقتًا.'),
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
    final form = current && options != null && options!.hold == null;
    return Scaffold(
      appBar: tayarakBar(context, title: tr('بلّغ عن مشكلة')),
      // The one red button stays at the foot once a shop is chosen.
      bottomNavigationBar: form && open.isNotEmpty && branch != null
          ? BottomBar(
              child: FilledButton(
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
                child: Text(tr('إرسال البلاغ للفرع')),
              ),
            )
          : null,
      body: !current
          ? lostSession
          : PageBody(
              controller: scroll,
              children: [
                if (busy)
                  LinearProgressIndicator(
                    semanticsLabel: tr('جاري مراجعة الطلب'),
                  ),
                if (error != null)
                  Notice(
                    error!,
                    action: pending != null
                        ? null
                        : OutlinedButton(
                            onPressed: busy ? null : load,
                            child: Text(tr('تحديث')),
                          ),
                  ),
                if (pending != null)
                  Notice(
                    tr(
                      'مش متأكدين إن البلاغ اتسجل. التأكيد بيبعت نفس البلاغ ومش بيكرره.',
                    ),
                    tone: Tone.warning,
                    action: FilledButton(
                      onPressed: busy ? null : () => send(pending!),
                      child: Text(tr('تأكيد نفس البلاغ')),
                    ),
                  ),
                if (options?.hold != null)
                  EmptyState(
                    icon: Icons.event_busy_outlined,
                    title: tr('مش متاح دلوقتي'),
                    message:
                        _holds[options!.hold] ?? tr('البلاغ مش متاح للطلب ده.'),
                  )
                else if (options != null && open.isEmpty)
                  EmptyState(
                    icon: Icons.assignment_turned_in_outlined,
                    title: tr('كل محلات الطلب ليها بلاغ بالفعل'),
                  )
                else if (options != null) ...[
                  Hint(
                    tr('تقدر تبلّغ لحد {time}', {
                      'time': options!.openUntilCairo,
                    }),
                    icon: Icons.schedule,
                  ),
                  const SizedBox(height: 8),
                  TayarakSelect<ReturnableBranch>(
                    initialValue: branch,
                    decoration: InputDecoration(
                      labelText: tr('المشكلة من أنهي محل؟'),
                    ),
                    options: [
                      for (final value in open)
                        SelectOption(value, value.label),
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
                    const SizedBox(height: 14),
                    SectionTitle(tr('اختار المنتجات والكمية')),
                    for (final (index, item) in branch!.items.indexed) ...[
                      if (index > 0) const Divider(height: 1),
                      quantityRow(item),
                    ],
                    const SizedBox(height: 12),
                    SectionTitle(tr('إيه المشكلة؟')),
                    Wrap(
                      spacing: 8,
                      children: [
                        for (final value in branch!.reasons)
                          ChoicePill(
                            label: returnReasonLabels[value]!,
                            selected: reason == value,
                            onTap: pending != null
                                ? null
                                : () => setState(() => reason = value),
                          ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      enabled: pending == null,
                      maxLength: 500,
                      minLines: 2,
                      maxLines: 4,
                      onChanged: (value) => note = value,
                      decoration: InputDecoration(
                        labelText: tr('تفاصيل تساعد المراجعة (اختياري)'),
                        alignLabelWithHint: true,
                      ),
                    ),
                    CheckboxListTile(
                      value: agreed,
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      title: Text(
                        tr(
                          'فاهم إن البلاغ بيوصل للفرع للمراجعة، ومش وعد باسترداد فلوس.',
                        ),
                        style: const TextStyle(fontSize: 13.5),
                      ),
                      onChanged: pending != null
                          ? null
                          : (value) => setState(() => agreed = value ?? false),
                    ),
                  ],
                ],
              ],
            ),
    );
  }

  /// One item of the order: a tick that it is part of the problem, its name, and how many of it.
  Widget quantityRow(ReturnableItem item) {
    final qty = quantities[item.id] ?? 0, locked = busy || pending != null;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Checkbox(
            value: qty > 0,
            semanticLabel: item.name,
            onChanged: locked
                ? null
                : (on) =>
                      setState(() => quantities[item.id] = on == true ? 1 : 0),
          ),
          Expanded(
            child: Text(
              tr('{name} (من {qty})', {'name': item.name, 'qty': item.qty}),
              style: TextStyle(
                fontSize: 14.5,
                fontWeight: qty > 0 ? FontWeight.w700 : FontWeight.w500,
              ),
            ),
          ),
          const SizedBox(width: 6),
          DecoratedBox(
            decoration: const ShapeDecoration(
              shape: StadiumBorder(side: BorderSide(color: tayarakLine)),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                IconButton(
                  tooltip: tr('تقليل {name}', {'name': item.name}),
                  onPressed: locked || qty == 0
                      ? null
                      : () => setState(() => quantities[item.id] = qty - 1),
                  color: tayarakDeepRed,
                  icon: const Icon(Icons.remove, size: 20),
                ),
                ConstrainedBox(
                  constraints: const BoxConstraints(minWidth: 18),
                  child: Text(
                    '$qty',
                    textAlign: TextAlign.center,
                    semanticsLabel: tr('الكمية {qty}', {'qty': qty}),
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                IconButton(
                  tooltip: tr('زيادة {name}', {'name': item.name}),
                  onPressed: locked || qty >= item.qty
                      ? null
                      : () => setState(() => quantities[item.id] = qty + 1),
                  color: tayarakDeepRed,
                  icon: const Icon(Icons.add, size: 20),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
