import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';

/// Explicitly paginated accepted branches or recorded history; no auto pickup.
class RiderCustodyScreen extends StatefulWidget {
  const RiderCustodyScreen({
    super.key,
    required this.api,
    this.preferredVendor,
    this.historyOnly = false,
  });
  final TayarakApi api;
  final String? preferredVendor;
  final bool historyOnly;
  @override
  State<RiderCustodyScreen> createState() => _RiderCustodyScreenState();
}

class _RiderCustodyScreenState extends State<RiderCustodyScreen> {
  final List<CustodyTarget> rows = [];
  final Set<String> cursors = {};
  late int revision;
  String? actor, before, error, preferredVendor;
  bool busy = false, enabled = false;
  Timer? timer;
  bool get active =>
      widget.api.authenticated &&
      widget.api.sessionRevision == revision &&
      widget.api.identity?.id == actor &&
      widget.api.identity?.role == 'RIDER';
  @override
  void initState() {
    super.initState();
    revision = widget.api.sessionRevision;
    actor = widget.api.identity?.id;
    preferredVendor = widget.historyOnly ? null : widget.preferredVendor;
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && !active && (rows.isNotEmpty || enabled)) {
        setState(clear);
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  void clear() {
    rows.clear();
    cursors.clear();
    before = null;
    enabled = false;
    if (!active) {
      preferredVendor = null;
    }
  }

  void check() {
    if (!mounted || !active) {
      clear();
      throw const ApiException(
        401,
        'الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.',
      );
    }
  }

  Future<void> load({bool more = false}) async {
    if (!mounted || busy) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      check();
      if (!more) {
        clear();
      }
      final caps = await widget.api.custodyCapabilities();
      check();
      enabled = caps.historyEnabled;
      if (enabled) {
        final page = widget.historyOnly
            ? await widget.api.recordedCustodyTargets(
                before: more ? before : null,
              )
            : await widget.api.custodyTargets(before: more ? before : null);
        check();
        final seen = rows.map((item) => item.vendor).toSet();
        if (page.items.any((item) => seen.contains(item.vendor)) ||
            page.nextBefore != null && cursors.contains(page.nextBefore)) {
          throw const ApiException(
            502,
            'قائمة الفروع اتغيّرت. حدّث القائمة من البداية.',
          );
        }
        rows.addAll(page.items);
        before = page.nextBefore;
        if (before != null) {
          cursors.add(before!);
        }
      } else {
        clear();
      }
    } on ApiException catch (e) {
      clear();
      error = e.message;
    } catch (_) {
      clear();
      error = 'تعذّر تحميل الفروع. جرّب التحديث.';
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }

  @override
  void didUpdateWidget(covariant RiderCustodyScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    // A different API instance must start a new page/session, never reuse reads.
    if (oldWidget.api != widget.api ||
        oldWidget.historyOnly != widget.historyOnly) {
      clear();
      actor = null;
      preferredVendor = null;
    } else if (!widget.historyOnly &&
        oldWidget.preferredVendor != widget.preferredVendor &&
        active) {
      preferredVendor = widget.preferredVendor;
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
      appBar: AppBar(
        title: Text(
          widget.historyOnly ? 'سجلات الاستلام السابقة' : 'سجل استلام الفروع',
        ),
      ),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 680),
          child: ListView(
            padding: const EdgeInsets.all(20),
            children: [
              const Text(
                'تجربة فقط • سجل مستقل لكل فرع',
                style: TextStyle(
                  color: Color(0xFFB60018),
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                widget.historyOnly
                    ? 'فروع فيها أحداث استلام مسجلة باسم تكليفك الأصلي، حتى بعد إغلاقه. عرض فقط • مش دليل على الحيازة الحالية أو استرداد فلوس.'
                    : 'الفروع من الطلبات المقبولة حاليًا. التسجيل التجريبي مش تحويل فلوس أو تأكيد تسليم للعميل.',
                style: const TextStyle(height: 1.7),
              ),
              if (busy) const LinearProgressIndicator(),
              if (!active)
                const Text('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.')
              else ...[
                if (error != null)
                  Text(
                    error!,
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                OutlinedButton.icon(
                  onPressed: busy ? null : () => load(),
                  icon: const Icon(Icons.refresh),
                  label: const Text('تحديث قائمة الفروع'),
                ),
                if (!busy && error == null && !enabled)
                  const Text(
                    'سجل الاستلام التجريبي غير متاح للحساب ده حاليًا.',
                  ),
                if (!busy && enabled && rows.isEmpty)
                  Text(
                    widget.historyOnly
                        ? 'مفيش سجلات استلام سابقة ظاهرة للحساب ده.'
                        : 'مفيش فروع تجريبية مقبولة للعرض حاليًا.',
                  ),
                if (preferredVendor != null &&
                    enabled &&
                    !rows.any((item) => item.vendor == preferredVendor))
                  const Text(
                    'فرع المحطة التالية مش ظاهر في الصفحة دي. حمّل باقي الفروع وراجع اختياره.',
                  ),
                for (final item in rows)
                  Card(
                    child: ListTile(
                      contentPadding: const EdgeInsets.all(16),
                      leading: const Icon(
                        Icons.storefront_outlined,
                        color: Color(0xFFE60012),
                      ),
                      title: Text(item.merchant),
                      subtitle:
                          item.branchDescription != null ||
                              item.vendor == preferredVendor
                          ? Text(
                              [
                                ?item.branchDescription,
                                if (item.vendor == preferredVendor)
                                  'المحطة التالية حسب آخر مسار',
                              ].join(' • '),
                            )
                          : null,
                      trailing: const Icon(Icons.chevron_right),
                      onTap: busy
                          ? null
                          : () async {
                              await Navigator.push(
                                context,
                                MaterialPageRoute<void>(
                                  builder: (_) => RiderPickupDetail(
                                    api: widget.api,
                                    vendor: item.vendor,
                                    label: item.label,
                                    historyOnly: widget.historyOnly,
                                    onRecorded: (vendor) {
                                      if (mounted &&
                                          active &&
                                          preferredVendor == vendor) {
                                        setState(() {
                                          preferredVendor = null;
                                        });
                                      }
                                    },
                                  ),
                                ),
                              );
                              if (mounted && active) {
                                await load();
                              }
                            },
                    ),
                  ),
                if (before != null)
                  OutlinedButton(
                    onPressed: busy ? null : () => load(more: true),
                    child: const Text('تحميل فروع أكتر'),
                  ),
              ],
            ],
          ),
        ),
      ),
    ),
  );
}

