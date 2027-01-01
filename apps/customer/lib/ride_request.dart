/// Asking for a personal ride (docs/production/PERSONAL_RIDE.md), after the owner's picture of 1 January 2027: the map on
/// the whole screen, and one sheet over its foot that goes through two questions.
///
/// 1. «رايح فين؟»: where from (the phone's own place unless the customer chooses another) and where to, with the places
///    they rode to before. Once both are set the map shows the road between them.
/// 2. «تحب تروح بإيه؟»: each vehicle with its time and its price, which the customer may move, and one button.
///
/// The road, the times and the prices come from the service (`ridePlan`); nothing here invents one. The button makes the
/// quote that counts and asks for the ride with it; only then do Riders see the two places.
library;

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/moving_marker.dart' show metersBetween;
import 'package:tayarak_api/ride_price.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork, sessionLost;
import 'customer_design.dart' show RoundIconButton;
import 'customer_ride.dart';
import 'map_tiles.dart';
import 'phone_place.dart';

/// The two colours of a trip: green where it starts, red where it ends.
const _from = successInk, _to = tayarakRed;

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

  /// The middle of the customer's area: where the maps open until a place is known.
  final LatLng? center;

  /// Whether to draw maps; by default only when the build has a basemap.
  final bool? showMap;
  @override
  State<CustomerRideRequest> createState() => _CustomerRideRequestState();
}

