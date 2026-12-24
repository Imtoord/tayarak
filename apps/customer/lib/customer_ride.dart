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

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/moving_marker.dart';
import 'package:tayarak_api/map/place_pin.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork, sessionLost;
import 'customer_design.dart' show hourText;
import 'map_tiles.dart';
import 'phone_place.dart';

const _pickupGreen = successInk, _destinationRed = tayarakRed;

IconData rideVehicleIcon(String vehicle) => switch (vehicle) {
  'CAR' => Icons.directions_car_filled_outlined,
  'TUKTUK' => Icons.electric_rickshaw_outlined,
  'BICYCLE' => Icons.pedal_bike,
  _ => Icons.two_wheeler,
};

String rideVehicleLabel(String vehicle) => liveVehicles[vehicle] ?? vehicle;

/// Half the space between two parts of a page, like a card's own margin: every gap is the same.
const _apart = EdgeInsets.symmetric(vertical: 6);

/// What is happening with a ride, in the words of its page and of its bar on the home.
String rideStageText(String stage) => switch (stage) {
  'SEARCHING' => tr('بندوّر على أقرب مندوب'),
  'ASSIGNED' => tr('المندوب جايلك'),
  'ARRIVED' => tr('المندوب وصل ومستنيك'),
  'STARTED' => tr('في الطريق للوجهة'),
  'COMPLETED' => tr('وصلت بالسلامة'),
  _ => tr('المشوار اتلغى'),
};

/// Whole minutes, at least one.
String rideMinutes(int seconds) => tr('حوالي {time}', {
  'time': minutesText((seconds / 60).ceil().clamp(1, 9999)),
});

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
    label: point == null ? '$label: $hint' : '$label: ${point.shown}',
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
                      point?.shown ?? hint,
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
    this.height = 220,
  });
  final RidePoint pickup, destination;
  final Coordinate? rider;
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
            // North stays up: nothing on the page turns the map back.
            interactionOptions: const InteractionOptions(
              flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
            ),
          ),
          children: [
            ...basemap(),
            MarkerLayer(
              markers: [
                _pin(from, Icons.trip_origin, _pickupGreen, tr('نقطة الركوب')),
                placePin(to, label: tr('الوجهة'), color: _destinationRed),
              ],
            ),
            if (now != null)
              MovingMarker(
                at: now,
                size: 40,
                child: _pin(
                  now,
                  Icons.two_wheeler,
                  tayarakInk,
                  tr('المندوب'),
                ).child,
              ),
          ],
        ),
      ),
    );
  }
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

  /// The motorcycle where rides have one, whatever comes first in the list.
  late String vehicle = widget.status.vehicles.contains('MOTORCYCLE')
      ? 'MOTORCYCLE'
      : widget.status.vehicles.first;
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
          near: isPickup || pickup == null
              ? null
              : LatLng(pickup!.latitude, pickup!.longitude),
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
        // A reason the customer can act on (a paused account, too many open orders) is shown, not priced again.
        if (e.status != 409 || e.known) rethrow;
        refused = true;
      }
    });
    if (!mounted) return;
    if (refused) {
      // Either a ride is already open (show it) or the fare is no longer good (ask again, never silently).
      CustomerRide? open;
      try {
        open = await widget.api.activeRide();
      } on ApiException catch (_) {}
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
      appBar: AppBar(title: Text(tr('مشوار شخصي'))),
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
                const SizedBox(height: 6),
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
                  const SizedBox(height: 6),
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
                  Padding(
                    padding: _apart,
                    child: ExcludeSemantics(
                      child: IgnorePointer(
                        child: RideMap(
                          pickup: pickup!,
                          destination: destination!,
                          height: 170,
                        ),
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
              ],
            ),
      bottomNavigationBar: !widget.api.authenticated
          ? null
          : BottomBar(
              note: fare != null || pricing || quoteError != null
                  ? null
                  : pickup == null || destination == null
                  ? tr('حدد نقطة الركوب والوجهة علشان السعر يظهر.')
                  : tr('وافق على مشاركة النقطتين علشان السعر يظهر.'),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  stateNotice(),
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
                ],
              ),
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
              'distance': distanceText(fare.routeMeters),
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
                          'time': hourText(fare.expiresAt),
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
    this.near,
    this.showMap,
  });
  final TayarakApi api;
  final bool isPickup;
  final RidePoint? current;

  /// The middle of the customer's area.
  final LatLng? center;

  /// Where the ride starts, while its end is chosen: the map opens there.
  final LatLng? near;
  final bool? showMap;
  @override
  State<RidePointPicker> createState() => _RidePointPickerState();
}

class _RidePointPickerState extends State<RidePointPicker> with ApiWork {
  final map = MapController();

  late final words = TextEditingController(
    text: widget.current?.text == RidePoint.pinOnly
        ? null
        : widget.current?.text,
  );
  late LatLng? point = widget.current == null
      ? null
      : LatLng(widget.current!.latitude, widget.current!.longitude);

