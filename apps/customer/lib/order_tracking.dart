/// «متابعة الطلب» (design v5, picture 6): the map with the shop, the Rider and the door on top, and a white sheet
/// under it with the order's state, the four steps, the Rider, what the customer pays in cash and help.
///
/// It only shows what the service says: the Rider's position while it is fresh, an arrival estimate only when the
/// service has one (and never as a promise), no phone number the service does not give. Every action on the order
/// (cancel, confirm receipt, answer a change, return) stays on its details page, one tap away.
library;

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/basemap.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/map/moving_marker.dart';
import 'package:tayarak_api/pickup_card.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart' show OrderTrackingView;
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart';
import 'customer_design.dart';
import 'floating_cart.dart';
import 'pickup_map.dart';

/// Opens the tracking of a real order.
Future<void> openOrderTracking(
  BuildContext context,
  TayarakApi api,
  String orderId,
) => Navigator.push<void>(
  context,
  MaterialPageRoute(
    settings: withoutFloatingCart,
    builder: (_) => CustomerOrderTracking(api: api, orderId: orderId),
  ),
);

/// Opens a real order's own page: its receipt, a problem, a return, a cancellation and the shop's changes.
Future<void> openLiveOrder(
  BuildContext context,
  TayarakApi api,
  String orderId,
) => Navigator.push<void>(
  context,
  MaterialPageRoute(
    settings: withoutFloatingCart,
    builder: (_) => CustomerLiveOrdersScreen(
      api: api,
      openMap: openShopMap,
      onlyOrderId: orderId,
    ),
  ),
);

/// Whether the customer still has to say that a delivered order arrived whole.
bool awaitingReceipt(LiveCustomerOrder order) =>
    order.status == 'DELIVERED' && order.receivedConfirmedAt == null;

/// «وصلك الطلب كله؟», with the way to answer it.
Widget receiptPrompt(VoidCallback answer) => Notice(
  tr('وصلك الطلب كله؟ أكّد أو قول لو فيه مشكلة.'),
  tone: Tone.info,
  action: Align(
    alignment: AlignmentDirectional.centerStart,
    child: OutlinedButton(onPressed: answer, child: Text(tr('أكّد'))),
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
    this.showMap,
    this.clock = serviceNow,
  });
  final TayarakApi api;
  final String orderId;

  /// Whether to draw the map; by default only when the build has a basemap.
  final bool? showMap;

  /// The service names the moment of arrival, so the minutes to it are counted with the service's clock.
  final DateTime Function() clock;
  @override
  State<CustomerOrderTracking> createState() => _CustomerOrderTrackingState();
}

