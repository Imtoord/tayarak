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
  if (minutes < 60) return tr('من {n} دقيقة', {'n': minutes});
  return tr('الساعة {time}', {'time': _clock(instant)});
}

class OrderTrackingScreen extends StatefulWidget {
  const OrderTrackingScreen({
    super.key,
    required this.api,
    required this.orderId,
    this.clock = DateTime.now,
    this.showMap,
    this.anything = false,
  });
  final TayarakApi api;
  final String orderId;

  /// [orderId] is an order-anything request: the same screen, from `GET /api/anything/orders/:id/tracking`. No
  /// Rider photo is asked for (that service exists for orders only).
  final bool anything;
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
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('تتبع المندوب')),
        actions: barActions(context, [
          IconButton(
            tooltip: tr('تحديث'),
            onPressed: loading ? null : load,
            icon: const Icon(Icons.refresh),
          ),
        ]),
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          if (error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Notice(error!, tone: Tone.warning),
            ),
          if (value == null && error == null)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (value != null) ...[
            _status(value),
            if (photo != null &&
                (value.state == 'ON_THE_WAY' ||
                    value.state == 'LOCATION_STALE'))
              Padding(
                padding: const EdgeInsets.only(top: 10),
                child: Row(
                  children: [
                    ClipOval(
                      child: Image.memory(
                        photo!,
                        width: 56,
                        height: 56,
                        fit: BoxFit.cover,
                        gaplessPlayback: true,
                        semanticLabel: tr('صورة المندوب اللي جايلك'),
                        errorBuilder: (_, _, _) => const SizedBox.square(
                          dimension: 56,
                          child: Icon(Icons.person, color: tayarakMuted),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        tr('ده المندوب اللي جايلك. اتأكد منه وانت بتستلم.'),
                      ),
                    ),
                  ],
                ),
              ),
            if (value.sandbox)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Notice(
                  tr('طلب تجريبي: المكان والمواعيد بيانات تجريبية.'),
                  tone: Tone.info,
                ),
              ),
            if ((widget.showMap ?? basemapEnabled) &&
                value.destination != null) ...[
              const SizedBox(height: 12),
              _map(value),
            ],
            const SizedBox(height: 12),
            _timeline(value),
          ],
        ],
      ),
    );
  }

  Widget _status(OrderTrackingView value) {
    final now = widget.clock();
    return switch (value.state) {
      'ON_THE_WAY' => Notice(
        value.riderAt == null
            ? tr('المندوب في الطريق.')
            : tr('المندوب في الطريق • آخر مكان {ago}', {
                'ago': _ago(value.riderAt!, now),
              }),
        tone: Tone.success,
      ),
      'LOCATION_STALE' => Notice(
        value.lastLocationAt == null
            ? tr('مكان المندوب مش متاح دلوقتي. الطلب لسه معاه.')
            : tr(
                'مكان المندوب مش متحدّث (آخر مرة {ago}). مش هنعرض مكان قديم كأنه الحالي.',
                {'ago': _ago(value.lastLocationAt!, now)},
              ),
        tone: Tone.warning,
      ),
      'WAITING_FOR_RIDER' => Notice(
        tr('لسه بندوّر على مندوب لطلبك.'),
        tone: Tone.info,
      ),
      'ENDED' => Notice(
        tr('التتبع خلص. مفيش مكان بيتعرض بعد ما الطلب يخلص أو يتلغي.'),
        tone: Tone.neutral,
      ),
      _ => Notice(
        tr('التتبع واقف دلوقتي لأن الطلب عليه مراجعة أو طلب إلغاء.'),
        tone: Tone.warning,
      ),
    };
  }

  Widget _map(OrderTrackingView value) => _LiveTrackingMap(
    view: value,
    // The marker glides between two readings instead of jumping; it reaches the newest one before the next.
    glide: MediaQuery.maybeDisableAnimationsOf(context) ?? false
        ? Duration.zero
        : value.pollAfter * 0.85,
  );

  /// The same facts without a map, for phones without a basemap and for screen readers.
  Widget _timeline(OrderTrackingView value) {
    final rows = <(IconData, String)>[
      if (value.pickups.isNotEmpty)
        (
          Icons.storefront,
          tr('لسه هيستلم من: {shops}', {
            'shops': joinNames(value.pickups.map((p) => p.title ?? tr('محل'))),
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
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (icon, label) in rows)
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(icon, color: tayarakMuted),
            title: Text(label),
          ),
      ],
    );
  }
}

/// One map for the whole visit: the camera fits the points once and follows only if the Rider leaves the view, so
/// the tiles are not loaded again on every reading and a customer who moved the map keeps their view.
class _LiveTrackingMap extends StatefulWidget {
  const _LiveTrackingMap({required this.view, required this.glide});
  final OrderTrackingView view;
  final Duration glide;
  @override
  State<_LiveTrackingMap> createState() => _LiveTrackingMapState();
}

class _LiveTrackingMapState extends State<_LiveTrackingMap> {
  final controller = MapController();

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
        if (controller.camera.nonRotatedSize != MapCamera.kImpossibleSize &&
            !controller.camera.visibleBounds.contains(rider)) {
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

  Marker pin(LatLng at, IconData icon, Color color, String label) => Marker(
    point: at,
    width: 40,
    height: 40,
    child: Tooltip(
      message: label,
      child: Icon(icon, size: 34, color: color, semanticLabel: label),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final value = widget.view, start = points;
    final rider = value.rider?.latLng;
    return SizedBox(
      height: 280,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(16),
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
          ),
          children: [
            ...basemap(),
            MarkerLayer(
              markers: [
                for (final p in value.pickups)
                  pin(
                    p.latLng,
                    Icons.storefront,
                    const Color(0xFF7A4B00),
                    p.title ?? tr('محل'),
                  ),
                pin(
                  value.destination!.latLng,
                  Icons.home_rounded,
                  const Color(0xFFD6001C),
                  tr('عنوانك'),
                ),
              ],
            ),
            if (rider != null)
              TweenAnimationBuilder<LatLng>(
                tween: _LatLngTween(begin: rider, end: rider),
                duration: widget.glide,
                builder: (context, at, _) => MarkerLayer(
                  markers: [
                    pin(
                      at,
                      Icons.delivery_dining,
                      const Color(0xFF0F5B3A),
                      tr('المندوب'),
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

class _LatLngTween extends Tween<LatLng> {
  _LatLngTween({required LatLng begin, required LatLng end})
    : super(begin: begin, end: end);
  @override
  LatLng lerp(double t) => LatLng(
    begin!.latitude + (end!.latitude - begin!.latitude) * t,
    begin!.longitude + (end!.longitude - begin!.longitude) * t,
  );
}
