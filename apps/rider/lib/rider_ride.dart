/// Personal ride (مشوار شخصي), the Rider's side (docs/production/PERSONAL_RIDE.md).
///
/// - [RideOfferCard]: a ride offered to this Rider: what they take from the customer, the two points on a small map and
///   how far the pickup is. They take it at that price or ask for a higher one. Nothing about the customer until then.
/// - [RiderRideCard]: the ride in hand, one clear step at a time: going to the pickup point → arrived → start when the
///   customer is in → end and confirm the cash fare. It is on «الطلبات», and in the sheet under the trip's map, which
///   opens by itself for a ride as it does for an order (connected_rider.dart).
/// - [RiderRideHistory]: finished and cancelled rides with the cash of each.
///
/// Here the Rider sees one amount: the cash from the customer. What they owe Tayarak for it is on «فلوسي» only (owner, 31
/// December 2026).
///
/// Every step is sent once with its own idempotency key; the service decides, and the screen shows what it says.
library;

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ride_price.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/ui.dart';

import 'map_tiles.dart';
import 'rider_design.dart' show mapRiderBlue;

/// Runs a step with the page's busy state and error notice.
typedef RideStep = Future<void> Function(Future<void> Function() action);

String rideMin(int seconds) =>
    minutesText((seconds / 60).ceil().clamp(1, 9999));

String _clock(DateTime instant) {
  final local = cairoClock(instant),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  return tr('{time} {period}', {
    'time': '$hour:${local.minute.toString().padLeft(2, '0')}',
    'period': local.hour < 12 ? tr('ص') : tr('م'),
  });
}

class RideOfferCard extends StatelessWidget {
  const RideOfferCard({
    super.key,
    required this.offer,
    required this.busy,
    required this.onAccept,
    required this.onReject,
    required this.onPropose,
    this.at,
  });
  final RideOffer offer;
  final bool busy;
  final VoidCallback onAccept, onReject;

  /// Sends the price this Rider asks for instead.
  final ValueChanged<int> onPropose;

  /// Where the Rider is, for the small map; null while nobody knows.
  final LatLng? at;

  /// The prices above the customer's; none when there is no room or the customer's app cannot answer.
  List<int> get higher => offer.maxFarePiasters == null
      ? const []
      : fareSteps(
          min: offer.farePiasters + 1,
          max: offer.maxFarePiasters!,
          also: offer.proposedPiasters ?? offer.farePiasters,
        );

  /// What this Rider asked for, while it is still more than the customer pays.
  int? get asked => (offer.proposedPiasters ?? 0) > offer.farePiasters
      ? offer.proposedPiasters
      : null;

  Future<void> propose(BuildContext context) async {
    final fares = higher;
    // A tenth more is where a bargain usually starts; the Rider moves it from there.
    final start =
        asked ??
        fares.firstWhere(
          (fare) => fare * 10 >= offer.farePiasters * 11,
          orElse: () => fares.last,
        );
    final fare = await pickFare(
      context,
      title: tr('اقترح سعر على العميل'),
      about: tr('العميل عارض {fare}. لو وافق على سعرك المشوار يبقى معاك.', {
        'fare': egp(offer.farePiasters),
      }),
      fares: fares,
      start: start,
      send: (fare) => tr('ابعت السعر • {fare}', {'fare': fare}),
    );
    if (fare != null && fare != asked) onPropose(fare);
  }

