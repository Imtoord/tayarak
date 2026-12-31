/// Real cash-on-delivery screens (roadmap F3i). They appear only where the service has opened real orders.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'chat_screen.dart';
import 'keep_fresh.dart';
import 'live_return_screen.dart';
import 'pharmacy_invoice_screen.dart';
import 'photo.dart';
import 'pickup_card.dart';
import 'promotion_field.dart';
import 'rider_kit.dart';
import 'rider_statement_screen.dart';
import 'support_screen.dart';
import 'substitutions_screen.dart';
import 'slot_picker.dart';
import 'tayarak_api.dart';
import 'ui.dart';
import 'vehicle_choice.dart';
import 'l10n.dart';

mixin _LiveWork<T extends StatefulWidget> on State<T> {
  bool busy = false;
  String? error;

  /// One key per pending action: a retry after an unknown result is the same request, never a second payment.
  final Map<String, String> _keys = {};
  String keyFor(String action) => _keys[action] ??= mutationKey();
  void done(String action) => _keys.remove(action);

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  /// Reads again after a step, and still shows why the step was refused.
  Future<void> reread(Future<void> Function() load) async {
    final refused = error;
    await load();
    if (mounted && refused != null && error == null) {
      setState(() => error = refused);
    }
  }

  List<Widget> notices() => [
    if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
    if (error != null) Notice(error!),
  ];
}

// Not used by the customer's screens since design v5 (they ask in a sheet, see _askReason); kept as it was for
// the Rider's screen, which shares this file.
// ignore: unused_element
Future<String?> _ask(BuildContext context, String title, String hint) {
  final field = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      content: TextField(
        controller: field,
        autofocus: true,
        maxLength: 500,
        buildCounter: lateCounter,
        decoration: InputDecoration(hintText: hint),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(tr('رجوع')),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, field.text.trim()),
          child: Text(tr('إرسال')),
        ),
      ],
    ),
  );
}

Future<bool> _sure(BuildContext context, String title, String body) async =>
    await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: Text(body),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('لأ')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('أيوه')),
          ),
        ],
      ),
    ) ==
    true;

/// The Rider's real orders: pay each shop, collect the cash, and get refunds back on a cancellation.
class RiderLiveScreen extends StatefulWidget {
  const RiderLiveScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<RiderLiveScreen> createState() => _RiderLiveScreenState();
}

class _RiderLiveScreenState extends State<RiderLiveScreen> with _LiveWork {
  List<LiveRiderOrder>? orders;
  LiveStatement? statement;

  /// A photo whose sending has no known result yet, by its step.
  final unsent = <String, List<int>?>{};
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    load();
    // A cancelled or changed order shows without pulling down, also after the app was in the background (B10).
    fresh = KeepFresh(this, quiet, idle: () => !busy, live: true);
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  Future<(List<LiveRiderOrder>, LiveStatement?)> read() async {
    final rows = await widget.api.liveRiderOrders();
    LiveStatement? week;
    try {
      week = await widget.api.liveStatement();
    } on ApiException {
      week = null;
    }
    return (rows, week);
  }

  void show((List<LiveRiderOrder>, LiveStatement?) value) => setState(() {
    orders = value.$1;
    statement = value.$2;
  });

  Future<void> load() => work(() async {
    final value = await read();
    if (mounted) show(value);
  });

  /// The same read without the spinner; a failure keeps what is shown.
  Future<void> quiet() async {
    final value = await read();
    if (mounted && !busy) show(value);
  }

  /// Cash in hand from deliveries. Between paying a shop and delivering, the Rider has paid out of pocket, so the
  /// service's net is below zero: say what was paid and what is still to collect instead of a bare minus (B12).
  List<Widget> cashLines(LiveStatement s) {
    if (s.netCash >= 0) {
      return [
        Text(
          tr('الكاش اللي معاك من التوصيل: {amount}', {
            'amount': egp(s.netCash),
          }),
        ),
      ];
    }
    final collect = (orders ?? const <LiveRiderOrder>[])
        .where((o) => !['DELIVERED', 'CANCELLED'].contains(o.status))
        .fold(0, (sum, o) => sum + o.toCollectPiasters);
    return [
      Text(tr('الكاش اللي معاك من التوصيل: {amount}', {'amount': egp(0)})),
      Text(
        collect > 0
            ? tr(
                'دفعت للمحلات من جيبك {paid}، وهتحصّل {collect} من العملاء عند التسليم.',
                {'paid': egp(-s.netCash), 'collect': egp(collect)},
              )
            : tr(
                'دفعت للمحلات من جيبك {paid}، وبيرجعلك لما تحصّل من العملاء.',
                {'paid': egp(-s.netCash)},
              ),
        style: const TextStyle(color: tayarakMuted),
      ),
    ];
  }