class _CustomerOrderTrackingState extends State<CustomerOrderTracking>
    with ApiWork {
  LiveCustomerOrder? order;
  OrderTrackingView? tracking;
  bool loaded = false;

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

  /// How long the last map stays while its next answer does not come: a weak signal does not blink it away, and an
  /// old place is not shown as if it were still true.
  static const keepMapFor = Duration(minutes: 2);
  DateTime? _trackedAt;

  Future<void> read() async {
    final rows = await widget.api.liveCustomerOrders();
    final found = rows.where((o) => o.id == widget.orderId).firstOrNull;
    OrderTrackingView? where;
    if (found != null) {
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
    if (mounted) {
      setState(() {
        order = found;
        tracking = where;
        loaded = true;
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

  void details() => openLiveOrder(context, widget.api, widget.orderId);

  void chat(String channel, String title) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      settings: chatRouteSettings,
      builder: (_) => ChatScreen(
        api: widget.api,
        orderId: widget.orderId,
        channel: channel,
        title: title,
      ),
    ),
  );

  void help() => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) =>
          SupportRequestScreen(api: widget.api, orderId: widget.orderId),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final value = order;
    final view = tracking;
    final map =
        (widget.showMap ?? basemapEnabled) &&
        view?.destination != null &&
        value != null &&
        !value.isPickup;
    return Scaffold(
      body: RefreshIndicator(
        onRefresh: load,
        child: CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverToBoxAdapter(
              child: Stack(
                children: [
                  if (map)
                    SizedBox(
                      height: 300 + MediaQuery.paddingOf(context).top,
                      child: _TrackingMap(view: view!),
                    )
                  else
                    _MapPlaceholder(height: 200, order: value),
                  PositionedDirectional(
                    top: MediaQuery.paddingOf(context).top + 6,
                    start: 6,
                    child: RoundIconButton(
                      icon: Icons.arrow_back,
                      onPicture: true,
                      tooltip: MaterialLocalizations.of(context)
                          .backButtonTooltip,
                      onPressed: () => Navigator.maybePop(context),
                    ),
                  ),
                ],
              ),
            ),
            SliverToBoxAdapter(
              child: Transform.translate(
                offset: const Offset(0, -24),
                child: Container(
                  decoration: const BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.vertical(
                      top: Radius.circular(24),
                    ),
                  ),
                  padding: EdgeInsets.fromLTRB(
                    16,
                    12,
                    16,
                    24 + MediaQuery.paddingOf(context).bottom,
                  ),
                  child: Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 680),
                      child: sheet(value, view),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget sheet(LiveCustomerOrder? value, OrderTrackingView? view) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Center(
        child: Container(
          width: 40,
          height: 4,
          margin: const EdgeInsets.only(bottom: 14),
          decoration: BoxDecoration(
            color: tayarakLine,
            borderRadius: BorderRadius.circular(2),
          ),
        ),
      ),
      stateNotice(),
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
        if (prompts(value) case final asked when asked.isNotEmpty) ...[
          const SizedBox(height: 12),
          ...asked,
        ],
        if (value.pickup case final pickup?)
          PickupCard(
            pickup: pickup,
            orderStatus: value.status,
            toPayPiasters: value.toPayPiasters,
            openMap: openShopMap,
          ),
        if (!value.isPickup && value.riderAssigned) ...[
          const SizedBox(height: 16),
          riderCard(value, view),
        ],
        const SizedBox(height: 12),
        orderCard(value),
        if (value.chatAvailable && value.shops.isNotEmpty) shopChats(value),
        const SizedBox(height: 8),
        Center(
          child: TextButton.icon(
            style: TextButton.styleFrom(foregroundColor: tayarakMuted),
            onPressed: help,
            icon: const Icon(Icons.headset_mic_outlined),
            label: Text(tr('محتاج مساعدة في الطلب؟')),
          ),
        ),
      ],
    ],
  );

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
    } else if (view?.state == 'WAITING_FOR_RIDER' && !value.isPickup) {
      lines.add(tr('لسه بندوّر على مندوب لطلبك.'));
    }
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
            decoration: const BoxDecoration(
              color: tayarakRedSoft,
              shape: BoxShape.circle,
            ),
            child: Icon(
              value.isPickup
                  ? Icons.storefront_outlined
                  : Icons.delivery_dining,
              color: tayarakDeepRed,
              size: 30,
            ),
          ),
        ),
      ],
    );
  }

  /// What needs the customer now, with the way to it.
  List<Widget> prompts(LiveCustomerOrder value) => [
    if (value.waiting.isNotEmpty)
      Notice(
        tr('المحل عايز يغيّر حاجة في طلبك ومستني ردك.'),
        tone: Tone.warning,
        action: Align(
          alignment: AlignmentDirectional.centerStart,
          child: OutlinedButton(onPressed: details, child: Text(tr('رد عليه'))),
        ),
      ),
    if (awaitingReceipt(value)) receiptPrompt(details),
  ];

  Widget riderCard(LiveCustomerOrder value, OrderTrackingView? view) =>
      Container(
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
                onPressed: () => chat('rider', tr('كلّم المندوب')),
              ),
          ],
        ),
      );

  /// The shops, how many items and the code, and what is paid in cash.
  Widget orderCard(LiveCustomerOrder value) {
    final cancelled = const [
      'CANCELLED',
      'CANCELLATION_REQUESTED',
    ].contains(value.status);
    // Only what the amount beside it is for: a shop that refused its part sends nothing.
    final items = value.billed.fold<int>(
      0,
      (sum, s) =>
          sum + s.lines.fold<int>(0, (n, l) => n + l.qty - l.removedQty),
    );
    final paid = const ['DELIVERED', 'DISPUTED'].contains(value.status);
    final payLine = cancelled
        ? tr('مفيش حاجة تدفعها')
        : value.isPickup
        ? (paid ? tr('دفعت للمحل') : tr('هتدفع للمحل'))
        : (paid ? tr('دفعت كاش') : tr('هتدفع كاش للمندوب'));
    return Container(
      padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 6, 12),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: tayarakLine),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      value.shopsLine,
                      style: const TextStyle(
                        fontSize: 15.5,
                        height: 1.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      [
                        if (items > 0) productsText(items),
                        tr('طلب {code}', {'code': orderCode(value.id)}),
                      ].join(' • '),
                      style: const TextStyle(color: tayarakMuted, fontSize: 13),
                    ),
                  ],
                ),
              ),
              TextButton(
                key: const Key('tracking-details'),
                style: TextButton.styleFrom(foregroundColor: tayarakDeepRed),
                onPressed: details,
                child: Text(tr('التفاصيل')),
              ),
            ],
          ),
          // The link's own padding is inside the card's edge: the line ends where the words do.
          const Divider(height: 18, endIndent: 8),
          Padding(
            padding: const EdgeInsetsDirectional.only(end: 8),
            // The amount moves under the words when the text is large.
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 12,
              children: [
                Text(
                  payLine,
                  style: const TextStyle(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (!cancelled)
                  Text(
                    egp(value.toPayPiasters),
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
              ],
            ),
          ),
          if (!value.isPickup && !cancelled)
            Text(
              tr('منها توصيل {amount}', {'amount': egp(value.feePiasters)}),
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
        ],
      ),
    );
  }

  Widget shopChats(LiveCustomerOrder value) {
    final shops = value.shops
        .where((s) => !const ['CANCELLED', 'RETURNED'].contains(s.status))
        .toList();
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Wrap(
        spacing: 8,
        children: [
          for (final shop in shops)
            TextButton.icon(
              style: TextButton.styleFrom(foregroundColor: tayarakInk),
              onPressed: () => chat(
                shop.id,
                tr('كلّم المحل • {shop}', {'shop': isolate(shop.name)}),
              ),
              icon: const Icon(Icons.storefront_outlined),
              label: Text(
                shops.length == 1
                    ? tr('كلّم المحل')
                    : tr('كلّم {shop}', {'shop': isolate(shop.shopName)}),
              ),
            ),
        ],
      ),
    );
  }
}