  @override
  Widget build(BuildContext context) {
    final left = offer.expiresAt.difference(serviceNow()).inSeconds;
    final blocked = busy || left <= 0;
    return RiderPanel(
      accent: left > 0,
      accentColor: rideBlue,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 6,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              SoftTag(tr('مشوار شخصي'), color: infoInk, background: infoSoft),
              if (offer.untilAnswered)
                StatusChip(
                  asked == null ? tr('مستني ردك') : tr('مستني العميل'),
                  tone: Tone.info,
                )
              else if (left > 0)
                OfferCountdown(seconds: left)
              else
                StatusChip(tr('العرض انتهى • حدّث القائمة')),
            ],
          ),
          const SizedBox(height: 10),
          MergeSemantics(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  tr('هتستلم من العميل كاش'),
                  style: const TextStyle(color: tayarakMuted, fontSize: 14),
                ),
                Text(
                  egp(offer.farePiasters),
                  style: const TextStyle(
                    fontSize: 34,
                    height: 1.3,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          LegLine(
            title: offer.pickup.shown,
            subtitle: tr('الركوب • بعيد عنك {distance}', {
              'distance': distanceText(offer.pickupMeters),
            }),
            line: true,
          ),
          LegLine(
            drop: true,
            title: offer.destination.shown,
            subtitle: offer.routeMeters == null
                ? tr('الوجهة')
                : tr('الوجهة • طول المشوار {distance}', {
                    'distance': distanceText(offer.routeMeters!),
                  }),
          ),
          if (basemapEnabled) ...[
            const SizedBox(height: 12),
            RidePointsMap(
              pickup: offer.pickup,
              destination: offer.destination,
              at: at,
            ),
          ],
          const SizedBox(height: 14),
          if (asked case final price?) ...[
            Semantics(
              liveRegion: true,
              child: Hint(
                tr('عرضت {fare} • مستنيين رد العميل', {'fare': egp(price)}),
                icon: Icons.schedule,
                tone: Tone.info,
              ),
            ),
            const SizedBox(height: 10),
          ],
          bigButton(
            tr('اقبل بـ {fare}', {'fare': egp(offer.farePiasters)}),
            onPressed: blocked ? null : onAccept,
          ),
          if (higher.isNotEmpty) ...[
            const SizedBox(height: 8),
            plainButton(
              asked == null
                  ? tr('اقترح سعر تاني')
                  : tr('غيّر السعر اللي عرضته'),
              icon: Icons.sell_outlined,
              onPressed: blocked ? null : () => propose(context),
            ),
          ],
          quietButton(tr('رفض'), onPressed: blocked ? null : onReject),
        ],
      ),
    );
  }
}

/// The marks of a ride on the Rider's maps: a person at the pickup point, a flag at the end.
const ridePickupIcon = Icons.hail, rideEndIcon = Icons.flag;

/// Where an offered ride goes: a picture, not a map to move, so a finger on it scrolls the list.
class RidePointsMap extends StatelessWidget {
  const RidePointsMap({
    super.key,
    required this.pickup,
    required this.destination,
    this.at,
  });
  final RidePoint pickup, destination;
  final LatLng? at;

  @override
  Widget build(BuildContext context) {
    final from = LatLng(pickup.latitude, pickup.longitude),
        to = LatLng(destination.latitude, destination.longitude);
    final all = [from, to, ?at];
    Marker mark(LatLng point, IconData icon, Color color) => Marker(
      point: point,
      width: 32,
      height: 32,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: color,
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: 2),
        ),
        child: Icon(icon, color: Colors.white, size: 17),
      ),
    );
    return ExcludeSemantics(
      child: IgnorePointer(
        child: SizedBox(
          height: 140,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(16),
            child: FlutterMap(
              // Another place of the Rider, or another offer, is another picture.
              key: ValueKey(all.map((p) => '$p').join()),
              options: MapOptions(
                initialCenter: from,
                initialZoom: 15,
                initialCameraFit: all.toSet().length < 2
                    ? null
                    : CameraFit.bounds(
                        bounds: LatLngBounds.fromPoints(all),
                        padding: pinRoom(30),
                        maxZoom: 16,
                      ),
                interactionOptions: const InteractionOptions(
                  flags: InteractiveFlag.none,
                ),
              ),
              children: [
                ...basemap(),
                MarkerLayer(
                  markers: [
                    mark(to, rideEndIcon, successInk),
                    mark(from, ridePickupIcon, tayarakInk),
                    if (at case final me?)
                      mark(me, Icons.navigation, mapRiderBlue),
                  ],
                ),
              ],
            ),
          ),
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
    required this.keys,
    required this.step,
    required this.reload,
    this.onMap,
    this.inSheet = false,
    this.short = false,
  });
  final TayarakApi api;
  final RiderRide ride;
  final bool busy;

  /// One key per step of this ride, kept until the step succeeds, so a lost answer is never sent twice. The page
  /// holds them: this card is built again when a notice comes or goes above it.
  final Map<String, String> keys;
  final RideStep step;
  final Future<void> Function() reload;

  /// Opens the trip's map; null while there is none to open.
  final VoidCallback? onMap;

  /// Under the trip's map: without a frame of its own, and with only the place the Rider goes to now. While that sheet
  /// is closed ([short]) only what to do now shows.
  final bool inSheet, short;
  @override
  State<RiderRideCard> createState() => _RiderRideCardState();
}

