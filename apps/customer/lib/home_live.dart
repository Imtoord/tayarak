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

  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  @override
  void didUpdateWidget(HomeOpenNow old) {
    super.didUpdateWidget(old);
    if (old.region != widget.region) unawaited(load());
  }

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
      } catch (_) {}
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

/// Orders still moving: not delivered, cancelled or in review.
const _done = {'DELIVERED', 'CANCELLED', 'DISPUTED'};

/// The dark bar over the bottom of the home while a real order is on its way: «طلبك من … • تابع». It opens the
/// order's tracking. Nothing shows while there is none.
class HomeLiveBar extends StatefulWidget {
  const HomeLiveBar({super.key, required this.api, required this.region});
  final TayarakApi api;

  /// The area's name; a change reads again.
  final String? region;
  @override
  State<HomeLiveBar> createState() => _HomeLiveBarState();
}

class _HomeLiveBarState extends State<HomeLiveBar> {
  LiveCustomerOrder? active;
  int _asked = 0;
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    unawaited(load());
    fresh = KeepFresh(this, load, every: const Duration(seconds: 30));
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
    LiveCustomerOrder? moving;
    if (widget.api.authenticated && widget.region != null) {
      try {
        moving = (await widget.api.liveCustomerOrders())
            .where((o) => !_done.contains(o.status))
            .firstOrNull;
      } catch (_) {
        // Real orders closed in this area, or an answer this version cannot read: no bar.
      }
    }
    if (mounted && asked == _asked) setState(() => active = moving);
  }

  @override
  Widget build(BuildContext context) {
    final order = active;
    if (order == null) return const SizedBox.shrink();
    final shops = orderShops(order);
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: LiveBar(
        key: const Key('home-active-order'),
        title: shops.isEmpty
            ? tr('طلبك')
            : tr('طلبك من {shop}', {'shop': shops}),
        subtitle: liveStatusLabel(order.status, order.shops.length),
        onTap: () async {
          await openOrderTracking(context, widget.api, order.id);
          if (mounted) unawaited(load());
        },
      ),
    );
  }
}