class _CustomerRideRequestState extends State<CustomerRideRequest>
    with ApiWork {
  RidePoint? pickup, destination;

  /// The pickup is where the phone is, and how many metres off that may be when it is too far off to be a door.
  bool here = false, locating = false;
  int? rough;

  List<RideSummary> rides = [];
  List<CustomerAddress> saved = [];

  RidePlan? plan;
  bool planning = false;
  String? planProblem;
  int asked = 0;

  /// The second question is open.
  bool choosing = false;
  late String vehicle = widget.status.vehicles.contains('MOTORCYCLE')
      ? 'MOTORCYCLE'
      : widget.status.vehicles.first;

  /// The price the customer set for a vehicle; without one it is the suggested fare.
  final moved = <String, int>{};

  RideQuote? quote;
  String? requestKey, requestedOffer;

  /// The vehicles with a Rider online now; the page before this one may have read them long ago.
  late Set<String>? online = widget.status.online;
  late final KeepFresh fresh;

  final sheet = GlobalKey();
  double sheetHeight = 0;

  /// The sheet is down to its title and its button, so that more of the map shows.
  bool folded = false;

  bool get maps => widget.showMap ?? basemapEnabled;
  bool get ready => pickup != null && destination != null;
  RideWay? get way => plan?[vehicle];

  @override
  void initState() {
    super.initState();
    fresh = KeepFresh(this, readOnline, every: const Duration(minutes: 1));
    readOnline().ignore();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      locate(quiet: true);
      readPlaces();
    });
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  Future<void> readOnline() async {
    final now = await widget.api.rideRegion(widget.regionId);
    if (mounted && now.open) setState(() => online = now.online);
  }

  /// Places to choose with one press. Without them the map and the saved addresses in the next page still work.
  Future<void> readPlaces() async {
    try {
      final before = await widget.api.rides();
      if (mounted) setState(() => rides = before);
    } catch (_) {}
    try {
      final rows = await widget.api.addresses();
      if (mounted) setState(() => saved = rows);
    } catch (_) {}
  }

  // ---- The two places ----

  /// Where the phone is, once: when the page opens, because most rides start there, and when the customer presses the
  /// round button. The app never follows the customer. [quiet] says nothing when it cannot be known: «من فين؟» is open.
  Future<void> locate({bool quiet = false}) async {
    if (!phonePlaceSupported || locating || busy) return;
    setState(() {
      locating = true;
      error = null;
    });
    String? problem;
    try {
      final found = await phonePlace(
        refused: tr('من غير إذن الموقع، حدد نقطة الركوب من «من فين؟».'),
      );
      if (!mounted) return;
      if (outOfTown(widget.center, found.at)) {
        problem = tr('المكان ده بعيد عن منطقتك. اختار مكان جوّه منطقة الخدمة.');
      } else if (!quiet || pickup == null) {
        pickup = RidePoint(
          RidePoint.pinOnly,
          found.at.latitude,
          found.at.longitude,
        );
        here = true;
        rough = found.rough;
        look();
      }
    } on ApiException catch (e) {
      problem = e.message;
    } catch (_) {
      problem = tr('مقدرناش نعرف مكانك دلوقتي. حدده من «من فين؟».');
    }
    if (!mounted) return;
    setState(() {
      locating = false;
      if (!quiet) error = problem;
    });
  }

  Future<void> pick(bool isPickup) async {
    if (busy) return;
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
    if (isPickup) {
      pickup = chosen;
      here = false;
      rough = null;
    } else {
      destination = chosen;
    }
    look();
  }

  void swap() {
    final start = pickup;
    pickup = destination;
    destination = start;
    here = false;
    rough = null;
    look();
  }

  /// What a place is called on screen.
  String called(RidePoint point, {bool isPickup = false}) =>
      isPickup && here ? tr('مكانك الحالي') : point.shown;

  /// Up to three places to go to: where the customer rode before (newest first), their saved addresses, then where those
  /// rides started. Never the place they are at, and never a pin without a name.
  List<({RidePoint point, bool saved})> get suggestions {
    final found = <({RidePoint point, bool saved})>[];
    void add(RidePoint point, {bool saved = false}) {
      if (found.length == 3 || point.text == RidePoint.pinOnly) return;
      if (pickup != null && _apart(pickup!, point) < 60) return;
      if (found.any(
        (one) => one.point.text == point.text || _apart(one.point, point) < 60,
      )) {
        return;
      }
      found.add((point: point, saved: saved));
    }

    for (final ride in rides) {
      add(ride.destination);
    }
    for (final address in saved) {
      add(
        RidePoint(address.text, address.latitude, address.longitude),
        saved: true,
      );
    }
    for (final ride in rides) {
      add(ride.pickup);
    }
    return found;
  }

  /// How long the road to [place] was on an earlier ride between here and there, either way round; null otherwise.
  int? secondsTo(RidePoint place) {
    final at = pickup;
    if (at == null) return null;
    bool near(RidePoint a, RidePoint b) => _apart(a, b) < 300;
    return rides
        .where(
          (ride) =>
              ride.routeSeconds != null &&
              (near(ride.pickup, at) && near(ride.destination, place) ||
                  near(ride.destination, at) && near(ride.pickup, place)),
        )
        .firstOrNull
        ?.routeSeconds;
  }

  // ---- The trip and its price ----

  /// Both points in one place are no trip, and the service has no road for them.
  bool get together {
    final from = pickup, to = destination;
    return from != null &&
        to != null &&
        metersBetween(
              LatLng(from.latitude, from.longitude),
              LatLng(to.latitude, to.longitude),
            ) <
            20;
  }

  /// Reads the road, the times and the fares of exactly what is on screen. A newer question replaces an older answer.
  /// With [keep] it is the same trip once more, and the prices the customer set stay where they still fit.
  Future<void> look({bool keep = false}) async {
    final mine = ++asked;
    final from = pickup, to = destination;
    setState(() {
      if (!keep) moved.clear();
      plan = quote = null;
      error = null;
      planProblem = together
          ? tr('نقطة الركوب والوجهة في نفس المكان. غيّر واحدة منهم.')
          : null;
      planning = from != null && to != null && !together;
      folded = false;
    });
    if (from == null || to == null || together) return;
    RidePlan? next;
    String? problem;
    try {
      next = await widget.api.ridePlan(
        regionId: widget.regionId,
        pickup: from,
        destination: to,
      );
    } on ApiException catch (e) {
      problem = refusal(e);
    } catch (_) {
      problem = tr('مفيش اتصال. جرّب تاني.');
    }
    if (!mounted || mine != asked) return;
    setState(() {
      planning = false;
      plan = next;
      planProblem = problem;
      if (next == null) return;
      if (next[vehicle] == null) vehicle = next.vehicles.first.vehicleType;
      moved.removeWhere((kind, fare) => !fits(next![kind], fare));
    });
  }

  String refusal(ApiException e) => switch (e.status) {
    409 when e.message == outsideDeliveryAreaMessage => tr(
      'النقطة دي برّه منطقة الخدمة. اختار نقطة جوّه منطقتك.',
    ),
    409 when !e.known => tr(
      'مش قادرين نسعّر المشوار ده. غيّر نقطة الركوب أو الوجهة.',
    ),
    503 => tr('المشاوير مش متاحة دلوقتي. جرّب كمان شوية.'),
    _ => e.message,
  };

  static bool fits(RideWay? way, int fare) =>
      way != null && fare >= way.minFarePiasters && fare <= way.maxFarePiasters;

  int offer(RideWay way) => moved[way.vehicleType] ?? way.farePiasters;

  /// The prices to choose from, with the one chosen now among them.
  List<int> fares(RideWay way) => {
    ...fareSteps(
      min: way.minFarePiasters,
      max: way.maxFarePiasters,
      also: way.farePiasters,
    ),
    offer(way),
  }.toList()..sort();

  /// Makes the quote that counts and asks for the ride with it. A price that is not the one on screen any more is shown,
  /// never sent.
  Future<void> ask() async {
    final shown = way;
    if (shown == null) return;
    final price = offer(shown);
    CustomerRide? made;
    var changed = false, refused = false;
    await work(() async {
      var fare = quote;
      if (fare == null ||
          fare.expired ||
          fare.vehicleType != shown.vehicleType) {
        try {
          fare = await widget.api.rideQuote(
            regionId: widget.regionId,
            vehicle: shown.vehicleType,
            pickup: pickup!,
            destination: destination!,
            key: mutationKey(),
          );
        } on ApiException catch (e) {
          throw ApiException(e.status, refusal(e), known: true);
        }
        if (!mounted) return;
        quote = fare;
        final own = moved[shown.vehicleType] != null;
        if (own ? !fits(RideWay.of(fare), price) : fare.farePiasters != price) {
          changed = true;
          setState(() {
            plan = plan?.after(fare!);
            moved.remove(shown.vehicleType);
          });
          return;
        }
      }
      // The same fare and price keep their key, so a lost answer never asks for two rides.
      final asking = '${fare.id}:$price';
      if (requestedOffer != asking) requestKey = mutationKey();
      requestedOffer = asking;
      try {
        made = await widget.api.requestRide(
          fare.id,
          requestKey!,
          farePiasters: price,
        );
      } on ApiException catch (e) {
        // A reason the customer can act on (a paused account, too many open orders) is shown, not priced again.
        if (e.status != 409 || e.known) rethrow;
        refused = true;
      }
    });
    if (!mounted) return;
    if (made != null) return _follow(made!.id);
    if (refused) {
      // Either a ride is already open (show it) or the fare is no longer good (ask again, never silently).
      CustomerRide? open;
      try {
        open = await widget.api.activeRide();
      } on ApiException catch (_) {}
      if (!mounted) return;
      if (open != null) return _follow(open.id);
      await look(keep: true);
      changed = true;
    }
    if (changed && mounted && planProblem == null) {
      setState(() => error = tr('السعر اتحدّث. راجعه واطلب تاني.'));
    }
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

  // ---- The page ----

  /// How much of the map the sheet lies over, once it stands still.
  void measure() => WidgetsBinding.instance.addPostFrameCallback((_) {
    final height = sheet.currentContext?.size?.height;
    if (!mounted || height == null || (height - sheetHeight).abs() < 1) return;
    setState(() => sheetHeight = height);
  });

  void back() {
    if (busy) return;
    setState(() {
      choosing = folded = false;
      error = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final name = tr('مشوار شخصي');
    if (!widget.api.authenticated) {
      return Scaffold(
        appBar: AppBar(title: Text(name)),
        body: sessionLost(context),
      );
    }
    return PopScope(
      // From the second question back is the first one.
      canPop: !choosing,
      onPopInvokedWithResult: (left, _) => left ? null : back(),
      child: maps
          ? Scaffold(body: LayoutBuilder(builder: _overMap))
          : Scaffold(
              appBar: AppBar(title: Text(name)),
              body: PageBody(
                children: [
                  _heading(),
                  const SizedBox(height: 10),
                  ..._question(),
                ],
              ),
              bottomNavigationBar: _foot(),
            ),
    );
  }

  Widget _overMap(BuildContext context, BoxConstraints size) {
    measure();
    final still = MediaQuery.disableAnimationsOf(context);
    final head = MediaQuery.paddingOf(context).top + 60;
    final large = MediaQuery.textScalerOf(context).scale(10) > 13;
    // The map keeps a good part of a phone. With large text the words need it more, and on a phone on its side the sheet
    // may take all but the title.
    final most = math.max(
      200.0,
      math.min(
        size.maxHeight - head,
        math.max(340.0, size.maxHeight * (large ? .88 : .64)),
      ),
    );
    final under = sheetHeight == 0 ? size.maxHeight * .45 : sheetHeight;
    return Stack(
      children: [
        Positioned.fill(
          // The same places are rows in the sheet, where a screen reader finds them.
          child: ExcludeSemantics(
            child: RideRequestMap(
              center: widget.center,
              pickup: pickup,
              destination: destination,
              pickupName: pickup == null
                  ? null
                  : called(pickup!, isPickup: true),
              here: here,
              road: plan?.line,
              planned: plan != null,
              seconds: (way ?? plan?.vehicles.first)?.routeSeconds,
              covered: EdgeInsets.only(top: head, bottom: under),
              onPick: pick,
            ),
          ),
        ),
        const Positioned(top: 0, left: 0, right: 0, child: _Header()),
        if (phonePlaceSupported &&
            destination == null &&
            under + 72 < size.maxHeight - head)
          PositionedDirectional(
            end: 12 + math.max(0, (size.maxWidth - 640) / 2),
            bottom: under + 12,
            child: RoundIconButton(
              icon: Icons.my_location,
              tooltip: tr('استخدم مكاني دلوقتي'),
              onPicture: true,
              onPressed: locating || busy ? null : locate,
            ),
          ),
        Align(
          alignment: Alignment.bottomCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: 640, maxHeight: most),
            child: DecoratedBox(
              key: sheet,
              decoration: const BoxDecoration(
                color: tayarakSurface,
                borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
                boxShadow: [
                  BoxShadow(
                    color: Color(0x1F000000),
                    blurRadius: 18,
                    offset: Offset(0, -4),
                  ),
                ],
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    excludeFromSemantics: true,
                    onVerticalDragEnd: (drag) {
                      final speed = drag.primaryVelocity ?? 0;
                      if (speed != 0) setState(() => folded = speed > 0);
                    },
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 0),
                      child: Column(
                        children: [
                          GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            excludeFromSemantics: true,
                            onTap: () => setState(() => folded = !folded),
                            child: const SizedBox(
                              width: 96,
                              height: 24,
                              child: Center(
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    color: tayarakLine,
                                    borderRadius: BorderRadius.all(
                                      Radius.circular(3),
                                    ),
                                  ),
                                  child: SizedBox(width: 44, height: 5),
                                ),
                              ),
                            ),
                          ),
                          _heading(),
                        ],
                      ),
                    ),
                  ),
                  Flexible(
                    child: AnimatedSize(
                      duration: still
                          ? Duration.zero
                          : const Duration(milliseconds: 220),
                      curve: Curves.easeOut,
                      alignment: Alignment.topCenter,
                      onEnd: measure,
                      child: folded
                          ? const SizedBox(width: double.infinity)
                          : SingleChildScrollView(
                              padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: _question(),
                              ),
                            ),
                    ),
                  ),
                  _foot(edge: false),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _heading() => ConstrainedBox(
    constraints: const BoxConstraints(minHeight: 48),
    child: Row(
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(
              choosing ? tr('تحب تروح بإيه؟') : tr('رايح فين؟'),
              // Large already, so it grows less than the words under it.
              textScaler: MediaQuery.textScalerOf(context)
                  .clamp(maxScaleFactor: 1.4),
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900),
            ),
          ),
        ),
        if (!choosing && ready)
          RoundIconButton(
            icon: Icons.swap_vert,
            tooltip: tr('بدّل النقطتين'),
            onPressed: busy ? null : swap,
          ),
      ],
    ),
  );

  List<Widget> _question() => [
    if (!choosing) ...[
      Material(
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(18),
        clipBehavior: Clip.antiAlias,
        child: Column(
          children: [
            _placeRow(
              color: _from,
              icon: Icons.person_outline,
              label: tr('من فين؟'),
              value: pickup == null ? null : called(pickup!, isPickup: true),
              hint: locating ? tr('بنحدد مكانك…') : tr('حدد نقطة الركوب'),
              onTap: () => pick(true),
            ),
            const Divider(height: 1, indent: 64, endIndent: 16),
            _placeRow(
              color: _to,
              icon: Icons.outlined_flag,
              label: tr('على فين؟'),
              value: destination == null ? null : called(destination!),
              hint: tr('حدد الوجهة'),
              onTap: () => pick(false),
            ),
          ],
        ),
      ),
      if (rough != null)
        Hint(
          tr(
            'مكانك تقريبي (ممكن يفرق {n} متر). دوس على «من فين؟» وحدده بالظبط.',
            {'n': rough},
          ),
          tone: Tone.warning,
        ),
    ],
    if (choosing && planning)
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 24),
        child: LinearProgressIndicator(semanticsLabel: tr('بنحسب السعر')),
      ),
    if (planProblem != null)
      Notice(
        planProblem!,
        tone: Tone.warning,
        action: together
            ? null
            : Align(
                alignment: AlignmentDirectional.centerStart,
                child: TextButton(
                  onPressed: busy ? null : () => look(keep: true),
                  child: Text(tr('جرّب تاني')),
                ),
              ),
      ),
    if (choosing)
      for (final way in plan?.vehicles ?? const <RideWay>[]) _wayRow(way)
    else if (destination == null)
      for (final place in suggestions)
        _SuggestionRow(
          place.point,
          saved: place.saved,
          seconds: secondsTo(place.point),
          onTap: busy
              ? null
              : () {
                  destination = place.point;
                  look();
                },
        ),
  ];

  Widget _foot({bool edge = true}) {
    final kind = way;
    final label = !choosing
        ? planning
              ? tr('بنحسب السعر…')
              : tr('كمّل الطلب')
        : tr('اطلب {vehicle}', {'vehicle': rideVehicleLabel(vehicle)});
    return BottomBar(
      edge: edge,
      problem: error,
      note: choosing && kind != null
          ? tr('الدفع كاش للمندوب، والمناديب القريبين هيشوفوا النقطتين.')
          : null,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
          FilledButton(
            onPressed: busy || planning || kind == null
                ? null
                : choosing
                ? ask
                : () => setState(() {
                    choosing = true;
                    folded = false;
                    error = null;
                  }),
            child: Text(label, textAlign: TextAlign.center),
          ),
        ],
      ),
    );
  }

  Widget _placeRow({
    required Color color,
    required IconData icon,
    required String label,
    required String? value,
    required String hint,
    required VoidCallback onTap,
  }) => Semantics(
    button: true,
    enabled: !busy,
    label: '$label: ${value ?? hint}',
    excludeSemantics: true,
    onTap: busy ? null : onTap,
    child: InkWell(
      onTap: busy ? null : onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 62),
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(12, 8, 8, 8),
          child: Row(
            children: [
              _Mark(icon, color),
              const SizedBox(width: 12),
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
                      value ?? hint,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w800,
                        color: value == null ? tayarakMuted : tayarakInk,
                      ),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right, color: tayarakMuted),
            ],
          ),
        ),
      ),
    ),
  );

  /// One vehicle: its picture, its time and its price. The chosen one is soft red, and its price can be moved.
  Widget _wayRow(RideWay way) {
    final kind = way.vehicleType, chosen = kind == vehicle;
    final name = rideVehicleLabel(kind), price = offer(way);
    final nobody = online != null && !online!.contains(kind);
    final under = nobody ? tr('مفيش حد متصل') : rideMinutes(way.routeSeconds);
    // The price stays on the line of the name; only large text needs a line of its own for it.
    final large = MediaQuery.textScalerOf(context).scale(10) > 12;
    final about = Row(
      mainAxisSize: large ? MainAxisSize.min : MainAxisSize.max,
      children: [
        Image.asset(
          'assets/vehicles/${kind.toLowerCase()}.png',
          width: 58,
          height: 36,
          filterQuality: FilterQuality.medium,
          excludeFromSemantics: true,
          // A kind this app has no picture of yet.
          errorBuilder: (_, _, _) => SizedBox(
            width: 58,
            height: 36,
            child: Icon(rideVehicleIcon(kind), color: tayarakInk),
          ),
        ),
        const SizedBox(width: 8),
        Flexible(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  name,
                  style: const TextStyle(
                    fontSize: 15.5,
                    height: 1.4,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Text(
                under,
                style: TextStyle(
                  fontSize: 12.5,
                  color: nobody ? warningInk : tayarakMuted,
                ),
              ),
            ],
          ),
        ),
      ],
    );
    Widget line(Widget start, Widget end) => large
        ? Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 6,
            children: [start, end],
          )
        : Row(
            children: [
              Expanded(child: start),
              const SizedBox(width: 6),
              end,
            ],
          );
    const inside = EdgeInsetsDirectional.fromSTEB(8, 8, 6, 8);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Material(
        color: chosen ? tayarakRedSoft : tayarakSurface,
        borderRadius: BorderRadius.circular(18),
        clipBehavior: Clip.antiAlias,
        child: chosen
            ? Padding(
                padding: inside,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    line(
                      Semantics(
                        container: true,
                        inMutuallyExclusiveGroup: true,
                        selected: true,
                        label: [name, under].join(', '),
                        excludeSemantics: true,
                        child: about,
                      ),
                      _PriceStepper(
                        fares: fares(way),
                        value: price,
                        onChanged: busy
                            ? null
                            : (next) => setState(() => moved[kind] = next),
                      ),
                    ),
                    if (price != way.farePiasters)
                      _under(
                        price < way.farePiasters
                            ? tr('أقل من المقترح ({fare}). ممكن تستنى أكتر.', {
                                'fare': _pounds(way.farePiasters),
                              })
                            : tr(
                                'أعلى من المقترح ({fare}). ممكن تلاقي مندوب أسرع.',
                                {'fare': _pounds(way.farePiasters)},
                              ),
                      )
                    else if (nobody)
                      _under(
                        plan!.vehicles.length > 1
                            ? tr('ممكن تستنى أكتر، أو اختار وسيلة تانية.')
                            : tr('ممكن تستنى أكتر.'),
                      ),
                  ],
                ),
              )
            : Semantics(
                button: true,
                enabled: !busy,
                inMutuallyExclusiveGroup: true,
                selected: false,
                label: [name, under, _pounds(price)].join(', '),
                excludeSemantics: true,
                onTap: busy ? null : () => _choose(kind),
                child: InkWell(
                  onTap: busy ? null : () => _choose(kind),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 60),
                    child: Padding(
                      padding: inside,
                      child: line(
                        about,
                        Padding(
                          padding: const EdgeInsetsDirectional.only(end: 8),
                          child: _Price(price),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
      ),
    );
  }

  Widget _under(String words) => Padding(
    padding: const EdgeInsetsDirectional.fromSTEB(4, 4, 4, 2),
    child: Text(
      words,
      style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
    ),
  );

  void _choose(String kind) {
    HapticFeedback.selectionClick();
    setState(() {
      vehicle = kind;
      error = null;
    });
  }
}

