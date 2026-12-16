/// Personal ride (مشوار شخصي), the Rider's side (docs/production/PERSONAL_RIDE.md).
///
/// - [RideOfferCard]: a ride offered to this Rider: the two points, how far the pickup is, the fare and their share.
///   Nothing about the customer until they accept.
/// - [RiderRideCard]: the ride in hand, one clear step at a time: going to the pickup point → arrived → start with
///   the customer's four-digit code → end and confirm the cash fare.
/// - [RiderRideHistory]: finished and cancelled rides with what the Rider earned.
///
/// Every step is sent once with its own idempotency key; the service decides, and the screen shows what it says.
library;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

/// Runs a step with the page's busy state and error notice.
typedef RideStep = Future<void> Function(Future<void> Function() action);

String rideKm(int meters) => meters < 1000
    ? tr('{n} متر', {'n': meters})
    : tr('{n} كم', {'n': (meters / 1000).toStringAsFixed(1)});

String rideMin(int seconds) =>
    tr('{n} دقيقة', {'n': (seconds / 60).ceil().clamp(1, 9999)});

String _clock(DateTime instant) {
  final local = cairoClock(instant),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  return tr('{time} {period}', {
    'time': '$hour:${local.minute.toString().padLeft(2, '0')}',
    'period': local.hour < 12 ? tr('ص') : tr('م'),
  });
}

/// One place of the trip, with its coloured mark.
class _Place extends StatelessWidget {
  const _Place({required this.pickup, required this.point});
  final bool pickup;
  final RidePoint point;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 3),
          child: Icon(
            pickup ? Icons.trip_origin : Icons.location_on,
            size: 20,
            color: pickup ? const Color(0xFF0F5B3A) : const Color(0xFFD6001C),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                pickup ? tr('الركوب') : tr('الوجهة'),
                style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
              ),
              Text(
                point.text,
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}

Widget _fact(IconData icon, String label, String value) => Expanded(
  child: Column(
    children: [
      Icon(icon, color: tayarakRed, size: 22),
      Text(
        value,
        textAlign: TextAlign.center,
        style: const TextStyle(fontWeight: FontWeight.w900),
      ),
      Text(
        label,
        textAlign: TextAlign.center,
        style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
      ),
    ],
  ),
);

class RideOfferCard extends StatelessWidget {
  const RideOfferCard({
    super.key,
    required this.offer,
    required this.busy,
    required this.onAccept,
    required this.onReject,
  });
  final RideOffer offer;
  final bool busy;
  final VoidCallback onAccept, onReject;

  @override
  Widget build(BuildContext context) {
    final left = offer.expiresAt.difference(serviceNow()).inSeconds;
    final blocked = busy || left <= 0;
    return Card(
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: const BorderSide(color: tayarakGold, width: 2),
      ),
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
                Wrap(
                  spacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    const Icon(Icons.hail, color: tayarakRed),
                    Text(
                      tr('مشوار شخصي'),
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
                if (offer.untilAnswered)
                  StatusChip(tr('مستني ردك'), tone: Tone.info)
                else
                  StatusChip(
                    left > 0
                        ? tr('متبقي {seconds} ثانية', {'seconds': left})
                        : tr('العرض انتهى • حدّث القائمة'),
                    tone: left > 0 ? Tone.warning : Tone.neutral,
                  ),
              ],
            ),
            const SizedBox(height: 14),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _fact(
                  Icons.payments_outlined,
                  tr('نصيبك'),
                  egp(offer.earningsPiasters),
                ),
                _fact(
                  Icons.near_me_outlined,
                  tr('لنقطة الركوب'),
                  rideKm(offer.pickupMeters),
                ),
                if (offer.routeMeters != null)
                  _fact(
                    Icons.route_outlined,
                    tr('طول المشوار'),
                    rideKm(offer.routeMeters!),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            _Place(pickup: true, point: offer.pickup),
            _Place(pickup: false, point: offer.destination),
            const SizedBox(height: 4),
            Text(
              tr('العميل هيدفعلك {fare} كاش في الآخر.', {
                'fare': egp(offer.farePiasters),
              }),
              style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
            ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: blocked ? null : onAccept,
              child: Text(tr('قبول المشوار')),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: blocked ? null : onReject,
              child: Text(tr('رفض')),
            ),
          ],
        ),
      ),
    );
  }
}