class _RiderRideCardState extends State<RiderRideCard> {
  String _name(String step) => 'ride:${widget.ride.id}:$step';
  String key(String step) => widget.keys[_name(step)] ??= mutationKey();
  void done(String step) => widget.keys.remove(_name(step));

  RiderRide get ride => widget.ride;

  /// «ابدأ المشوار» comes where «وصلت» was: a finger still tapping there must not start the trip.
  Timer? settling;

  @override
  void dispose() {
    settling?.cancel();
    super.dispose();
  }

  Future<void> arrived() async {
    settling = Timer(const Duration(seconds: 2), () {
      settling = null;
      if (mounted) setState(() {});
    });
    await send('arrived', (k) => widget.api.rideArrived(ride.id, k));
  }

  Future<void> send(String step, Future<void> Function(String key) call) =>
      widget.step(() async {
        try {
          await call(key(step));
          done(step);
          HapticFeedback.mediumImpact();
        } on ApiException catch (e) {
          // Changed meanwhile (for example the customer cancelled): show what is true now, and still say why.
          if (e.status >= 400 && e.status < 500) {
            done(step);
            try {
              await widget.reload();
            } on ApiException catch (_) {
              // The refusal is what the Rider needs to read.
            }
          }
          rethrow;
        }
        await widget.reload();
      });

  Future<void> start() =>
      send('start', (k) => widget.api.startRide(ride.id, k));

  Future<void> complete() async {
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('استلمت الأجرة؟')),
        content: Text(
          tr('أكّد إن العميل دفعلك {fare} كاش. هيتسجل في حسابك.', {
            'fare': egp(ride.farePiasters),
          }),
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
    final (title, hint) = switch (stage) {
      'ASSIGNED' => (tr('روح لنقطة الركوب'), tr('العميل مستنيك هناك.')),
      'ARRIVED' => (
        tr('استنى العميل يركب'),
        tr('أول ما يركب معاك ابدأ المشوار. العميل هيوصله إشعار.'),
      ),
      _ => (
        tr('وصّل العميل للوجهة'),
        tr('في الآخر خد الأجرة كاش وأكّدها هنا.'),
      ),
    };
    final noShowFrom = ride.noShowFrom;
    final noShowReady =
        noShowFrom != null && !serviceNow().isBefore(noShowFrom.toUtc());
    final money = [
      const SizedBox(height: 12),
      CashRow(
        label: tr('هتستلم من العميل كاش'),
        amount: egp(ride.farePiasters),
      ),
    ];
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!widget.inSheet) ...[
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 8,
            runSpacing: 4,
            children: [
              SoftTag(tr('مشوار شخصي'), color: infoInk, background: infoSoft),
              if (ride.code.isNotEmpty) StatusChip('#${ride.code}'),
            ],
          ),
          const SizedBox(height: 8),
        ],
        Semantics(
          liveRegion: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 21,
                  fontWeight: FontWeight.w900,
                  height: 1.35,
                ),
              ),
              Text(hint, style: const TextStyle(color: tayarakMuted)),
            ],
          ),
        ),
        if (!widget.short) ...[
          if (!widget.inSheet) RideSteps(stage: stage),
          if (ride.customerName != null)
            Row(
              children: [
                Expanded(
                  child: Text(
                    tr('العميل: {name}', {'name': isolate(ride.customerName!)}),
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                if (ride.chatAvailable)
                  RoundAction(
                    icon: Icons.chat_bubble_outline,
                    tooltip: tr('كلّم العميل'),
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
                  ),
              ],
            ),
          const SizedBox(height: 8),
          if (!widget.inSheet || stage != 'STARTED')
            LegLine(
              title: ride.pickup.shown,
              subtitle: tr('الركوب'),
              line: !widget.inSheet,
            ),
          if (!widget.inSheet || stage == 'STARTED')
            LegLine(
              drop: true,
              title: ride.destination.shown,
              subtitle: tr('الوجهة'),
            ),
          if (!widget.inSheet) ...money,
          const SizedBox(height: 12),
          switch (stage) {
            'ASSIGNED' => bigButton(
              tr('وصلت لنقطة الركوب'),
              icon: Icons.flag_outlined,
              onPressed: busy ? null : arrived,
            ),
            'ARRIVED' => bigButton(
              tr('ابدأ المشوار'),
              icon: Icons.play_arrow_rounded,
              onPressed: busy || settling != null ? null : start,
            ),
            _ => bigButton(
              tr('وصلنا • استلمت {fare}', {'fare': egp(ride.farePiasters)}),
              icon: Icons.check_circle_outline,
              onPressed: busy ? null : complete,
            ),
          },
          // Under the map the button comes first: the sheet has room for little more.
          if (widget.inSheet) ...money,
          if (widget.onMap != null) ...[
            const SizedBox(height: 8),
            plainButton(
              tr('افتح الخريطة'),
              icon: Icons.map_outlined,
              onPressed: widget.onMap,
            ),
          ],
          if (ride.chatAvailable && ride.customerName == null) ...[
            const SizedBox(height: 8),
            plainButton(
              tr('كلّم العميل'),
              icon: Icons.chat_bubble_outline,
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
            ),
          ],
          if (stage == 'ARRIVED' && noShowFrom != null) ...[
            const SizedBox(height: 8),
            plainButton(
              noShowReady
                  ? tr('العميل مجاش')
                  : tr('لو العميل مجاش تقدر تقفل الساعة {time}', {
                      'time': _clock(noShowFrom),
                    }),
              onPressed: busy || !noShowReady ? null : noShow,
            ),
          ],
          if (ride.canRelease)
            quietButton(
              tr('مش هقدر أكمّل المشوار ده'),
              onPressed: busy ? null : release,
            ),
        ],
      ],
    );
    return widget.inSheet
        ? content
        : RiderPanel(accent: true, accentColor: rideBlue, child: content);
  }
}

