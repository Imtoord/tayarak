/// The page of a real order. Owner, 24 December 2026: one page for all of it, without a second one for the details.
/// The map while a Rider can be on the way, the order's state in big words, the four steps, the Rider, every shop with
/// its goods and their prices, the bill, and at the end «إلغاء الطلب».
///
/// It only shows what the service says: the Rider's position while it is fresh, an arrival estimate only when the
/// service has one (and never as a promise), no phone number the service does not give.
library;

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/basemap.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/map/moving_marker.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart' show OrderTrackingView;
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart';
import 'customer_design.dart';
import 'floating_cart.dart';
import 'pickup_map.dart';

/// Opens a real order. What is already known of it, [known], shows at once.
Future<void> openOrderTracking(
  BuildContext context,
  TayarakApi api,
  String orderId, {
  LiveCustomerOrder? known,
}) => Navigator.push<void>(
  context,
  MaterialPageRoute(
    settings: withoutFloatingCart,
    builder: (_) =>
        CustomerOrderTracking(api: api, orderId: orderId, known: known),
  ),
);

/// The four steps of a delivered order, or of one collected at the shop.
List<String> get deliverySteps => [
  tr('المحل وافق'),
  tr('بيتجهز'),
  tr('في الطريق'),
  tr('وصل'),
];
List<String> get pickupSteps => [
  tr('المحل وافق'),
  tr('بيتجهز'),
  tr('جاهز'),
  tr('استلمته'),
];

/// How many of the four steps [order] has reached; null for an order that is not moving forward (cancelled, being
/// cancelled, or in review), which shows its state instead of steps.
int? stepsReached(LiveCustomerOrder order) {
  final shops = order.shops.map((s) => s.status).toList();
  bool any(List<String> states) => shops.any(states.contains);
  if (const [
    'CANCELLED',
    'CANCELLATION_REQUESTED',
    'DISPUTED',
  ].contains(order.status)) {
    return null;
  }
  if (order.status == 'DELIVERED') return 4;
  if (order.isPickup) {
    if (any(const ['READY'])) return 3;
    if (any(const ['PREPARING'])) return 2;
    if (any(const ['ACCEPTED'])) return 1;
    return order.status == 'CONFIRMED' ? 1 : 0;
  }
  return switch (order.status) {
    'OUT_FOR_DELIVERY' => 3,
    'PICKING_UP' => 2,
    'CONFIRMED' => any(const ['PREPARING', 'READY', 'PICKED_UP']) ? 2 : 1,
    _ => 0,
  };
}

class CustomerOrderTracking extends StatefulWidget {
  const CustomerOrderTracking({
    super.key,
    required this.api,
    required this.orderId,
    this.known,
    this.showMap,
    this.clock = serviceNow,
  });
  final TayarakApi api;
  final String orderId;

  /// The order as the page before this one had it: it shows until the service answers.
  final LiveCustomerOrder? known;

  /// Whether to draw the map; by default only when the build has a basemap.
  final bool? showMap;

  /// The service names the moment of arrival, so the minutes to it are counted with the service's clock.
  final DateTime Function() clock;
  @override
  State<CustomerOrderTracking> createState() => _CustomerOrderTrackingState();
}

