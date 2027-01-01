/// The customer follows the Rider carrying their order (TRACK-01, docs/production/TRACKING.md).
///
/// The screen reads again when the service says that something changed or that the Rider moved ([FollowReads]), and by
/// itself every `pollAfterSeconds` without that line. It stops when the order ends, the session changes or the screen
/// closes. It shows only what the API returns for this customer's own order: the Rider's newest
/// position while it is fresh, this order's own pickups and door, and how many other stops come first. An old
/// position is never drawn as if it were current, and a missing estimate is shown as unknown.
///
/// [FollowMap] and [FollowReads] are the map and the reading of every page where a customer follows a Rider.
library;

import 'dart:async';
import 'dart:typed_data';

import 'package:clock/clock.dart';
import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';

import 'basemap.dart';
import 'l10n.dart';
import 'live_signals.dart';
import 'map/moving_marker.dart';
import 'map/road_ahead.dart';
import 'rider_kit.dart' show RoundAction;
import 'tayarak_api.dart';
import 'ui.dart';

class TrackingPoint {
  const TrackingPoint(this.lat, this.lng, [this.title]);
  final double lat, lng;
  final String? title;
  LatLng get latLng => LatLng(lat, lng);
  static TrackingPoint? from(Object? value) {
    if (value is! Map) return null;
    final lat = value['lat'], lng = value['lng'], title = value['title'];
    if (lat is! num || lng is! num) return null;
    if (lat.abs() > 90 || lng.abs() > 180) return null;
    return TrackingPoint(
      lat.toDouble(),
      lng.toDouble(),
      title is String ? title : null,
    );
  }
}

/// One answer of `GET /api/orders/:id/tracking`.
class OrderTrackingView {
  OrderTrackingView.fromJson(Json json)
    : state = json['state'] is String ? json['state'] as String : 'PAUSED',
      sandbox = json['mode'] == 'SANDBOX',
      vehicleType = json['vehicleType'] is String
          ? json['vehicleType'] as String
          : null,
      rider = TrackingPoint.from(json['rider']),
      riderAt = _time((json['rider'] as Map?)?['obtainedAt']),
      lastLocationAt = _time(json['lastLocationAt']),
      destination = TrackingPoint.from(json['destination']),
      pickups = [
        for (final p in json['pickups'] is List ? json['pickups'] as List : [])
          ?TrackingPoint.from(p),
      ],
      stopsBeforeYou = json['stopsBeforeYou'] is int
          ? json['stopsBeforeYou'] as int
          : null,
      arrivesAt = const ['PLANNED', 'LIVE'].contains(json['etaState'])
          ? _time((json['eta'] as Map?)?['arrivesAt'])
          : null,
      liveEta = json['etaState'] == 'LIVE',
      pollAfter = Duration(
        seconds:
            (json['pollAfterSeconds'] is int
                    ? json['pollAfterSeconds'] as int
                    : 15)
                .clamp(10, 60),
      );

  /// [last] once no answer has come for [keepFor]: where the Rider was and when they would arrive is not known any more.
  OrderTrackingView.old(OrderTrackingView last)
    : state = last.state == 'ON_THE_WAY' ? 'LOCATION_STALE' : last.state,
      sandbox = last.sandbox,
      vehicleType = last.vehicleType,
      rider = null,
      riderAt = null,
      lastLocationAt = last.riderAt ?? last.lastLocationAt,
      destination = last.destination,
      pickups = last.pickups,
      stopsBeforeYou = last.stopsBeforeYou,
      arrivesAt = null,
      liveEta = false,
      pollAfter = last.pollAfter;

  /// How long the last answer stays while the next one does not come: a weak signal does not blink the map away, and
  /// an old place is not shown as if it were still true.
  static const keepFor = Duration(minutes: 2);

  static DateTime? _time(Object? value) =>
      value is String ? DateTime.tryParse(value) : null;

  /// WAITING_FOR_RIDER, ON_THE_WAY, LOCATION_STALE, PAUSED or ENDED.
  final String state;
  final bool sandbox;