  Widget shop(LiveRiderOrder order, LiveShop s) {
    final paid = order.paymentFor(s.id), refund = order.refundFor(s.id);
    final cancelling = order.status == 'CANCELLATION_REQUESTED';
    final answer = paid?.answer;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Padding(
        padding: EdgeInsets.zero,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    s.name,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                StatusChip(
                  liveShopStatusLabels[s.status] ?? s.status,
                  tone: s.status == 'PICKED_UP' ? Tone.success : Tone.info,
                ),
              ],
            ),
            if (s.address.isNotEmpty)
              Text(
                s.address,
                style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
              ),
            // The lines to pick up, after any missing item or replacement (F10.9).
            if (s.lines.isNotEmpty) OrderLinesList(lines: s.lines),
            Text(
              tr('قيمة البضاعة {amount}', {'amount': egp(s.goodsPiasters)}),
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            // Rider ↔ shop: where the order is, what is missing, how long.
            if (order.chatAvailable &&
                !['CANCELLED', 'RETURNED'].contains(s.status))
              _chatLink(
                context,
                widget.api,
                orderId: order.id,
                channel: 'rs-${s.id}',
                title: tr('كلّم المحل'),
              ),
            if (paid == null && s.status == 'READY' && !cancelling)
              bigButton(
                tr('دفعت {amount} واستلمت', {'amount': egp(s.goodsPiasters)}),
                icon: Icons.check_circle_outline,
                onPressed: busy
                    ? null
                    : () async {
                        if (!await _sure(
                          context,
                          tr('دفعت {amount} واستلمت الطلب؟', {
                            'amount': egp(s.goodsPiasters),
                          }),
                          tr(
                            'سجّل بس بعد ما تدفع والطلب يبقى في إيدك. المحل هيوصله إشعار.',
                          ),
                        )) {
                          return;
                        }
                        await work(() async {
                          await widget.api.livePayShop(
                            s.id,
                            s.goodsPiasters,
                            key: keyFor('pay:${s.id}'),
                          );
                          done('pay:${s.id}');
                        });
                        await reread(load);
                      },
              ),
            // Recorded by the older two-step pickup: the shop still hands the goods over.
            if (paid != null &&
                answer != 'DISPUTED' &&
                s.status == 'READY' &&
                !cancelling)
              Notice(
                tr('سجّلت إنك دفعت. المحل لسه هيسلّمك البضاعة.'),
                tone: Tone.info,
              ),
            if (answer == 'DISPUTED')
              Notice(tr('المحل اعترض على المبلغ. كلّم الدعم.')),
            if (cancelling && paid != null && refund == null)
              FilledButton.tonal(
                onPressed: busy
                    ? null
                    : () async {
                        await work(() async {
                          await widget.api.liveShopRefund(
                            s.id,
                            key: keyFor('refund:${s.id}'),
                          );
                          done('refund:${s.id}');
                        });
                        await reread(load);
                      },
                child: Text(
                  tr('المحل رجّعلي {amount}', {
                    'amount': egp(paid.amountPiasters),
                  }),
                ),
              ),
            if (cancelling && refund != null && s.status != 'RETURNED')
              Notice(
                refund.answer == 'DISPUTED'
                    ? tr('المحل اعترض على رجوع الفلوس. كلّم الدعم.')
                    : tr(
                        'سجّلت إن فلوسك رجعت. الطلب هيتقفل لما المحل يأكد ويستلم البضاعة.',
                      ),
                tone: refund.answer == 'DISPUTED' ? Tone.warning : Tone.info,
              ),
            if (cancelling && paid == null)
              Text(tr('الطلب اتلغى. متدفعش للمحل ده.')),
          ],
        ),
      ),
    );
  }

  /// One order in hand (design v5 ١٩ and ٢٠): its shops, the customer, the cash, and the one step.
  Widget order(LiveRiderOrder o) => RiderPanel(
    child: Padding(
      padding: EdgeInsets.zero,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      tr('طلب {code}', {'code': orderCode(o.id)}),
                      style: const TextStyle(
                        fontWeight: FontWeight.w900,
                        fontSize: 18,
                      ),
                    ),
                    Text(
                      tr('طلب حقيقي • كاش عند الاستلام'),
                      style: const TextStyle(color: tayarakMuted, fontSize: 13),
                    ),
                  ],
                ),
              ),
              StatusChip(
                riderLiveStatusLabel(o.status, o.shops.length),
                tone: Tone.info,
              ),
            ],
          ),
          if (o.status == 'CANCELLATION_REQUESTED')
            Notice(
              tr(
                'الطلب اتلغى، فمتسلّمش حاجة للعميل. المحل اللي دفعتله بس: رجّعله البضاعة وخد فلوسك.',
              ),
              tone: Tone.warning,
            )
          else if (o.destination.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                tr('التسليم: {place}', {'place': o.destination}),
                style: const TextStyle(fontWeight: FontWeight.w600),
              ),
            ),
          const SizedBox(height: 10),
          for (final s in o.shops) shop(o, s),
          if (o.chatAvailable)
            _chatLink(
              context,
              widget.api,
              orderId: o.id,
              channel: 'rider',
              title: tr('كلّم العميل'),
            ),
          // The customer does not answer, the address is wrong, goods are damaged: support decides, never the app.
          _supportLink(
            context,
            widget.api,
            orderId: o.id,
            title: tr('في مشكلة في التوصيل؟ بلّغ خدمة العملاء'),
          ),
          if (o.readyToDeliver && o.status != 'CANCELLATION_REQUESTED') ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: tayarakGoldSoft,
                borderRadius: BorderRadius.circular(14),
              ),
              child: Row(
                children: [
                  const Icon(Icons.payments_outlined, color: warningInk),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      tr(
                        'حصّل من العميل: بضاعة {goods} + توصيل {fee} = {total}',
                        {
                          'goods': egp(o.goodsToCollect),
                          'fee': egp(o.feePiasters),
                          'total': egp(o.goodsToCollect + o.feePiasters),
                        },
                      ),
                      style: const TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            if (o.photos.isNotEmpty)
              PhotoRow(
                api: widget.api,
                photos: o.photos,
                title: tr('صور التسليم'),
              ),
            const SizedBox(height: 10),
            if (o.photos.length < orderPhotosPerStep)
              plainButton(
                unsent.containsKey('photo:${o.id}:${o.photos.length}')
                    ? tr('ابعت نفس الصورة تاني')
                    : tr('صوّر الطلب عند العميل (اختياري)'),
                icon: Icons.photo_camera_outlined,
                onPressed: busy
                    ? null
                    : () => work(() async {
                        // One key per photo: a retry of the same one is not a second photo.
                        final action = 'photo:${o.id}:${o.photos.length}';
                        final jpeg = unsent[action] ??= await Photos.camera(
                          context,
                        );
                        if (jpeg == null) {
                          unsent.remove(action);
                          return;
                        }
                        await widget.api.addDeliveryPhoto(
                          o.id,
                          jpeg,
                          keyFor(action),
                        );
                        unsent.remove(action);
                        done(action);
                        final value = await read();
                        if (mounted) show(value);
                      }),
              ),
            const SizedBox(height: 12),
            bigButton(
              tr('سلّمت وحصّلت الفلوس'),
              icon: Icons.check_circle_outline,
              onPressed: busy
                  ? null
                  : () async {
                      if (!await _sure(
                        context,
                        tr('سلّمت الطلب وحصّلت {amount}؟', {
                          'amount': egp(o.goodsToCollect + o.feePiasters),
                        }),
                        tr('سجّل بس بعد ما العميل يستلم ويدفع فعلًا.'),
                      )) {
                        return;
                      }
                      await work(() async {
                        await widget.api.liveDeliver(
                          o.id,
                          goodsPiasters: o.goodsToCollect,
                          feePiasters: o.feePiasters,
                          key: keyFor('deliver:${o.id}'),
                        );
                        done('deliver:${o.id}');
                      });
                      await reread(load);
                    },
            ),
          ],
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: riderBar(
      context,
      tr('طلباتي الشغالة'),
      actions: [
        RoundAction(
          icon: Icons.refresh,
          tooltip: tr('تحديث'),
          size: 48,
          onPressed: busy ? null : load,
        ),
      ],
    ),
    body: KitPage(
      onRefresh: load,
      children: [
        ...notices(),
        if (statement != null)
          RiderPanel(
            color: tayarakCanvas,
            child: Padding(
              padding: EdgeInsets.zero,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    tr('حسابك'),
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  ...cashLines(statement!),
                  Text(
                    tr('عمولة عليك لطيارك: {amount}', {
                      'amount': egp(statement!.commissionOutstanding),
                    }),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: TextButton.icon(
                      style: TextButton.styleFrom(
                        minimumSize: const Size(48, 48),
                      ),
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => RiderStatementScreen(api: widget.api),
                        ),
                      ),
                      icon: const Icon(Icons.receipt_long_outlined),
                      label: Text(tr('كشف الحساب بالتفصيل')),
                    ),
                  ),
                  if (statement!.commissionOverdue)
                    Notice(
                      tr(
                        'عليك عمولة عدّى عليها أكتر من {time}. مش هتوصلك عروض جديدة لحد ما تسدد للمالية. الطلبات اللي معاك كمّلها عادي.',
                        {'time': daysText(statement!.commissionDueDays ?? 1)},
                      ),
                    ),
                ],
              ),
            ),
          ),
        if (orders != null && orders!.isEmpty)
          EmptyState(
            icon: Icons.delivery_dining_outlined,
            title: tr('مفيش طلبات حقيقية معاك'),
            message: tr('لما تقبل طلب حقيقي هيظهر هنا.'),
          ),
        for (final o in orders ?? <LiveRiderOrder>[]) order(o),
      ],
    ),
  );
}

/// One real order of the customer, whole, under its state (owner, 24 December 2026: one page, without a second one for
/// the details): what needs an answer now, every shop with its goods and their prices, the bill, who to write to, and at
/// the very end the cancellation. The page around it reads the order.
class LiveOrderDetails extends StatefulWidget {
  const LiveOrderDetails({
    super.key,
    required this.api,
    required this.order,
    required this.onChanged,
    this.openMap,
    this.rider,
    this.links = const [],
  });
  final TayarakApi api;
  final LiveCustomerOrder order;

  /// Reads the order again after each step, also one that was refused. What goes wrong there is the page's to say.
  final Future<void> Function() onChanged;

  /// Opens a pickup shop's point in the phone's maps app (the app owns the launcher).
  final void Function(Uri uri)? openMap;

  /// The Rider on the way, under what needs an answer.
  final Widget? rider;

  /// The app's own rows over «كلّم المحل», such as the rating.
  final List<Widget> links;
  @override
  State<LiveOrderDetails> createState() => _LiveOrderDetailsState();
}

class _LiveOrderDetailsState extends State<LiveOrderDetails> with _LiveWork {
  LiveCustomerOrder get order => widget.order;

  /// The customer said in this visit that everything came.
  bool confirmed = false;

  /// The cancellation after a pickup went to support in this visit.
  bool askedSupport = false;

  /// The cancellation is on its way: its button shows it.
  bool cancelling = false;

  /// Where a refusal is written.
  final refusal = GlobalKey();

