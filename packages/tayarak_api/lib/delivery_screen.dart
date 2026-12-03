import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

String _deliveryNumber(int value) => value.toString().replaceAllMapped(
  RegExp(r'[0-9]'),
  (m) => '٠١٢٣٤٥٦٧٨٩'[int.parse(m[0]!)],
);

const _deliveryRed = Color(0xFFE60012), _deliveryInk = Color(0xFF2B2038);
const _deliveryHoldLabels = {
  'WHOLE_ORDER_FROZEN': 'طلب الإلغاء قيد المراجعة؛ السجل محفوظ.',
  'MASTER_NOT_DELIVERY_OPEN': 'الطلب مش في مرحلة التسليم.',
  'ORIGINAL_RIDER_NOT_ELIGIBLE': 'صلاحية المندوب الأصلي محتاجة مراجعة.',
  'ROUTE_FROZEN': 'المسار متوقف للمراجعة.',
  'ALL_MASTER_PICKUPS_REQUIRED': 'لازم يتسجّل استلام كل فروع الطلب الأول.',
  'NOT_NEXT_PLANNED_DROPOFF': 'ده مش طلب التسليم التالي في المسار.',
  'FINANCIAL_REVIEW_HOLD': 'في مراجعة معلّقة؛ تأكيد التسليم غير متاح.',
  'ALREADY_ACKNOWLEDGED': 'تأكيد صاحب الطلب متسجّل.',
  'ALREADY_DECLARED': 'إفادة المندوب متسجلة؛ مستنيين التأكيد المستقل.',
  'RIDER_DECLARATION_REQUIRED': 'إفادة المندوب الأصلي لسه مش متسجلة.',
  'ALREADY_COMPLETED': 'الطلب التجريبي مكتمل والسجل محفوظ.',
  'CURRENT_POLICY_REQUIRED': 'إعدادات الخدمة محتاجة مراجعة.',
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
          error = 'الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.';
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
              ? 'النتيجة لسه غير مؤكدة. الاستعلام هيستخدم نفس المحاولة؛ متعملش تأكيد جديد.'
              : switch (e.status) {
                  401 => 'الجلسة اتغيّرت. ارجع وسجّل دخولك.',
                  403 || 404 => 'السجل مش متاح للحساب الحالي.',
                  409 => 'حالة الطلب اتغيّرت. حدّث السجل.',
                  503 => 'السجل التجريبي غير متاح حاليًا.',
                  _ => 'تعذّر تحميل بيانات سليمة. حاول تحديث السجل.',
                };
        });
      }
    } catch (_) {
      if (mounted && identical(current, book)) {
        setState(() => error = 'تعذّر إكمال الطلب. حاول تاني.');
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
          semanticLabel: recorded ? 'متسجل' : 'لسه مش متسجل',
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
                  own ? 'إفادتك بحسابك' : 'إفادة الطرف الآخر المستقلة',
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
        textDirection: TextDirection.rtl,
        child: Scaffold(
          appBar: AppBar(title: const Text('سجل التسليم')),
          body: const SafeArea(
            child: Padding(
              padding: EdgeInsets.all(20),
              child: Text(
                'سجّل الدخول بحساب صاحب الطلب أو المندوب الأصلي لعرض السجل.',
              ),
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
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: const Color(0xFFFFFCFA),
        appBar: AppBar(
          title: const Text('سجل التسليم'),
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
                      child: const Padding(
                        padding: EdgeInsets.all(20),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'طيارك • تسليم تجريبي',
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 24,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            SizedBox(height: 8),
                            Text(
                              'إفادتين مستقلتين من المندوب وصاحب الطلب، وبعدهم إتمام الطلب كله في المحاكاة.',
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
                    const Text(
                      'السجل ده لمحاكاة محلية. مش إثبات توصيل حقيقي أو دفع، ومش موافقة تلقائية على أي استرداد.',
                      style: TextStyle(color: _deliveryInk),
                    ),
                    if (working) ...[
                      const SizedBox(height: 16),
                      const LinearProgressIndicator(
                        semanticsLabel: 'جاري تحديث سجل التسليم',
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
                      const Text(
                        'سجّل دخولك بحساب صاحب الطلب أو المندوب الأصلي لعرض السجل.',
                      ),
                    ] else ...[
                      const SizedBox(height: 16),
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              const Text(
                                'خطوات التسليم',
                                style: TextStyle(
                                  fontSize: 20,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              _event(
                                'إفادة المندوب الأصلي',
                                // The server never completes without it.
                                declaration != null || completed != null,
                                cairo: declaration?.cairo,
                                own: declaration?.authoredByMe ?? false,
                              ),
                              _event(
                                'تأكيد صاحب الطلب المستقل',
                                ack != null || completed != null,
                                cairo: ack?.cairo,
                                own:
                                    ack?.authoredByMe ??
                                    book.role == 'CUSTOMER',
                              ),
                              _event(
                                'إتمام الطلب التجريبي بكل فروعه',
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
                                  ? 'إتمام الطلب التجريبي اتسجّل. مفيش إثبات دفع أو توصيل حقيقي.'
                                  : 'إفادتك اتسجلت. مستنيين تأكيد صاحب الطلب بشكل مستقل.',
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                          ),
                        ),
                      if (book.readOnly)
                        const Padding(
                          padding: EdgeInsets.symmetric(vertical: 12),
                          child: Text(
                            'عرض السجل فقط؛ التأكيد غير متاح حاليًا.',
                          ),
                        ),
                      if (!book.hasPending && completed == null)
                        for (final hold in holds)
                          Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: Text(
                              _deliveryHoldLabels[hold] ??
                                  'التأكيد غير متاح في الحالة الحالية.',
                            ),
                          ),
                      if (book.hasPending) ...[
                        const SizedBox(height: 16),
                        const Text(
                          'في محاولة نتيجتها غير مؤكدة. المدخلات ثابتة لحد ما النتيجة تتأكد.',
                        ),
                        const SizedBox(height: 8),
                        FilledButton.icon(
                          onPressed: working ? null : _retry,
                          icon: const Icon(Icons.refresh),
                          label: const Text('الاستعلام بنفس المحاولة'),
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
                                ? 'بسجّل إفادة التسليم في المحاكاة بحسابي فقط. صاحب الطلب هيأكد بشكل مستقل.'
                                : 'أنا صاحب الطلب الأصلي، وبأكد الاستلام التجريبي لإتمام الطلب كله بدون إثبات دفع أو توصيل حقيقي.',
                          ),
                        ),
                        FilledButton.icon(
                          onPressed: working || !consent ? null : _confirm,
                          icon: const Icon(Icons.fact_check_outlined),
                          label: Text(
                            book.role == 'RIDER'
                                ? 'تسجيل إفادة التسليم التجريبية'
                                : 'تأكيد وإتمام الطلب التجريبي',
                          ),
                        ),
                      ],
                      if (!book.hasPending)
                        OutlinedButton.icon(
                          onPressed: working ? null : _load,
                          icon: const Icon(Icons.refresh),
                          label: const Text('تحديث السجل'),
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
  }) : assert(historyOnly || orderId != null);
  final TayarakApi api;
  final String? orderId;
  final bool historyOnly;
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
          'ماقدرناش نفتح خطوة التسليم. اتأكد من النت وجرّب تاني.',
          action: OutlinedButton(
            onPressed: load,
            child: const Text('إعادة المحاولة'),
          ),
        )
      : !active || !visible
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: OutlinedButton.icon(
            onPressed: opening ? null : open,
            icon: Icon(
              widget.historyOnly ? Icons.history : Icons.fact_check_outlined,
            ),
            label: Text(
              widget.historyOnly
                  ? 'سجلات التسليم السابقة • تجريبي'
                  : widget.api.identity?.role == 'RIDER'
                  ? 'تسليم الطلب التالي • تجريبي'
                  : 'سجل التسليم • تجريبي',
            ),
          ),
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
      throw const ApiException(401, 'الجلسة اتغيّرت. ارجع وسجّل الدخول.');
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
        throw const ApiException(503, 'سجل التسليم التجريبي غير متاح.');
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
        throw const ApiException(502, 'صفحات السجل غير متسقة. حدّث السجل.');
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
              ? 'السجل مش متاح للجلسة الحالية.'
              : 'تعذّر تحميل سجل التسليم التجريبي. حدّث السجل.';
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          clear();
          error = 'تعذّر تحميل السجل. حاول تحديثه.';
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
      error = 'الجلسة اتغيّرت. ارجع وافتح السجل من جديد.';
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
    textDirection: TextDirection.rtl,
    child: Scaffold(
      backgroundColor: const Color(0xFFFFFCFA),
      appBar: AppBar(
        title: const Text('سجلات التسليم السابقة'),
        actions: [
          IconButton(
            tooltip: 'تحديث السجل',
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
                const Text(
                  'سجلات الطلبات اللي سجّلت إفادتها بحسابك كمندوب أصلي. عرض السجل مش إثبات توصيل حقيقي أو دفع.',
                ),
                if (busy)
                  const LinearProgressIndicator(
                    semanticsLabel: 'جاري تحميل سجلات التسليم',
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
                  const Text('ارجع وسجّل دخولك بحساب المندوب الأصلي.')
                else ...[
                  if (!busy && error == null && rows.isEmpty)
                    const Padding(
                      padding: EdgeInsets.all(20),
                      child: Text('مفيش إفادات تسليم سابقة متسجلة للحساب ده.'),
                    ),
                  Text(
                    'السجلات المعروضة: ${_deliveryNumber(rows.length)}',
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
                              'طلب من ${_deliveryNumber(item.vendorCount)} محل',
                              style: const TextStyle(
                                fontSize: 18,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            Text(item.cairo),
                            Text(
                              item.phase == 'COMPLETED'
                                  ? 'اكتمل في المحاكاة'
                                  : item.phase == 'ACKNOWLEDGED'
                                  ? 'تأكيد صاحب الطلب متسجّل'
                                  : 'إفادتك متسجّلة؛ مستنيين صاحب الطلب',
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
                              child: const Text('عرض سجل الطلب'),
                            ),
                          ],
                        ),
                      ),
                    ),
                  if (before != null)
                    OutlinedButton(
                      onPressed: busy ? null : () => load(more: true),
                      child: const Text('تحميل سجلات أقدم'),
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
