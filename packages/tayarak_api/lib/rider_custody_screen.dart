import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'l10n.dart';

import 'package:tayarak_api/ui.dart';

/// Explicitly paginated accepted branches or recorded history; no auto pickup.
class RiderCustodyScreen extends StatefulWidget {
  const RiderCustodyScreen({
    super.key,
    required this.api,
    this.preferredVendor,
    this.historyOnly = false,
    this.openPreferred = false,
  });
  final TayarakApi api;
  final String? preferredVendor;
  final bool historyOnly, openPreferred;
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
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      await load();
      final here = rows
          .where((item) => item.vendor == widget.preferredVendor)
          .firstOrNull;
      // The Rider came from this shop's own stop, so its page opens directly.
      if (widget.openPreferred && here != null && mounted && active) {
        await openDetail(here);
      }
    });
  }

  Future<void> openDetail(CustodyTarget item) async {
    await Navigator.push(
      context,
      MaterialPageRoute<void>(
        builder: (_) => RiderPickupDetail(
          api: widget.api,
          vendor: item.vendor,
          label: item.label,
          historyOnly: widget.historyOnly,
          onRecorded: (vendor) {
            if (mounted && active && preferredVendor == vendor) {
              setState(() => preferredVendor = null);
            }
          },
        ),
      ),
    );
    if (mounted && active) await load();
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
      throw ApiException(401, tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.'));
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
          throw ApiException(
            502,
            tr('قائمة الفروع اتغيّرت. حدّث القائمة من البداية.'),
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
      error = tr('تعذّر تحميل الفروع. جرّب التحديث.');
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
    textDirection: appTextDirection,
    child: Scaffold(
      appBar: AppBar(
        title: Text(
          widget.historyOnly ? tr('استلامات سابقة') : tr('استلام البضاعة'),
        ),
      ),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 680),
          child: ListView(
            padding: const EdgeInsets.all(20),
            children: [
              Text(
                tr('كل محل لوحده'),
                style: TextStyle(
                  color: Color(0xFFB60018),
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                widget.historyOnly
                    ? tr('البضاعة اللي استلمتها من المحلات قبل كده.')
                    : tr('المحل بيسجّل إنه سلّمك، وإنت بتأكد إنك استلمت.'),
                style: const TextStyle(height: 1.7),
              ),
              if (busy) const LinearProgressIndicator(),
              if (!active)
                Text(tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.'))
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
                  label: Text(tr('تحديث')),
                ),
                if (!busy && error == null && !enabled)
                  Text(tr('تسجيل الاستلام مش متاح لحسابك دلوقتي.')),
                if (!busy && enabled && rows.isEmpty)
                  Text(
                    widget.historyOnly
                        ? tr('لسه مفيش استلامات سابقة.')
                        : tr('مفيش محلات مستنية استلام دلوقتي.'),
                  ),
                if (preferredVendor != null &&
                    enabled &&
                    !rows.any((item) => item.vendor == preferredVendor))
                  Text(tr('المحل الجاي مش ظاهر هنا. حمّل باقي المحلات.')),
                for (final item in rows)
                  Card(
                    child: ListTile(
                      contentPadding: const EdgeInsets.all(16),
                      leading: const Icon(
                        Icons.storefront_outlined,
                        color: tayarakRed,
                      ),
                      title: Text(item.merchant),
                      subtitle:
                          item.branchDescription != null ||
                              item.vendor == preferredVendor
                          ? Text(
                              [
                                ?item.branchDescription,
                                if (item.vendor == preferredVendor)
                                  tr('ده المحل الجاي'),
                              ].join(' • '),
                            )
                          : null,
                      trailing: const Icon(Icons.chevron_right),
                      onTap: busy ? null : () => openDetail(item),
                    ),
                  ),
                if (before != null)
                  OutlinedButton(
                    onPressed: busy ? null : () => load(more: true),
                    child: Text(tr('محلات أكتر')),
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
        error = tr('النتيجة مش واضحة. راجع السجل قبل أي خطوة جديدة.');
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
      textDirection: appTextDirection,
      child: Scaffold(
        appBar: AppBar(title: Text(tr('استلام البضاعة من المحل'))),
        body: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                if (!active)
                  Text(tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.'))
                else ...[
                  Text(
                    widget.label,
                    style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    tr('نسخة تجريبية: الخطوات بتتسجل بس.'),
                    style: TextStyle(
                      color: Color(0xFFB60018),
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  Text(
                    tr(
                      'المحل بيسجّل الأول إنه سلّمك، وبعده إنت بتعدّ البضاعة وتأكد.',
                    ),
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
                      'EMPTY' => tr('المحل لسه ماسجّلش إنه سلّمك'),
                      'DECLARED' => tr(
                        'المحل سجّل إنه سلّمك. عدّ البضاعة وأكّد.',
                      ),
                      _ => tr('استلامك اتسجّل'),
                    }, style: const TextStyle(fontWeight: FontWeight.bold)),
                    Text(
                      tr('آخر تحديث {time}', {'time': history.snapshotAtCairo}),
                    ),
                    if (history.wholeCancellationRequested ||
                        history.routeFrozen)
                      Text(
                        tr(
                          'العميل طلب الإلغاء أو المسار متوقف. استنى الإدارة.',
                        ),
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
                                ? tr('المحل سجّل إنه سلّم')
                                : tr('المندوب أكّد الاستلام'),
                          ),
                          subtitle: Text(event.occurredAtCairo),
                        ),
                      ),
                  ],
                  if (current.receipt != null)
                    Text(
                      tr('اتأكد في {time}', {
                        'time': current.receipt!.occurredAtCairo,
                      }),
                    ),
                  if (current.hasPending) ...[
                    Text(tr('الرد ماوصلش. أكّد نفس الخطوة تاني ومش هتتكرر.')),
                    FilledButton(
                      onPressed: busy
                          ? null
                          : () => work(() async {
                              await current.retry();
                            }),
                      child: Text(tr('أكّد نفس الخطوة تاني')),
                    ),
                    OutlinedButton(
                      onPressed: busy
                          ? null
                          : () => work(current.refreshHistory),
                      child: Text(tr('مراجعة من غير تأكيد جديد')),
                    ),
                  ] else ...[
                    OutlinedButton.icon(
                      onPressed: busy ? null : () => work(current.load),
                      icon: const Icon(Icons.refresh),
                      label: Text(tr('تحديث')),
                    ),
                    if (current.canConfirm) ...[
                      CheckboxListTile(
                        value: consent,
                        onChanged: busy
                            ? null
                            : (v) => setState(() {
                                consent = v == true;
                              }),
                        title: Text(tr('عدّيت البضاعة واستلمتها من المحل ده.')),
                      ),
                      FilledButton.icon(
                        onPressed: busy || !consent
                            ? null
                            : () => work(() async {
                                await current.confirm(true);
                              }),
                        icon: const Icon(Icons.fact_check_outlined),
                        label: Text(tr('استلمت البضاعة من المحل')),
                      ),
                    ] else if (!busy &&
                        !widget.historyOnly &&
                        history?.phase == 'DECLARED')
                      Text(
                        tr(
                          'لسه مش وقت التأكيد. المحل لازم يجهّز ويسجّل إنه سلّمك، وتمن البضاعة يتأكد.',
                        ),
                      ),
                    if (!busy && current.capabilities?.historyEnabled == false)
                      Text(tr('التسجيل مش متاح دلوقتي.')),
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