  /// One step of the customer: it is sent, and then the order is read again whatever the answer was. The button may
  /// stand at the end of a long page, so a refusal comes in front of the eyes.
  Future<void> step(Future<void> Function() send) async {
    await work(() async {
      try {
        await send();
      } finally {
        await widget.onChanged();
      }
    });
    if (!mounted || error == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final at = refusal.currentContext;
      if (at == null) return;
      Scrollable.ensureVisible(
        at,
        // Clear of the bar that stays at the top of the page.
        alignment: 0.2,
        duration: MediaQuery.disableAnimationsOf(at)
            ? Duration.zero
            : const Duration(milliseconds: 250),
      );
    });
  }

  static const _ended = [
    'DELIVERED',
    'CANCELLED',
    'CANCELLATION_REQUESTED',
    'DISPUTED',
  ];
  bool get open => !_ended.contains(order.status);
  bool get pickedUp => order.shops.any((s) => s.status == 'PICKED_UP');

  /// The amount line: what to pay at the door, what was paid, or nothing to pay on a cancelled order (B6).
  String get amountLine => switch (order.status) {
    'CANCELLED' => tr('الطلب اتلغى، مفيش حاجة تدفعها'),
    'CANCELLATION_REQUESTED' => tr('الطلب بيتلغى، مفيش حاجة تدفعها'),
    // «استلام من المحل»: the shop is paid at the counter, and there is no delivery.
    'DELIVERED' || 'DISPUTED' when order.isPickup => tr('دفعت للمحل {amount}', {
      'amount': egp(order.toPayPiasters),
    }),
    _ when order.isPickup => tr('هتدفع للمحل {amount}', {
      'amount': egp(order.toPayPiasters),
    }),
    'DELIVERED' || 'DISPUTED' => tr('دفعت عند الاستلام {amount}', {
      'amount': egp(order.toPayPiasters),
    }),
    _ => tr('هتدفع عند الاستلام {amount}', {
      'amount': egp(order.toPayPiasters),
    }),
  };

  /// "I received it all" and "there is a problem": once per order. Hidden when the service says it was confirmed,
  /// or after a confirmation in this visit (B8).
  bool get awaitingReceipt =>
      order.status == 'DELIVERED' &&
      order.receivedConfirmedAt == null &&
      !confirmed;

  /// Moves a scheduled order to another free slot, before a shop accepts it or its preparation starts.
  Future<void> reschedule() async {
    final o = order;
    final chosen = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => _RescheduleSheet(api: widget.api, order: o),
    );
    if (chosen == null) return;
    final action = 'reschedule:$chosen';
    await step(() async {
      await widget.api.reschedule(
        o.id,
        scheduledFor: chosen,
        expectedVersion: o.version,
        key: keyFor(action),
      );
      done(action);
    });
  }

  /// Takes a line (or one unit of it) out of the order after the customer confirms; the totals come back from the service.
  Future<void> removeLine(LiveShop shop, OrderLine line) async {
    final qty = await confirmLineRemoval(context, line);
    if (qty == null || !mounted) return;
    final action = 'remove:${line.id}:${line.removedQty}:$qty';
    await step(() async {
      await widget.api.removeOrderItem(
        order.id,
        line.id,
        qty: qty,
        expectedVersion: shop.version,
        key: keyFor(action),
      );
      done(action);
    });
  }

  Future<void> answer(Substitution change, bool approve) {
    final action = 'substitution:${change.id}:$approve';
    return step(() async {
      await widget.api.decideSubstitution(
        change,
        approve: approve,
        key: keyFor(action),
      );
      done(action);
    });
  }

  /// What the order is called in a sheet: its shops.
  String get title => order.shopsLine.isEmpty ? tr('طلبك') : order.shopsLine;

  Future<void> cancel() async {
    final reason = await _askReason(
      context,
      title: tr('ليه عايز تلغي؟'),
      about: title,
      label: tr('اكتب السبب'),
      rule: order.isPickup
          ? tr(
              'بعد ما المحل يقبل طلبك، الإلغاء بيبقى من المحل أو خدمة العملاء.',
            )
          : tr(
              'لو المندوب استلم الطلب من المحل، الإلغاء بيتطلب من خدمة العملاء.',
            ),
      keep: tr('خلّي الطلب'),
      send: tr('إلغاء الطلب'),
    );
    if (reason == null || reason.isEmpty) return;
    await sendCancel(reason);
  }

  Future<void> askSupportToCancel() async {
    final reason = await _askReason(
      context,
      title: tr('طلب إلغاء بعد الاستلام'),
      about: title,
      label: tr('اكتب السبب'),
      rule: tr(
        'المندوب استلم حاجات من المحل، فالإلغاء محتاج الدعم. ليه عايز تلغي؟',
      ),
      keep: tr('رجوع'),
      send: tr('إرسال'),
    );
    if (reason == null || reason.isEmpty) return;
    await sendCancel(reason);
  }

  /// Both ways to cancel are one request, and the service decides: goods the Rider already carries turn it into a
  /// support request (`needsSupport`), and the page then says so. Another reason is another request.
  Future<void> sendCancel(String reason) async {
    final action = 'cancel:$reason';
    setState(() => cancelling = true);
    await step(() async {
      final answer = await widget.api.liveCancel(
        order.id,
        reason: reason,
        key: keyFor(action),
      );
      done(action);
      if (mounted) askedSupport = answer['needsSupport'] == true;
    });
    if (mounted) setState(() => cancelling = false);
  }

  Future<void> confirmReceipt() => step(() async {
    await widget.api.liveReceipt(
      order.id,
      confirmed: true,
      key: keyFor('receipt'),
    );
    done('receipt');
    confirmed = true;
  });

  Future<void> reportProblem() async {
    final note = await _askReason(
      context,
      title: tr('في مشكلة في الطلب'),
      about: title,
      label: tr('إيه اللي ناقص أو غلط؟'),
      keep: tr('رجوع'),
      send: tr('إرسال'),
    );
    if (note == null || note.isEmpty) return;
    await step(() async {
      await widget.api.liveReceipt(
        order.id,
        confirmed: false,
        note: note,
        key: keyFor('receipt'),
      );
      done('receipt');
    });
  }

  Future<void> openReturn() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => LiveReturnScreen(api: widget.api, orderId: order.id),
      ),
    );
    await widget.onChanged();
  }

  /// What the customer has to know or to answer before anything else.
  List<Widget> get now => [
    if (error != null) Notice(key: refusal, error!),
    if (order.isScheduled)
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Padding(
            padding: EdgeInsets.only(top: 2),
            child: Icon(Icons.schedule, size: 18, color: tayarakMuted),
          ),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              scheduledLabel(order.scheduledDay!, order.scheduledTime!),
              style: const TextStyle(
                fontSize: 13.5,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    if (order.scheduleIssue == 'STOCK_UNAVAILABLE')
      Notice(
        tr(
          'منتج في طلبك خلص قبل الميعاد، فالطلب واقف. خدمة العملاء هتكلمك، وتقدر تلغيه.',
        ),
        tone: Tone.warning,
      ),
    if (order.pickup case final pickup?)
      PickupCard(
        pickup: pickup,
        orderStatus: order.status,
        toPayPiasters: order.toPayPiasters,
        openMap: widget.openMap,
      ),
    for (final change in order.waiting)
      SubstitutionCard(
        change: change,
        newTotalPiasters: order.toPayPiasters + change.differencePiasters,
        busy: busy,
        onAnswer: (approve) => answer(change, approve),
      ),
    if (awaitingReceipt) ...[
      Text(
        tr('وصلك الطلب كله؟'),
        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
      ),
      const SizedBox(height: 8),
      ButtonRow(
        children: [
          FilledButton(
            onPressed: busy ? null : confirmReceipt,
            child: Text(tr('استلمت طلبي كله')),
          ),
          OutlinedButton(
            onPressed: busy ? null : reportProblem,
            child: Text(tr('في مشكلة')),
          ),
        ],
      ),
    ] else if (order.status == 'DELIVERED')
      Notice(tr('أكّدت إنك استلمت طلبك كله.'), tone: Tone.success),
    if (widget.rider case final rider?)
      Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: rider),
  ];

  /// The shops whose goods come, then any that refused its part.
  List<LiveShop> get shops {
    final billed = order.billed.toList();
    return [...billed, ...order.shops.where((s) => !billed.contains(s))];
  }

  /// Every shop with its goods and their prices, and what changed in them.
  List<Widget> get goods => [
    for (final s in shops) ...[
      if (s != shops.first) const Divider(height: 25),
      Row(
        children: [
          const PicBox(icon: Icons.storefront_outlined, size: 40, radius: 12),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              isolate(s.name),
              style: const TextStyle(
                fontSize: 15.5,
                height: 1.4,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          // One shop's state is the order's own, in big words above.
          if (order.shops.length > 1) ...[
            const SizedBox(width: 8),
            ConstrainedBox(
              // It may wrap inside its own share of the row at large text sizes.
              constraints: BoxConstraints(
                maxWidth: MediaQuery.sizeOf(context).width * 0.38,
              ),
              child: StatusChip(order.shopState(s)),
            ),
          ],
        ],
      ),
      if (s.lines.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: OrderLinesList(
            lines: s.lines,
            refused: !order.billed.contains(s),
            onInvoice: (id) => showInvoice(context, widget.api, id),
            // Owner, 17 December 2026: an item can leave the order while the shop still prepares it.
            onRemove: open && s.canRemoveItems && !busy
                ? (line) => removeLine(s, line)
                : null,
          ),
        ),
    ],
    for (final change in order.substitutions.where((c) => !c.needsCustomer))
      Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Text(
          '${change.kind == 'REPLACE' ? tr('{new} بدل {old}', {'old': isolate(change.oldName), 'new': isolate(change.newName ?? '')}) : tr('{name}: ناقص {qty}', {'name': isolate(change.oldName), 'qty': change.missingQty})} • ${substitutionStatusLabels[change.status]}',
          style: const TextStyle(color: tayarakMuted, fontSize: 13),
        ),
      ),
  ];

  /// The bill: each shop's goods, the delivery on its own line, then the one sentence about the cash.
  List<Widget> get bill => [
    for (final s in order.billed) ...[
      KvRow(
        order.shops.length == 1 ? tr('المنتجات') : isolate(s.name),
        egp(s.goodsPiasters),
      ),
      if (s.discountPiasters > 0)
        Text(
          tr('بعد خصم المحل {amount}', {'amount': egp(s.discountPiasters)}),
          style: const TextStyle(
            color: successInk,
            fontSize: 12.5,
            fontWeight: FontWeight.w700,
          ),
        ),
    ],
    if (!order.isPickup &&
        !['CANCELLED', 'CANCELLATION_REQUESTED'].contains(order.status))
      KvRow(tr('التوصيل'), egp(order.feePiasters)),
    const DashedLine(space: 6),
    TotalLine(amountLine, amount: egp(order.toPayPiasters)),
    Text(
      '${tr('طلب رقم {code}', {'code': isolate(orderCode(order.id))})} • ${cairoMoment(order.createdAt)}',
      style: const TextStyle(color: tayarakMuted, fontSize: 12.5, height: 1.6),
    ),
  ];

  /// What the customer can still do with the order, as plain rows.
  List<Widget> get rows => [
    ...widget.links,
    if (open && order.canReschedule)
      LinkTile(
        icon: Icons.schedule,
        title: tr('غيّر الميعاد'),
        onTap: busy ? null : reschedule,
      ),
    if (order.deliveryPhotos.isNotEmpty)
      PhotoRow(
        api: widget.api,
        photos: order.deliveryPhotos,
        title: tr('صور التسليم من المندوب'),
      ),
    if (order.returnsOpen)
      LinkTile(
        icon: Icons.assignment_return_outlined,
        title: tr('رجّع منتجات'),
        onTap: openReturn,
      ),
    // Owner, 16 December 2026: the shop and the Rider together; the Rider's opens once a Rider took it.
    if (order.chatAvailable)
      ..._customerContact(
        context,
        widget.api,
        orderId: order.id,
        shops: [
          for (final shop in order.shops.where(
            (s) => !['CANCELLED', 'RETURNED'].contains(s.status),
          ))
            (id: shop.id, name: shop.name),
        ],
        pickup: order.isPickup,
        riderAssigned: order.riderAssigned,
      ),
    _supportLink(
      context,
      widget.api,
      orderId: order.id,
      title: tr('محتاج مساعدة في الطلب؟'),
    ),
  ];

  /// The end of the page: the cancellation, or why it is not here.
  Widget? get ending {
    if (!open) return null;
    if (pickedUp && askedSupport) {
      return Notice(
        tr(
          'طلب الإلغاء اتبعت للدعم. الطلب مكمّل لحد ما الدعم يرد عليك، ومفيش فلوس اتحركت.',
        ),
        tone: Tone.info,
      );
    }
    if (!pickedUp && !order.canCancel) {
      return order.isPickup
          ? Notice(
              tr(
                'المحل قبل طلبك وبيجهّزه. لو عايز تلغي، كلّم المحل أو خدمة العملاء.',
              ),
              tone: Tone.info,
            )
          : null;
    }
    return OutlinedButton.icon(
      style: OutlinedButton.styleFrom(
        foregroundColor: tayarakDeepRed,
        side: const BorderSide(color: tayarakRed, width: 1.5),
        minimumSize: const Size.fromHeight(52),
      ),
      onPressed: busy
          ? null
          : pickedUp
          ? askSupportToCancel
          : cancel,
      icon: cancelling
          ? const SizedBox.square(
              dimension: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : const Icon(Icons.close_rounded, size: 20),
      label: Text(pickedUp ? tr('اطلب إلغاء من الدعم') : tr('إلغاء الطلب')),
    );
  }

  @override
  Widget build(BuildContext context) {
    final asked = now;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (asked.isNotEmpty) const SizedBox(height: 14),
        ...asked,
        for (final group in [goods, bill, rows])
          if (group.isNotEmpty) ...[const Band(), ...group],
        if (ending case final end?)
          Padding(padding: const EdgeInsets.only(top: 12), child: end),
      ],
    );
  }
}

