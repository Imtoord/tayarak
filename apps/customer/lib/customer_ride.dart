/// Personal ride (مشوار شخصي): the customer chooses where from and where to, sees the fare, asks for the ride and
/// follows it to the end (docs/production/PERSONAL_RIDE.md).
///
/// Three screens:
/// - [CustomerRideRequest]: the two points, the vehicle, the fare, one button.
/// - [RidePointPicker]: one point, from the map, the phone's position (once) or a saved address.
/// - [CustomerRideScreen]: the ride as it happens, read from the service every few seconds.
///
/// The fare is the one the service quoted and is paid in cash to the Rider at the end. Nothing here invents a
/// price, a position or an arrival time: what the service does not send is shown as not known yet.
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork, sessionLost;
import 'map_tiles.dart';

const _pickupGreen = Color(0xFF0F5B3A), _destinationRed = Color(0xFFD6001C);

IconData rideVehicleIcon(String vehicle) => switch (vehicle) {
  'CAR' => Icons.directions_car_filled_outlined,
  'TUKTUK' => Icons.electric_rickshaw_outlined,
  'BICYCLE' => Icons.pedal_bike,
  _ => Icons.two_wheeler,
};

String rideVehicleLabel(String vehicle) => liveVehicles[vehicle] ?? vehicle;

/// "3.2 كم" from metres; under a kilometre in metres.
String rideDistance(int meters) => meters < 1000
    ? tr('{n} متر', {'n': meters})
    : tr('{n} كم', {'n': (meters / 1000).toStringAsFixed(1)});

/// Whole minutes, at least one.
String rideMinutes(int seconds) =>
    tr('حوالي {n} دقيقة', {'n': (seconds / 60).ceil().clamp(1, 9999)});

String _clock(DateTime instant) {
  final local = cairoClock(instant),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  return tr('{time} {period}', {
    'time': '$hour:${local.minute.toString().padLeft(2, '0')}',
    'period': local.hour < 12 ? tr('ص') : tr('م'),
  });
}

Map<String, String> get rideStageLabels => {
  'SEARCHING': tr('بندوّر على مندوب'),
  'ASSIGNED': tr('المندوب جايلك'),
  'ARRIVED': tr('المندوب وصل'),
  'STARTED': tr('في الطريق'),
  'COMPLETED': tr('المشوار خلص'),
  'CANCELLED': tr('المشوار اتلغى'),
};

Tone rideStageTone(String stage) => switch (stage) {
  'COMPLETED' => Tone.success,
  'CANCELLED' => Tone.neutral,
  'ARRIVED' => Tone.warning,
  _ => Tone.info,
};

/// The two points of a trip, one under the other, joined by a line: where from, then where to.
class RideRouteCard extends StatelessWidget {
  const RideRouteCard({
    super.key,
    required this.pickup,
    required this.destination,
    this.onPickup,
    this.onDestination,
    this.onSwap,
  });
  final RidePoint? pickup, destination;
  final VoidCallback? onPickup, onDestination, onSwap;

  Widget _row({
    required String label,
    required String hint,
    required RidePoint? point,
    required Widget mark,
    required VoidCallback? onTap,
  }) => Semantics(
    button: onTap != null,
    label: point == null ? '$label: $hint' : '$label: ${point.text}',
    excludeSemantics: true,
    child: InkWell(
      onTap: onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 60),
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 8, 8, 8),
          child: Row(
            children: [
              SizedBox(width: 28, child: Center(child: mark)),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      label,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 12.5,
                      ),
                    ),
                    Text(
                      point?.text ?? hint,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w700,
                        color: point == null ? tayarakMuted : tayarakInk,
                      ),
                    ),
                  ],
                ),
              ),
              if (onTap != null)
                const Icon(Icons.chevron_right, color: tayarakMuted),
            ],
          ),
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Card(
    clipBehavior: Clip.antiAlias,
    child: Stack(
      children: [
        Column(
          children: [
            _row(
              label: tr('من فين؟'),
              hint: tr('حدد نقطة الركوب'),
              point: pickup,
              onTap: onPickup,
              mark: const DecoratedBox(
                decoration: BoxDecoration(
                  color: _pickupGreen,
                  shape: BoxShape.circle,
                ),
                child: SizedBox.square(dimension: 14),
              ),
            ),
            const Divider(height: 1, indent: 52),
            _row(
              label: tr('على فين؟'),
              hint: tr('حدد الوجهة'),
              point: destination,
              onTap: onDestination,
              mark: const Icon(
                Icons.location_on,
                color: _destinationRed,
                size: 24,
              ),
            ),
          ],
        ),
        if (onSwap != null && pickup != null && destination != null)
          PositionedDirectional(
            end: 34,
            top: 38,
            child: Material(
              color: Colors.white,
              shape: const CircleBorder(side: BorderSide(color: tayarakLine)),
              child: IconButton(
                tooltip: tr('بدّل النقطتين'),
                onPressed: onSwap,
                icon: const Icon(Icons.swap_vert, color: tayarakInk),
              ),
            ),
          ),
      ],
    ),
  );
}