class _CustomerOrderTrackingState extends State<CustomerOrderTracking>
    with ApiWork {
  late LiveCustomerOrder? order = widget.known;
  OrderTrackingView? tracking;
  bool loaded = false;

  /// The service answered about the map. Until then the map's room is kept, so the page does not jump.
  bool mapKnown = false;
  final scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    // The service says how often to ask while the Rider is on the way.
    keepFresh(
      quiet,
      every: () => tracking == null || tracking!.ended
          ? const Duration(seconds: 15)
          : tracking!.pollAfter,
    );
  }

  @override
  void dispose() {
    scroll.dispose();
    super.dispose();
  }

  /// How long the last map stays while its next answer does not come: a weak signal does not blink it away, and an
  /// old place is not shown as if it were still true.
  static const keepMapFor = Duration(minutes: 2);
  DateTime? _trackedAt;

  /// Only the newest reading counts: an older answer that comes late never brings back what a step has changed.
  int _asked = 0;

  /// Whether a Rider can be on the way to the door, now or soon.
  static bool delivering(LiveCustomerOrder order) =>
      !order.isPickup &&
      const [
        'PENDING_CONFIRMATION',
        'CONFIRMED',
        'PICKING_UP',
        'OUT_FOR_DELIVERY',
      ].contains(order.status);

  Future<void> read() async {
    final asked = ++_asked;
    final found = await widget.api.liveCustomerOrder(widget.orderId);
    OrderTrackingView? where;
    if (found != null && delivering(found)) {
      try {
        where = OrderTrackingView.fromJson(
          await widget.api.orderTracking(widget.orderId),
        );
        _trackedAt = widget.clock();
      } catch (e) {
        // The map and the estimate are a help; the order's state still shows.
        final refused =
            e is ApiException && const [401, 403, 404].contains(e.status);
        final at = _trackedAt;
        if (!refused &&
            found.status == order?.status &&
            at != null &&
            widget.clock().difference(at) < keepMapFor) {
          where = tracking;
        }
      }
    }
    if (mounted && asked == _asked) {
      setState(() {
        order = found;
        tracking = where;
        loaded = mapKnown = true;
      });
    }
  }

  Future<void> load() => work(read);

  Future<void> quiet() async {
    try {
      await read();
    } catch (_) {
      // A quiet refresh keeps what is shown; the next one tries again.
    }
  }

  /// After a step of the customer, without moving the page under their finger. A step that changed the order's state
  /// goes back to the top, where the new state is written.
  Future<void> changed() async {
    final before = order?.status;
    String? problem;
    try {
      await read();
    } on ApiException catch (e) {
      problem = e.message;
    } catch (_) {
      problem = tr('حصلت مشكلة. حدّث البيانات وجرب تاني.');
    }
    if (!mounted) return;
    setState(() => error = problem);
    if (order?.status == before || !scroll.hasClients) return;
    if (MediaQuery.disableAnimationsOf(context)) return scroll.jumpTo(0);
    unawaited(
      scroll.animateTo(
        0,
        duration: const Duration(milliseconds: 300),
        curve: Curves.easeOut,
      ),
    );
  }

  void chatWithRider() => Navigator.push<void>(
    context,
    MaterialPageRoute(
      settings: chatRouteSettings,
      builder: (_) => ChatScreen(
        api: widget.api,
        orderId: widget.orderId,
        channel: 'rider',
        title: tr('كلّم المندوب'),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final value = order, view = tracking;
    final map =
        (widget.showMap ?? basemapEnabled) &&
        value != null &&
        delivering(value) &&
        (!mapKnown || view?.destination != null);
    final shops = value?.shopsLine ?? '';
    final title = shops.isEmpty
        ? tr('طلبك')
        : tr('طلبك من {shop}', {'shop': shops});
    return Scaffold(
      appBar: map ? null : AppBar(title: Text(title)),
      body: RefreshIndicator(
        onRefresh: load,
        child: CustomScrollView(
          controller: scroll,
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            if (map) mapBar(value, view, title),
            SliverToBoxAdapter(
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 712),
                  child: Padding(
                    padding: EdgeInsets.fromLTRB(
                      16,
                      4,
                      16,
                      24 + MediaQuery.paddingOf(context).bottom,
                    ),
                    child: sheet(value, view),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// The map in front of the page. As the page scrolls it folds into the page's bar, so the way back is always there.
  Widget mapBar(
    LiveCustomerOrder value,
    OrderTrackingView? view,
    String title,
  ) => SliverAppBar(
    pinned: true,
    automaticallyImplyLeading: false,
    expandedHeight: math.min(300, MediaQuery.sizeOf(context).height * .38),
    leading: Center(
      child: RoundIconButton(
        icon: Icons.arrow_back,
        onPicture: true,
        tooltip: MaterialLocalizations.of(context).backButtonTooltip,
        onPressed: () => Navigator.maybePop(context),
      ),
    ),
    title: _FoldedTitle(title),
    flexibleSpace: FlexibleSpaceBar(
      collapseMode: CollapseMode.pin,
      background: view?.destination == null
          ? const ColoredBox(color: tayarakCanvas)
          : _TrackingMap(view: view!, shops: value.billed),
    ),
    bottom: PreferredSize(
      preferredSize: const Size.fromHeight(_sheetEdge),
      child: Container(
        height: _sheetEdge,
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
      ),
    ),
  );

  Widget sheet(LiveCustomerOrder? value, OrderTrackingView? view) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (value == null) stateNotice() else if (error != null) Notice(error!),
      if (value == null && loaded && !busy)
        EmptyState(
          icon: Icons.receipt_long_outlined,
          title: tr('مش لاقيين الطلب ده'),
          message: tr('ممكن يكون خلص من زمان. طلباتك كلها في «طلباتي».'),
        ),
      if (value != null) ...[
        status(value, view),
        if (stepsReached(value) case final done?) ...[
          const SizedBox(height: 16),
          StepBars(
            steps: value.isPickup ? pickupSteps : deliverySteps,
            done: done,
          ),
        ],
        LiveOrderDetails(
          api: widget.api,
          order: value,
          onChanged: changed,
          openMap: openShopMap,
          rider: !value.isPickup && value.riderAssigned
              ? riderCard(value)
              : null,
          links: links(value),
        ),
      ],
    ],
  );

  /// What the app adds to a finished order.
  List<Widget> links(LiveCustomerOrder value) => [
    if (value.status == 'DELIVERED')
      LinkTile(
        icon: Icons.star_border_rounded,
        title: tr('قيّم الطلب'),
        onTap: () => Navigator.push(
          context,
          MaterialPageRoute<void>(
            builder: (_) =>
                ReviewOrderScreen(api: widget.api, orderId: widget.orderId),
          ),
        ),
      ),
    if (const ['DELIVERED', 'CANCELLED', 'DISPUTED'].contains(value.status))
      LinkTile(
        icon: Icons.replay_rounded,
        title: tr('اطلب تاني'),
        onTap: () => openReorder(context, widget.api, widget.orderId),
      ),
  ];

  /// The big state, with the estimate under it only when the service has one.
  Widget status(LiveCustomerOrder value, OrderTrackingView? view) {
    final moving = const [
      'PICKING_UP',
      'OUT_FOR_DELIVERY',
    ].contains(value.status);
    final arrival = moving ? view?.arrivesAt : null;
    final lines = <String>[];
    if (moving && view?.state == 'LOCATION_STALE') {
      // Why the Rider is not on the map comes first; what is left is the hour of the plan.
      lines.add(tr('مكان المندوب مش متحدّث دلوقتي. الطلب لسه معاه.'));
      if (arrival != null) {
        lines.add(
          tr('الوصول المتوقع حوالي {time} (تقدير من خطة المشوار، مش وعد)', {
            'time': hourText(arrival),
          }),
        );
      }
    } else if (arrival != null) {
      final minutes = arrival.difference(widget.clock()).inMinutes;
      lines.add(
        minutes <= 1
            ? tr('هيوصل خلال دقيقة تقريبًا (تقدير، مش وعد)')
            : tr('هيوصل خلال {n} دقيقة تقريبًا (تقدير، مش وعد)', {
                'n': minutes,
              }),
      );
    } else if (value.status == 'PENDING_CONFIRMATION') {
      lines.add(shopsAnswerFirst(value.shops.length));
    } else if (value.status == 'CONFIRMED' &&
        !value.isPickup &&
        !value.isScheduled &&
        !value.riderAssigned) {
      lines.add(tr('لسه بندوّر على مندوب لطلبك.'));
    } else if (value.status == 'CANCELLED') {
      lines.add(tr('مفيش حاجة تدفعها.'));
    } else if (value.status == 'CANCELLATION_REQUESTED') {
      lines.add(
        tr('مفيش حاجة تدفعها. الطلب هيتقفل لما المحل يرجّع للمندوب فلوسه.'),
      );
    }
    final (icon, ink, soft) = switch (value.status) {
      'DELIVERED' => (Icons.check_rounded, successInk, successSoft),
      'CANCELLED' || 'CANCELLATION_REQUESTED' => (
        Icons.close_rounded,
        tayarakMuted,
        tayarakTint,
      ),
      _ => (
        value.isPickup ? Icons.storefront_outlined : Icons.delivery_dining,
        tayarakDeepRed,
        tayarakRedSoft,
      ),
    };
    return Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(
                header: true,
                liveRegion: true,
                child: Text(
                  customerOrderState(value),
                  style: const TextStyle(
                    fontSize: 22,
                    height: 1.35,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              for (final line in lines)
                Text(
                  line,
                  style: const TextStyle(color: tayarakMuted, fontSize: 14),
                ),
            ],
          ),
        ),
        const SizedBox(width: 10),
        ExcludeSemantics(
          child: Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(color: soft, shape: BoxShape.circle),
            child: Icon(icon, color: ink, size: 30),
          ),
        ),
      ],
    );
  }

  Widget riderCard(LiveCustomerOrder value) => Container(
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(16),
      border: Border.all(color: tayarakLine),
    ),
    child: Row(
      children: [
        const LetterAvatar(icon: Icons.delivery_dining, size: 48),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                tr('المندوب'),
                style: const TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w800,
                ),
              ),
              Text(
                value.status == 'OUT_FOR_DELIVERY'
                    ? tr('معاه طلبك وجاي لك')
                    : tr('بيستلم طلبك من المحل'),
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
            ],
          ),
        ),
        if (value.chatAvailable)
          RoundIconButton(
            icon: Icons.chat_bubble_outline,
            tooltip: tr('كلّم المندوب'),
            onPressed: chatWithRider,
          ),
      ],
    ),
  );
}