/// One «أكّد الطلب» exactly as it was sent. The service keeps one order for one [key], so the same confirmation sent
/// again never makes a second order: its answer is the order it made the first time, or a refusal.
class SentCheckout {
  const SentCheckout({
    required this.key,
    required this.cartVersion,
    this.quoteId,
    this.scheduledFor,
    this.pickup = false,
    this.preference,
    this.promotionCode,
  });
  final String key;
  final int cartVersion;
  final String? quoteId, scheduledFor, preference, promotionCode;
  final bool pickup;

  /// The order's id. When there is none: [refused] says that no order came of this confirmation, and [unanswered] that
  /// nobody can tell, because no answer came or it was not the service's own. A request that was only held back (too
  /// many at once) says neither.
  Future<String> send(
    TayarakApi api, {
    VoidCallback? refused,
    VoidCallback? unanswered,
  }) async {
    try {
      final id = await api.liveCheckout(
        cartVersion: cartVersion,
        quoteId: quoteId,
        scheduledFor: scheduledFor,
        pickup: pickup,
        key: key,
        substitutionPreference: preference,
        promotionCode: promotionCode,
      );
      if (promotionCode != null) ChosenPromotion.forget(api);
      return id;
    } on ApiException catch (e) {
      if (e.status == 0 || e.status >= 500) {
        unanswered?.call();
      } else if (e.status != 429) {
        refused?.call();
      }
      rethrow;
    }
  }
}

/// Places a real cash-on-delivery order: a saved address, a vehicle, a real price, then one confirmation.
class LiveCheckoutScreen extends StatefulWidget {
  const LiveCheckoutScreen({
    super.key,
    required this.api,
    required this.cart,
    this.addAddress,
    this.editAddress,
    this.pickupAvailable = false,
    this.promotionCodes = false,
    this.vehicles,
    this.online,
    this.items,
    this.title,
    this.actions,
    this.settling = false,
    this.onPlaced,
    this.onStale,
    this.onUnanswered,
    this.onRefused,
  });
  final TayarakApi api;
  final Cart cart;

  /// The cart and the confirmation on one screen (owner, 18 December 2026: «خليها شاشة واحدة فيها كل حاجة»): the app's
  /// own editable cart lines, shown in place of the read-only list. A new [cart] version asks the price again.
  final Widget? items;

  /// The screen's title and app bar actions; «تأكيد الطلب» when it is not the cart.
  final String? title;
  final List<Widget>? actions;

  /// The cart is still saving a quantity change: the order waits for it.
  final bool settling;

  /// Called with the new order's id instead of closing the screen (when this screen is the cart itself).
  final ValueChanged<String>? onPlaced;