  /// What the Rider rides; null before there is one.
  final String? vehicleType;
  final TrackingPoint? rider, destination;
  final DateTime? riderAt, lastLocationAt, arrivesAt;
  final List<TrackingPoint> pickups;
  final int? stopsBeforeYou;
  final Duration pollAfter;

  /// The estimate comes from the Rider's current position (ETA-01), not only from the plan made at assignment.
  final bool liveEta;
  bool get ended => state == 'ENDED';
}

String _clock(DateTime instant) {
  final local = cairoClock(instant),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  return tr('{time} {period}', {
    'time': '$hour:${local.minute.toString().padLeft(2, '0')}',
    'period': local.hour < 12 ? tr('ص') : tr('م'),
  });
}

/// How long ago, as people say it («من 5 دقايق»), and the hour once it is an hour or more.
String agoText(DateTime instant, DateTime now) {
  final minutes = now.difference(instant).inMinutes;
  if (minutes < 1) return tr('من أقل من دقيقة');
  if (minutes < 60) return tr('من {time}', {'time': minutesText(minutes)});
  return tr('الساعة {time}', {'time': _clock(instant)});
}

class OrderTrackingScreen extends StatefulWidget {
  const OrderTrackingScreen({
    super.key,
    required this.api,
    required this.orderId,
    this.clock = serviceNow,
    this.showMap,
    this.anything = false,
  });
  final TayarakApi api;
  final String orderId;

  /// [orderId] is an order-anything request: the same screen, from `GET /api/anything/orders/:id/tracking`. No
  /// Rider photo is asked for (that service exists for orders only).
  final bool anything;

  /// The service's clock: the times in its answer are its own, and the phone's clock may be wrong.
  final DateTime Function() clock;

  /// Whether to draw the map; by default only when the build has a basemap.
  final bool? showMap;
  @override
  State<OrderTrackingScreen> createState() => _OrderTrackingScreenState();
}

class _OrderTrackingScreenState extends State<OrderTrackingScreen> {
  OrderTrackingView? view;
  String? error;

  /// The photo of the Rider carrying the order, asked for once while a Rider carries it, and dropped after.
  Uint8List? photo;
  bool photoAsked = false;
  bool loading = false;
  DateTime? readAt;
  late final FollowReads reads;
  late final String? actor = widget.api.identity?.id;
  late final int revision = widget.api.sessionRevision;

  bool get sameSession =>
      widget.api.authenticated &&
      widget.api.identity?.id == actor &&
      widget.api.identity?.role == 'CUSTOMER' &&
      widget.api.sessionRevision == revision;