double _apart(RidePoint a, RidePoint b) => metersBetween(
  LatLng(a.latitude, a.longitude),
  LatLng(b.latitude, b.longitude),
);

/// A fare in figures: whole pounds as they are, piasters only where there are some.
String _figure(int piasters) => piasters % 100 == 0
    ? '${piasters ~/ 100}'
    : (piasters / 100).toStringAsFixed(2);

String _pounds(int piasters) => tr('{n} جنيه', {'n': _figure(piasters)});

/// The name of a place and what comes after it: «البيت» and «شارع 1» of «البيت • شارع 1».
(String, String?) placeWords(String text) {
  final cut = RegExp('\\s*[•,\u060c]\\s*').firstMatch(text);
  if (cut == null || cut.start == 0 || cut.end == text.length) {
    return (text, null);
  }
  return (text.substring(0, cut.start), text.substring(cut.end));
}

/// The way back and the name of the page, over the map.
class _Header extends StatelessWidget {
  const _Header();
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: const BoxDecoration(
      gradient: LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        stops: [0, .6, 1],
        colors: [Color(0xF5FFFFFF), Color(0xD9FFFFFF), Color(0x00FFFFFF)],
      ),
    ),
    child: SafeArea(
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(10, 6, 10, 18),
        child: Row(
          children: [
            RoundIconButton(
              icon: Icons.arrow_back,
              tooltip: MaterialLocalizations.of(context).backButtonTooltip,
              onPicture: true,
              onPressed: () => Navigator.maybePop(context),
            ),
            Expanded(
              child: Semantics(
                header: true,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    tr('مشوار شخصي'),
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 48),
          ],
        ),
      ),
    ),
  );
}