  /// The service refused because the cart or its prices moved (409): the app reads its cart again and gives the new one
  /// as [cart].
  final Future<void> Function()? onStale;

  /// A confirmation that got no answer: the service may have made the order. The app keeps it, and sends the same one
  /// again when it finds the cart empty.
  final ValueChanged<SentCheckout>? onUnanswered;

  /// A confirmation that the service refused: no order came of it.
  final ValueChanged<SentCheckout>? onRefused;

  /// The region takes discount codes on real orders (LiveRegionStatus.promotionCodes): a code field shows under the
  /// price. Only a product discount a shop funds is accepted; the server checks it again with the order.
  final bool promotionCodes;

  /// The vehicles the region can price (LiveRegionStatus.vehicles); null offers every vehicle.
  final List<String>? vehicles;

  /// The vehicles with a Rider online now (LiveRegionStatus.online); null when it is not known.
  final Set<String>? online;

  /// «استلام من المحل» is switched on in the cart's region (LiveRegionStatus.pickup). Off by default.
  final bool pickupAvailable;

  /// Opens the app's own address form and returns the saved address id, or null when the customer went back
  /// (QA 1.0.0 B5: checkout used to dead-end when no address was saved).
  final Future<String?> Function(BuildContext context)? addAddress;

  /// Opens the app's address form on [address]; the saved address id, or null when the customer went back.
  final Future<String?> Function(BuildContext context, CustomerAddress address)?
  editAddress;
  @override
  State<LiveCheckoutScreen> createState() => _LiveCheckoutScreenState();
}

