/// The customer follows the Rider carrying their order (TRACK-01, docs/production/TRACKING.md).
///
/// The screen asks the API every `pollAfterSeconds` while it is open and stops when the order ends, the session
/// changes or the screen closes. It shows only what the API returns for this customer's own order: the Rider's newest
/// position while it is fresh, this order's own pickups and door, and how many other stops come first. An old
/// position is never drawn as if it were current, and a missing estimate is shown as unknown.
library;

import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';

import 'basemap.dart';
import 'l10n.dart';
import 'map/moving_marker.dart';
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

  static DateTime? _time(Object? value) =>
      value is String ? DateTime.tryParse(value) : null;

  /// WAITING_FOR_RIDER, ON_THE_WAY, LOCATION_STALE, PAUSED or ENDED.
  final String state;
  final bool sandbox;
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

String _ago(DateTime instant, DateTime now) {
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
  Timer? next;
  int epoch = 0;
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
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  @override
  void dispose() {
    next?.cancel();
    epoch++;
    super.dispose();
  }

  Future<void> load() async {
    next?.cancel();
    if (!mounted) return;
    if (!sameSession) {
      setState(() {
        view = null;
        error = tr('الجلسة اتغيّرت. افتح الطلب تاني.');
      });
      return;
    }
    final mine = ++epoch;
    setState(() => loading = true);
    Duration wait = const Duration(seconds: 30);
    try {
      final result = OrderTrackingView.fromJson(
        widget.anything
            ? await widget.api.anythingTracking(widget.orderId)
            : await widget.api.orderTracking(widget.orderId),
      );
      if (!mounted || mine != epoch) return;
      wait = result.pollAfter;
      final carried =
          result.state == 'ON_THE_WAY' || result.state == 'LOCATION_STALE';
      setState(() {
        view = result;
        error = null;
        if (!carried) {
          photo = null;
          photoAsked = false;
        }
      });
      if (carried && !photoAsked && !widget.anything) {
        photoAsked = true;
        final face = await widget.api.riderPhoto(widget.orderId);
        if (mounted && mine == epoch && face != null) {
          setState(() => photo = face);
        }
      }
    } on ApiException catch (e) {
      if (!mounted || mine != epoch) return;
      setState(() {
        // An old position must not stay on screen as if it were still true.
        if (e.status == 401 || e.status == 403 || e.status == 404) view = null;
        error = e.message;
      });
      if (e.status == 401 || e.status == 403 || e.status == 404) return;
    } catch (_) {
      if (!mounted || mine != epoch) return;
      setState(() => error = tr('مفيش اتصال. هنحاول تاني لوحدنا.'));
    } finally {
      if (mounted && mine == epoch) setState(() => loading = false);
    }
    if (mounted && mine == epoch && view?.ended != true && sameSession) {
      next = Timer(wait, load);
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
                offset: Offset(0, map ? -22 : 0),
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
    final carried =
        value != null &&
        (value.state == 'ON_THE_WAY' || value.state == 'LOCATION_STALE');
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
            if (photo != null && carried)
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
            : tr('آخر مكان {ago}', {'ago': _ago(value.riderAt!, now)}),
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
                  'ago': _ago(value.lastLocationAt!, now),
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
                'ON_THE_WAY' => Icons.moped_outlined,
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

  Widget _map(OrderTrackingView value) => _LiveTrackingMap(view: value);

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

/// One map for the whole visit: the camera fits the points once and follows only if the Rider leaves the view, so
/// the tiles are not loaded again on every reading. A customer who moved or zoomed the map away from the Rider keeps
/// their view until the Rider is in it again. North is always up.
class _LiveTrackingMap extends StatefulWidget {
  const _LiveTrackingMap({required this.view});
  final OrderTrackingView view;
  @override
  State<_LiveTrackingMap> createState() => _LiveTrackingMapState();
}

class _LiveTrackingMapState extends State<_LiveTrackingMap> {
  final controller = MapController();

  /// The customer's own fingers left the Rider outside the view.
  bool held = false;

  List<LatLng> get points => [
    widget.view.destination!.latLng,
    ...widget.view.pickups.map((p) => p.latLng),
    if (widget.view.rider != null) widget.view.rider!.latLng,
  ];

  @override
  void didUpdateWidget(_LiveTrackingMap old) {
    super.didUpdateWidget(old);
    final rider = widget.view.rider?.latLng;
    if (rider == null || rider == old.view.rider?.latLng) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      try {
        if (controller.camera.nonRotatedSize == MapCamera.kImpossibleSize) {
          return;
        }
        if (controller.camera.visibleBounds.contains(rider)) {
          held = false;
        } else if (!held) {
          controller.fitCamera(
            CameraFit.bounds(
              bounds: LatLngBounds.fromPoints(points),
              padding: const EdgeInsets.all(45),
              maxZoom: 17,
            ),
          );
        }
      } catch (_) {
        // The map is not laid out yet; the next reading tries again.
      }
    });
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  /// A round pin with a white edge: the icon says what it is, the colour only helps.
  Marker pin(LatLng at, IconData icon, Color color, String label) => Marker(
    point: at,
    width: 42,
    height: 42,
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
        child: Icon(
          icon,
          size: 21,
          color: tayarakSurface,
          semanticLabel: label,
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final value = widget.view, start = points;
    final rider = value.rider?.latLng;
    return SizedBox(
      height: 320,
      child: FlutterMap(
        mapController: controller,
        options: MapOptions(
          initialCenter: (value.rider ?? value.destination!).latLng,
          initialZoom: 15,
          initialCameraFit: start.toSet().length < 2
              ? null
              : CameraFit.bounds(
                  bounds: LatLngBounds.fromPoints(start),
                  padding: const EdgeInsets.all(45),
                  maxZoom: 17,
                ),
          interactionOptions: const InteractionOptions(
            flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
          ),
          onPositionChanged: (camera, hasGesture) {
            if (!hasGesture) return;
            final rider = widget.view.rider?.latLng;
            held = rider == null || !camera.visibleBounds.contains(rider);
          },
        ),
        children: [
          ...basemap(),
          MarkerLayer(
            markers: [
              for (final p in value.pickups)
                pin(
                  p.latLng,
                  Icons.storefront,
                  tayarakInk,
                  stopTitle(p.title) ?? tr('محل'),
                ),
              pin(
                value.destination!.latLng,
                Icons.home_rounded,
                successInk,
                tr('عنوانك'),
              ),
            ],
          ),
          if (rider != null)
            MovingMarker(
              at: rider,
              child: pin(
                rider,
                Icons.delivery_dining,
                tayarakRed,
                tr('المندوب'),
              ).child,
            ),
        ],
      ),
    );
  }
}