/// The green person and the red flag of the two places.
class _Mark extends StatelessWidget {
  const _Mark(this.icon, this.color, {this.size = 40});
  final IconData icon;
  final Color color;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(size * .3),
    ),
    child: Icon(icon, size: size * .56, color: Colors.white),
  );
}

/// A place to go to with one press.
class _SuggestionRow extends StatelessWidget {
  const _SuggestionRow(
    this.point, {
    required this.saved,
    required this.seconds,
    required this.onTap,
  });
  final RidePoint point;
  final bool saved;
  final int? seconds;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final (name, area) = placeWords(point.shown);
    final time = seconds == null ? null : rideMinutes(seconds!);
    final beside = MediaQuery.textScalerOf(context).scale(10) <= 13;
    const quiet = TextStyle(color: tayarakMuted, fontSize: 12.5);
    return Semantics(
      button: true,
      label: [name, ?area, ?time].join(', '),
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 58),
          child: Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 12, 6),
            child: Row(
              children: [
                CircleAvatar(
                  radius: 18,
                  backgroundColor: tayarakCanvas,
                  child: Icon(
                    saved ? Icons.bookmark_border : Icons.schedule,
                    size: 19,
                    color: tayarakInk,
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 15,
                          height: 1.4,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      if (area != null)
                        Text(
                          area,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: quiet,
                        ),
                      if (time != null && !beside) Text(time, style: quiet),
                    ],
                  ),
                ),
                if (time != null && beside) ...[
                  const SizedBox(width: 8),
                  Text(time, style: quiet),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Price extends StatelessWidget {
  const _Price(this.piasters);
  final int piasters;
  @override
  Widget build(BuildContext context) => Text.rich(
    TextSpan(
      children: [
        TextSpan(
          text: _figure(piasters),
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
        ),
        TextSpan(
          text: ' ${tr('جنيه')}',
          style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
        ),
      ],
    ),
    maxLines: 1,
    semanticsLabel: _pounds(piasters),
  );
}

/// The price between «−» and «+», in the row of its vehicle. Nobody types a number, so a price outside the service's
/// limits cannot be made.
class _PriceStepper extends StatelessWidget {
  const _PriceStepper({
    required this.fares,
    required this.value,
    required this.onChanged,
  });

  /// From [fareSteps]; [value] is one of them.
  final List<int> fares;
  final int value;
  final ValueChanged<int>? onChanged;
  @override
  Widget build(BuildContext context) {
    final at = fares.indexOf(value);
    Widget button(IconData icon, String words, int next) => RoundIconButton(
      icon: icon,
      tooltip: words,
      onPicture: true,
      onPressed: onChanged == null || next < 0 || next >= fares.length
          ? null
          : () {
              HapticFeedback.selectionClick();
              onChanged!(fares[next]);
            },
    );
    return Row(
      mainAxisSize: MainAxisSize.min,
      // Less on the left and more on the right, as on a ruler, in both languages.
      textDirection: TextDirection.ltr,
      children: [
        button(Icons.remove, tr('قلّل السعر'), at - 1),
        Flexible(
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 56),
            child: Semantics(
              liveRegion: true,
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Directionality(
                  textDirection: Directionality.of(context),
                  child: _Price(value),
                ),
              ),
            ),
          ),
        ),
        button(Icons.add, tr('زوّد السعر'), at + 1),
      ],
    );
  }
}