class _LiveCheckoutScreenState extends State<LiveCheckoutScreen>
    with _LiveWork {
  List<CustomerAddress>? places;
  CustomerAddress? place;
  late String vehicle = offered.keys.firstOrNull ?? liveVehicles.keys.first;

  /// Only vehicles the region can price (QA 2026-12-17), in the usual order.
  Map<String, String> get offered => {
    for (final v in liveVehicles.entries)
      if (widget.vehicles == null || widget.vehicles!.contains(v.key))
        v.key: v.value,
  };
  String preference = 'CONTACT_ME';
  LiveQuote? quote;

  /// Scheduled orders (F10.7): "pick a time" chosen, and the slot.
  bool later = false;
  String? slot;

  /// «هستلم من المحل بنفسي»: no address, no delivery price, the shop is paid at pickup.
  bool pickup = false;

  /// A usable discount code (checked with `live: true`), or null.
  PromotionPreview? promotion;

  /// Pickup is only for a cart from one shop branch.
  int get shopCount => widget.cart.shops().length;
  bool get oneShop => shopCount == 1;
  bool get canPickup => widget.pickupAvailable && oneShop;

  /// The customer collects this order at the shop.
  bool get collecting => pickup && canPickup;

  @override
  void initState() {
    super.initState();
    // The delivery price shows with the goods at once (owner, 16 December 2026): no «احسب سعر التوصيل» first.
    start();
  }

  /// The saved addresses, then the price; again from «جرّب تاني» when they did not load.
  Future<void> start() async {
    await work(() => readPlaces());
    await price();
  }

  /// Another cart (a quantity changed on this same screen): the old price is for other goods, so it is asked again.
  @override
  void didUpdateWidget(LiveCheckoutScreen old) {
    super.didUpdateWidget(old);
    // The region stopped offering the chosen vehicle.
    final gone = offered.isNotEmpty && !offered.containsKey(vehicle);
    if (gone) vehicle = offered.keys.first;
    if (gone || old.cart.version != widget.cart.version) {
      setState(() {
        quote = null;
        promotion = null;
      });
      if (!collecting && !widget.settling) priceSoon();
    } else if (old.settling && !widget.settling && quote == null) {
      priceSoon();
    }
    // A cart that was read again («تحديث السلة») also tries the addresses that did not load.
    if (places == null && !identical(old.cart, widget.cart)) start();
  }

  @override
  void dispose() {
    _soon?.cancel();
    super.dispose();
  }

  /// Leaves with the new order: to the cart's own next screen, or back to the cart.
  void placed(String id) {
    if (!mounted) return;
    if (widget.onPlaced case final onPlaced?) return onPlaced(id);
    Navigator.pop(context, id);
  }

  /// The saved addresses; [chosen] (a new one) is selected when it is there, otherwise the first.
  Future<void> readPlaces([String? chosen]) async {
    final rows = await widget.api.addresses();
    if (mounted) {
      setState(() {
        places = rows;
        place =
            rows.where((p) => p.id == chosen).firstOrNull ??
            rows.where((p) => p.id == place?.id).firstOrNull ??
            rows.firstOrNull;
        quote = null;
      });
    }
  }

  /// The address form, then back here with the new address selected.
  Future<void> newPlace() async {
    final id = await widget.addAddress!(context);
    if (id == null || !mounted) return;
    await work(() => readPlaces(id));
    await price();
  }

  /// The chosen address in the form, then back here with it still chosen.
  Future<void> editPlace() async {
    final current = place;
    if (current == null || widget.editAddress == null) return;
    final id = await widget.editAddress!(context, current);
    if (id == null || !mounted) return;
    await work(() => readPlaces(id));
    await price();
  }

  /// Removes a saved address after the customer confirms it.
  Future<void> removePlace() async {
    final current = place;
    if (current == null) return;
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('تمسح العنوان ده؟')),
        content: Text(current.text),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('لا')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('امسحه')),
          ),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    await work(() async {
      await widget.api.removeAddress(current.id);
      // Gone from the page at once: when the read below fails, another address or a new one can still be chosen.
      if (mounted) {
        setState(() {
          places = [
            for (final p in places!)
              if (p.id != current.id) p,
          ];
          place = places!.firstOrNull;
          quote = null;
        });
      }
      await readPlaces();
    });
    await price();
  }

  /// Another saved address, from the same sheet every choice in the app opens.
  Future<void> choosePlace() async {
    final picked = await showSelectSheet<String>(
      context,
      title: tr('هنوصّل فين؟'),
      options: [for (final p in places!) SelectOption(p.id, p.text)],
      selected: place?.id,
    );
    if (picked == null || !mounted || picked.value == place?.id) return;
    setState(() {
      place = places!.firstWhere((p) => p.id == picked.value);
      quote = null;
    });
    await price();
  }

  /// A row of the checkout: a soft green picture box, a small label, the value, and what can be done with it.
  Widget _row({
    required IconData icon,
    required Color iconColor,
    required String label,
    required String value,
    Widget? trailing,
    Key? key,
  }) => Padding(
    key: key,
    padding: const EdgeInsets.symmetric(vertical: 6),
    child: Row(
      children: [
        PicBox(icon: icon, size: 50, fill: successSoft, color: iconColor),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: const TextStyle(
                  color: tayarakMuted,
                  fontSize: 12,
                  height: 1.5,
                ),
              ),
              Text(
                value,
                style: const TextStyle(
                  fontSize: 14.5,
                  height: 1.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ),
        if (trailing != null) ...[const SizedBox(width: 4), trailing],
      ],
    ),
  );

  /// «هنوصّل فين؟»: the chosen address on one row, «غيّر» for the others; edit, add and remove on one line under it.
  Widget placePicker() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      _row(
        key: ValueKey('place:${place?.id}:${places!.length}'),
        icon: Icons.location_on,
        iconColor: tayarakRed,
        label: tr('هنوصّل فين؟'),
        value: place?.text ?? tr('اختار عنوان'),
        trailing: places!.length > 1
            ? TextButton(
                onPressed: busy ? null : choosePlace,
                child: Text(tr('غيّر')),
              )
            : null,
      ),
      Wrap(
        spacing: 4,
        children: [
          if (widget.editAddress != null && place != null)
            TextButton.icon(
              style: TextButton.styleFrom(foregroundColor: tayarakInk),
              onPressed: busy ? null : editPlace,
              icon: const Icon(Icons.edit_location_alt_outlined, size: 20),
              label: Text(tr('تعديل')),
            ),
          if (widget.addAddress != null)
            TextButton.icon(
              style: TextButton.styleFrom(foregroundColor: tayarakInk),
              onPressed: busy ? null : newPlace,
              icon: const Icon(Icons.add_location_alt_outlined, size: 20),
              label: Text(tr('عنوان جديد')),
            ),
          if (place != null)
            TextButton.icon(
              style: TextButton.styleFrom(foregroundColor: tayarakMuted),
              onPressed: busy ? null : removePlace,
              icon: const Icon(Icons.delete_outline, size: 20),
              label: Text(tr('مسح')),
            ),
        ],
      ),
    ],
  );

  /// «نوصّل بإيه؟» as pills side by side.
  Widget vehiclePicker() => offered.isEmpty
      ? Notice(
          tr('التوصيل لسه مش متاح في منطقتك. جرّب تاني بعد شوية.'),
          tone: Tone.warning,
        )
      : Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            GroupTitle(tr('نوصّل بإيه؟'), small: true),
            VehicleChoice(
              vehicles: [...offered.keys],
              chosen: vehicle,
              online: widget.online,
              onChosen: busy
                  ? null
                  : (chosen) {
                      setState(() {
                        vehicle = chosen;
                        quote = null;
                      });
                      price();
                    },
            ),
          ],
        );

  bool _again = false, _opened = false;
  Timer? _soon;

  /// The price is on its way, or about to be asked.
  bool get pricing => busy || _soon != null;

  /// Asks the price a moment after the last cart change: a customer who sets several quantities asks one price, and the
  /// service gives only so many a minute.
  void priceSoon() {
    _soon?.cancel();
    setState(() {
      _soon = Timer(const Duration(milliseconds: 600), price);
    });
  }

  /// Asks the delivery price for the chosen address and vehicle as soon as both are known, and again after either
  /// changes. A change while a price is on its way asks once more when it arrives; an old answer is never shown.
  Future<void> price() async {
    if (!mounted) return;
    if (_soon != null) {
      _soon!.cancel();
      setState(() => _soon = null);
    }
    if (busy) {
      _again = true;
      return;
    }
    final at = place, chosen = vehicle, cart = widget.cart.version;
    if (at == null ||
        collecting ||
        quote != null ||
        widget.settling ||
        offered.isEmpty) {
      return;
    }
    _again = false;
    bool current() =>
        !collecting &&
        place?.id == at.id &&
        place?.version == at.version &&
        vehicle == chosen &&
        widget.cart.version == cart;
    var refused = false;
    await work(() async {
      if (!_opened) {
        _opened = true;
        unawaited(widget.api.funnelEvent(FunnelStep.checkoutOpened));
      }
      // Everything the price is for: a key is used again only for the very same question.
      final action = 'quote:$cart:${at.id}:${at.version}:$chosen';
      try {
        final value = await widget.api.liveQuote(
          cartVersion: cart,
          vehicle: chosen,
          destination: at,
          key: keyFor(action),
        );
        done(action);
        if (mounted && current()) setState(() => quote = value);
      } on ApiException catch (e) {
        refused = e.status == 409;
        rethrow;
      }
    });
    // The cart changed again meanwhile: its price is asked in a moment, with the last change.
    if (!mounted || _soon != null) return;
    if (_again || !current()) return price();
    if (refused) await widget.onStale?.call();
  }

  /// Sends the order. When the service refuses it as it stands (409: a price or stock that moved, a shop that closed),
  /// the cart and the price are asked again and the reason stays, so the next tap never sends the same dead price.
  Future<void> _place(Future<void> Function() send) async {
    var refused = false;
    await work(() async {
      try {
        await send();
      } on ApiException catch (e) {
        refused = e.status == 409;
        rethrow;
      }
    });
    if (!refused || !mounted) return;
    final reason = error;
    setState(() => quote = null);
    await widget.onStale?.call();
    // The cart that was just read reaches this screen with the next frame.
    await WidgetsBinding.instance.endOfFrame;
    if (!mounted) return;
    await price();
    if (mounted && error == null) setState(() => error = reason);
  }

  /// Sends [checkout]; the app hears when no order came of it, or when nobody can tell.
  Future<String> _confirm(SentCheckout checkout) => checkout.send(
    widget.api,
    refused: () => widget.onRefused?.call(checkout),
    unanswered: () => widget.onUnanswered?.call(checkout),
  );

  Future<void> orderPickup() => _place(() async {
    unawaited(widget.api.funnelEvent(FunnelStep.checkoutOpened));
    final action = 'order:pickup:${widget.cart.version}:$preference';
    final id = await _confirm(
      SentCheckout(
        key: keyFor(action),
        cartVersion: widget.cart.version,
        pickup: true,
        preference: preference,
      ),
    );
    done(action);
    placed(id);
  });

  /// The choice between delivery and «استلام من المحل», shown only where the region has pickup on.
  Widget fulfilmentChoice() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      GroupTitle(tr('هتستلم إزاي؟')),
      RadioGroup<bool>(
        groupValue: collecting,
        onChanged: (v) {
          if (busy || v == null) return;
          setState(() {
            pickup = v && canPickup;
            quote = null;
          });
          price();
        },
        child: Column(
          children: [
            RadioListTile<bool>(
              value: false,
              contentPadding: EdgeInsets.zero,
              title: Text(
                tr('توصيل لحد البيت'),
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            const Divider(height: 1),
            RadioListTile<bool>(
              value: true,
              enabled: canPickup,
              contentPadding: EdgeInsets.zero,
              title: Text(
                tr('هستلم من المحل بنفسي'),
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
              subtitle: Text(
                canPickup
                    ? tr('من غير توصيل. تدفع للمحل كاش لما تستلم.')
                    : tr(
                        'الاستلام من المحل متاح بس لما الطلب كله من محل واحد.',
                      ),
                style: const TextStyle(fontSize: 12.5),
              ),
            ),
          ],
        ),
      ),
    ],
  );

  /// A delivery price lives a few minutes (the region's quote time). One that ran out, or is about to, is asked again
  /// before the order is sent, so «أكّد الطلب» never keeps sending a dead price (review, 2026-12-17).
  Future<void> order() async {
    if (quote != null &&
        quote!.expiresAt.isBefore(
          serviceNow().add(const Duration(seconds: 20)),
        )) {
      setState(() => quote = null);
      await price();
      if (mounted && quote != null) {
        ScaffoldMessenger.maybeOf(context)?.showSnackBar(
          SnackBar(content: Text(tr('حدّثنا سعر التوصيل. راجعه وأكّد تاني.'))),
        );
      }
      return;
    }
    await _send();
  }

  Future<void> _send() => _place(() async {
    final code = promotion?.code, at = place;
    final action =
        'order:${quote!.id}:${slot ?? 'now'}:$preference:${code ?? ''}';
    final id = await _confirm(
      SentCheckout(
        key: keyFor(action),
        cartVersion: widget.cart.version,
        quoteId: quote!.id,
        scheduledFor: later ? slot : null,
        preference: preference,
        promotionCode: code,
      ),
    );
    done(action);
    // Chosen first next time. The order exists already, so a failure here changes nothing.
    if (at != null) {
      unawaited(widget.api.addressUsed(at.id).catchError((Object _) {}));
    }
    placed(id);
  });

  /// What the customer is ordering, line by line, so the order is clear before any price.
  Widget orderLines() {
    final shops = widget.cart.shops();
    // At a large text size the price goes under the name, so the line never runs out of width.
    final big = MediaQuery.textScalerOf(context).scale(14) > 19;
    Widget cost(CartLine line) => Text(
      egp(line.qty * line.observedPiasters),
      style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final shop in shops) ...[
          Padding(
            padding: EdgeInsets.only(
              top: shop == shops.first ? 0 : 10,
              bottom: 4,
            ),
            child: Row(
              children: [
                const PicBox(
                  icon: Icons.storefront_outlined,
                  size: 32,
                  radius: 9,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    shop.title,
                    style: const TextStyle(
                      fontSize: 15,
                      height: 1.5,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
          ),
          for (final invoice in shop.invoices)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: KvRow(
                tr('فاتورة {number} • {medicines}', {
                  'number': isolate(invoice.number),
                  'medicines': medicinesText(invoice.medicineCount),
                }),
                egp(invoice.totalPiasters),
              ),
            ),
          for (final line in shop.lines)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    constraints: const BoxConstraints(minWidth: 34),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 7,
                      vertical: 2,
                    ),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: tayarakCanvas,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    child: Text(
                      '${line.qty}×',
                      textDirection: TextDirection.ltr,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 12.5,
                        height: 1.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          line.name,
                          style: const TextStyle(
                            fontSize: 14,
                            height: 1.5,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        if (line.options.isNotEmpty)
                          Text(
                            [for (final o in line.options) o.name].join(' • '),
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 12,
                              height: 1.5,
                            ),
                          ),
                        if (big) cost(line),
                      ],
                    ),
                  ),
                  if (!big) ...[const SizedBox(width: 10), cost(line)],
                ],
              ),
            ),
        ],
      ],
    );
  }

  /// What is handed over at the door, with the discount already off it.
  int get toPay =>
      quote!.totalPiasters - (promotion?.goodsDiscountPiasters ?? 0);

  /// Goods, delivery and the cash to hand over, once the price is known.
  Widget priceCard() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      KvRow(tr('المنتجات'), egp(quote!.goodsPiasters)),
      if (promotion case final p?)
        KvRow(
          key: const ValueKey('live-promotion-discount'),
          tr('خصم المحل بالكود {code}', {'code': isolate(p.code ?? '')}),
          '− ${egp(p.goodsDiscountPiasters)}',
          color: successInk,
        ),
      KvRow(tr('التوصيل'), egp(quote!.feePiasters)),
      const DashedLine(space: 6),
      TotalLine(
        tr('هتدفع عند الاستلام {amount}', {'amount': egp(toPay)}),
        amount: egp(toPay),
      ),
    ],
  );

  /// The label of the one red button, with the cash it means beside it.
  Widget _confirmLabel(String label, int piasters) => Wrap(
    alignment: WrapAlignment.center,
    crossAxisAlignment: WrapCrossAlignment.center,
    spacing: 8,
    children: [
      Text(label),
      const ExcludeSemantics(child: Text('•')),
      Text(egp(piasters)),
    ],
  );

  /// The red button's bar. Why the last step was refused is said right above the button that was tapped: the top of the
  /// page is off the screen by then. A line that needs a decision first is why the button is off.
  Widget _bar({required Widget child, String? note}) {
    final review = widget.settling && widget.cart.needsReview;
    return BottomBar(
      note: review
          ? tr('في منتج في السلة محتاج مراجعة الأول.')
          : error == null
          ? note
          : null,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // At a large text size a long reason scrolls instead of covering the page.
          if (error != null)
            ConstrainedBox(
              constraints: BoxConstraints(
                maxHeight: MediaQuery.sizeOf(context).height * .3,
              ),
              child: SingleChildScrollView(child: Notice(error!)),
            ),
          child,
        ],
      ),
    );
  }

  /// The one next step, always at the bottom of the screen.
  Widget? nextStep() {
    if (collecting) {
      return _bar(
        child: FilledButton(
          onPressed: busy || widget.settling ? null : orderPickup,
          child: _confirmLabel(tr('أكّد الطلب'), widget.cart.totalPiasters),
        ),
      );
    }
    if (places == null) {
      return busy
          ? null
          : _bar(
              child: FilledButton(
                onPressed: start,
                child: Text(tr('جرّب تاني')),
              ),
            );
    }
    if (places!.isEmpty) return null;
    if (quote == null) {
      return _bar(
        child: FilledButton(
          onPressed:
              pricing || place == null || widget.settling || offered.isEmpty
              ? null
              : price,
          child: Text(
            pricing && place != null
                ? tr('بنحسب سعر التوصيل…')
                : tr('احسب سعر التوصيل'),
          ),
        ),
      );
    }
    return _bar(
      note: shopsAnswerFirst(shopCount),
      child: FilledButton(
        onPressed: busy || widget.settling || (later && slot == null)
            ? null
            : order,
        child: _confirmLabel(
          later ? tr('أكّد الطلب في الميعاد ده') : tr('أكّد الطلب'),
          toPay,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bar = nextStep();
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: widget.title ?? tr('تأكيد الطلب'),
        actions: widget.actions ?? const [],
      ),
      bottomNavigationBar: bar,
      body: PageBody(
        children: [
          if (pricing)
            LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
          if (error != null && bar == null) Notice(error!),
          if (widget.items case final items?)
            items
          else if (!widget.cart.isEmpty)
            orderLines(),
          if (widget.items != null || !widget.cart.isEmpty) const Band(),
          if (widget.pickupAvailable) ...[fulfilmentChoice(), const Band()],
          if (collecting) ...[
            _row(
              icon: Icons.storefront_outlined,
              iconColor: successInk,
              label: tr('استلام من المحل'),
              value: tr('هتستلم من {shop}', {
                'shop': isolate(widget.cart.shops().first.title),
              }),
            ),
            Text(
              tr(
                'المحل هيقولك هيبقى جاهز إمتى لما يقبل الطلب، وهتلاقي عنوانه والخريطة في «طلباتك».',
              ),
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
            _row(
              icon: Icons.payments_outlined,
              iconColor: successInk,
              label: tr('الدفع'),
              value: tr(
                'هتدفع للمحل كاش لما تستلم طلبك: تمن المنتجات بس، من غير توصيل. مفيش دفع دلوقتي.',
              ),
            ),
            const Band(),
            TotalLine(
              tr('الإجمالي {amount}', {
                'amount': egp(widget.cart.totalPiasters),
              }),
              amount: egp(widget.cart.totalPiasters),
            ),
            const SizedBox(height: 14),
            SubstitutionPreferencePicker(
              value: preference,
              enabled: !busy,
              compact: true,
              onChanged: (v) => setState(() => preference = v),
            ),
          ],
          if (!collecting &&
              places != null &&
              places!.isEmpty &&
              widget.addAddress == null)
            Notice(tr('ضيف عنوان الأول من «عناويني».'), tone: Tone.warning),
          if (!collecting &&
              places != null &&
              places!.isEmpty &&
              widget.addAddress != null)
            Notice(
              tr('محتاجين عنوان نوصّل عليه.'),
              tone: Tone.warning,
              action: FilledButton.icon(
                style: FilledButton.styleFrom(minimumSize: const Size(48, 48)),
                onPressed: busy ? null : newPlace,
                icon: const Icon(Icons.add_location_alt_outlined),
                label: Text(tr('ضيف عنوان')),
              ),
            ),
          if (!collecting && places != null && places!.isNotEmpty) ...[
            placePicker(),
            vehiclePicker(),
            const SizedBox(height: 4),
            _row(
              icon: Icons.payments_outlined,
              iconColor: successInk,
              label: tr('الدفع'),
              value: tr('كاش للمندوب لما الطلب يوصلك. مفيش دفع دلوقتي.'),
              trailing: const ExcludeSemantics(
                child: Icon(Icons.check_circle, color: successInk),
              ),
            ),
            if (quote != null) ...[
              const Band(),
              priceCard(),
              if (widget.promotionCodes) ...[
                const SizedBox(height: 12),
                PromotionCodeField(
                  key: ValueKey('live-code-${quote!.id}'),
                  initialCode:
                      promotion?.code ?? ChosenPromotion.of(widget.api),
                  enabled: !busy,
                  preview: (code) => widget.api.promotionPreview(
                    code,
                    quoteId: quote!.id,
                    live: true,
                  ),
                  onChanged: (p) => setState(() => promotion = p),
                  onRemoved: () => ChosenPromotion.forget(widget.api),
                ),
              ],
              const Band(),
              SubstitutionPreferencePicker(
                value: preference,
                enabled: !busy,
                compact: true,
                onChanged: (v) => setState(() => preference = v),
              ),
              const SizedBox(height: 10),
              DeliveryTimeChoice(
                enabled: !busy,
                later: later,
                slot: slot,
                load: widget.api.cartSlots,
                onChanged: (choice) => setState(() {
                  later = choice.later;
                  slot = choice.slot;
                }),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

class _RescheduleSheet extends StatefulWidget {
  const _RescheduleSheet({required this.api, required this.order});
  final TayarakApi api;
  final LiveCustomerOrder order;
  @override
  State<_RescheduleSheet> createState() => _RescheduleSheetState();
}

class _RescheduleSheetState extends State<_RescheduleSheet> {
  SlotList? list;
  String? selected, error;

  @override
  void initState() {
    super.initState();
    widget.api
        .orderSlots(widget.order.id)
        .then((value) {
          if (mounted) setState(() => list = value);
        })
        .catchError((Object e) {
          if (mounted) {
            setState(
              () => error = e is ApiException
                  ? e.message
                  : tr('حصلت مشكلة. جرّب تاني.'),
            );
          }
        });
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    child: SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SheetGrab(),
          Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(
                    tr('اختار ميعاد تاني'),
                    style: const TextStyle(
                      fontSize: 20,
                      height: 1.4,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ),
              DiscButton(
                icon: Icons.close,
                tooltip: tr('إقفال'),
                onPressed: () => Navigator.pop(context),
              ),
            ],
          ),
          if (error != null) Notice(error!),
          if (list == null && error == null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: LinearProgressIndicator(
                semanticsLabel: tr('بنجيب المواعيد'),
              ),
            ),
          if (list != null && !list!.enabled)
            Notice(tr('تغيير الميعاد مش متاح دلوقتي.'), tone: Tone.info),
          if (list != null && list!.enabled)
            SlotPicker(
              slots: list!.slots,
              selected: selected,
              onChanged: (slot) => setState(() => selected = slot.startsAt),
            ),
          const SizedBox(height: 14),
          FilledButton(
            onPressed: selected == null
                ? null
                : () => Navigator.pop(context, selected),
            child: Text(tr('غيّر للميعاد ده')),
          ),
        ],
      ),
    ),
  );
}

/// A link to one order conversation, shown only while the server says chat is on.
Widget _chatLink(
  BuildContext context,
  TayarakApi api, {
  required String orderId,
  required String channel,
  required String title,
}) => LinkTile(
  icon: Icons.chat_bubble_outline,
  title: title,
  onTap: () => Navigator.push<void>(
    context,
    MaterialPageRoute(
      settings: chatRouteSettings,
      builder: (_) => ChatScreen(
        api: api,
        orderId: orderId,
        channel: channel,
        title: title,
      ),
    ),
  ),
);

/// «كلّم المحل» and «كلّم المندوب» side by side. With several shops, one button each, named. The Rider's button
/// stays off, with the reason under it, until a Rider took the order.
// ignore: unused_element
Widget _contactRow(
  BuildContext context,
  TayarakApi api, {
  required String orderId,
  required List<({String id, String name})> shops,
  required bool riderAssigned,
}) {
  void open(String channel, String title) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      settings: chatRouteSettings,
      builder: (_) => ChatScreen(
        api: api,
        orderId: orderId,
        channel: channel,
        title: title,
      ),
    ),
  );
  Widget button(String label, IconData icon, VoidCallback? onPressed) =>
      Expanded(
        child: OutlinedButton.icon(
          style: OutlinedButton.styleFrom(
            minimumSize: const Size(48, 48),
            padding: const EdgeInsets.symmetric(horizontal: 10),
          ),
          onPressed: onPressed,
          icon: Icon(icon, size: 20),
          label: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
        ),
      );
  final buttons = [
    for (final shop in shops)
      button(
        shops.length == 1
            ? tr('كلّم المحل')
            : tr('كلّم {shop}', {'shop': isolate(shop.name)}),
        Icons.storefront_outlined,
        () => open(
          shop.id,
          tr('كلّم المحل • {shop}', {'shop': isolate(shop.name)}),
        ),
      ),
    button(
      tr('كلّم المندوب'),
      Icons.delivery_dining_outlined,
      riderAssigned ? () => open('rider', tr('كلّم المندوب')) : null,
    ),
  ];
  return Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            for (var i = 0; i < buttons.length; i++) ...[
              if (i > 0) const SizedBox(width: 8),
              buttons[i],
            ],
          ],
        ),
        if (!riderAssigned)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              tr('«كلّم المندوب» بيفتح لما مندوب ياخد الطلب.'),
              style: const TextStyle(color: tayarakMuted, fontSize: 12),
            ),
          ),
      ],
    ),
  );
}

