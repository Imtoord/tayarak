import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'rider_kit.dart';
import 'tayarak_api.dart';
import 'l10n.dart';
import 'ui.dart';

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
      appBar: riderBar(
        context,
        widget.historyOnly ? tr('استلامات سابقة') : tr('استلام البضاعة'),
        actions: [
          if (active)
            RoundAction(
              icon: Icons.refresh,
              tooltip: tr('تحديث'),
              size: 48,
              onPressed: busy ? null : () => load(),
            ),
        ],
      ),
      body: KitPage(
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
          if (!active)
            Notice(tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.'))
          else ...[
            Hint(
              widget.historyOnly
                  ? tr('البضاعة اللي استلمتها من المحلات قبل كده.')
                  : tr('المحل بيسجّل إنه سلّمك، وإنت بتأكد إنك استلمت.'),
            ),
            if (error != null) Notice(error!),
            if (!busy && error == null && !enabled)
              Notice(
                tr('تسجيل الاستلام مش متاح لحسابك دلوقتي.'),
                tone: Tone.warning,
              ),
            if (!busy && enabled && rows.isEmpty)
              QuietState(
                icon: Icons.storefront_outlined,
                title: widget.historyOnly
                    ? tr('السجل فاضي')
                    : tr('مفيش استلام دلوقتي'),
                message: widget.historyOnly
                    ? tr('لسه مفيش استلامات سابقة.')
                    : tr('مفيش محلات مستنية استلام دلوقتي.'),
              ),
            if (preferredVendor != null &&
                enabled &&
                !rows.any((item) => item.vendor == preferredVendor))
              Hint(tr('المحل الجاي مش ظاهر هنا. حمّل باقي المحلات.')),
            KitList(
              children: [
                for (final item in rows)
                  KitRow(
                    icon: Icons.storefront_outlined,
                    iconColor: item.vendor == preferredVendor
                        ? tayarakDeepRed
                        : tayarakInk,
                    iconBackground: item.vendor == preferredVendor
                        ? tayarakRedSoft
                        : tayarakCanvas,
                    title: item.merchant,
                    subtitle: [
                      ?item.branchDescription,
                      if (item.vendor == preferredVendor) tr('ده المحل الجاي'),
                    ].join(' • '),
                    onTap: busy ? null : () => openDetail(item),
                  ),
              ],
            ),
            if (before != null) ...[
              const SizedBox(height: 12),
              plainButton(
                tr('محلات أكتر'),
                onPressed: busy ? null : () => load(more: true),
              ),
            ],
          ],
        ],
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

  /// The two steps of a hand-over, shop then Rider, with the time of each one that is recorded.
  Widget steps(CustodyHistory history) => KitList(
    children: [
      for (final event in history.events)
        KitRow(
          icon: event.version == 1
              ? Icons.storefront_outlined
              : Icons.fact_check_outlined,
          iconColor: successInk,
          iconBackground: successSoft,
          title: event.version == 1
              ? tr('المحل سجّل إنه سلّم')
              : tr('المندوب أكّد الاستلام'),
          subtitle: event.occurredAtCairo,
        ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    final current = book, active = !replaced && current?.active == true;
    final history = active ? current!.history : null;
    final ready = active && !current!.hasPending && current.canConfirm && !busy;
    return Directionality(
      textDirection: appTextDirection,
      child: Scaffold(
        appBar: riderBar(
          context,
          tr('استلام البضاعة من المحل'),
          actions: [
            if (active && !current!.hasPending)
              RoundAction(
                icon: Icons.refresh,
                tooltip: tr('تحديث'),
                size: 48,
                onPressed: busy ? null : () => work(current.load),
              ),
          ],
        ),
        body: KitPage(
          bottom: active && !current!.hasPending && current.canConfirm
              ? bigButton(
                  tr('استلمت البضاعة من المحل'),
                  icon: Icons.fact_check_outlined,
                  onPressed: ready && consent
                      ? () => work(() async {
                          await current.confirm(true);
                        })
                      : null,
                )
              : null,
          children: [
            if (busy)
              LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
            if (!active)
              Notice(tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.'))
            else ...[
              SandboxStrip(tr('نسخة تجريبية: الخطوات بتتسجل بس.')),
              SectionTitle(widget.label),
              Text(
                tr(
                  'المحل بيسجّل الأول إنه سلّمك، وبعده إنت بتعدّ البضاعة وتأكد.',
                ),
                style: const TextStyle(color: tayarakMuted, height: 1.6),
              ),
              if (error != null) Notice(error!),
              if (current!.hold != null)
                Notice(current.hold!, tone: Tone.warning),
              if (history != null) ...[
                const SizedBox(height: 10),
                Hint(
                  switch (history.phase) {
                    'EMPTY' => tr('المحل لسه ماسجّلش إنه سلّمك'),
                    'DECLARED' => tr(
                      'المحل سجّل إنه سلّمك. عدّ البضاعة وأكّد.',
                    ),
                    _ => tr('استلامك اتسجّل'),
                  },
                  icon: switch (history.phase) {
                    'EMPTY' => Icons.hourglass_empty,
                    'DECLARED' => Icons.inventory_2_outlined,
                    _ => Icons.check_circle_outline,
                  },
                  tone: switch (history.phase) {
                    'EMPTY' => Tone.neutral,
                    'DECLARED' => Tone.info,
                    _ => Tone.success,
                  },
                ),
                if (history.wholeCancellationRequested || history.routeFrozen)
                  Notice(
                    tr('العميل طلب الإلغاء أو المسار متوقف. استنى الإدارة.'),
                    tone: Tone.warning,
                  ),
                steps(history),
                Text(
                  tr('آخر تحديث {time}', {'time': history.snapshotAtCairo}),
                  style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                ),
              ],
              if (current.receipt != null)
                Hint(
                  tr('اتأكد في {time}', {
                    'time': current.receipt!.occurredAtCairo,
                  }),
                  icon: Icons.check_circle_outline,
                  tone: Tone.success,
                ),
              if (current.hasPending) ...[
                Notice(
                  tr('الرد ماوصلش. أكّد نفس الخطوة تاني ومش هتتكرر.'),
                  tone: Tone.warning,
                ),
                bigButton(
                  tr('أكّد نفس الخطوة تاني'),
                  onPressed: busy
                      ? null
                      : () => work(() async {
                          await current.retry();
                        }),
                ),
                const SizedBox(height: 10),
                plainButton(
                  tr('مراجعة من غير تأكيد جديد'),
                  onPressed: busy ? null : () => work(current.refreshHistory),
                ),
              ] else ...[
                if (current.canConfirm)
                  ConsentRow(
                    value: consent,
                    text: tr('عدّيت البضاعة واستلمتها من المحل ده.'),
                    onChanged: busy ? null : (v) => setState(() => consent = v),
                  )
                else if (!busy &&
                    !widget.historyOnly &&
                    history?.phase == 'DECLARED')
                  Hint(
                    tr(
                      'لسه مش وقت التأكيد. المحل لازم يجهّز ويسجّل إنه سلّمك، وتمن البضاعة يتأكد.',
                    ),
                  ),
                if (!busy && current.capabilities?.historyEnabled == false)
                  Hint(tr('التسجيل مش متاح دلوقتي.')),
              ],
            ],
          ],
        ),
      ),
    );
  }
}