/// A small map of the trip's points, and the Rider when the service sends a fresh position.
class RideMap extends StatefulWidget {
  const RideMap({
    super.key,
    required this.pickup,
    required this.destination,
    this.rider,
    this.glide = Duration.zero,
    this.height = 220,
  });
  final RidePoint pickup, destination;
  final Coordinate? rider;
  final Duration glide;
  final double height;
  @override
  State<RideMap> createState() => _RideMapState();
}

class _RideMapState extends State<RideMap> {
  final controller = MapController();
  LatLng get from => LatLng(widget.pickup.latitude, widget.pickup.longitude);
  LatLng get to =>
      LatLng(widget.destination.latitude, widget.destination.longitude);
  LatLng? get rider => widget.rider == null
      ? null
      : LatLng(widget.rider!.latitude, widget.rider!.longitude);
  List<LatLng> get points => [from, to, ?rider];

  @override
  void didUpdateWidget(RideMap old) {
    super.didUpdateWidget(old);
    final now = rider;
    final moved =
        old.pickup.latitude != widget.pickup.latitude ||
        old.pickup.longitude != widget.pickup.longitude ||
        old.destination.latitude != widget.destination.latitude ||
        old.destination.longitude != widget.destination.longitude;
    if (!moved &&
        (now == null ||
            old.rider?.latitude == now.latitude &&
                old.rider?.longitude == now.longitude)) {
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      try {
        if (controller.camera.nonRotatedSize == MapCamera.kImpossibleSize) {
          return;
        }
        // The customer's own view is kept; the camera moves only when a point would be off the map.
        if (moved ||
            (now != null && !controller.camera.visibleBounds.contains(now))) {
          controller.fitCamera(_fit(points));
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

  static CameraFit _fit(List<LatLng> points) => CameraFit.bounds(
    bounds: LatLngBounds.fromPoints(points),
    padding: const EdgeInsets.all(45),
    maxZoom: 16,
  );

  Marker _pin(LatLng at, IconData icon, Color color, String label) => Marker(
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
    final start = points, now = rider;
    return SizedBox(
      height: widget.height,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(20),
        child: FlutterMap(
          mapController: controller,
          options: MapOptions(
            initialCenter: from,
            initialZoom: 15,
            initialCameraFit: start.toSet().length < 2 ? null : _fit(start),
          ),
          children: [
            ...basemap(),
            MarkerLayer(
              markers: [
                _pin(from, Icons.trip_origin, _pickupGreen, tr('نقطة الركوب')),
                _pin(to, Icons.location_on, _destinationRed, tr('الوجهة')),
              ],
            ),
            if (now != null)
              TweenAnimationBuilder<LatLng>(
                tween: _Glide(begin: now, end: now),
                duration: widget.glide,
                builder: (context, at, _) => MarkerLayer(
                  markers: [
                    _pin(at, Icons.two_wheeler, tayarakInk, tr('المندوب')),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Glide extends Tween<LatLng> {
  _Glide({required LatLng begin, required LatLng end})
    : super(begin: begin, end: end);
  @override
  LatLng lerp(double t) => LatLng(
    begin!.latitude + (end!.latitude - begin!.latitude) * t,
    begin!.longitude + (end!.longitude - begin!.longitude) * t,
  );
}

// ---- Asking for a ride --------------------------------------------------------------------------------------

class CustomerRideRequest extends StatefulWidget {
  const CustomerRideRequest({
    super.key,
    required this.api,
    required this.regionId,
    required this.status,
    this.center,
    this.showMap,
  });
  final TayarakApi api;
  final String regionId;
  final RideRegionStatus status;

  /// Where the point picker's map opens: the middle of the customer's region.
  final LatLng? center;

  /// Whether to draw maps; by default only when the build has a basemap.
  final bool? showMap;
  @override
  State<CustomerRideRequest> createState() => _CustomerRideRequestState();
}

class _CustomerRideRequestState extends State<CustomerRideRequest>
    with ApiWork {
  RidePoint? pickup, destination;
  late String vehicle = widget.status.vehicles.first;
  bool consent = false, pricing = false;
  RideQuote? quote;
  String? quoteError;
  int asked = 0;
  String? requestKey, requestedQuote;
  Timer? expiry;

  bool get maps => widget.showMap ?? basemapEnabled;
  bool get ready => pickup != null && destination != null && consent;

  @override
  void dispose() {
    expiry?.cancel();
    super.dispose();
  }

  Future<void> pick(bool isPickup) async {
    final chosen = await Navigator.push<RidePoint>(
      context,
      MaterialPageRoute(
        builder: (_) => RidePointPicker(
          api: widget.api,
          isPickup: isPickup,
          current: isPickup ? pickup : destination,
          center: widget.center,
          showMap: widget.showMap,
        ),
      ),
    );
    if (chosen == null || !mounted) return;
    setState(() => isPickup ? pickup = chosen : destination = chosen);
    price();
  }

  /// Asks the service for the fare of exactly what is on screen. A newer question replaces an older answer.
  Future<void> price() async {
    expiry?.cancel();
    final mine = ++asked;
    if (!ready) {
      setState(() {
        quote = null;
        quoteError = null;
        pricing = false;
      });
      return;
    }
    setState(() {
      quote = null;
      quoteError = null;
      pricing = true;
    });
    try {
      final next = await widget.api.rideQuote(
        regionId: widget.regionId,
        vehicle: vehicle,
        pickup: pickup!,
        destination: destination!,
        key: mutationKey(),
      );
      if (!mounted || mine != asked) return;
      setState(() => quote = next);
      // When the fare's time is over the button asks for it again instead of sending an old price.
      final left = next.expiresAt.difference(serviceNow());
      expiry = Timer(left.isNegative ? Duration.zero : left, () {
        if (mounted) setState(() {});
      });
    } on ApiException catch (e) {
      if (!mounted || mine != asked) return;
      setState(
        () => quoteError = switch (e.status) {
          409 when e.message == outsideDeliveryAreaMessage => tr(
            'النقطة دي برّه منطقة الخدمة. اختار نقطة جوّه منطقتك.',
          ),
          409 => tr('مش قادرين نسعّر المشوار ده. غيّر نقطة الركوب أو الوجهة.'),
          503 => tr('المشاوير مش متاحة دلوقتي للمركبة دي. جرّب كمان شوية.'),
          _ => e.message,
        },
      );
    } catch (_) {
      if (!mounted || mine != asked) return;
      setState(() => quoteError = tr('مفيش اتصال. جرّب تاني.'));
    } finally {
      if (mounted && mine == asked) setState(() => pricing = false);
    }
  }

  Future<void> confirm() async {
    final fare = quote;
    if (fare == null) return;
    if (fare.expired) return price();
    CustomerRide? made;
    var refused = false;
    await work(() async {
      // The same fare keeps its key, so a lost answer never asks for two rides.
      if (requestedQuote != fare.id) requestKey = mutationKey();
      requestedQuote = fare.id;
      try {
        made = await widget.api.requestRide(fare.id, requestKey!);
      } on ApiException catch (e) {
        if (e.status != 409) rethrow;
        refused = true;
      }
    });
    if (!mounted) return;
    if (refused) {
      // Either a ride is already open (show it) or the fare is no longer good (ask again, never silently).
      final open = await widget.api.activeRide();
      if (!mounted) return;
      if (open != null) return _follow(open.id);
      setState(() => error = tr('السعر اتحدّث. راجعه واطلب تاني.'));
      return price();
    }
    if (made != null) _follow(made!.id);
  }

  void _follow(String id) => Navigator.pushReplacement<void, void>(
    context,
    MaterialPageRoute(
      builder: (_) => CustomerRideScreen(
        api: widget.api,
        rideId: id,
        showMap: widget.showMap,
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final fare = quote;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('مشوار شخصي')),
        actions: barActions(context),
      ),
      body: !widget.api.authenticated
          ? sessionLost(context)
          : PageBody(
              children: [
                Text(
                  tr('رايح فين؟'),
                  style: const TextStyle(
                    fontSize: 24,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                Text(
                  tr('حدد النقطتين وهنقولك السعر قبل ما تطلب.'),
                  style: const TextStyle(color: tayarakMuted),
                ),
                const SizedBox(height: 8),
                RideRouteCard(
                  pickup: pickup,
                  destination: destination,
                  onPickup: busy ? null : () => pick(true),
                  onDestination: busy ? null : () => pick(false),
                  onSwap: busy
                      ? null
                      : () {
                          setState(() {
                            final was = pickup;
                            pickup = destination;
                            destination = was;
                          });
                          price();
                        },
                ),
                if (widget.status.vehicles.length > 1) ...[
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    children: [
                      for (final kind in widget.status.vehicles)
                        ChoiceChip(
                          avatar: Icon(rideVehicleIcon(kind), size: 18),
                          label: Text(rideVehicleLabel(kind)),
                          selected: vehicle == kind,
                          onSelected: busy
                              ? null
                              : (_) {
                                  setState(() => vehicle = kind);
                                  price();
                                },
                        ),
                    ],
                  ),
                ],
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  value: consent,
                  onChanged: busy
                      ? null
                      : (value) {
                          setState(() => consent = value ?? false);
                          price();
                        },
                  title: Text(
                    tr('موافق إن المندوب اللي يقبل المشوار يشوف النقطتين دول.'),
                    style: const TextStyle(fontSize: 14),
                  ),
                ),
                if (maps && pickup != null && destination != null)
                  ExcludeSemantics(
                    child: IgnorePointer(
                      child: RideMap(
                        pickup: pickup!,
                        destination: destination!,
                        height: 170,
                      ),
                    ),
                  ),
                if (pricing)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 18),
                    child: Column(
                      children: [
                        LinearProgressIndicator(
                          semanticsLabel: tr('بنحسب السعر'),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          tr('بنحسب السعر على الطريق الفعلي…'),
                          style: const TextStyle(color: tayarakMuted),
                        ),
                      ],
                    ),
                  ),
                if (quoteError != null)
                  Notice(
                    quoteError!,
                    tone: Tone.warning,
                    action: Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: TextButton(
                        onPressed: busy ? null : price,
                        child: Text(tr('جرّب تاني')),
                      ),
                    ),
                  ),
                if (fare != null) _fareCard(fare),
                stateNotice(),
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: busy || pricing || fare == null ? null : confirm,
                  child: Text(
                    fare == null
                        ? tr('اطلب المشوار')
                        : fare.expired
                        ? tr('حدّث السعر')
                        : tr('اطلب المشوار • {fare}', {
                            'fare': egp(fare.farePiasters),
                          }),
                  ),
                ),
                if (fare == null && !pricing && quoteError == null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Text(
                      pickup == null || destination == null
                          ? tr('حدد نقطة الركوب والوجهة علشان السعر يظهر.')
                          : tr('وافق على مشاركة النقطتين علشان السعر يظهر.'),
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: tayarakMuted),
                    ),
                  ),
              ],
            ),
    );
  }

  Widget _fareCard(RideQuote fare) => Card(
    child: Padding(
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(rideVehicleIcon(fare.vehicleType), color: tayarakRed),
                  const SizedBox(width: 8),
                  Text(
                    rideVehicleLabel(fare.vehicleType),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                ],
              ),
              Text(
                egp(fare.farePiasters),
                style: const TextStyle(
                  fontSize: 26,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            tr('{distance} • {time}', {
              'distance': rideDistance(fare.routeMeters),
              'time': rideMinutes(fare.routeSeconds),
            }),
            style: const TextStyle(color: tayarakMuted),
          ),
          const Divider(height: 22),
          Row(
            children: [
              const Icon(
                Icons.payments_outlined,
                size: 20,
                color: tayarakMuted,
              ),
              const SizedBox(width: 8),
              Expanded(child: Text(tr('هتدفع كاش للمندوب في آخر المشوار.'))),
            ],
          ),
          Row(
            children: [
              const Icon(
                Icons.lock_clock_outlined,
                size: 20,
                color: tayarakMuted,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  fare.expired
                      ? tr('وقت السعر خلص. حدّثه قبل ما تطلب.')
                      : tr('السعر ثابت لحد الساعة {time}.', {
                          'time': _clock(fare.expiresAt),
                        }),
                ),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}

// ---- Choosing one point -------------------------------------------------------------------------------------

class RidePointPicker extends StatefulWidget {
  const RidePointPicker({
    super.key,
    required this.api,
    required this.isPickup,
    this.current,
    this.center,
    this.showMap,
  });
  final TayarakApi api;
  final bool isPickup;
  final RidePoint? current;
  final LatLng? center;
  final bool? showMap;
  @override
  State<RidePointPicker> createState() => _RidePointPickerState();
}

class _RidePointPickerState extends State<RidePointPicker> with ApiWork {
  final form = GlobalKey<FormState>();
  final map = MapController();
  late final words = TextEditingController(text: widget.current?.text);
  late LatLng? point = widget.current == null
      ? null
      : LatLng(widget.current!.latitude, widget.current!.longitude);
  List<CustomerAddress> saved = [];
  bool mapReady = false;

  bool get maps => widget.showMap ?? basemapEnabled;
  static bool get gpsSupported =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => loadSaved());
  }

  @override
  void dispose() {
    words.dispose();
    map.dispose();
    super.dispose();
  }

  /// Saved addresses are a shortcut; without them the map and the phone's position still work.
  Future<void> loadSaved() async {
    try {
      final rows = await widget.api.addresses();
      if (mounted) setState(() => saved = rows);
    } catch (_) {}
  }

  void show(LatLng at) {
    if (mapReady) map.move(at, 17);
  }

  /// One position, once, when the customer asks. The app never follows the customer.
  Future<void> here() => work(() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw ApiException(0, tr('شغّل الـ GPS من إعدادات الموبايل.'));
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      throw ApiException(
        0,
        tr('من غير إذن الموقع، حط الدبوس على الخريطة أو اختار عنوان محفوظ.'),
      );
    }
    final p = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        timeLimit: Duration(seconds: 20),
      ),
    );
    if (p.isMocked) throw ApiException(0, tr('الموقع ده مش حقيقي.'));
    if (!mounted) return;
    setState(() => point = LatLng(p.latitude, p.longitude));
    show(point!);
  });

  void useSaved(CustomerAddress address) {
    setState(() {
      point = LatLng(address.latitude, address.longitude);
      words.text = address.text;
      error = null;
    });
    show(point!);
  }

  void done() {
    if (point == null) {
      setState(
        () => error = tr('حدد المكان على الخريطة أو اختار عنوان محفوظ.'),
      );
      return;
    }
    if (!form.currentState!.validate()) return;
    Navigator.pop(
      context,
      RidePoint(plainMessage(words.text), point!.latitude, point!.longitude),
    );
  }

  @override
  Widget build(BuildContext context) {
    final color = widget.isPickup ? _pickupGreen : _destinationRed;
    final name = widget.isPickup ? tr('نقطة الركوب') : tr('الوجهة');
    return Scaffold(
      appBar: AppBar(title: Text(name)),
      body: Form(
        key: form,
        child: PageBody(
          children: [
            if (maps) ...[
              SizedBox(
                height: 280,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(20),
                  child: FlutterMap(
                    mapController: map,
                    options: MapOptions(
                      initialCenter:
                          point ??
                          widget.center ??
                          const LatLng(30.0444, 31.2357),
                      initialZoom: point != null
                          ? 17
                          : (widget.center != null ? 13 : 11),
                      onMapReady: () => mapReady = true,
                      onTap: busy
                          ? null
                          : (_, at) => setState(() {
                              point = at;
                              error = null;
                            }),
                    ),
                    children: [
                      ...basemap(),
                      if (point != null)
                        MarkerLayer(
                          markers: [
                            Marker(
                              point: point!,
                              width: 44,
                              height: 44,
                              child: Icon(
                                widget.isPickup
                                    ? Icons.trip_origin
                                    : Icons.location_on,
                                size: 40,
                                color: color,
                                semanticLabel: name,
                              ),
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  tr('دوس على الخريطة في المكان بالظبط.'),
                  style: const TextStyle(color: tayarakMuted),
                ),
              ),
            ],
            if (gpsSupported) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: busy ? null : here,
                icon: const Icon(Icons.my_location),
                label: Text(tr('استخدم مكاني دلوقتي')),
              ),
              Text(
                tr('بناخد موقعك مرة واحدة بس لما تدوس، ومش بنتابعه بعد كده.'),
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
            ],
            if (point != null) Notice(tr('المكان متحدد.'), tone: Tone.success),
            const SizedBox(height: 8),
            TextFormField(
              controller: words,
              maxLength: 200,
              minLines: 1,
              maxLines: 3,
              decoration: InputDecoration(
                labelText: tr('وصف المكان للمندوب'),
                hintText: widget.isPickup
                    ? tr('مثلاً: قدام الصيدلية، جنب البوابة')
                    : tr('مثلاً: اسم الشارع أو علامة مميزة'),
              ),
              validator: (value) => plainMessage(value ?? '').isEmpty
                  ? tr('اكتب وصف قصير للمكان')
                  : null,
            ),
            if (saved.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                tr('عناويني المحفوظة'),
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                ),
              ),
              for (final address in saved)
                Card(
                  clipBehavior: Clip.antiAlias,
                  child: ListTile(
                    leading: const Icon(
                      Icons.place_outlined,
                      color: tayarakRed,
                    ),
                    title: Text(
                      address.label,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                    subtitle: Text(
                      address.details,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                    selected:
                        point?.latitude == address.latitude &&
                        point?.longitude == address.longitude,
                    onTap: busy ? null : () => useSaved(address),
                  ),
                ),
            ],
            if (!maps && !gpsSupported && saved.isEmpty)
              Notice(
                tr('ضيف عنوان من «عناويني» الأول علشان تختاره هنا.'),
                tone: Tone.info,
              ),
            stateNotice(),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: busy ? null : done,
              child: Text(
                widget.isPickup ? tr('تأكيد نقطة الركوب') : tr('تأكيد الوجهة'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ---- Following the ride -------------------------------------------------------------------------------------

class CustomerRideScreen extends StatefulWidget {
  const CustomerRideScreen({
    super.key,
    required this.api,
    required this.rideId,
    this.showMap,
    this.onAgain,
  });
  final TayarakApi api;
  final String rideId;
  final bool? showMap;

  /// Opens a new request after this ride ended; without it the button is not shown.
  final VoidCallback? onAgain;
  @override
  State<CustomerRideScreen> createState() => _CustomerRideScreenState();
}

class _CustomerRideScreenState extends State<CustomerRideScreen> {
  CustomerRide? ride;
  String? error;
  bool loading = false, working = false;
  Timer? next;
  int epoch = 0;
  String? cancelKey;
  late final String? actor = widget.api.identity?.id;
  late final int revision = widget.api.sessionRevision;
  AppLifecycleListener? lifecycle;

  bool get sameSession =>
      widget.api.authenticated &&
      widget.api.identity?.id == actor &&
      widget.api.sessionRevision == revision;

  @override
  void initState() {
    super.initState();
    lifecycle = AppLifecycleListener(onResume: load);
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  @override
  void dispose() {
    next?.cancel();
    lifecycle?.dispose();
    epoch++;
    super.dispose();
  }

  Future<void> load() async {
    next?.cancel();
    if (!mounted) return;
    if (!sameSession) {
      setState(() {
        ride = null;
        error = tr('الجلسة اتغيّرت. افتح المشوار تاني.');
      });
      return;
    }
    final mine = ++epoch;
    setState(() => loading = true);
    var wait = const Duration(seconds: 15);
    try {
      final result = await widget.api.ride(widget.rideId);
      if (!mounted || mine != epoch) return;
      final was = ride?.stage;
      wait = result.pollAfter;
      setState(() {
        ride = result;
        error = null;
      });
      if (was != null && was != result.stage) {
        // A new stage is said aloud once and felt, so the customer need not stare at the screen.
        HapticFeedback.mediumImpact();
      }
    } on ApiException catch (e) {
      if (!mounted || mine != epoch) return;
      final gone = e.status == 401 || e.status == 403 || e.status == 404;
      setState(() {
        // An old position or code must not stay on screen as if it were still true.
        if (gone) ride = null;
        error = e.message;
      });
      if (gone) return;
    } catch (_) {
      if (!mounted || mine != epoch) return;
      setState(() => error = tr('مفيش اتصال. هنحاول تاني لوحدنا.'));
    } finally {
      if (mounted && mine == epoch) setState(() => loading = false);
    }
    if (mounted && mine == epoch && ride?.open != false && sameSession) {
      next = Timer(wait, load);
    }
  }

  Future<void> cancel() async {
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('تلغي المشوار؟')),
        content: Text(
          ride?.stage == 'SEARCHING'
              ? tr('الإلغاء دلوقتي من غير أي رسوم.')
              : tr(
                  'المندوب في طريقه ليك. الإلغاء دلوقتي من غير رسوم، بس بلاش لو مش ضروري.',
                ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('خلّي المشوار')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('إلغاء المشوار')),
          ),
        ],
      ),
    );
    if (agreed != true || !mounted || working) return;
    setState(() => working = true);
    try {
      await widget.api.cancelRide(widget.rideId, cancelKey ??= mutationKey());
    } on ApiException catch (e) {
      if (mounted) {
        setState(
          () => error = e.status == 409
              ? tr('المشوار بدأ أو خلص خلاص، فمش هينفع يتلغي من هنا.')
              : e.message,
        );
      }
    } catch (_) {
      if (mounted) setState(() => error = tr('مفيش اتصال. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => working = false);
    }
    await load();
  }

  @override
  Widget build(BuildContext context) {
    final value = ride;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('مشوارك')),
        actions: barActions(context, [
          if (value != null && value.code.isNotEmpty)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 6),
              child: Center(child: StatusChip('#${value.code}')),
            ),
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
          if (error != null) Notice(error!, tone: Tone.warning),
          if (value == null && error == null)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (value != null) ...[
            _hero(value),
            if (value.open) RideSteps(stage: value.stage),
            if (value.startCode != null) _code(value.startCode!, value.stage),
            if (value.riderName != null) _rider(value),
            if ((widget.showMap ?? basemapEnabled) && value.open) ...[
              const SizedBox(height: 8),
              RideMap(
                pickup: value.pickup,
                destination: value.destination,
                rider: value.riderPosition,
                glide: MediaQuery.maybeDisableAnimationsOf(context) ?? false
                    ? Duration.zero
                    : value.pollAfter * 0.85,
              ),
            ],
            const SizedBox(height: 8),
            RideRouteCard(pickup: value.pickup, destination: value.destination),
            _money(value),
            if (value.canCancel) ...[
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: working ? null : cancel,
                icon: const Icon(Icons.close),
                label: Text(tr('إلغاء المشوار')),
              ),
            ],
            if (value.stage == 'STARTED')
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  tr('المشوار بدأ. لو في مشكلة كلّم الدعم من حسابك.'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: tayarakMuted, fontSize: 13),
                ),
              ),
            if (value.stage == 'COMPLETED') ...[
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: () => Navigator.push<void>(
                  context,
                  MaterialPageRoute(
                    builder: (_) =>
                        ReviewOrderScreen(api: widget.api, orderId: value.id),
                  ),
                ),
                icon: const Icon(Icons.star_outline_rounded),
                label: Text(tr('قيّم المندوب')),
              ),
            ],
            if (!value.open && widget.onAgain != null) ...[
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: widget.onAgain,
                child: Text(tr('اطلب مشوار تاني')),
              ),
            ],
          ],
        ],
      ),
    );
  }

  /// What is happening now, in one line a person can read at a glance and a screen reader announces on change.
  Widget _hero(CustomerRide value) {
    final (icon, title, detail) = switch (value.stage) {
      'SEARCHING' => (
        Icons.radar,
        tr('بندوّر على أقرب مندوب'),
        value.searchSlow
            ? tr(
                'البحث واخد وقت أطول من المعتاد. لسه بنحاول، وتقدر تلغي من غير رسوم.',
              )
            : tr('ثواني وهنلاقيلك مندوب. خلّي الشاشة مفتوحة.'),
      ),
      'ASSIGNED' => (
        Icons.two_wheeler,
        tr('المندوب جايلك'),
        value.etaAt == null
            ? tr('استناه عند نقطة الركوب.')
            : tr('هيوصلك حوالي الساعة {time} (تقدير، مش وعد).', {
                'time': _clock(value.etaAt!),
              }),
      ),
      'ARRIVED' => (
        Icons.emoji_people,
        tr('المندوب وصل ومستنيك'),
        tr('اركب وقوله كود البدء.'),
      ),
      'STARTED' => (
        Icons.navigation_outlined,
        tr('في الطريق للوجهة'),
        value.etaAt == null
            ? tr('رحلة سعيدة.')
            : tr('الوصول حوالي الساعة {time} (تقدير، مش وعد).', {
                'time': _clock(value.etaAt!),
              }),
      ),
      'COMPLETED' => (
        Icons.check_circle_outline,
        tr('وصلت بالسلامة'),
        tr('شكراً إنك اخترت طيارك.'),
      ),
      _ => (
        Icons.cancel_outlined,
        tr('المشوار اتلغى'),
        switch (value.cancelledBy) {
          'CUSTOMER' => tr('إنت لغيت المشوار. مفيش أي رسوم.'),
          'RIDER' => tr('المندوب قفل المشوار لأنه ملقاكش عند نقطة الركوب.'),
          'SYSTEM' => tr(
            'ملقيناش مندوب متاح في الوقت ده. جرّب تاني كمان شوية.',
          ),
          _ => tr('خدمة العملاء لغت المشوار. مفيش أي رسوم.'),
        },
      ),
    };
    final (ink, fill) = switch (rideStageTone(value.stage)) {
      Tone.success => (const Color(0xFF0F5B3A), const Color(0xFFE5F5EC)),
      Tone.warning => (const Color(0xFF7A4B00), const Color(0xFFFFF3DA)),
      Tone.neutral => (tayarakInk, const Color(0xFFF0ECF1)),
      _ => (const Color(0xFF264A7D), const Color(0xFFEAF1FB)),
    };
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          color: fill,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          children: [
            Icon(icon, size: 38, color: ink),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(
                      color: ink,
                      fontSize: 19,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  Text(detail, style: TextStyle(color: ink)),
                  if (value.stage == 'SEARCHING') ...[
                    const SizedBox(height: 10),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(99),
                      child: LinearProgressIndicator(
                        minHeight: 5,
                        color: ink,
                        backgroundColor: Colors.white,
                        semanticsLabel: tr('بندوّر على مندوب'),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _code(String code, String stage) => Card(
    child: Padding(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 16),
      child: Column(
        children: [
          Text(
            tr('كود البدء'),
            style: const TextStyle(
              color: tayarakMuted,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 4),
          Semantics(
            label: tr('كود البدء {code}', {'code': code.split('').join(' ')}),
            excludeSemantics: true,
            child: Directionality(
              // Digits read left to right in both languages.
              textDirection: TextDirection.ltr,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  for (final digit in code.split(''))
                    Container(
                      width: 52,
                      height: 60,
                      margin: const EdgeInsets.symmetric(horizontal: 5),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: tayarakCanvas,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: tayarakLine),
                      ),
                      child: Text(
                        digit,
                        style: const TextStyle(
                          fontSize: 30,
                          height: 1.1,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            stage == 'ARRIVED'
                ? tr('قول الكود ده للمندوب دلوقتي علشان المشوار يبدأ.')
                : tr('قول الكود للمندوب لما تركب معاه بس، مش قبل كده.'),
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 13.5),
          ),
        ],
      ),
    ),
  );

  Widget _rider(CustomerRide value) => Card(
    child: ListTile(
      contentPadding: const EdgeInsetsDirectional.fromSTEB(14, 6, 8, 6),
      leading: DecoratedBox(
        decoration: const BoxDecoration(
          color: Color(0xFFFFEFEA),
          shape: BoxShape.circle,
        ),
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Icon(
            rideVehicleIcon(value.riderVehicle ?? value.vehicleType),
            color: tayarakRed,
          ),
        ),
      ),
      title: Text(
        isolate(value.riderName!),
        style: const TextStyle(fontWeight: FontWeight.w800),
      ),
      subtitle: Text(
        tr('المندوب • {vehicle}', {
          'vehicle': rideVehicleLabel(value.riderVehicle ?? value.vehicleType),
        }),
      ),
      trailing: value.chatAvailable
          ? IconButton.filledTonal(
              tooltip: tr('كلّم المندوب'),
              onPressed: () => Navigator.push<void>(
                context,
                MaterialPageRoute(
                  builder: (_) => ChatScreen(
                    api: widget.api,
                    orderId: value.id,
                    channel: 'rider',
                    title: tr('المندوب'),
                  ),
                ),
              ),
              icon: const Icon(Icons.chat_bubble_outline),
            )
          : null,
    ),
  );

  Widget _money(CustomerRide value) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Row(
        children: [
          const Icon(Icons.payments_outlined, color: tayarakMuted),
          const SizedBox(width: 10),
          Expanded(
            // The amount drops under its label when the text is large or the fare is long.
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 12,
              children: [
                Text(switch (value.stage) {
                  'COMPLETED' => tr('دفعت كاش للمندوب'),
                  'CANCELLED' => tr('سعر المشوار (ما اتدفعش)'),
                  _ => tr('هتدفع كاش للمندوب في الآخر'),
                }),
                Text(
                  egp(value.farePiasters),
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w900,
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

/// The four steps of an open ride, with the current one marked. Read as one sentence by a screen reader.
class RideSteps extends StatelessWidget {
  const RideSteps({super.key, required this.stage});
  final String stage;
  static const order = ['SEARCHING', 'ASSIGNED', 'ARRIVED', 'STARTED'];
  @override
  Widget build(BuildContext context) {
    final at = order.indexOf(stage);
    final labels = [tr('بحث'), tr('جايلك'), tr('وصل'), tr('في الطريق')];
    return Semantics(
      label: tr('الخطوة {n} من {total}: {name}', {
        'n': at + 1,
        'total': order.length,
        'name': labels[at < 0 ? 0 : at],
      }),
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 4),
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
                    const SizedBox(height: 5),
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

// ---- My rides -----------------------------------------------------------------------------------------------

class CustomerRides extends StatefulWidget {
  const CustomerRides({super.key, required this.api, this.onNew});
  final TayarakApi api;

  /// Opens a new request; without it the empty list offers nothing to press.
  final VoidCallback? onNew;
  @override
  State<CustomerRides> createState() => _CustomerRidesState();
}

class _CustomerRidesState extends State<CustomerRides> with ApiWork {
  List<RideSummary>? rows;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final next = await widget.api.rides();
    if (mounted) setState(() => rows = next);
  });

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('مشاويري')), actions: barActions(context)),
    body: !widget.api.authenticated
        ? sessionLost(context)
        : PageBody(
            onRefresh: load,
            children: [
              stateNotice(),
              if (rows?.isEmpty ?? false)
                EmptyState(
                  icon: Icons.two_wheeler,
                  title: tr('لسه مفيش مشاوير'),
                  message: tr('أول مشوار تطلبه هيظهر هنا.'),
                  action: widget.onNew == null
                      ? null
                      : FilledButton(
                          onPressed: widget.onNew,
                          child: Text(tr('اطلب مشوار')),
                        ),
                ),
              for (final ride in rows ?? <RideSummary>[])
                Card(
                  clipBehavior: Clip.antiAlias,
                  child: InkWell(
                    onTap: () async {
                      await Navigator.push<void>(
                        context,
                        MaterialPageRoute(
                          builder: (_) => CustomerRideScreen(
                            api: widget.api,
                            rideId: ride.id,
                          ),
                        ),
                      );
                      if (mounted) load();
                    },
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
                                rideStageLabels[ride.stage] ?? ride.stage,
                                tone: rideStageTone(ride.stage),
                              ),
                              Text(
                                egp(ride.farePiasters),
                                style: const TextStyle(
                                  fontWeight: FontWeight.w900,
                                  fontSize: 16,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Text(
                            tr('من: {place}', {
                              'place': isolate(ride.pickup.text),
                            }),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          Text(
                            tr('إلى: {place}', {
                              'place': isolate(ride.destination.text),
                            }),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          if (ride.createdAt != null)
                            Text(
                              cairoMoment(ride.createdAt!),
                              style: const TextStyle(
                                color: tayarakMuted,
                                fontSize: 13,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
            ],
          ),
  );
}