/// The page's rounded edge, which lies over the foot of the map.
const _sheetEdge = 16.0;

/// The page's name in its bar, once the map has folded into it.
class _FoldedTitle extends StatelessWidget {
  const _FoldedTitle(this.title);
  final String title;
  @override
  Widget build(BuildContext context) {
    final bar = context
        .dependOnInheritedWidgetOfExactType<FlexibleSpaceBarSettings>();
    return bar != null && bar.currentExtent > bar.minExtent + 1
        ? const SizedBox.shrink()
        : Text(title);
  }
}

/// The shops, the Rider and the door on one map; the camera fits them once and follows only if the Rider leaves the
/// view. A customer who zoomed in on another part of the trip keeps that view until they zoom out to the Rider. The
/// dashed line joins the points in their order; it is not the road.
class _TrackingMap extends StatefulWidget {
  const _TrackingMap({required this.view, required this.shops});
  final OrderTrackingView view;

  /// The order's shops: they are on the map also before a Rider has a route to them.
  final List<LiveShop> shops;

  /// Where the goods are taken from, with the name of each place.
  List<({LatLng at, String name})> get stops => view.pickups.isNotEmpty
      ? [
          for (final p in view.pickups)
            (at: p.latLng, name: stopTitle(p.title) ?? tr('محل')),
        ]
      : [
          for (final shop in shops)
            if (shop.place case final at?)
              (at: LatLng(at.lat, at.lng), name: shop.name),
        ];
  @override
  State<_TrackingMap> createState() => _TrackingMapState();
}

