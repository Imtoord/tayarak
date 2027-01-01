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
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/place_pin.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/ride_price.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart'
    show FollowMap, FollowReads, OrderTrackingView, agoText;
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_api/vehicle_choice.dart';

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
    onTap: onTap,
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

/// A small map of the trip. With a [stage] it follows the ride: the Rider and the pickup while they are coming, the
/// Rider and the destination once it started, and both points while there is no Rider to show. Without one it only shows
/// the two points.
class RideMap extends StatelessWidget {
  const RideMap({
    super.key,
    required this.pickup,
    required this.destination,
    this.rider,
    this.vehicle,
    this.stage,
    this.height = 220,
  });
  final RidePoint pickup, destination;
  final Coordinate? rider;
  final String? vehicle, stage;
  final double height;

  @override
  Widget build(BuildContext context) {
    final from = LatLng(pickup.latitude, pickup.longitude),
        to = LatLng(destination.latitude, destination.longitude);
    final now = rider == null
        ? null
        : LatLng(rider!.latitude, rider!.longitude);
    return SizedBox(
      height: height,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(20),
        child: FollowMap(
          rider: now,
          vehicle: vehicle,
          // Another stage or another trip is another view.
          stage: (stage, from, to),
          controls: stage != null,
          ahead: now == null || stage == null
              ? [from, to]
              : [stage == 'STARTED' ? to : from],
          // The destination's pin stands on its tip.
          covered: const EdgeInsets.only(top: 14),
          pins: [
            Marker(
              point: from,
              width: 40,
              height: 40,
              child: Tooltip(
                message: tr('نقطة الركوب'),
                child: Icon(
                  Icons.trip_origin,
                  size: 34,
                  color: _pickupGreen,
                  semanticLabel: tr('نقطة الركوب'),
                ),
              ),
            ),
            placePin(to, label: tr('الوجهة'), color: _destinationRed),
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

  /// What the customer offers to pay: the suggested fare until they move it.
  int? offered;
  String? quoteError;

  /// The fare card: brought into view when a fare arrives, since it lies under the map on a phone.
  final fareCard = GlobalKey();
  int asked = 0;
  String? requestKey, requestedOffer;
  Timer? expiry;

  bool get maps => widget.showMap ?? basemapEnabled;
  bool get ready => pickup != null && destination != null && consent;

  /// The vehicles with a Rider online now; the page before this one may have read them long ago.
  late Set<String>? online = widget.status.online;
  late final KeepFresh fresh;
  Future<void> readOnline() async {
    final now = await widget.api.rideRegion(widget.regionId);
    if (mounted && now.open) setState(() => online = now.online);
  }

  @override
  void initState() {
    super.initState();
    fresh = KeepFresh(this, readOnline, every: const Duration(minutes: 1));
    readOnline().ignore();
  }

  @override
  void dispose() {
    fresh.dispose();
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

  /// The prices this quote lets the customer offer; none from a service that does not take one.
  static List<int> choices(RideQuote quote) =>
      quote.minFarePiasters == null || quote.maxFarePiasters == null
      ? const []
      : fareSteps(
          min: quote.minFarePiasters!,
          max: quote.maxFarePiasters!,
          also: quote.farePiasters,
        );

  /// Asks the service for the fare of exactly what is on screen. A newer question replaces an older answer. With
  /// [keep] it is the same trip once more, and the customer's own price stays if it still fits.
  Future<void> price({bool keep = false}) async {
    final before = keep ? offered : null;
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
      setState(() {
        quote = next;
        offered = choices(next).contains(before) ? before : next.farePiasters;
      });
      showFare();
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

  void showFare() => WidgetsBinding.instance.addPostFrameCallback((_) {
    final card = fareCard.currentContext;
    if (!mounted || card == null) return;
    Scrollable.ensureVisible(
      card,
      alignmentPolicy: ScrollPositionAlignmentPolicy.keepVisibleAtEnd,
      duration: MediaQuery.disableAnimationsOf(context)
          ? Duration.zero
          : const Duration(milliseconds: 250),
      curve: Curves.easeOut,
    );
  });

  Future<void> confirm() async {
    final fare = quote;
    if (fare == null) return;
    if (fare.expired) return price(keep: true);
    final offer = choices(fare).isEmpty ? null : offered;
    CustomerRide? made;
    var refused = false;
    await work(() async {
      // The same fare and price keep their key, so a lost answer never asks for two rides.
      final asking = '${fare.id}:$offer';
      if (requestedOffer != asking) requestKey = mutationKey();
      requestedOffer = asking;
      try {
        made = await widget.api.requestRide(
          fare.id,
          requestKey!,
          farePiasters: offer,
        );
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
      return price(keep: true);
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
                  tr('حدد النقطتين وهنقترح عليك سعر، وتقدر تعدّله.'),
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
                const SizedBox(height: 6),
                GroupTitle(tr('تحب تروح بإيه؟')),
                VehicleChoice(
                  vehicles: widget.status.vehicles,
                  chosen: vehicle,
                  online: online,
                  onChosen: busy
                      ? null
                      : (kind) {
                          setState(() => vehicle = kind);
                          price();
                        },
                ),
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
                        onPressed: busy ? null : () => price(keep: true),
                        child: Text(tr('جرّب تاني')),
                      ),
                    ),
                  ),
                if (fare != null)
                  KeyedSubtree(key: fareCard, child: _fareCard(fare)),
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
                              'fare': egp(offered ?? fare.farePiasters),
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
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(rideVehicleIcon(fare.vehicleType), color: tayarakRed),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  tr('{vehicle} • {distance} • {time}', {
                    'vehicle': rideVehicleLabel(fare.vehicleType),
                    'distance': distanceText(fare.routeMeters),
                    'time': rideMinutes(fare.routeSeconds),
                  }),
                  style: const TextStyle(color: tayarakMuted),
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          if (choices(fare) case final fares when fares.isNotEmpty) ...[
            Text(
              tr('هتدفع كام في المشوار؟'),
              textAlign: TextAlign.center,
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
            ),
            const SizedBox(height: 6),
            FareStepper(
              fares: fares,
              value: offered ?? fare.farePiasters,
              onChanged: busy || fare.expired
                  ? null
                  : (next) => setState(() => offered = next),
              note: _meaning(offered ?? fare.farePiasters, fare.farePiasters),
            ),
          ] else
            Text(
              egp(fare.farePiasters),
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900),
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
                      : tr('السعر المقترح ثابت لحد الساعة {time}.', {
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

/// What the customer's price means beside the suggested one.
String _meaning(int offered, int suggested) => offered == suggested
    ? tr('ده السعر المقترح للمشوار.')
    : offered < suggested
    ? tr('أقل من المقترح ({fare}). ممكن تستنى أكتر.', {'fare': egp(suggested)})
    : tr('أعلى من المقترح ({fare}). ممكن تلاقي مندوب أسرع.', {
        'fare': egp(suggested),
      });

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
    this.clock = serviceNow,
  });
  final TayarakApi api;
  final String rideId;
  final bool? showMap;

  /// Opens a new request after this ride ended; without it the button is not shown.
  final VoidCallback? onAgain;

  /// The service's clock: the times in its answers are its own, and the phone's clock may be wrong.
  final DateTime Function() clock;
  @override
  State<CustomerRideScreen> createState() => _CustomerRideScreenState();
}

class _CustomerRideScreenState extends State<CustomerRideScreen> {
  CustomerRide? ride;
  String? error;
  bool loading = false, working = false;
  late final FollowReads reads;
  String? cancelKey;

  /// One key for each price sent or taken, kept until the service answers.
  final keys = <String, String>{};
  late final String? actor = widget.api.identity?.id;
  late final int revision = widget.api.sessionRevision;

  /// When the service last answered, and when the Rider was last where the map showed them.
  DateTime? readAt, placeAt;

  /// The last answer is too old to say where the Rider is or when they arrive.
  bool get old =>
      readAt != null &&
      widget.clock().difference(readAt!) >= OrderTrackingView.keepFor;

  bool get sameSession =>
      widget.api.authenticated &&
      widget.api.identity?.id == actor &&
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

  Future<Duration?> read(bool _) async {
    if (!mounted) return null;
    if (!sameSession) {
      setState(() {
        ride = null;
        error = tr('الجلسة اتغيّرت. افتح المشوار تاني.');
      });
      return null;
    }
    setState(() => loading = true);
    try {
      final result = await widget.api.ride(widget.rideId);
      if (!mounted) return null;
      final was = ride;
      readAt = widget.clock();
      placeAt =
          result.riderPositionAt ??
          (was?.riderName == result.riderName ? placeAt : null);
      setState(() {
        ride = result;
        error = null;
      });
      if (was != null && was.stage != result.stage) {
        // A new stage is said aloud once and felt, so the customer need not stare at the screen.
        HapticFeedback.mediumImpact();
      }
      return result.open ? FollowReads.pace(result.pollAfter) : null;
    } catch (e) {
      if (!mounted) return null;
      final gone =
          e is ApiException && const [401, 403, 404].contains(e.status);
      setState(() {
        // An old position or code must not stay on screen as if it were still true.
        if (gone) ride = null;
        error = e is ApiException
            ? e.message
            : tr('مفيش اتصال. هنحاول تاني لوحدنا.');
      });
      return gone || ride?.open == false ? null : FollowReads.after(e);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  /// Sends an answer about the price once, says what the service refused, and shows the ride as it is now.
  Future<void> settle(
    String step,
    Future<void> Function(String key) call,
  ) async {
    if (working) return;
    setState(() {
      working = true;
      error = null;
    });
    String? refused;
    try {
      await call(keys[step] ??= mutationKey());
      keys.remove(step);
    } on ApiException catch (e) {
      if (e.status >= 400 && e.status < 500) keys.remove(step);
      refused = e.message;
    } catch (_) {
      refused = tr('مفيش اتصال. جرّب تاني.');
    } finally {
      if (mounted) setState(() => working = false);
    }
    await load();
    // Reading the ride again clears the error line; the refusal is what the customer needs to see.
    if (mounted && refused != null) setState(() => error = refused);
  }

  List<int> higher(CustomerRide value) => value.maxFarePiasters == null
      ? const []
      : fareSteps(
          min: value.farePiasters + 1,
          max: value.maxFarePiasters!,
          also: value.farePiasters,
        );

  Future<void> raise(CustomerRide value) async {
    final fares = higher(value);
    final fare = await pickFare(
      context,
      title: tr('زوّد السعر'),
      about: tr(
        'عارض دلوقتي {fare}. السعر الجديد هيوصل لكل المناديب القريبين.',
        {'fare': egp(value.farePiasters)},
      ),
      fares: fares,
      start: fares.first,
      send: (fare) => tr('اعرض {fare}', {'fare': fare}),
    );
    if (fare == null || !mounted) return;
    await settle(
      'raise:$fare',
      (key) => widget.api.raiseRideFare(value.id, fare, key),
    );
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
            if (value.prices.isNotEmpty) ...[
              GroupTitle(tr('مناديب عارضين أسعار')),
              for (final price in value.prices)
                RidePriceCard(
                  key: ValueKey('price-${price.offerId}'),
                  price: price,
                  onChoose: working
                      ? null
                      : () => settle(
                          'choose:${price.offerId}:${price.farePiasters}',
                          (key) =>
                              widget.api.chooseRidePrice(value.id, price, key),
                        ),
                ),
            ],
            if (value.maxFarePiasters != null) _offer(value),
            if (value.riderName != null) _rider(value),
            if ((widget.showMap ?? basemapEnabled) && value.open) ...[
              Padding(
                // What comes above it later must not build the map anew: it may be on the whole screen.
                key: const ValueKey('ride-map'),
                padding: _apart,
                child: RideMap(
                  pickup: value.pickup,
                  destination: value.destination,
                  rider: old ? null : value.riderPosition,
                  vehicle: value.riderVehicle ?? value.vehicleType,
                  stage: value.stage,
                  height: 280,
                ),
              ),
              if (value.stage != 'SEARCHING' &&
                  (old || value.riderPosition == null))
                Hint(
                  [
                    tr('مكان المندوب مش متحدّث دلوقتي. المشوار لسه معاه.'),
                    if (placeAt case final at?)
                      tr('آخر مرة {ago}.', {
                        'ago': agoText(at, widget.clock()),
                      }),
                  ].join(' '),
                  icon: Icons.location_off_outlined,
                  tone: Tone.warning,
                ),
            ],
            RideRouteCard(pickup: value.pickup, destination: value.destination),
            if (value.maxFarePiasters == null) _money(value),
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
                  tr('لو مركبتش مع المندوب أو في مشكلة، كلّم الدعم من حسابك.'),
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
    final vehicle = rideVehicleIcon(value.riderVehicle ?? value.vehicleType);
    // A Rider who is a little late is still about to arrive.
    final arrival = old ? null : value.etaAt;
    final minutes = arrival == null
        ? null
        : minutesText(
            (arrival.difference(widget.clock()).inSeconds / 60).ceil().clamp(
              1,
              9999,
            ),
          );
    final (icon, detail) = switch (value.stage) {
      'SEARCHING' => (
        Icons.radar,
        value.prices.isNotEmpty
            ? tr('اختار سعر من اللي وصلوك، أو استنى مندوب يقبل سعرك.')
            : value.searchSlow
            ? tr(
                'البحث واخد وقت أطول من المعتاد. لسه بنحاول، وتقدر تلغي من غير رسوم.',
              )
            : tr('ثواني وهنلاقيلك مندوب. خلّي الشاشة مفتوحة.'),
      ),
      'ASSIGNED' => (
        vehicle,
        minutes == null
            ? tr('استناه عند نقطة الركوب.')
            : tr('هيوصلك خلال {time} تقريبًا (تقدير، مش وعد).', {
                'time': minutes,
              }),
      ),
      'ARRIVED' => (Icons.emoji_people, tr('المندوب مستنيك. اركب وهو هيبدأ.')),
      'STARTED' => (
        Icons.navigation_outlined,
        minutes == null
            ? tr('رحلة سعيدة.')
            : tr('هتوصل خلال {time} تقريبًا (تقدير، مش وعد).', {
                'time': minutes,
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

  /// The customer's own price while nobody took it, and the way to raise it.
  Widget _offer(CustomerRide value) => Card(
    child: Padding(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          MergeSemantics(
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 12,
              children: [
                Text(tr('السعر اللي عارضه')),
                Text(
                  egp(value.farePiasters),
                  style: const TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ],
            ),
          ),
          if (higher(value).isNotEmpty) ...[
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: working ? null : () => raise(value),
              icon: const Icon(Icons.add),
              label: Text(tr('زوّد السعر')),
            ),
          ],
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

/// One Rider's price for the ride: who, how good, how soon and how much. The button is the agreement.
class RidePriceCard extends StatelessWidget {
  const RidePriceCard({super.key, required this.price, required this.onChoose});
  final RidePrice price;
  final VoidCallback? onChoose;
  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              DecoratedBox(
                decoration: const BoxDecoration(
                  color: tayarakTint,
                  shape: BoxShape.circle,
                ),
                child: Padding(
                  padding: const EdgeInsets.all(10),
                  child: Icon(
                    rideVehicleIcon(price.vehicleType),
                    color: tayarakInk,
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 12,
                      children: [
                        Text(
                          isolate(price.riderName),
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        if (price.rating case final stars?)
                          Semantics(
                            label: tr('تقييمه {stars} من 5', {'stars': stars}),
                            excludeSemantics: true,
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Icon(
                                  Icons.star_rounded,
                                  size: 20,
                                  color: tayarakGold,
                                ),
                                const SizedBox(width: 2),
                                Text(
                                  '$stars (${price.ratingCount})',
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ],
                            ),
                          )
                        else
                          Text(
                            tr('لسه من غير تقييم'),
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 13,
                            ),
                          ),
                      ],
                    ),
                    Text(
                      tr('يوصلك في {time} تقريبًا • {distance}', {
                        'time': rideMinutes(price.pickupSeconds),
                        'distance': distanceText(price.pickupMeters),
                      }),
                      style: const TextStyle(color: tayarakMuted),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: onChoose,
            child: Text(
              tr('وافق على {fare}', {'fare': egp(price.farePiasters)}),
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
