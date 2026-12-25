/// The page of a real order. Owner, 24 December 2026: one page for all of it, without a second one for the details.
/// The map while a Rider can be on the way, the order's state in big words, the four steps, the Rider, every shop with
/// its goods and their prices, the bill, and at the end «إلغاء الطلب».
///
/// It only shows what the service says: the Rider's position while it is fresh, an arrival estimate only when the
/// service has one (and never as a promise), no phone number the service does not give.
library;

import 'dart:async';
import 'dart:math' as math;

import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/basemap.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart'
    show FollowMap, FollowReads, OrderTrackingView, agoText, mapPin;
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

  /// A change of the order reads everything; a Rider who moved reads only where they are.
  late final FollowReads reads;

  @override
  void initState() {
    super.initState();
    reads = FollowReads(this, read, onTop: true);
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  @override
  void dispose() {
    reads.dispose();
    scroll.dispose();
    super.dispose();
  }

  /// When the service last answered about the order, and about the Rider's place.
  DateTime? _answeredAt, _trackedAt;

  /// Why the last read did not bring everything: [problem] when the order itself did not come, [silence] when that or
  /// the Rider's place did not.
  Object? problem, silence;

  /// Without an answer for this long the page says how old it is.
  static const sayOldAfter = Duration(seconds: 30);

  /// Whether a Rider can be on the way to the door, now or soon.
  static bool delivering(LiveCustomerOrder order) =>
      !order.isPickup &&
      const [
        'PENDING_CONFIRMATION',
        'CONFIRMED',
        'PICKING_UP',
        'OUT_FOR_DELIVERY',
      ].contains(order.status);

  Future<Duration?> read(bool placeOnly) async {
    var found = order;
    OrderTrackingView? where;
    Object? unanswered, unplaced;
    try {
      if (!placeOnly || order == null) {
        found = await widget.api.liveCustomerOrder(widget.orderId);
        _answeredAt = widget.clock();
      }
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
          if (!refused) {
            unplaced = e;
            if (found.status == order?.status) where = tracking;
          }
        }
      }
    } catch (e) {
      unanswered = e;
      where = tracking;
    }
    if (!mounted) return null;
    final failed = unanswered ?? unplaced, at = _trackedAt;
    if (failed != null &&
        (at == null ||
            widget.clock().difference(at) >= OrderTrackingView.keepFor)) {
      where = null;
    }
    // Also after a read that failed: the minutes to the arrival go down, and the page says how old it is.
    setState(() {
      order = found;
      tracking = where;
      problem = unanswered;
      silence = failed;
      if (unanswered == null) loaded = mapKnown = true;
    });
    if (failed != null) return FollowReads.after(failed);
    return FollowReads.pace(
      where == null || where.ended
          ? const Duration(seconds: 15)
          : where.pollAfter,
    );
  }

  Future<void> load() => work(() async {
    await reads.now();
    if (problem case final problem?) throw problem;
  });

  /// After a step of the customer, without moving the page under their finger. A step that changed the order's state
  /// goes back to the top, where the new state is written.
  Future<void> changed() async {
    final before = order?.status;
    await reads.now();
    if (!mounted) return;
    setState(
      () => error = switch (problem) {
        null => null,
        final ApiException e => e.message,
        _ => tr('حصلت مشكلة. حدّث البيانات وجرب تاني.'),
      },
    );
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
          : trackingMap(view!, value.billed),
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

  /// The shops, the Rider and the door on one map. While there is no Rider yet the shops are the order's own; after
  /// that they are what the Rider still has to visit, so a shop that is behind them is off the map and off the line.
  Widget trackingMap(OrderTrackingView view, List<LiveShop> shops) {
    final stops = view.pickups.isNotEmpty || view.state != 'WAITING_FOR_RIDER'
        ? [
            for (final p in view.pickups)
              (at: p.latLng, name: stopTitle(p.title) ?? tr('محل')),
          ]
        : [
            for (final shop in shops)
              if (shop.place case final at?)
                (at: LatLng(at.lat, at.lng), name: shop.name),
          ];
    final door = view.destination!.latLng;
    return FollowMap(
      rider: view.rider?.latLng,
      vehicle: view.vehicleType,
      ahead: [for (final stop in stops) stop.at, door],
      dashed: true,
      // One finger scrolls the page.
      oneFinger: false,
      covered: EdgeInsets.only(
        // The back button.
        top: MediaQuery.paddingOf(context).top + 56,
        bottom: _sheetEdge,
      ),
      pins: [
        for (final stop in stops)
          mapPin(stop.at, Icons.storefront, tayarakInk, stop.name),
        mapPin(door, Icons.home_rounded, successInk, tr('عنوانك')),
      ],
    );
  }

  /// How old the page is while the service does not answer.
  String? get oldness {
    final reason = silence, at = tracking == null ? _answeredAt : _trackedAt;
    if (reason == null || at == null) return null;
    final now = widget.clock();
    if (now.difference(at) < sayOldAfter) return null;
    final ago = {'ago': agoText(at, now)};
    return reason is ApiException && reason.status != 0
        ? tr('مش قادرين نحدّث الصفحة دلوقتي. آخر تحديث {ago}.', ago)
        : tr('مفيش اتصال بالإنترنت. آخر تحديث {ago}.', ago);
  }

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
              ? riderCard(value, view?.vehicleType)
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
    final lines = <String>[?oldness];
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
        tr('هيوصل خلال {time} تقريبًا (تقدير، مش وعد)', {
          'time': minutesText(math.max(1, minutes)),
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

  Widget riderCard(LiveCustomerOrder value, String? vehicle) => Container(
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(16),
      border: Border.all(color: tayarakLine),
    ),
    child: Row(
      children: [
        LetterAvatar(
          icon: vehicleIcons[vehicle] ?? Icons.delivery_dining,
          size: 48,
        ),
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