  /// How many metres off the phone's own position may be, when it is too far off to be the place.
  int? rough;
  List<CustomerAddress> saved = [];
  bool mapReady = false;

  bool get maps => widget.showMap ?? basemapEnabled;

  /// The point is in another town than the customer's area, where the service refuses the trip.
  bool get far =>
      point != null &&
      widget.center != null &&
      const Distance()(widget.center!, point!) > 50000;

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

  /// Another place than the saved address that was chosen: its words do not describe it.
  void moveTo(LatLng at, {int? rough}) => setState(() {
    if (saved.any((address) => address.text == words.text)) words.clear();
    point = at;
    this.rough = rough;
    error = null;
  });

  /// One position, once, when the customer asks. The app never follows the customer.
  Future<void> here() => work(() async {
    final found = await phonePlace(
      refused: tr(
        'من غير إذن الموقع، حط الدبوس على الخريطة أو اختار عنوان محفوظ.',
      ),
    );
    if (!mounted) return;
    moveTo(found.at, rough: found.rough);
    show(found.at);
  });

  void useSaved(CustomerAddress address) {
    setState(() {
      point = LatLng(address.latitude, address.longitude);
      rough = null;
      words.text = address.text;
      error = null;
    });
    show(point!);
  }

  bool isAt(CustomerAddress address) =>
      point?.latitude == address.latitude &&
      point?.longitude == address.longitude;

  void done() {
    if (point == null) {
      setState(
        () => error = tr('حدد المكان على الخريطة أو اختار عنوان محفوظ.'),
      );
      return;
    }
    final said = plainMessage(words.text);
    Navigator.pop(
      context,
      RidePoint(
        // The pin is the place; the words only help the Rider find it.
        said.isEmpty ? RidePoint.pinOnly : said,
        point!.latitude,
        point!.longitude,
      ),
    );
  }