/// The map under the sheet: the two places with their names, and the road between them once the service sent it.
class RideRequestMap extends StatefulWidget {
  const RideRequestMap({
    super.key,
    required this.center,
    required this.pickup,
    required this.destination,
    required this.pickupName,
    required this.here,
    required this.road,
    required this.planned,
    required this.seconds,
    required this.covered,
    required this.onPick,
  });
  final LatLng? center;
  final RidePoint? pickup, destination;
  final String? pickupName;
  final bool here;
  final List<Coordinate>? road;

  /// The service answered: without a [road] the two places are joined by a dashed line, which is not the road.
  final bool planned;
  final int? seconds;

  /// What the page lies over at the head and the foot of the map.
  final EdgeInsets covered;
  final void Function(bool isPickup) onPick;
  @override
  State<RideRequestMap> createState() => _RideRequestMapState();
}

class _RideRequestMapState extends State<RideRequestMap> {
  final controller = MapController();
  bool ready = false;

  /// The customer moved the map since it last showed the trip.
  bool held = false;

  static LatLng? _at(RidePoint? point) =>
      point == null ? null : LatLng(point.latitude, point.longitude);

  LatLng? get from => _at(widget.pickup);
  LatLng? get to => _at(widget.destination);

  /// The free part of a map this high has room for the names of the places.
  bool named(double height) =>
      height - widget.covered.vertical >
      (from == null || to == null ? 110 : 180);