/// How far the ride is, in three steps: in its card, and on the handle of the sheet under the trip's map.
class RideSteps extends StatelessWidget {
  const RideSteps({super.key, required this.stage});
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
          buildCounter: lateCounter,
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
    final cash = done.fold(0, (sum, r) => sum + r.farePiasters);
    return Scaffold(
      appBar: riderBar(context, tr('مشاويري')),
      body: KitPage(
        onRefresh: load,
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
          if (error != null) Notice(error!),
          if (rows?.isEmpty ?? false)
            EmptyState(
              icon: Icons.hail,
              title: tr('لسه مفيش مشاوير'),
              message: tr('المشاوير اللي تخلّصها هتظهر هنا.'),
            ),
          if (rows?.isNotEmpty ?? false) ...[
            DarkCard(
              title: tr('آخر {n} مشوار', {'n': rows!.length}),
              amount: egp(cash),
              note: tr('كاش استلمته من العملاء. حسابك مع طيارك في «فلوسي».'),
            ),
            const SizedBox(height: 12),
          ],
          for (final ride in rows ?? <RiderRide>[])
            RiderPanel(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          (ride.completedAt ?? ride.cancelledAt) == null
                              ? ''
                              : cairoMoment(
                                  (ride.completedAt ?? ride.cancelledAt)!,
                                ),
                          style: const TextStyle(
                            color: tayarakMuted,
                            fontSize: 13,
                          ),
                        ),
                      ),
                      StatusChip(
                        ride.stage == 'COMPLETED' ? tr('خلص') : tr('اتلغى'),
                        tone: ride.stage == 'COMPLETED'
                            ? Tone.success
                            : Tone.neutral,
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  LegLine(title: ride.pickup.shown, line: true),
                  LegLine(drop: true, title: ride.destination.shown),
                  const SizedBox(height: 6),
                  Text(
                    ride.stage == 'COMPLETED'
                        ? tr('استلمت {fare}', {'fare': egp(ride.farePiasters)})
                        : tr('من غير فلوس'),
                    style: TextStyle(
                      color: ride.stage == 'COMPLETED'
                          ? successInk
                          : tayarakMuted,
                      fontSize: 15.5,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