/// The ride in hand: the next thing to do is the one big button.
class RiderRideCard extends StatefulWidget {
  const RiderRideCard({
    super.key,
    required this.api,
    required this.ride,
    required this.busy,
    required this.step,
    required this.reload,
  });
  final TayarakApi api;
  final RiderRide ride;
  final bool busy;
  final RideStep step;
  final Future<void> Function() reload;
  @override
  State<RiderRideCard> createState() => _RiderRideCardState();
}

class _RiderRideCardState extends State<RiderRideCard> {
  /// One key per step of this ride, kept until the step succeeds, so a lost answer is never sent twice.
  final keys = <String, String>{};
  String key(String step) => keys['${widget.ride.id}:$step'] ??= mutationKey();
  void done(String step) => keys.remove('${widget.ride.id}:$step');

  RiderRide get ride => widget.ride;

  Future<void> send(String step, Future<void> Function(String key) call) =>
      widget.step(() async {
        try {
          await call(key(step));
          done(step);
          HapticFeedback.mediumImpact();
        } on ApiException catch (e) {
          // Changed meanwhile (for example the customer cancelled): show what is true now, and still say why.
          if (e.status == 409) {
            done(step);
            await widget.reload();
          }
          rethrow;
        }
        await widget.reload();
      });

  Future<void> start() async {
    final code = await showDialog<String>(
      context: context,
      builder: (_) => const _CodeDialog(),
    );
    if (code == null || !mounted) return;
    // A different code is a different request.
    keys.remove('${ride.id}:start');
    await send('start', (k) => widget.api.startRide(ride.id, code, k));
  }

  Future<void> complete() async {
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('استلمت الأجرة؟')),
        content: Text(
          tr(
            'أكّد إن العميل دفعلك {fare} كاش. هيتسجل في حسابك ومعاه عمولة طيارك {commission}.',
            {
              'fare': egp(ride.farePiasters),
              'commission': egp(ride.commissionPiasters),
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('رجوع')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('استلمت {fare}', {'fare': egp(ride.farePiasters)})),
          ),
        ],
      ),
    );
    if (agreed != true || !mounted) return;
    await send(
      'complete',
      (k) => widget.api.completeRide(ride.id, ride.farePiasters, k),
    );
  }

  Future<void> release() async {
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => const _ReasonDialog(),
    );
    if (reason == null || !mounted) return;
    await send('release', (k) => widget.api.releaseRide(ride.id, reason, k));
  }

  Future<void> noShow() async {
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('العميل مجاش؟')),
        content: Text(tr('المشوار هيتقفل من غير أي فلوس، والعميل هيتبلغ.')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('هستنى شوية')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('اقفل المشوار')),
          ),
        ],
      ),
    );
    if (agreed != true || !mounted) return;
    await send('no-show', (k) => widget.api.rideNoShow(ride.id, k));
  }

  @override
  Widget build(BuildContext context) {
    final stage = ride.stage, busy = widget.busy;
    final (title, hint, icon) = switch (stage) {
      'ASSIGNED' => (
        tr('روح لنقطة الركوب'),
        tr('العميل مستنيك هناك.'),
        Icons.near_me_outlined,
      ),
      'ARRIVED' => (
        tr('خد كود البدء من العميل'),
        tr('اطلب منه الأربع أرقام اللي على موبايله، وابدأ بعدها.'),
        Icons.pin_outlined,
      ),
      _ => (
        tr('وصّل العميل للوجهة'),
        tr('في الآخر خد الأجرة كاش وأكّدها هنا.'),
        Icons.navigation_outlined,
      ),
    };
    final noShowFrom = ride.noShowFrom;
    final noShowReady =
        noShowFrom != null && !serviceNow().isBefore(noShowFrom.toUtc());
    return Card(
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: const BorderSide(color: tayarakRed, width: 2),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              runSpacing: 4,
              children: [
                Text(
                  tr('مشوار شخصي'),
                  style: const TextStyle(
                    color: tayarakMuted,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                if (ride.code.isNotEmpty) StatusChip('#${ride.code}'),
              ],
            ),
            const SizedBox(height: 6),
            Semantics(
              liveRegion: true,
              child: Row(
                children: [
                  CircleAvatar(
                    radius: 24,
                    backgroundColor: tayarakRed,
                    foregroundColor: Colors.white,
                    child: Icon(icon),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: const TextStyle(
                            fontSize: 19,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        Text(hint),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            _Steps(stage: stage),
            if (ride.customerName != null)
              Text(
                tr('العميل: {name}', {'name': isolate(ride.customerName!)}),
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
            _Place(pickup: true, point: ride.pickup),
            _Place(pickup: false, point: ride.destination),
            const Divider(height: 20),
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 12,
              runSpacing: 4,
              children: [
                Text(
                  tr('الأجرة كاش: {fare}', {'fare': egp(ride.farePiasters)}),
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
                Text(
                  tr('نصيبك: {amount}', {'amount': egp(ride.earningsPiasters)}),
                  style: const TextStyle(color: tayarakMuted),
                ),
              ],
            ),
            const SizedBox(height: 12),
            switch (stage) {
              'ASSIGNED' => FilledButton.icon(
                onPressed: busy
                    ? null
                    : () => send(
                        'arrived',
                        (k) => widget.api.rideArrived(ride.id, k),
                      ),
                icon: const Icon(Icons.flag_outlined),
                label: Text(tr('وصلت لنقطة الركوب')),
              ),
              'ARRIVED' => FilledButton.icon(
                onPressed: busy ? null : start,
                icon: const Icon(Icons.play_arrow_rounded),
                label: Text(tr('ابدأ المشوار بالكود')),
              ),
              _ => FilledButton.icon(
                onPressed: busy ? null : complete,
                icon: const Icon(Icons.task_alt_outlined),
                label: Text(
                  tr('وصلنا • استلمت {fare}', {'fare': egp(ride.farePiasters)}),
                ),
              ),
            },
            if (ride.chatAvailable) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () => Navigator.push<void>(
                  context,
                  MaterialPageRoute(
                    builder: (_) => ChatScreen(
                      api: widget.api,
                      orderId: ride.id,
                      channel: 'rider',
                      title: tr('العميل'),
                    ),
                  ),
                ),
                icon: const Icon(Icons.chat_bubble_outline),
                label: Text(tr('كلّم العميل')),
              ),
            ],
            if (stage == 'ARRIVED' && noShowFrom != null) ...[
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: busy || !noShowReady ? null : noShow,
                child: Text(
                  noShowReady
                      ? tr('العميل مجاش')
                      : tr('لو العميل مجاش تقدر تقفل الساعة {time}', {
                          'time': _clock(noShowFrom),
                        }),
                ),
              ),
            ],
            if (ride.canRelease)
              TextButton(
                onPressed: busy ? null : release,
                child: Text(tr('مش هقدر أكمّل المشوار ده')),
              ),
          ],
        ),
      ),
    );
  }
}