  Widget? get placeState => far
      ? Notice(
          tr('المكان ده بعيد عن منطقتك. اختار مكان جوّه منطقة الخدمة.'),
          tone: Tone.warning,
        )
      : rough != null
      ? Notice(
          tr(
            'المكان تقريبي (ممكن يفرق {n} متر). دوس على الخريطة في المكان بالظبط.',
            {'n': rough},
          ),
          tone: Tone.warning,
        )
      : point != null
      ? Hint(
          maps
              ? tr('المكان متحدد. لو مش مظبوط، دوس على الخريطة في المكان الصح.')
              : tr('المكان متحدد.'),
          icon: Icons.check_circle_outline,
          tone: Tone.success,
        )
      : maps
      ? Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text(
            tr('دوس على الخريطة في المكان بالظبط.'),
            style: const TextStyle(color: tayarakMuted, fontSize: 13),
          ),
        )
      : null;

  @override
  Widget build(BuildContext context) {
    final color = widget.isPickup ? _pickupGreen : _destinationRed;
    final name = widget.isPickup ? tr('نقطة الركوب') : tr('الوجهة');
    return Scaffold(
      appBar: AppBar(title: Text(name)),
      body: PageBody(
        children: [
          if (phonePlaceSupported) ...[
            // Most rides start where the customer stands.
            widget.isPickup
                ? FilledButton.icon(
                    onPressed: busy ? null : here,
                    icon: const Icon(Icons.my_location),
                    label: Text(tr('استخدم مكاني دلوقتي')),
                  )
                : OutlinedButton.icon(
                    onPressed: busy ? null : here,
                    icon: const Icon(Icons.my_location),
                    label: Text(tr('استخدم مكاني دلوقتي')),
                  ),
            const SizedBox(height: 6),
            Text(
              tr('بناخد موقعك مرة واحدة بس لما تدوس، ومش بنتابعه بعد كده.'),
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
          ],
          if (saved.isNotEmpty) ...[
            const SizedBox(height: 10),
            GroupTitle(tr('عناويني المحفوظة')),
            Wrap(
              spacing: 8,
              children: [
                for (final address in saved)
                  ChoicePill(
                    label: address.label,
                    icon: Icons.place_outlined,
                    selected: isAt(address),
                    onTap: busy ? null : () => useSaved(address),
                  ),
              ],
            ),
          ],
          if (maps) ...[
            const SizedBox(height: 10),
            SizedBox(
              height: 280,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: Semantics(
                  label: tr('الخريطة'),
                  child: FlutterMap(
                    mapController: map,
                    options: MapOptions(
                      initialCenter:
                          point ??
                          widget.near ??
                          widget.center ??
                          const LatLng(30.0444, 31.2357),
                      initialZoom: point != null
                          ? 17
                          : widget.near != null
                          ? 14.5
                          : (widget.center != null ? 13 : 11),
                      // North stays up: nothing on the page turns the map back.
                      interactionOptions: const InteractionOptions(
                        flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
                      ),
                      onMapReady: () => mapReady = true,
                      onTap: busy ? null : (_, at) => moveTo(at),
                    ),
                    children: [
                      ...basemap(),
                      if (point != null)
                        MarkerLayer(
                          markers: [
                            placePin(point!, label: name, color: color),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ],
          ?placeState,
          if (!maps && !phonePlaceSupported && saved.isEmpty)
            Notice(
              tr('ضيف عنوان من «عناويني» الأول علشان تختاره هنا.'),
              tone: Tone.info,
            ),
          const SizedBox(height: 12),
          TextField(
            controller: words,
            maxLength: 200,
            buildCounter: lateCounter,
            minLines: 1,
            maxLines: 3,
            decoration: InputDecoration(
              labelText: tr('وصف للمندوب (اختياري)'),
              hintText: widget.isPickup
                  ? tr('مثلاً: قدام الصيدلية، جنب البوابة')
                  : tr('مثلاً: اسم الشارع أو علامة مميزة'),
            ),
          ),
        ],
      ),
      // What is still missing shows right over the button, where the customer is looking.
      bottomNavigationBar: BottomBar(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            stateNotice(),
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
        actions: [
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
        ],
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
            if ((widget.showMap ?? basemapEnabled) && value.open)
              Padding(
                padding: _apart,
                child: RideMap(
                  pickup: value.pickup,
                  destination: value.destination,
                  rider: value.riderPosition,
                ),
              ),
            RideRouteCard(pickup: value.pickup, destination: value.destination),
            _money(value),
            if (value.canCancel) ...[
              const SizedBox(height: 6),
              OutlinedButton.icon(
                onPressed: working ? null : cancel,
                icon: const Icon(Icons.close),
                label: Text(tr('إلغاء المشوار')),
              ),
            ],
            if (value.stage == 'STARTED')
              Padding(
                padding: _apart,
                child: Text(
                  tr('المشوار بدأ. لو في مشكلة كلّم الدعم من حسابك.'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: tayarakMuted, fontSize: 13),
                ),
              ),
            if (value.stage == 'COMPLETED') ...[
              const SizedBox(height: 6),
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
              SizedBox(height: value.stage == 'COMPLETED' ? 12 : 6),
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
    final (icon, detail) = switch (value.stage) {
      'SEARCHING' => (
        Icons.radar,
        value.searchSlow
            ? tr(
                'البحث واخد وقت أطول من المعتاد. لسه بنحاول، وتقدر تلغي من غير رسوم.',
              )
            : tr('ثواني وهنلاقيلك مندوب. خلّي الشاشة مفتوحة.'),
      ),
      'ASSIGNED' => (
        Icons.two_wheeler,
        value.etaAt == null
            ? tr('استناه عند نقطة الركوب.')
            : tr('هيوصلك حوالي الساعة {time} (تقدير، مش وعد).', {
                'time': hourText(value.etaAt!),
              }),
      ),
      'ARRIVED' => (Icons.emoji_people, tr('اركب وقوله كود البدء.')),
      'STARTED' => (
        Icons.navigation_outlined,
        value.etaAt == null
            ? tr('رحلة سعيدة.')
            : tr('الوصول حوالي الساعة {time} (تقدير، مش وعد).', {
                'time': hourText(value.etaAt!),
              }),
      ),
      'COMPLETED' => (Icons.check_circle_outline, tr('شكراً إنك اخترت طيارك.')),
      _ => (
        Icons.cancel_outlined,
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
      Tone.success => (successInk, successSoft),
      Tone.warning => (warningInk, warningSoft),
      Tone.neutral => (tayarakInk, tayarakTint),
      _ => (infoInk, infoSoft),
    };
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        margin: const EdgeInsets.only(bottom: 6),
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
                    rideStageText(value.stage),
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
          color: tayarakTint,
          shape: BoxShape.circle,
        ),
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Icon(
            rideVehicleIcon(value.riderVehicle ?? value.vehicleType),
            color: tayarakInk,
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
                  settings: chatRouteSettings,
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
        padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 4),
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

/// One ride in a list: its state and fare, from and to, and when; a tap opens it.
class RideCard extends StatelessWidget {
  const RideCard({
    super.key,
    required this.api,
    required this.ride,
    required this.onBack,
  });
  final TayarakApi api;
  final RideSummary ride;

  /// Called after the ride's page closes, to read the list again.
  final VoidCallback onBack;
  @override
  Widget build(BuildContext context) => Card(
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: () async {
        await Navigator.push<void>(
          context,
          MaterialPageRoute(
            builder: (_) => CustomerRideScreen(api: api, rideId: ride.id),
          ),
        );
        if (context.mounted) onBack();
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
                    fontWeight: FontWeight.w800,
                    fontSize: 16,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              tr('من: {place}', {'place': isolate(ride.pickup.shown)}),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            Text(
              tr('إلى: {place}', {'place': isolate(ride.destination.shown)}),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            if (ride.createdAt != null)
              Text(
                cairoMoment(ride.createdAt!),
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
          ],
        ),
      ),
    ),
  );
}
