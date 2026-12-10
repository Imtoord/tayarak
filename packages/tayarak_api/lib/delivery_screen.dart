import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

String _deliveryNumber(int value) => '$value';

const _deliveryRed = Color(0xFFE60012), _deliveryInk = Color(0xFF2B2038);
Map<String, String> get _deliveryHoldLabels => {
  'WHOLE_ORDER_FROZEN': tr('العميل طلب الإلغاء، والإدارة بتراجعه.'),
  'MASTER_NOT_DELIVERY_OPEN': tr('الطلب مش في مرحلة التسليم.'),
  'ORIGINAL_RIDER_NOT_ELIGIBLE': tr('حساب المندوب محتاج مراجعة من الإدارة.'),
  'ROUTE_FROZEN': tr('المسار متوقف للمراجعة.'),
  'ALL_MASTER_PICKUPS_REQUIRED': tr('لسه فيه محلات في الطلب ماستلمتش منها.'),
  'NOT_NEXT_PLANNED_DROPOFF': tr('في محطة قبل الطلب ده في مسارك.'),
  'FINANCIAL_REVIEW_HOLD': tr('فلوس الطلب محتاجة مراجعة قبل التسليم.'),
  'ALREADY_ACKNOWLEDGED': tr('العميل أكّد إنه استلم.'),
  'ALREADY_DECLARED': tr('المندوب سجّل إنه سلّم. مستنيين العميل يأكد.'),
  'RIDER_DECLARATION_REQUIRED': tr('المندوب لسه ماسجّلش إنه سلّم.'),
  'ALREADY_COMPLETED': tr('الطلب خلص والسجل محفوظ.'),
  'CURRENT_POLICY_REQUIRED': tr('إعدادات الخدمة محتاجة مراجعة.'),
};

class DeliveryScreen extends StatefulWidget {
  const DeliveryScreen({super.key, required this.api, required this.orderId});
  final TayarakApi api;
  final String orderId;
  @override
  State<DeliveryScreen> createState() => _DeliveryScreenState();
}

class _DeliveryScreenState extends State<DeliveryScreen> {
  late DeliveryBook book;
  Timer? timer;
  bool working = false, consent = false;
  String? error;
  ApiException? initializationError;
  @override
  void initState() {
    super.initState();
    _start();
  }