/// A support request about one order (the support desk links it to the order for staff).
Widget _supportLink(
  BuildContext context,
  TayarakApi api, {
  required String orderId,
  required String title,
}) => LinkTile(
  icon: Icons.support_agent,
  title: title,
  onTap: () => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => SupportRequestScreen(api: api, orderId: orderId),
    ),
  ),
);

// ---- The customer's side, design v5 (docs/design/v5, screens 8, 19 and 20). The helpers above are also the
// Rider's; these are only the customer's.

/// «كلّم المحل» and «كلّم المندوب» as rows. With several shops, one row each, named. The Rider's row stays off,
/// with the reason under it, until a Rider took the order; an order collected at the shop has no Rider at all.
List<Widget> _customerContact(
  BuildContext context,
  TayarakApi api, {
  required String orderId,
  required List<({String id, String name})> shops,
  required bool pickup,
  required bool riderAssigned,
}) {
  void open(String channel, String title) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      settings: chatRouteSettings,
      builder: (_) => ChatScreen(
        api: api,
        orderId: orderId,
        channel: channel,
        title: title,
      ),
    ),
  );
  return [
    for (final shop in shops)
      LinkTile(
        icon: Icons.storefront_outlined,
        title: shops.length == 1
            ? tr('كلّم المحل')
            : tr('كلّم {shop}', {'shop': isolate(shop.name)}),
        onTap: () => open(
          shop.id,
          tr('كلّم المحل • {shop}', {'shop': isolate(shop.name)}),
        ),
      ),
    if (!pickup)
      LinkTile(
        icon: Icons.delivery_dining_outlined,
        title: tr('كلّم المندوب'),
        subtitle: riderAssigned
            ? null
            : tr('«كلّم المندوب» بيفتح لما مندوب ياخد الطلب.'),
        onTap: riderAssigned ? () => open('rider', tr('كلّم المندوب')) : null,
      ),
  ];
}

