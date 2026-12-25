import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'connected_customer.dart';
import 'customer_design.dart';
import 'home_discovery.dart';
import 'order_tracking.dart';

/// «مفتوح دلوقتي» on the home (owner review 2026-12-17, v5 picture 1): the shops of the customer's area open now,
/// each a big picture with its name, rating, time and fee. Nothing shows when none is known, and a failure never puts
/// an error on the home.
class HomeOpenNow extends StatefulWidget {
  const HomeOpenNow({
    super.key,
    required this.api,
    required this.region,
    required this.onAll,
  });
  final TayarakApi api;

  /// The area's name; a change reads again.
  final String? region;

  /// «الكل»: every shop of the area.
  final VoidCallback onAll;

  @override
  State<HomeOpenNow> createState() => _HomeOpenNowState();
}

class _HomeOpenNowState extends State<HomeOpenNow> {
  List<Branch> open = const [];
  int _asked = 0;
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    unawaited(load());
    // Shops open and close while the home stays open.
    fresh = KeepFresh(this, load, every: const Duration(minutes: 5));
  }

  @override
  void didUpdateWidget(HomeOpenNow old) {
    super.didUpdateWidget(old);
    if (old.region == widget.region) return;
    open = const [];
    unawaited(load());
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  /// A read that fails says nothing new: the last list stays.
  Future<void> load() async {
    final asked = ++_asked;
    var shops = const <Branch>[];
    if (widget.api.authenticated && widget.region != null) {
      try {
        final id = (await widget.api.cart()).regionId;
        if (id != null) {
          shops = (await widget.api.branches(id))
              .where((b) => b.openNow)
              .take(10)
              .toList();
        }
      } catch (_) {
        return;
      }
    }
    if (mounted && asked == _asked) setState(() => open = shops);
  }

  @override
  Widget build(BuildContext context) {
    if (open.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionTitle(
          tr('مفتوح دلوقتي'),
          action: tr('الكل'),
          onAction: widget.onAll,
        ),
        SidewaysRow(
          key: const Key('home-open-now'),
          children: [
            for (final shop in open)
              FeaturedShopCard(
                api: widget.api,
                branch: shop,
                featured: false,
                onTap: () => Navigator.push<void>(
                  context,
                  MaterialPageRoute(
                    builder: (_) =>
                        CustomerProducts(api: widget.api, branch: shop),
                  ),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

/// The dark bar over the bottom of the home while a real order is on its way: «طلبك من … • تابع». It opens the
/// order's tracking. With more than one it tells of the newest, says how many others there are, and opens «طلباتي».
/// Nothing shows while there is none.
class HomeLiveBar extends StatefulWidget {
  const HomeLiveBar({
    super.key,
    required this.api,
    required this.region,
    required this.onOrders,
  });
  final TayarakApi api;

  /// The area's name; a change reads again.
  final String? region;

  /// Opens «طلباتي», where every order on its way has its card.
  final VoidCallback onOrders;
  @override
  State<HomeLiveBar> createState() => _HomeLiveBarState();
}

class _HomeLiveBarState extends State<HomeLiveBar> {
  List<LiveCustomerOrder> moving = const [];
  int _asked = 0;
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    unawaited(load());
    fresh = KeepFresh(
      this,
      load,
      every: const Duration(seconds: 30),
      live: true,
    );
  }

  @override
  void didUpdateWidget(HomeLiveBar old) {
    super.didUpdateWidget(old);
    if (old.region != widget.region) unawaited(load());
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  Future<void> load() async {
    final asked = ++_asked;
    var orders = const <LiveCustomerOrder>[];
    if (widget.api.authenticated && widget.region != null) {
      try {
        orders = movingOrders(await widget.api.liveCustomerOrders());
      } catch (e) {
        // A refusal: this account has no real orders here. Any other failure says nothing new: the bar stays.
        if (e is! ApiException || !const [401, 403, 404].contains(e.status)) {
          return;
        }
      }
    }
    if (mounted && asked == _asked) setState(() => moving = orders);
  }

  @override
  Widget build(BuildContext context) {
    if (moving.isEmpty) return const SizedBox.shrink();
    final order = moving.first, others = moving.length - 1;
    final shops = order.shopsLine, state = customerOrderState(order);
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: LiveBar(
        key: const Key('home-active-order'),
        title: shops.isEmpty
            ? tr('طلبك')
            : tr('طلبك من {shop}', {'shop': shops}),
        subtitle: others == 0
            ? state
            : counted(
                others,
                one: tr('{state} • وطلب كمان', {'state': state}),
                two: tr('{state} • وطلبين كمان', {'state': state}),
                few: tr('{state} • و{n} طلبات كمان', {
                  'state': state,
                  'n': others,
                }),
                many: tr('{state} • و{n} طلب كمان', {
                  'state': state,
                  'n': others,
                }),
              ),
        onTap: others > 0
            ? widget.onOrders
            : () async {
                await openOrderTracking(
                  context,
                  widget.api,
                  order.id,
                  known: order,
                );
                if (mounted) unawaited(load());
              },
      ),
    );
  }
}
