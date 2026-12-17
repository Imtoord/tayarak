import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart';
import 'home_discovery.dart';

/// The live line at the top of the home (owner review, 2026-12-17): it answers "what can I order now?".
/// An order on its way comes first, with where it is; otherwise the shops open now in the customer's area.
/// Nothing shows when neither is known, and a failure never puts an error on the home.
class HomeLiveStrip extends StatefulWidget {
  const HomeLiveStrip({
    super.key,
    required this.api,
    required this.region,
    required this.onOpenOrders,
  });
  final TayarakApi api;

  /// The area's name; a change reads again.
  final String? region;
  final VoidCallback onOpenOrders;

  @override
  State<HomeLiveStrip> createState() => _HomeLiveStripState();
}

/// Orders still moving: not delivered, cancelled or in review.
const _done = {'DELIVERED', 'CANCELLED', 'DISPUTED'};

class _HomeLiveStripState extends State<HomeLiveStrip> {
  LiveCustomerOrder? active;
  List<Branch> open = const [];
  int _asked = 0;
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    unawaited(load());
    fresh = KeepFresh(this, load, every: const Duration(seconds: 30));
  }

  @override
  void didUpdateWidget(HomeLiveStrip old) {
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
    if (!widget.api.authenticated || widget.region == null) {
      if (mounted) {
        setState(() {
          active = null;
          open = const [];
        });
      }
      return;
    }
    LiveCustomerOrder? moving;
    var shops = const <Branch>[];
    try {
      moving = (await widget.api.liveCustomerOrders())
          .where((o) => !_done.contains(o.status))
          .firstOrNull;
    } catch (_) {
      // Real orders closed in this area, or an answer this version cannot read: only the shops.
    }
    if (moving == null) {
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
    if (mounted && asked == _asked) {
      setState(() {
        active = moving;
        open = shops;
      });
    }
  }

  void openShop(Branch branch) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => CustomerProducts(api: widget.api, branch: branch),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final order = active;
    if (order != null) return orderCard(order);
    if (open.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        RowHeading(tr('مفتوح دلوقتي')),
        SidewaysRow(
          key: const Key('home-open-now'),
          children: [
            for (final shop in open)
              FeaturedShopCard(
                api: widget.api,
                branch: shop,
                featured: false,
                onTap: () => openShop(shop),
              ),
          ],
        ),
      ],
    );
  }

  Widget orderCard(LiveCustomerOrder order) {
    final shops = order.shops
        .map((s) => s.name.split(' • ').first)
        .where((n) => n.isNotEmpty)
        .toSet()
        .join(' + ');
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Material(
        color: const Color(0xFFFFEDEB),
        borderRadius: BorderRadius.circular(18),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: const Key('home-active-order'),
          onTap: widget.onOpenOrders,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                const CircleAvatar(
                  radius: 24,
                  backgroundColor: tayarakRed,
                  foregroundColor: Colors.white,
                  child: Icon(Icons.delivery_dining),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        tr('طلبك: {status}', {
                          'status': liveStatusLabel(
                            order.status,
                            order.shops.length,
                          ),
                        }),
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      if (shops.isNotEmpty)
                        Text(
                          shops,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(color: tayarakMuted),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  tr('تابع'),
                  style: const TextStyle(
                    color: tayarakDeepRed,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                const Icon(Icons.chevron_right, color: tayarakDeepRed),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