/// The sheet that asks the customer to write why (a cancellation, a problem): a heading with a round close button,
/// which order it is, the box to write in, the rule in a grey strip, and two buttons side by side. Returns what
/// was written, or null when the customer went back.
Future<String?> _askReason(
  BuildContext context, {
  required String title,
  required String about,
  required String label,
  required String keep,
  required String send,
  String? rule,
}) => showModalBottomSheet<String>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  builder: (context) => _ReasonSheet(
    title: title,
    about: about,
    label: label,
    keep: keep,
    send: send,
    rule: rule,
  ),
);

class _ReasonSheet extends StatefulWidget {
  const _ReasonSheet({
    required this.title,
    required this.about,
    required this.label,
    required this.keep,
    required this.send,
    this.rule,
  });
  final String title, about, label, keep, send;
  final String? rule;
  @override
  State<_ReasonSheet> createState() => _ReasonSheetState();
}

class _ReasonSheetState extends State<_ReasonSheet> {
  final field = TextEditingController();
  bool missing = false;

  @override
  void dispose() {
    field.dispose();
    super.dispose();
  }

  void send() {
    final text = field.text.trim();
    if (text.isEmpty) return setState(() => missing = true);
    Navigator.pop(context, text);
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SheetGrab(),
          Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(
                    widget.title,
                    style: const TextStyle(
                      fontSize: 20,
                      height: 1.4,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ),
              DiscButton(
                icon: Icons.close,
                tooltip: tr('إقفال'),
                onPressed: () => Navigator.pop(context),
              ),
            ],
          ),
          Text(
            widget.about,
            style: const TextStyle(color: tayarakMuted, fontSize: 13),
          ),
          const SizedBox(height: 14),
          TextField(
            controller: field,
            autofocus: true,
            maxLength: 500,
            buildCounter: lateCounter,
            minLines: 2,
            maxLines: 4,
            onChanged: (_) {
              if (missing) setState(() => missing = false);
            },
            decoration: InputDecoration(
              labelText: widget.label,
              alignLabelWithHint: true,
              errorText: missing ? tr('اكتب السبب الأول.') : null,
            ),
          ),
          if (widget.rule case final rule?) Hint(rule),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: FilledButton.tonal(
                  onPressed: () => Navigator.pop(context),
                  child: Text(widget.keep, textAlign: TextAlign.center),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: FilledButton(
                  onPressed: send,
                  child: Text(widget.send, textAlign: TextAlign.center),
                ),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}