class _TrackingMapState extends State<_TrackingMap> {
  final controller = MapController();

  /// The customer zoomed since the camera last fitted the whole trip.
  bool zoomed = false;

  List<LatLng> get points => [
    if (widget.view.rider != null) widget.view.rider!.latLng,
    for (final stop in widget.stops) stop.at,
    widget.view.destination!.latLng,
  ];

  /// Every pin stays clear of the status bar and the back button above, and of the sheet's round edge below.
  CameraFit fit(List<LatLng> at) => CameraFit.bounds(
    bounds: LatLngBounds.fromPoints(at),
    padding: EdgeInsets.fromLTRB(
      50,
      MediaQuery.paddingOf(context).top + 84,
      50,
      60,
    ),
    maxZoom: 16,
  );

  @override
  void didUpdateWidget(_TrackingMap old) {
    super.didUpdateWidget(old);
    final rider = widget.view.rider?.latLng, before = old.view.rider?.latLng;
    if (rider == null || rider == before) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      try {
        final camera = controller.camera;
        if (camera.nonRotatedSize == MapCamera.kImpossibleSize) return;
        final seen = camera.visibleBounds;
        if (seen.contains(rider)) return;
        // Only a Rider who was in the customer's own view is followed out of it.
        if (zoomed && (before == null || !seen.contains(before))) return;
        zoomed = false;
        controller.fitCamera(fit(points));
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
    width: 44,
    height: 44,
    child: Tooltip(
      message: label,
      child: Container(
        decoration: BoxDecoration(
          color: color,
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: 3),
          boxShadow: const [BoxShadow(color: Color(0x44000000), blurRadius: 8)],
        ),
        child: Icon(icon, size: 20, color: Colors.white, semanticLabel: label),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final value = widget.view, start = points;
    return FlutterMap(
      mapController: controller,
      options: MapOptions(
        initialCenter: (value.rider ?? value.destination!).latLng,
        initialZoom: 15,
        initialCameraFit: start.toSet().length < 2 ? null : fit(start),
        interactionOptions: const InteractionOptions(
          flags: InteractiveFlag.pinchZoom | InteractiveFlag.doubleTapZoom,
        ),
        onPositionChanged: (_, byHand) => zoomed = zoomed || byHand,
      ),
      children: [
        ...basemap(coveredFoot: _sheetEdge),
        if (start.toSet().length > 1)
          PolylineLayer(
            polylines: [
              Polyline(
                points: start,
                strokeWidth: 4,
                color: tayarakRed,
                pattern: StrokePattern.dashed(segments: const [10, 8]),
              ),
            ],
          ),
        MarkerLayer(
          markers: [
            for (final stop in widget.stops)
              pin(stop.at, Icons.storefront, tayarakInk, stop.name),
            pin(
              value.destination!.latLng,
              Icons.home_rounded,
              successInk,
              tr('عنوانك'),
            ),
          ],
        ),
        if (value.rider != null)
          MovingMarker(
            at: value.rider!.latLng,
            size: 44,
            child: pin(
              value.rider!.latLng,
              Icons.delivery_dining,
              tayarakRed,
              tr('المندوب'),
            ).child,
          ),
      ],
    );
  }
}