class _Steps extends StatelessWidget {
  const _Steps({required this.stage});
  final String stage;
  @override
  Widget build(BuildContext context) {
    const order = ['ASSIGNED', 'ARRIVED', 'STARTED'];
    final at = order.indexOf(stage);
    final labels = [tr('رايح'), tr('وصلت'), tr('في الطريق')];
    return Semantics(
      label: tr('الخطوة {n} من {total}: {name}', {
        'n': at + 1,
        'total': order.length,
        'name': labels[at < 0 ? 0 : at],
      }),
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(
          children: [
            for (var i = 0; i < order.length; i++)
              Expanded(
                child: Column(
                  children: [
                    Container(
                      height: 5,
                      margin: const EdgeInsets.symmetric(horizontal: 3),
                      decoration: BoxDecoration(
                        color: i <= at ? tayarakRed : tayarakLine,
                        borderRadius: BorderRadius.circular(99),
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      labels[i],
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: i == at ? FontWeight.w800 : FontWeight.w500,
                        color: i <= at ? tayarakInk : tayarakMuted,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Four digits, big, numbers only. Returns them or null.
class _CodeDialog extends StatefulWidget {
  const _CodeDialog();
  @override
  State<_CodeDialog> createState() => _CodeDialogState();
}

class _CodeDialogState extends State<_CodeDialog> {
  final code = TextEditingController();
  @override
  void dispose() {
    code.dispose();
    super.dispose();
  }

  bool get ready => RegExp(r'^\d{4}$').hasMatch(code.text);
  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(tr('كود البدء')),
    content: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(tr('اكتب الأربع أرقام اللي العميل هيقولهالك.')),
        const SizedBox(height: 12),
        Directionality(
          textDirection: TextDirection.ltr,
          child: TextField(
            controller: code,
            autofocus: true,
            keyboardType: TextInputType.number,
            textAlign: TextAlign.center,
            maxLength: 4,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            style: const TextStyle(
              fontSize: 30,
              letterSpacing: 14,
              fontWeight: FontWeight.w900,
            ),
            decoration: InputDecoration(
              labelText: tr('الكود'),
              counterText: '',
            ),
            onChanged: (_) => setState(() {}),
            onSubmitted: (_) {
              if (ready) Navigator.pop(context, code.text);
            },
          ),
        ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(tr('رجوع')),
      ),
      FilledButton(
        onPressed: ready ? () => Navigator.pop(context, code.text) : null,
        child: Text(tr('ابدأ المشوار')),
      ),
    ],
  );
}

/// Why the Rider gives the ride back. Returns the reason or null.
class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog();
  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  final reason = TextEditingController();
  @override
  void dispose() {
    reason.dispose();
    super.dispose();
  }

  String get value => plainMessage(reason.text);
  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(tr('تعتذر عن المشوار؟')),
    content: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          tr('هندوّر للعميل على مندوب تاني، والمشوار ده مش هيتعرض عليك تاني.'),
        ),
        const SizedBox(height: 8),
        TextField(
          controller: reason,
          maxLength: 300,
          decoration: InputDecoration(
            labelText: tr('السبب'),
            hintText: tr('مثلاً: عطل في الموتوسيكل'),
          ),
          onChanged: (_) => setState(() {}),
        ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(tr('رجوع')),
      ),
      FilledButton(
        onPressed: value.isEmpty ? null : () => Navigator.pop(context, value),
        child: Text(tr('اعتذر')),
      ),
    ],
  );
}

class RiderRideHistory extends StatefulWidget {
  const RiderRideHistory({super.key, required this.api});
  final TayarakApi api;
  @override
  State<RiderRideHistory> createState() => _RiderRideHistoryState();
}

class _RiderRideHistoryState extends State<RiderRideHistory> {
  List<RiderRide>? rows;
  String? error;
  bool busy = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final next = await widget.api.riderRideHistory();
      if (mounted) setState(() => rows = next);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('مفيش اتصال. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final done = (rows ?? []).where((r) => r.stage == 'COMPLETED');
    final earned = done.fold(0, (sum, r) => sum + r.earningsPiasters);
    final commission = done.fold(0, (sum, r) => sum + r.commissionPiasters);
    return Scaffold(
      appBar: AppBar(title: Text(tr('مشاويري'))),
      body: PageBody(
        onRefresh: load,
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
          if (error != null) Notice(error!),
          if (rows?.isEmpty ?? false)
            EmptyState(
              icon: Icons.hail,
              title: tr('لسه مفيش مشاوير'),
              message: tr('المشاوير اللي تخلّصها هتظهر هنا بنصيبك منها.'),
            ),
          if (rows?.isNotEmpty ?? false)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      tr('آخر {n} مشوار', {'n': rows!.length}),
                      style: const TextStyle(color: tayarakMuted),
                    ),
                    Text(
                      tr('نصيبك: {amount}', {'amount': egp(earned)}),
                      style: const TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    Text(
                      tr('عمولة طيارك عليها: {amount}', {
                        'amount': egp(commission),
                      }),
                    ),
                  ],
                ),
              ),
            ),
          for (final ride in rows ?? <RiderRide>[])
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 8,
                      runSpacing: 4,
                      children: [
                        StatusChip(
                          ride.stage == 'COMPLETED' ? tr('خلص') : tr('اتلغى'),
                          tone: ride.stage == 'COMPLETED'
                              ? Tone.success
                              : Tone.neutral,
                        ),
                        Text(
                          ride.stage == 'COMPLETED'
                              ? tr('نصيبك {amount}', {
                                  'amount': egp(ride.earningsPiasters),
                                })
                              : tr('من غير فلوس'),
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    _Place(pickup: true, point: ride.pickup),
                    _Place(pickup: false, point: ride.destination),
                    if ((ride.completedAt ?? ride.cancelledAt) != null)
                      Text(
                        cairoMoment((ride.completedAt ?? ride.cancelledAt)!),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 13,
                        ),
                      ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}