  void _start() {
    initializationError = null;
    try {
      book = DeliveryBook(widget.api, widget.orderId);
    } on ApiException catch (e) {
      initializationError = e;
      return;
    }
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && !book.active) {
        timer?.cancel();
        setState(() {
          book.clear();
          consent = false;
          error = tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.');
        });
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _load();
    });
  }

  @override
  void didUpdateWidget(covariant DeliveryScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.orderId != widget.orderId) {
      timer?.cancel();
      if (initializationError == null) book.dispose();
      working = false;
      consent = false;
      error = null;
      _start();
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    if (initializationError == null) book.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (!mounted || working || initializationError != null) return;
    final current = book;
    setState(() {
      working = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted && identical(current, book)) {
        setState(() {
          error = current.hasPending
              ? tr('الرد ماوصلش. اسأل عن النتيجة ومتأكدش من جديد.')
              : switch (e.status) {
                  401 => tr('الجلسة اتغيّرت. ارجع وسجّل دخولك.'),
                  403 || 404 => tr('السجل مش متاح للحساب الحالي.'),
                  409 => tr('حالة الطلب اتغيّرت. حدّث السجل.'),
                  503 => tr('التسجيل مش متاح دلوقتي.'),
                  _ => tr('تعذّر تحميل بيانات سليمة. حاول تحديث.'),
                };
        });
      }
    } catch (_) {
      if (mounted && identical(current, book)) {
        setState(() => error = tr('تعذّر إكمال الطلب. حاول تاني.'));
      }
    } finally {
      if (mounted && identical(current, book)) setState(() => working = false);
    }
  }

  Future<void> _load() => _run(() async {
    consent = false;
    await book.load();
  });
  Future<void> _confirm() => _run(() async {
    await book.confirm(consent);
    consent = false;
  });
  Future<void> _retry() => _run(() async {
    await book.retry();
    consent = false;
  });
  Widget _event(
    String title,
    bool recorded, {
    String? cairo,
    bool own = false,
  }) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 12),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(
          recorded ? Icons.check_circle : Icons.radio_button_unchecked,
          color: recorded ? _deliveryRed : const Color(0xFFABA5B2),
          semanticLabel: recorded ? tr('متسجل') : tr('لسه مش متسجل'),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.bold)),
              if (cairo != null) Text(cairo),
              if (recorded)
                Text(
                  own ? tr('إنت اللي سجّلتها') : tr('الطرف التاني سجّلها'),
                  style: const TextStyle(fontSize: 12, color: _deliveryInk),
                ),
            ],
          ),
        ),
      ],
    ),
  );
  @override
  Widget build(BuildContext context) {
    if (initializationError != null) {
      return Directionality(
        textDirection: appTextDirection,
        child: Scaffold(
          appBar: AppBar(title: Text(tr('متابعة التسليم'))),
          body: SafeArea(
            child: Padding(
              padding: EdgeInsets.all(20),
              child: Text(tr('سجّل الدخول بحساب العميل أو مندوب الطلب.')),
            ),
          ),
        ),
      );
    }
    final active = book.active,
        s = book.statements,
        c = book.completion,
        r = book.receipt;
    final riderReceipt = r is DeliveryStatementEvent ? r : null,
        completionReceipt = r is DeliveryCompletionReceipt ? r : null;
    final declaration = s?.declaration ?? riderReceipt,
        ack = s?.acknowledgement,
        completed = c?.completion ?? completionReceipt;
    final holds = {...?s?.holds, ...?c?.holds};
    return Directionality(
      textDirection: appTextDirection,
      child: Scaffold(
        backgroundColor: const Color(0xFFFFFCFA),
        appBar: AppBar(
          title: Text(tr('متابعة التسليم')),
          foregroundColor: _deliveryInk,
        ),
        body: SafeArea(
          child: Align(
            alignment: Alignment.topCenter,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 720),
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    DecoratedBox(
                      decoration: BoxDecoration(
                        color: _deliveryRed,
                        borderRadius: BorderRadius.circular(24),
                      ),
                      child: Padding(
                        padding: EdgeInsets.all(20),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              tr('تسليم الطلب'),
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 24,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            SizedBox(height: 8),
                            Text(
                              tr(
                                'المندوب بيسجّل إنه سلّم، والعميل بيأكد إنه استلم.',
                              ),
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 16,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      tr(
                        'نسخة تجريبية. التأكيد هنا مالوش علاقة بالدفع، وتقدر تبلّغ عن مشكلة بعده.',
                      ),
                      style: TextStyle(color: _deliveryInk),
                    ),
                    if (working) ...[
                      const SizedBox(height: 16),
                      LinearProgressIndicator(
                        semanticsLabel: tr('جاري تحديث متابعة التسليم'),
                      ),
                    ],
                    if (error != null) ...[
                      const SizedBox(height: 12),
                      Semantics(
                        liveRegion: true,
                        child: Text(
                          error!,
                          style: const TextStyle(color: Color(0xFFB00020)),
                        ),
                      ),
                    ],
                    if (!active) ...[
                      const SizedBox(height: 16),
                      Text(tr('سجّل الدخول بحساب العميل أو مندوب الطلب.')),
                    ] else ...[
                      const SizedBox(height: 16),
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Text(
                                tr('خطوات التسليم'),
                                style: TextStyle(
                                  fontSize: 20,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              _event(
                                tr('المندوب سلّم'),
                                // The server never completes without it.
                                declaration != null || completed != null,
                                cairo: declaration?.cairo,
                                own: declaration?.authoredByMe ?? false,
                              ),
                              _event(
                                tr('العميل استلم'),
                                ack != null || completed != null,
                                cairo: ack?.cairo,
                                own:
                                    ack?.authoredByMe ??
                                    book.role == 'CUSTOMER',
                              ),
                              _event(
                                tr('الطلب خلص'),
                                completed != null,
                                cairo: completed?.cairo,
                                own: completed?.authoredByMe ?? false,
                              ),
                            ],
                          ),
                        ),
                      ),
                      if (completed != null || riderReceipt != null)
                        Semantics(
                          liveRegion: true,
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            child: Text(
                              completed != null
                                  ? tr('الطلب خلص. بالهنا والشفا!')
                                  : tr('اتسجل. مستنيين العميل يأكد إنه استلم.'),
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                          ),
                        ),
                      if (book.readOnly)
                        Padding(
                          padding: EdgeInsets.symmetric(vertical: 12),
                          child: Text(tr('التأكيد مش متاح دلوقتي.')),
                        ),
                      if (!book.hasPending && completed == null)
                        for (final hold in holds)
                          Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: Text(
                              _deliveryHoldLabels[hold] ??
                                  tr('لسه مش وقت التأكيد.'),
                            ),
                          ),
                      if (book.hasPending) ...[
                        const SizedBox(height: 16),
                        Text(tr('الرد ماوصلش. لازم نعرف النتيجة الأول.')),
                        const SizedBox(height: 8),
                        FilledButton.icon(
                          onPressed: working ? null : _retry,
                          icon: const Icon(Icons.refresh),
                          label: Text(tr('اعرف النتيجة')),
                        ),
                      ] else if (book.canConfirm) ...[
                        const SizedBox(height: 16),
                        CheckboxListTile(
                          value: consent,
                          onChanged: working
                              ? null
                              : (value) =>
                                    setState(() => consent = value == true),
                          contentPadding: EdgeInsets.zero,
                          controlAffinity: ListTileControlAffinity.leading,
                          title: Text(
                            book.role == 'RIDER'
                                ? tr('سلّمت الطلب كله للعميل في إيده.')
                                : tr('استلمت الطلب كله من المندوب.'),
                          ),
                        ),
                        FilledButton.icon(
                          onPressed: working || !consent ? null : _confirm,
                          icon: const Icon(Icons.fact_check_outlined),
                          label: Text(
                            book.role == 'RIDER'
                                ? tr('سلّمت الطلب للعميل')
                                : tr('استلمت طلبي كله'),
                          ),
                        ),
                      ],
                      if (!book.hasPending)
                        OutlinedButton.icon(
                          onPressed: working ? null : _load,
                          icon: const Icon(Icons.refresh),
                          label: Text(tr('تحديث')),
                        ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A capability hint only. The opened screen obtains fresh order-specific
/// authority and explicit consent before constructing any command.
class DeliveryEntry extends StatefulWidget {
  const DeliveryEntry({
    super.key,
    required this.api,
    this.orderId,
    this.historyOnly = false,
    this.refreshToken = 0,
    this.onReturned,
    this.primary = false,
  }) : assert(historyOnly || orderId != null);
  final TayarakApi api;
  final String? orderId;
  final bool historyOnly;

  /// The step's main action (the Rider at the customer's door): a filled button instead of an outlined one.
  final bool primary;
  final int refreshToken;
  final Future<void> Function()? onReturned;
  @override
  State<DeliveryEntry> createState() => _DeliveryEntryState();
}

class _DeliveryEntryState extends State<DeliveryEntry> {
  Timer? timer;
  String? actor;
  int revision = 0, epoch = 0;
  bool visible = false, opening = false, failed = false;
  bool get active =>
      widget.api.authenticated &&
      widget.api.identity?.id == actor &&
      widget.api.sessionRevision == revision &&
      ['RIDER', 'CUSTOMER'].contains(widget.api.identity?.role);
  @override
  void initState() {
    super.initState();
    start();
  }

  void start() {
    actor = widget.api.identity?.id;
    revision = widget.api.sessionRevision;
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && !active) {
        timer?.cancel();
        setState(() {
          visible = false;
          epoch++;
        });
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) load();
    });
  }

  Future<void> load() async {
    final current = ++epoch;
    if (!active) return;
    try {
      final c = await widget.api.deliveryCapabilities();
      if (mounted && active && current == epoch) {
        setState(() {
          failed = false;
          visible =
              c.historyEnabled &&
              c.completionHistoryEnabled &&
              (!widget.historyOnly || widget.api.identity?.role == 'RIDER');
        });
      }
    } catch (e) {
      // Switched off means nothing to show. A lost connection must not hide
      // the only way to record a delivery.
      final off = e is ApiException && [401, 403, 404, 503].contains(e.status);
      if (mounted && current == epoch) {
        setState(() {
          visible = false;
          failed = !off;
        });
      }
    }
  }

  @override
  void didUpdateWidget(covariant DeliveryEntry oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api ||
        oldWidget.orderId != widget.orderId ||
        oldWidget.historyOnly != widget.historyOnly) {
      timer?.cancel();
      visible = false;
      epoch++;
      start();
    } else if (oldWidget.refreshToken != widget.refreshToken) {
      load();
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    epoch++;
    super.dispose();
  }

  Future<void> open() async {
    if (!active || !visible || opening) return;
    setState(() => opening = true);
    try {
      await Navigator.push(
        context,
        MaterialPageRoute<void>(
          builder: (_) => widget.historyOnly
              ? RiderDeliveryHistoryScreen(api: widget.api)
              : DeliveryScreen(api: widget.api, orderId: widget.orderId!),
        ),
      );
      if (mounted && active) {
        await widget.onReturned?.call();
      }
    } finally {
      if (mounted) setState(() => opening = false);
    }
  }

  @override
  Widget build(BuildContext context) => active && failed && !widget.historyOnly
      ? Notice(
          tr('ماقدرناش نفتح خطوة التسليم. اتأكد من النت وجرّب تاني.'),
          action: OutlinedButton(
            onPressed: load,
            child: Text(tr('إعادة المحاولة')),
          ),
        )
      : !active || !visible
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: () {
            final icon = Icon(
              widget.historyOnly ? Icons.history : Icons.fact_check_outlined,
            );
            final label = Text(
              widget.historyOnly
                  ? tr('توصيلات سابقة')
                  : widget.api.identity?.role == 'RIDER'
                  ? tr('سلّم الطلب للعميل')
                  : tr('متابعة التسليم'),
            );
            return widget.primary
                ? FilledButton.icon(
                    onPressed: opening ? null : open,
                    icon: icon,
                    label: label,
                  )
                : OutlinedButton.icon(
                    onPressed: opening ? null : open,
                    icon: icon,
                    label: label,
                  );
          }(),
        );
}

class RiderDeliveryHistoryScreen extends StatefulWidget {
  const RiderDeliveryHistoryScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<RiderDeliveryHistoryScreen> createState() =>
      _RiderDeliveryHistoryScreenState();
}

class _RiderDeliveryHistoryScreenState
    extends State<RiderDeliveryHistoryScreen> {
  final rows = <DeliveryTarget>[], seenCursors = <String>{};
  late final String? actor;
  late final int revision;
  late final TayarakApi originalApi;
  String? before, error;
  bool busy = false;
  Timer? timer;
  bool get active =>
      identical(widget.api, originalApi) &&
      widget.api.authenticated &&
      widget.api.identity?.id == actor &&
      widget.api.sessionRevision == revision &&
      widget.api.identity?.role == 'RIDER';
  void clear() {
    rows.clear();
    seenCursors.clear();
    before = null;
  }

  @override
  void initState() {
    super.initState();
    originalApi = widget.api;
    actor = widget.api.identity?.id;
    revision = widget.api.sessionRevision;
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && !active) {
        timer?.cancel();
        setState(clear);
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) load();
    });
  }

  void check() {
    if (!mounted || !active) {
      clear();
      throw ApiException(401, tr('الجلسة اتغيّرت. ارجع وسجّل الدخول.'));
    }
  }

  Future<void> load({bool more = false}) async {
    if (!mounted || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      check();
      if (!more) clear();
      final caps = await widget.api.deliveryCapabilities();
      check();
      if (!caps.historyEnabled || !caps.completionHistoryEnabled) {
        throw ApiException(503, tr('تسجيل التسليم مش متاح دلوقتي.'));
      }
      final page = await widget.api.deliveryHistoryTargets(
        before: more ? before : null,
      );
      check();
      if (page.items.any(
            (item) => rows.any((old) => old.orderId == item.orderId),
          ) ||
          page.nextBefore != null &&
              (seenCursors.contains(page.nextBefore) ||
                  page.nextBefore == before)) {
        throw ApiException(502, tr('صفحات السجل غير متسقة. حدّث السجل.'));
      }
      setState(() {
        rows.addAll(page.items);
        before = page.nextBefore;
        if (before != null) seenCursors.add(before!);
      });
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          clear();
          error = [401, 403, 404].contains(e.status)
              ? tr('السجل مش متاح للجلسة الحالية.')
              : tr('تعذّر تحميل متابعة التسليم التجريبي. حدّث السجل.');
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          clear();
          error = tr('تعذّر تحميل السجل. حاول تحديثه.');
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  void didUpdateWidget(covariant RiderDeliveryHistoryScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) {
      timer?.cancel();
      clear();
      error = tr('الجلسة اتغيّرت. ارجع وافتح السجل من جديد.');
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    clear();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Directionality(
    textDirection: appTextDirection,
    child: Scaffold(
      backgroundColor: const Color(0xFFFFFCFA),
      appBar: AppBar(
        title: Text(tr('توصيلات سابقة')),
        actions: [
          IconButton(
            tooltip: tr('تحديث'),
            onPressed: busy || !active ? null : () => load(),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Text(tr('الطلبات اللي وصّلتها.')),
                if (busy)
                  LinearProgressIndicator(
                    semanticsLabel: tr('جاري تحميل سجلات التسليم'),
                  ),
                if (error != null)
                  Semantics(
                    liveRegion: true,
                    child: Text(
                      error!,
                      style: const TextStyle(color: Color(0xFFB00020)),
                    ),
                  ),
                if (!active)
                  Text(tr('ارجع وسجّل دخولك بحساب المندوب.'))
                else ...[
                  if (!busy && error == null && rows.isEmpty)
                    Padding(
                      padding: EdgeInsets.all(20),
                      child: Text(tr('لسه مفيش توصيلات سابقة.')),
                    ),
                  Text(
                    tr('المعروض: {n}', {'n': _deliveryNumber(rows.length)}),
                    key: const ValueKey('delivery-loaded-count'),
                  ),
                  for (final item in rows)
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              tr('طلب من {n} محل', {
                                'n': _deliveryNumber(item.vendorCount),
                              }),
                              style: const TextStyle(
                                fontSize: 18,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            Text(item.cairo),
                            Text(
                              item.phase == 'COMPLETED'
                                  ? tr('خلص')
                                  : item.phase == 'ACKNOWLEDGED'
                                  ? tr('العميل أكّد')
                                  : tr('مستنيين العميل يأكد'),
                            ),
                            OutlinedButton(
                              onPressed: busy
                                  ? null
                                  : () async {
                                      if (!active) return;
                                      await Navigator.push(
                                        context,
                                        MaterialPageRoute<void>(
                                          builder: (_) => DeliveryScreen(
                                            api: widget.api,
                                            orderId: item.orderId,
                                          ),
                                        ),
                                      );
                                      if (mounted && active) await load();
                                    },
                              child: Text(tr('تفاصيل')),
                            ),
                          ],
                        ),
                      ),
                    ),
                  if (before != null)
                    OutlinedButton(
                      onPressed: busy ? null : () => load(more: true),
                      child: Text(tr('أقدم')),
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