  @override
  void didUpdateWidget(RideRequestMap old) {
    super.didUpdateWidget(old);
    final trip =
        from != _at(old.pickup) ||
        to != _at(old.destination) ||
        !identical(widget.road, old.road);
    if (trip) held = false;
    if (trip || !held && widget.covered != old.covered) show();
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  void show() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (!mounted || !ready) return;
    final places = [?from, ?to];
    if (places.isEmpty) return;
    final height = controller.camera.nonRotatedSize.height;
    // Over the upper place and under the lower one stands its name.
    final room =
        widget.covered +
        (!named(height)
            ? const EdgeInsets.all(20)
            : places.length == 1
            ? const EdgeInsets.fromLTRB(40, 84, 40, 20)
            : const EdgeInsets.fromLTRB(44, 74, 44, 80));
    final high = math.min(1.0, height * .96 / room.vertical);
    controller.fitCamera(
      CameraFit.bounds(
        bounds: LatLngBounds.fromPoints([
          ...places,
          if (places.length == 2)
            for (final at in widget.road ?? const <Coordinate>[])
              LatLng(at.latitude, at.longitude),
        ]),
        padding: EdgeInsets.fromLTRB(
          room.left,
          room.top * high,
          room.right,
          room.bottom * high,
        ),
        maxZoom: 16.5,
      ),
    );
  });

  @override
  Widget build(BuildContext context) {
    final a = from, b = to;
    final road = widget.road;
    final Size(:width, :height) = MediaQuery.sizeOf(context);
    final names = named(height);
    // The upper place's name stands over it and the lower one's under it, and each leans towards the middle of the map, so
    // that neither leaves the screen nor lies on the other.
    final up = a == null || b == null || a.latitude >= b.latitude;
    final left = a != null && b != null && a.longitude <= b.longitude;
    final side = a == null || b == null ? 0 : (left ? 1 : -1);
    final minutes = widget.seconds == null
        ? null
        : rideMinutes(widget.seconds!);
    return FlutterMap(
      mapController: controller,
      options: MapOptions(
        initialCenter: a ?? widget.center ?? const LatLng(30.0444, 31.2357),
        initialZoom: a != null
            ? 16.5
            : widget.center != null
            ? 13
            : 11,
        // North stays up: nothing on the page turns the map back.
        interactionOptions: const InteractionOptions(
          flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
        ),
        onMapReady: () {
          ready = true;
          show();
        },
        onPositionChanged: (_, byHand) {
          if (byHand) held = true;
        },
      ),
      children: [
        ...basemap(coveredFoot: widget.covered.bottom),
        if (a != null && b != null && widget.planned)
          PolylineLayer(
            polylines: [
              road == null
                  ? Polyline(
                      points: [a, b],
                      strokeWidth: 3,
                      color: tayarakMuted,
                      pattern: StrokePattern.dashed(segments: const [8, 8]),
                    )
                  : Polyline(
                      points: [
                        a,
                        for (final at in road)
                          LatLng(at.latitude, at.longitude),
                        b,
                      ],
                      strokeWidth: 5,
                      color: tayarakInk,
                      borderStrokeWidth: 2,
                      borderColor: Colors.white,
                    ),
            ],
          ),
        MarkerLayer(
          markers: [
            if (a != null && widget.here && b == null) _halo(a),
            if (a != null) _dot(a, _from),
            if (b != null) _dot(b, _to),
            if (a != null && names)
              _name(
                a,
                above: up,
                side: side,
                width: width,
                icon: Icons.person_outline,
                color: _from,
                label: tr('هتركب من'),
                name: widget.pickupName ?? '',
                onTap: () => widget.onPick(true),
              ),
            if (b != null && names)
              _name(
                b,
                above: a == null || !up,
                side: -side,
                width: width,
                icon: Icons.outlined_flag,
                color: _to,
                label: minutes == null
                    ? tr('على فين؟')
                    : tr('المشوار {time}', {'time': minutes}),
                name: widget.destination!.shown,
                onTap: () => widget.onPick(false),
              ),
          ],
        ),
      ],
    );
  }

  Marker _dot(LatLng at, Color color) => Marker(
    point: at,
    width: 22,
    height: 22,
    child: DecoratedBox(
      decoration: BoxDecoration(
        color: color,
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white, width: 4),
        boxShadow: const [BoxShadow(color: Color(0x40000000), blurRadius: 5)],
      ),
    ),
  );

  /// Two soft rings around where the phone is.
  Marker _halo(LatLng at) => Marker(
    point: at,
    width: 92,
    height: 92,
    child: DecoratedBox(
      decoration: BoxDecoration(
        color: _from.withValues(alpha: .12),
        shape: BoxShape.circle,
      ),
      child: Center(
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: _from.withValues(alpha: .18),
            shape: BoxShape.circle,
          ),
          child: const SizedBox.square(dimension: 56),
        ),
      ),
    ),
  );

  Marker _name(
    LatLng at, {
    required bool above,
    required int side,
    required double width,
    required IconData icon,
    required Color color,
    required String label,
    required String name,
    required VoidCallback onTap,
  }) {
    final wide = math.min(212.0, width / 2 + 12);
    return Marker(
      point: at,
      width: wide,
      height: 74,
      // 30 points of it are on the other side of the place.
      alignment: Alignment(side * (1 - 60 / wide), above ? -1 : 1),
      child: Align(
        alignment: Alignment(-side.toDouble(), above ? 1 : -1),
        child: Padding(
          padding: EdgeInsets.only(top: above ? 0 : 16, bottom: above ? 16 : 0),
          child: MediaQuery.withClampedTextScaling(
            maxScaleFactor: 1.15,
            child: Material(
              color: Colors.white,
              elevation: 3,
              shadowColor: const Color(0x66000000),
              borderRadius: BorderRadius.circular(14),
              child: InkWell(
                onTap: onTap,
                borderRadius: BorderRadius.circular(14),
                child: Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(6, 4, 4, 4),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _Mark(icon, color, size: 32),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              label,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: tayarakMuted,
                                fontSize: 10.5,
                                height: 1.4,
                              ),
                            ),
                            Text(
                              placeWords(name).$1,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 13,
                                height: 1.4,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const Icon(
                        Icons.chevron_right,
                        size: 18,
                        color: tayarakMuted,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