  @override
  void initState() {
    super.initState();
    reads = FollowReads(this, read);
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  @override
  void dispose() {
    reads.dispose();
    super.dispose();
  }

  Future<void> load() => reads.now();

  static bool carried(OrderTrackingView? value) =>
      value?.state == 'ON_THE_WAY' || value?.state == 'LOCATION_STALE';

  Future<Duration?> read(bool _) async {
    if (!mounted) return null;
    if (!sameSession) {
      setState(() {
        view = null;
        error = tr('الجلسة اتغيّرت. افتح الطلب تاني.');
      });
      return null;
    }
    setState(() => loading = true);
    try {
      final result = OrderTrackingView.fromJson(
        widget.anything
            ? await widget.api.anythingTracking(widget.orderId)
            : await widget.api.orderTracking(widget.orderId),
      );
      if (!mounted) return null;
      readAt = widget.clock();
      setState(() {
        view = result;
        error = null;
        if (!carried(result)) {
          photo = null;
          photoAsked = false;
        }
      });
      if (carried(result) && !photoAsked && !widget.anything) {
        photoAsked = true;
        unawaited(readPhoto());
      }
      return result.ended ? null : FollowReads.pace(result.pollAfter);
    } catch (e) {
      if (!mounted) return null;
      final refused =
          e is ApiException && const [401, 403, 404].contains(e.status);
      setState(() {
        final last = view, at = readAt;
        // An old position must not stay on screen as if it were still true.
        if (refused) {
          view = null;
        } else if (last != null &&
            at != null &&
            widget.clock().difference(at) >= OrderTrackingView.keepFor) {
          view = OrderTrackingView.old(last);
        }
        error = e is ApiException
            ? e.message
            : tr('مفيش اتصال. هنحاول تاني لوحدنا.');
      });
      return refused || view?.ended == true ? null : FollowReads.after(e);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  /// The photo comes when it comes: the next reading does not wait for it.
  Future<void> readPhoto() async {
    try {
      final face = await widget.api.riderPhoto(widget.orderId);
      if (mounted && face != null && carried(view)) {
        setState(() => photo = face);
      }
    } catch (_) {
      // The page is complete without it.
    }
  }

  @override
  Widget build(BuildContext context) {
    final value = view;
    final map =
        value != null &&
        (widget.showMap ?? basemapEnabled) &&
        value.destination != null;
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: tr('تتبع المندوب'),
        actions: [
          DiscButton(
            icon: Icons.refresh,
            tooltip: tr('تحديث'),
            onPressed: loading ? null : load,
          ),
        ],
      ),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: load,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: EdgeInsets.only(bottom: FootBarScope.roomOf(context)),
            children: [
              if (map) _map(value),
              // The white sheet rides up over the map's lower edge.
              Transform.translate(
                offset: Offset(0, map ? -_sheetEdge : 0),
                child: _sheet(value, map),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _sheet(OrderTrackingView? value, bool overMap) {
    final width =
        MediaQuery.sizeOf(context).width -
        MediaQuery.paddingOf(context).horizontal;
    final side = 16 + ((width - 720) / 2).clamp(0.0, double.infinity);
    return Container(
      decoration: BoxDecoration(
        color: tayarakSurface,
        borderRadius: overMap
            ? const BorderRadius.vertical(top: Radius.circular(24))
            : null,
      ),
      padding: EdgeInsets.fromLTRB(side, overMap ? 0 : 10, side, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (overMap) const SheetGrab(),
          if (error != null) Notice(error!, tone: Tone.warning),
          if (value == null && error == null) const LoadingState(),
          if (value != null) ...[
            _status(value),
            if (_stepOf(value) != null) ...[
              const SizedBox(height: 12),
              // The heading above already says the step in words.
              ExcludeSemantics(
                child: ProgressBars(
                  total: 3,
                  done: _stepOf(value)!,
                  labels: [
                    tr('بندوّر على مندوب'),
                    tr('المندوب اتحدد'),
                    tr('خلص'),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 8),
            if (photo != null && carried(value))
              Panel(
                child: Row(
                  children: [
                    ClipOval(
                      child: Image.memory(
                        photo!,
                        width: 48,
                        height: 48,
                        fit: BoxFit.cover,
                        gaplessPlayback: true,
                        semanticLabel: tr('صورة المندوب اللي جايلك'),
                        errorBuilder: (_, _, _) => const SizedBox.square(
                          dimension: 48,
                          child: Icon(Icons.person, color: tayarakMuted),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        tr('ده المندوب اللي جايلك. اتأكد منه وانت بتستلم.'),
                        style: const TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            _timeline(value),
            if (value.sandbox)
              Hint(
                tr('طلب تجريبي: المكان والمواعيد بيانات تجريبية.'),
                tone: Tone.info,
              ),
          ],
        ],
      ),
    );
  }

  /// How far along the three steps a person can follow here; null while the order is under review.
  int? _stepOf(OrderTrackingView value) => switch (value.state) {
    'WAITING_FOR_RIDER' => 1,
    'ON_THE_WAY' || 'LOCATION_STALE' => 2,
    'ENDED' => 3,
    _ => null,
  };

  /// The state as a heading with one line under it, announced when it changes.
  Widget _status(OrderTrackingView value) {
    final now = widget.clock();
    final (String title, String? detail, Tone tone) = switch (value.state) {
      'ON_THE_WAY' => (
        tr('المندوب في الطريق'),
        value.riderAt == null
            ? null
            : tr('آخر مكان {ago}', {'ago': agoText(value.riderAt!, now)}),
        Tone.success,
      ),
      'LOCATION_STALE' =>
        value.lastLocationAt == null
            ? (
                tr('مكان المندوب مش متاح دلوقتي'),
                tr('الطلب لسه معاه.'),
                Tone.warning,
              )
            : (
                tr('مكان المندوب مش متحدّث'),
                tr('آخر مرة {ago}. مش هنعرض مكان قديم كأنه الحالي.', {
                  'ago': agoText(value.lastLocationAt!, now),
                }),
                Tone.warning,
              ),
      'WAITING_FOR_RIDER' => (
        tr('لسه بندوّر على مندوب لطلبك'),
        null,
        Tone.info,
      ),
      'ENDED' => (
        tr('التتبع خلص'),
        tr('مفيش مكان بيتعرض بعد ما الطلب يخلص أو يتلغي.'),
        Tone.neutral,
      ),
      _ => (
        tr('التتبع واقف دلوقتي'),
        tr('لأن الطلب عليه مراجعة أو طلب إلغاء.'),
        Tone.warning,
      ),
    };
    final (ink, fill) = switch (tone) {
      Tone.success => (successInk, successSoft),
      Tone.warning => (warningInk, tayarakGoldSoft),
      Tone.info => (infoInk, infoSoft),
      _ => (tayarakMuted, tayarakCanvas),
    };
    return Semantics(
      liveRegion: true,
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 20,
                    height: 1.4,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (detail != null)
                  Text(
                    detail,
                    style: const TextStyle(color: tayarakMuted, fontSize: 14),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          ExcludeSemantics(
            child: PicBox(
              icon: switch (value.state) {
                'ON_THE_WAY' =>
                  vehicleIcons[value.vehicleType] ?? Icons.moped_outlined,
                'WAITING_FOR_RIDER' => Icons.person_search_outlined,
                'ENDED' => Icons.flag_outlined,
                _ => Icons.location_off_outlined,
              },
              size: 48,
              radius: 24,
              fill: fill,
              color: ink,
            ),
          ),
        ],
      ),
    );
  }

  Widget _map(OrderTrackingView value) => SizedBox(
    height: 320,
    child: FollowMap(
      rider: value.rider?.latLng,
      vehicle: value.vehicleType,
      ahead: [
        for (final p in value.pickups) p.latLng,
        value.destination!.latLng,
      ],
      pins: [
        for (final p in value.pickups)
          mapPin(
            p.latLng,
            Icons.storefront,
            tayarakInk,
            stopTitle(p.title) ?? tr('محل'),
          ),
        mapPin(
          value.destination!.latLng,
          Icons.home_rounded,
          successInk,
          tr('عنوانك'),
        ),
      ],
      covered: const EdgeInsets.only(bottom: _sheetEdge),
    ),
  );

  /// The same facts without a map, for phones without a basemap and for screen readers.
  Widget _timeline(OrderTrackingView value) {
    final rows = <(IconData, String)>[
      if (value.pickups.isNotEmpty)
        (
          Icons.storefront,
          tr('لسه هيستلم من: {shops}', {
            'shops': joinNames(
              value.pickups.map((p) => stopTitle(p.title) ?? tr('محل')),
            ),
          }),
        ),
      if (value.stopsBeforeYou != null && value.stopsBeforeYou! > 0)
        (
          Icons.alt_route,
          tr('قبلك {n} وقفة لطلبات تانية', {'n': value.stopsBeforeYou}),
        ),
      if (value.state == 'ON_THE_WAY' || value.state == 'LOCATION_STALE')
        (
          Icons.schedule,
          value.arrivesAt == null
              ? tr('وقت الوصول مش معروف دلوقتي.')
              : value.liveEta
              ? tr(
                  'الوصول المتوقع حوالي {time} (محسوب من مكان المندوب دلوقتي، مش وعد)',
                  {'time': _clock(value.arrivesAt!)},
                )
              : tr(
                  'الوصول المتوقع حوالي {time} (تقدير من خطة المشوار، مش وعد)',
                  {'time': _clock(value.arrivesAt!)},
                ),
        ),
    ];
    if (rows.isEmpty) return const SizedBox.shrink();
    return Panel(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (index, (icon, label)) in rows.indexed) ...[
            if (index > 0) const Divider(height: 1),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Icon(icon, color: tayarakMuted, size: 21),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(label, style: const TextStyle(fontSize: 14)),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// How much of the map's foot the page lies over.
const _sheetEdge = 22.0;

/// Reads a Rider who is followed again and again, one read at a time.
///
/// With the open line ([LiveSignals]) it reads the moment the service says that something changed or that the Rider
/// moved, and by itself only every [whileLive]: a place that became too old is told by nobody. Without the line it asks
/// as often as the service wants. A signal that comes during a read asks for one more after it. The Rider's steps alone
/// are read at most every [apart], under the service's limit of 30 a minute.
class FollowReads {
  FollowReads(this.state, this.read, {this.onTop = false}) {
    _signals = LiveSignals.current?.signals.listen((signal) {
      signal.position ? _moved = true : _changed = true;
      unawaited(_go());
    });
    _lifecycle = AppLifecycleListener(onResume: _again);
    if (!onTop) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_over || !state.mounted) return;
      _covered = ModalRoute.of(state.context)?.secondaryAnimation
        ?..addStatusListener(_uncovered);
    });
  }

  final State state;

  /// Reads and never throws. It answers how long to wait before the next read, or null when there is nothing more to
  /// follow. When it is told true, only the Rider's place can be new.
  final Future<Duration?> Function(bool placeOnly) read;

  /// Reads only while no other page lies over this one, and at once when that page closes.
  final bool onTop;

  static const apart = Duration(seconds: 3), whileLive = Duration(seconds: 30);

  /// The wait after an answer that came: [polled] is how often the service wants to be asked.
  static Duration pace(Duration polled) =>
      (LiveSignals.current?.connected ?? false) && polled < whileLive
      ? whileLive
      : polled;

  /// The wait after one that did not: short for a phone without a network, longer for a service that refused.
  static Duration after(Object error) =>
      error is ApiException && error.status != 0
      ? const Duration(seconds: 15)
      : const Duration(seconds: 5);

  StreamSubscription<LiveSignal>? _signals;
  late final AppLifecycleListener _lifecycle;

  /// Runs forward while another page slides over this one, and back when it closes.
  Animation<double>? _covered;
  Timer? _next, _soon;

  /// When [_next] reads everything.
  DateTime? _nextAt;
  Future<void>? _running;
  DateTime? _read;
  bool _changed = false, _moved = false, _finished = false, _over = false;

  /// The person asks: reads everything, also what was finished, and is done with an answer that was asked for from
  /// now on.
  Future<void> now() {
    _finished = false;
    _changed = true;
    return _go(asked: true);
  }

  void _again() {
    _changed = true;
    unawaited(_go());
  }

  void _uncovered(AnimationStatus status) {
    if (status == AnimationStatus.dismissed) _again();
  }

  Future<void> _go({bool asked = false}) async {
    if (_over || (_finished && !asked)) return;
    if (_running != null) return _running;
    if (!asked && _covered?.isDismissed == false) {
      _changed = _moved = false;
      return;
    }
    final running = _running = _drain();
    try {
      await running;
    } finally {
      _running = null;
    }
    // What was said while the last read ended.
    if (_changed || _moved) unawaited(_go());
  }

  Future<void> _drain() async {
    while (!_over && (_changed || _moved)) {
      final at = clock.now(), last = _read;
      final left = last == null ? Duration.zero : apart - at.difference(last);
      if (!_changed && left > Duration.zero) {
        _moved = false;
        _soon ??= Timer(left, () {
          _soon = null;
          _moved = true;
          unawaited(_go());
        });
        return;
      }
      final placeOnly = !_changed;
      _changed = _moved = false;
      _soon?.cancel();
      _soon = null;
      _read = at;
      final wait = await read(placeOnly);
      if (_over) return;
      if (wait == null) {
        _next?.cancel();
        _moved = false;
        if (_changed) continue;
        _finished = true;
        return;
      }
      final due = clock.now().add(wait);
      // A read of the place alone never puts off the next read of everything.
      if (placeOnly && (_next?.isActive ?? false) && !due.isBefore(_nextAt!)) {
        continue;
      }
      _next?.cancel();
      _nextAt = due;
      _next = Timer(wait, _again);
    }
  }

  void dispose() {
    _over = true;
    _next?.cancel();
    _soon?.cancel();
    unawaited(_signals?.cancel());
    _lifecycle.dispose();
    _covered?.removeStatusListener(_uncovered);
  }
}

/// A round pin with a white edge: the icon says what it is, the colour only helps.
Marker mapPin(LatLng at, IconData icon, Color color, String label) => Marker(
  point: at,
  width: 44,
  height: 44,
  child: Tooltip(
    message: label,
    child: DecoratedBox(
      decoration: BoxDecoration(
        color: color,
        shape: BoxShape.circle,
        border: Border.all(color: tayarakSurface, width: 3),
        boxShadow: [
          BoxShadow(
            color: tayarakInk.withValues(alpha: 0.25),
            blurRadius: 8,
            offset: const Offset(0, 3),
          ),
        ],
      ),
      child: Icon(icon, size: 21, color: tayarakSurface, semanticLabel: label),
    ),
  ),
);

/// The map on which a customer follows a Rider: an order, a ride, a parcel, «اطلب أي حاجة».
///
/// - One map for the whole visit, north always up. The view holds the Rider and what is still [ahead], with the
///   [road] to it where there is one, nothing else.
///   It moves only when one of them is outside it, or when everything fits at least one zoom level closer: so it comes
///   closer with the Rider, and not with every reading.
/// - A customer who moved the map keeps their own view. It follows again when a Rider who was in that view leaves it,
///   when [stage] changes, or with the round button that brings the map back.
/// - The other round button makes the map fill the screen; the same button and the phone's back button end that.
class FollowMap extends StatefulWidget {
  const FollowMap({
    super.key,
    required this.ahead,
    required this.pins,
    this.rider,
    this.vehicle,
    this.stage,
    this.road,
    this.behind = false,
    this.stale = false,
    this.dashed = false,
    this.oneFinger = true,
    this.controls = true,
    this.covered = EdgeInsets.zero,
    this.room = EdgeInsets.zero,
  });

  /// The places still to come, in their order; the last one is where it ends.
  final List<LatLng> ahead;
  final List<Marker> pins;
  final LatLng? rider;

  /// What the Rider rides, for the picture of their pin.
  final String? vehicle;

  /// Another value starts with a fresh view, whatever the customer did to the last one.
  final Object? stage;

  /// The road that leads to the last of [ahead]: black from the Rider on, grey where they have been.
  final List<LatLng>? road;

  /// The view also holds the part of [road] where they have been.
  final bool behind;

  /// The Rider may be somewhere else by now: their pin is grey.
  final bool stale;

  /// Joins the Rider and what is ahead with a dashed line. It is not the road.
  final bool dashed;

  /// Whether one finger moves the map. Not where the page itself scrolls under the finger; on the whole screen it
  /// always does.
  final bool oneFinger;

  /// The two round buttons.
  final bool controls;

  /// How much of the map's edges the page lies over.
  final EdgeInsets covered;

  /// More free space around what is in view, such as for a name that stands over a place.
  final EdgeInsets room;
  @override
  State<FollowMap> createState() => _FollowMapState();
}

class _FollowMapState extends State<FollowMap>
    with AutomaticKeepAliveClientMixin {
  final controller = MapController();
  final screen = OverlayPortalController();

  /// The same map in the page and on the whole screen, with its streets and its view.
  final map = GlobalKey();
  bool full = false;

  /// On the whole screen it stays, also where the list it stands in has moved on: the phone was turned, or more came
  /// above it.
  @override
  bool get wantKeepAlive => full;

  /// The customer moved the map since it last showed everything.
  bool held = false;

  EdgeInsets get covered => !full
      ? widget.covered
      // Not from the page: it has already taken the room of its own bar away.
      : MediaQueryData.fromView(View.of(context)).padding;

  /// What the view holds.
  List<LatLng> get places => [
    ?widget.rider,
    ...widget.ahead,
    if (widget.road case final road?)
      ...widget.behind || widget.rider == null
          ? road
          : roadAhead(road, widget.rider!).points,
  ];

  CameraFit fit([LatLng? also]) => _RoomyFit(
    [...places, ?also],
    covered + widget.room,
    // The buttons are at the end of the foot.
    widget.controls ? Directionality.of(context) : null,
  );

  @override
  void didUpdateWidget(FollowMap old) {
    super.didUpdateWidget(old);
    if (old.stage != widget.stage) {
      held = false;
      return showAll();
    }
    // The page took or gave back some of the map.
    if (!held && !full && old.covered != widget.covered) return showAll();
    final rider = widget.rider, before = old.rider;
    if (rider == before &&
        listEquals(old.ahead, widget.ahead) &&
        listEquals(old.road, widget.road)) {
      return;
    }
    afterLayout((camera) {
      // What lies under the page is not seen.
      final free = covered.deflateRect(Offset.zero & camera.nonRotatedSize);
      bool seen(LatLng at) => free.contains(camera.latLngToScreenOffset(at));
      if (held) {
        // Only a Rider who was in the customer's own view is followed out of it.
        if (rider == null || seen(rider)) return;
        if (before == null || !seen(before)) return;
      }
      // The pin is still on its way from the last place, so the view holds that one too.
      final view = fit(
        rider != null &&
                before != null &&
                metersBetween(before, rider) <= MovingMarker.jumpOver
            ? before
            : null,
      ).fit(camera);
      if (places.every(seen) && view.zoom < camera.zoom + 1) {
        return;
      }
      controller.move(view.center, view.zoom);
      if (held) setState(() => held = false);
    });
  }

  void afterLayout(void Function(MapCamera camera) then) =>
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        final MapCamera camera;
        try {
          camera = controller.camera;
        } catch (_) {
          // The map is not there yet; it opens with everything in view.
          return;
        }
        if (camera.nonRotatedSize != MapCamera.kImpossibleSize) then(camera);
      });

  void showAll() => afterLayout((_) => controller.fitCamera(fit()));

  void follow() {
    setState(() => held = false);
    showAll();
  }

  void toggle() {
    setState(() => full = !full);
    updateKeepAlive();
    full ? screen.show() : screen.hide();
    if (!held) showAll();
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return PopScope(
      canPop: !full,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && full) toggle();
      },
      child: OverlayPortal(
        controller: screen,
        overlayChildBuilder: (_) => Positioned.fill(
          child: BlockSemantics(
            // The app's own bar stays off the whole screen.
            child: OwnsFoot(
              child: Material(color: tayarakCanvas, child: whole()),
            ),
          ),
        ),
        child: full ? const ColoredBox(color: tayarakCanvas) : whole(),
      ),
    );
  }

  Widget whole() => Stack(
    fit: StackFit.expand,
    children: [
      streets(),
      if (widget.controls)
        PositionedDirectional(
          end: 8,
          bottom: 8 + covered.bottom,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (held) ...[
                RoundAction(
                  icon: Icons.center_focus_strong,
                  tooltip: widget.rider == null
                      ? tr('رجّع الخريطة للمشوار كله')
                      : tr('رجّع الخريطة للمندوب'),
                  background: tayarakSurface,
                  color: tayarakRed,
                  size: 48,
                  shadow: true,
                  onPressed: follow,
                ),
                const SizedBox(height: 8),
              ],
              RoundAction(
                icon: full ? Icons.fullscreen_exit : Icons.fullscreen,
                tooltip: full
                    ? tr('صغّر الخريطة')
                    : tr('الخريطة على الشاشة كلها'),
                background: tayarakSurface,
                size: 48,
                shadow: true,
                onPressed: toggle,
              ),
            ],
          ),
        ),
    ],
  );

  Widget streets() {
    final rider = widget.rider, pins = MarkerLayer(markers: widget.pins);
    Widget way(LatLng? from) {
      if (widget.road case final road? when road.length > 1) {
        final end = widget.ahead.last;
        Polyline line(List<LatLng> points, Color color, double width) =>
            Polyline(
              points: points,
              strokeWidth: width,
              color: color,
              borderStrokeWidth: 2,
              borderColor: tayarakSurface,
            );
        return Stack(
          children: [
            PolylineLayer(
              polylines: [
                if (from == null)
                  line([widget.ahead.first, ...road, end], tayarakInk, 6)
                else ...[
                  line(road, tayarakField, 5),
                  line([...roadAhead(road, from).points, end], tayarakInk, 6),
                ],
              ],
            ),
            pins,
          ],
        );
      }
      final points = [?from, ...widget.ahead];
      if (!widget.dashed || points.toSet().length < 2) return pins;
      return Stack(
        children: [
          PolylineLayer(
            polylines: [
              Polyline(
                points: points,
                strokeWidth: 4,
                color: tayarakRed,
                pattern: StrokePattern.dashed(segments: const [10, 8]),
              ),
            ],
          ),
          pins,
        ],
      );
    }

    return FlutterMap(
      key: map,
      mapController: controller,
      options: MapOptions(
        initialCameraFit: fit(),
        interactionOptions: InteractionOptions(
          // Two fingers keep the place between them, and nothing turns the map: north stays up.
          flags: widget.oneFinger || full
              ? InteractiveFlag.all & ~InteractiveFlag.rotate
              : InteractiveFlag.pinchZoom |
                    InteractiveFlag.pinchMove |
                    InteractiveFlag.doubleTapZoom,
        ),
        onPositionChanged: (_, byHand) {
          if (byHand && !held) setState(() => held = true);
        },
        // The phone was turned, or the page gave the map another room: everything in view again.
        onMapEvent: (event) {
          if (event is MapEventNonRotatedSizeChange &&
              event.oldCamera.nonRotatedSize != MapCamera.kImpossibleSize &&
              !held) {
            showAll();
          }
        },
      ),
      children: [
        ...basemap(coveredFoot: covered.bottom),
        if (rider == null)
          way(null)
        else
          MovingMarker(
            at: rider,
            size: 44,
            untilNext: true,
            under: way,
            child: mapPin(
              rider,
              vehicleIcons[widget.vehicle] ?? Icons.delivery_dining,
              widget.stale ? tayarakMuted : tayarakRed,
              tr('المندوب'),
            ).child,
          ),
      ],
    );
  }
}

/// Everything in view, with its pins clear of what lies over the map, of the credit line and of the buttons.
class _RoomyFit extends CameraFit {
  const _RoomyFit(this.places, this.covered, this.buttons);
  final List<LatLng> places;
  final EdgeInsets covered;

  /// The direction of the page when the map has its buttons, which stand at the end.
  final TextDirection? buttons;

  /// Closer than this a street is all that shows.
  static const closest = 17.0;

  @override
  MapCamera fit(MapCamera camera) {
    var room =
        covered +
        EdgeInsets.fromLTRB(
          buttons == TextDirection.rtl ? 80 : 44,
          30,
          buttons == TextDirection.ltr ? 80 : 44,
          48,
        );
    // A map only a strip high still shows the way: the pins may then touch the edges.
    final size = camera.nonRotatedSize;
    double least(double all, double taken) =>
        taken <= all * .8 ? 1 : all * .8 / taken;
    final across = least(size.width, room.horizontal),
        down = least(size.height, room.vertical);
    room = EdgeInsets.fromLTRB(
      room.left * across,
      room.top * down,
      room.right * across,
      room.bottom * down,
    );
    return CameraFit.bounds(
      bounds: LatLngBounds.fromPoints(places),
      padding: room,
      maxZoom: closest,
    ).fit(camera);
  }
}