class RiderPickupDetail extends StatefulWidget {
  const RiderPickupDetail({
    super.key,
    required this.api,
    required this.vendor,
    required this.label,
    this.onRecorded,
    this.historyOnly = false,
  });
  final TayarakApi api;
  final String vendor, label;
  final ValueChanged<String>? onRecorded;
  final bool historyOnly;
  @override
  State<RiderPickupDetail> createState() => _RiderPickupDetailState();
}

class _RiderPickupDetailState extends State<RiderPickupDetail> {
  RiderCustodyBook? book;
  Timer? timer;
  String? error;
  bool consent = false, busy = false, replaced = false;
  @override
  void initState() {
    super.initState();
    try {
      book = RiderCustodyBook(
        widget.api,
        widget.vendor,
        historyOnly: widget.historyOnly,
      );
    } on ApiException catch (e) {
      error = e.message;
    }
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && book != null && !book!.active && !replaced) {
        setState(() {
          replaced = true;
          consent = false;
          error = null;
        });
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (book != null) {
        work(book!.load);
      }
    });
  }

  @override
  void didUpdateWidget(covariant RiderPickupDetail oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api ||
        oldWidget.vendor != widget.vendor ||
        oldWidget.historyOnly != widget.historyOnly) {
      book?.dispose();
      replaced = true;
      consent = false;
      error = null;
    }
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy || replaced || book?.active != true) {
      return;
    }
    setState(() {
      busy = true;
      consent = false;
      error = null;
    });
    try {
      await action();
      if (mounted &&
          !replaced &&
          book?.active == true &&
          (book!.history?.phase == 'ACKNOWLEDGED' || book!.receipt != null)) {
        widget.onRecorded?.call(widget.vendor);
      }
    } on ApiException catch (e) {
      if (mounted) {
        error = e.message;
      }
    } catch (_) {
      if (mounted) {
        error = 'النتيجة مش واضحة. راجع السجل قبل أي خطوة جديدة.';
      }
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    book?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final current = book, active = !replaced && current?.active == true;
    final history = active ? current!.history : null;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(title: const Text('سجل استلام الفرع')),
        body: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                if (!active)
                  const Text('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.')
                else ...[
                  Text(
                    widget.label,
                    style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'تجربة فقط • مفيش استلام حقيقي أو حركة فلوس',
                    style: TextStyle(
                      color: Color(0xFFB60018),
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const Text(
                    'التاجر يعلن أولًا والمندوب المقبول يؤكد بشكل مستقل. السجل يثبت أحداث التجربة السابقة، ومش دليل على حيازة حالية أو تسليم أو استرداد فلوس.',
                    style: TextStyle(height: 1.8),
                  ),
                  if (busy) const LinearProgressIndicator(),
                  if (error != null)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Text(
                        error!,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    ),
                  if (current!.hold != null) Text(current.hold!),
                  if (history != null) ...[
                    const SizedBox(height: 16),
                    Text(switch (history.phase) {
                      'EMPTY' => 'مفيش إعلان استلام مسجل للفرع',
                      'DECLARED' =>
                        'إعلان التاجر اتسجّل • تأكيد المندوب لسه مش مسجل',
                      _ => 'تأكيد استلام المندوب اتسجّل تجريبيًا',
                    }, style: const TextStyle(fontWeight: FontWeight.bold)),
                    Text(
                      'آخر قراءة • ${history.snapshotAtCairo} • توقيت القاهرة',
                    ),
                    if (history.wholeCancellationRequested ||
                        history.routeFrozen)
                      const Text(
                        'طلب الإلغاء أو تجميد المسار تحت المراجعة. السجل السابق محفوظ، ومفيش وعد باسترداد فلوس.',
                      ),
                    for (final event in history.events)
                      Card(
                        child: ListTile(
                          leading: Icon(
                            event.version == 1
                                ? Icons.storefront_outlined
                                : Icons.fact_check_outlined,
                          ),
                          title: Text(
                            event.version == 1
                                ? 'التاجر أعلن تسليم الفرع تجريبيًا'
                                : 'المندوب أكد الاستلام تجريبيًا',
                          ),
                          subtitle: Text(
                            '${event.occurredAtCairo} • توقيت القاهرة',
                          ),
                        ),
                      ),
                  ],
                  if (current.receipt != null)
                    Text(
                      'التأكيد اتسجّل في ${current.receipt!.occurredAtCairo} • توقيت القاهرة',
                    ),
                  if (current.hasPending) ...[
                    const Text(
                      'نتيجة الطلب لسه مش مؤكدة. إعادة المحاولة تبعت نفس الطلب المحفوظ؛ متبدأش تأكيد جديد.',
                    ),
                    FilledButton(
                      onPressed: busy
                          ? null
                          : () => work(() async {
                              await current.retry();
                            }),
                      child: const Text('إعادة نفس الطلب المحفوظ'),
                    ),
                    OutlinedButton(
                      onPressed: busy
                          ? null
                          : () => work(current.refreshHistory),
                      child: const Text('مراجعة السجل بدون تأكيد جديد'),
                    ),
                  ] else ...[
                    OutlinedButton.icon(
                      onPressed: busy ? null : () => work(current.load),
                      icon: const Icon(Icons.refresh),
                      label: const Text('تحديث السجل وحالة الفرع'),
                    ),
                    if (current.canConfirm) ...[
                      CheckboxListTile(
                        value: consent,
                        onChanged: busy
                            ? null
                            : (v) => setState(() {
                                consent = v == true;
                              }),
                        title: const Text(
                          'راجعت الفرع وأوافق على تسجيل استلام تجريبي مستقل',
                        ),
                      ),
                      FilledButton.icon(
                        onPressed: busy || !consent
                            ? null
                            : () => work(() async {
                                await current.confirm(true);
                              }),
                        icon: const Icon(Icons.fact_check_outlined),
                        label: const Text('تأكيد استلام الفرع • تجريبي'),
                      ),
                    ] else if (!busy &&
                        !widget.historyOnly &&
                        history?.phase == 'DECLARED')
                      const Text(
                        'التأكيد غير متاح حاليًا. راجع جاهزية الفرع وخطوة المسار مع مسؤول التجربة.',
                      ),
                    if (!busy && current.capabilities?.historyEnabled == false)
                      const Text('السجل التجريبي غير متاح حاليًا.'),
                  ],
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