/// Where the map would be, on a phone without a basemap: a calm band with the order's picture.
class _MapPlaceholder extends StatelessWidget {
  const _MapPlaceholder({required this.height, required this.order});
  final double height;
  final LiveCustomerOrder? order;
  @override
  Widget build(BuildContext context) => Container(
    height: height + MediaQuery.paddingOf(context).top,
    color: tayarakCanvas,
    alignment: Alignment.center,
    padding: EdgeInsets.only(top: MediaQuery.paddingOf(context).top),
    child: ExcludeSemantics(
      child: Icon(
        order?.isPickup == true
            ? Icons.storefront_outlined
            : Icons.delivery_dining,
        size: 72,
        color: tayarakMuted,
      ),
    ),
  );
}

/// The shops, the Rider and the door on one map; the camera fits them once and follows only if the Rider leaves the
/// view. A customer who zoomed in on another part of the trip keeps that view until they zoom out to the Rider. The
/// dashed line joins the points in their order; it is not the road.
class _TrackingMap extends StatefulWidget {
  const _TrackingMap({required this.view});
  final OrderTrackingView view;
  @override
  State<_TrackingMap> createState() => _TrackingMapState();
}

class _TrackingMapState extends State<_TrackingMap> {
  final controller = MapController();

  /// The customer zoomed since the camera last fitted the whole trip.
  bool zoomed = false;

  List<LatLng> get points => [
    if (widget.view.rider != null) widget.view.rider!.latLng,
    ...widget.view.pickups.map((p) => p.latLng),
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
        ...basemap(),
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
