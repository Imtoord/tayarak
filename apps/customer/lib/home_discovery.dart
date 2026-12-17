import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/shop_pictures.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_store.dart';
import 'cart_ui.dart';
import 'connected_customer.dart';
import 'floating_cart.dart';

/// The rows under the banners on the home (roadmap F10.1, docs/DISCOVERY_AND_ADDRESSES.md):
///
/// - «تسوّق حسب القسم»: the product categories the region's staff curate; a tap lists that category across the
///   region's shops.
/// - «مميز»: shops the staff feature.
/// - «عروض»: promotion codes, only while real orders accept them (owner decision D12); until then the service says
///   the row is off and nothing is shown. Nothing here invents a discount.
/// - «شفتها قريب»: the last products this customer opened, kept on the phone only.
///
/// Every row is a bonus: while signed out, before a region is chosen, or when the service fails, the row is simply
/// not there, and the rest of the home works as before.
class HomeDiscoveryRows extends StatefulWidget {
  const HomeDiscoveryRows({super.key, required this.api, required this.region});
  final TayarakApi api;

  /// The region's name as the home shows it; a change reloads the rows.
  final String? region;
  @override
  State<HomeDiscoveryRows> createState() => _HomeDiscoveryRowsState();
}

class _HomeDiscoveryRowsState extends State<HomeDiscoveryRows> {
  HomeDiscovery found = const HomeDiscovery.empty();
  bool loading = false;
  late final recent = RecentlyViewed.of(widget.api);
  int _asked = 0;

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void didUpdateWidget(HomeDiscoveryRows old) {
    super.didUpdateWidget(old);
    if (old.region != widget.region) load();
  }

  Future<void> load() async {
    final asked = ++_asked;
    if (!widget.api.authenticated || widget.region == null) {
      if (mounted) {
        setState(() {
          found = const HomeDiscovery.empty();
          loading = false;
        });
      }
      return;
    }
    unawaited(recent.load());
    setState(() => loading = true);
    try {
      final id = (await widget.api.cart()).regionId;
      final next = id == null
          ? const HomeDiscovery.empty()
          : await widget.api.homeDiscovery(id);
      if (mounted && asked == _asked) setState(() => found = next);
    } on ApiException catch (_) {
      // The rows are a bonus, never a reason for an error on the home.
    } finally {
      if (mounted && asked == _asked) setState(() => loading = false);
    }
  }

  void openShop(Branch branch, {String? productId}) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => CustomerProducts(
        api: widget.api,
        branch: branch,
        productId: productId,
      ),
    ),
  );

  void openCategory(HomeCategory category) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) =>
          CategoryProductsScreen(api: widget.api, category: category),
    ),
  );

  @override
  Widget build(BuildContext context) {
    if (!widget.api.authenticated) return const SizedBox.shrink();
    return ListenableBuilder(
      listenable: recent,
      builder: (context, _) {
        final seen = recent.items;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (loading && found.categories.isEmpty && found.featured.isEmpty)
              const HomeRowSkeleton(key: Key('home-rows-loading')),
            if (found.categories.isNotEmpty) ...[
              RowHeading(tr('تسوّق حسب القسم')),
              SidewaysRow(
                key: const Key('home-categories'),
                children: [
                  for (final category in found.categories)
                    CategoryTile(
                      category: category,
                      onTap: () => openCategory(category),
                    ),
                ],
              ),
            ],
            if (found.featured.isNotEmpty) ...[
              RowHeading(tr('مميز')),
              SidewaysRow(
                key: const Key('home-featured'),
                children: [
                  for (final shop in found.featured)
                    FeaturedShopCard(
                      api: widget.api,
                      branch: shop,
                      onTap: () => openShop(shop),
                    ),
                ],
              ),
            ],
            if (found.offersEnabled && found.offers.isNotEmpty) ...[
              RowHeading(tr('عروض')),
              SidewaysRow(
                key: const Key('home-offers'),
                children: [
                  for (final offer in found.offers) OfferCard(offer: offer),
                ],
              ),
            ],
            if (seen.isNotEmpty) ...[
              RowHeading(tr('شفتها قريب')),
              SidewaysRow(
                key: const Key('home-recent'),
                children: [
                  for (final item in seen)
                    RecentProductCard(
                      api: widget.api,
                      item: item,
                      onTap: () =>
                          openShop(item.branch, productId: item.product.id),
                    ),
                ],
              ),
            ],
          ],
        );
      },
    );
  }
}

class RowHeading extends StatelessWidget {
  const RowHeading(this.title, {super.key});
  final String title;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 22, bottom: 10),
    child: Semantics(
      header: true,
      child: Text(
        title,
        style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
      ),
    ),
  );
}

/// A row that scrolls sideways. Its height follows its tallest card, so larger text grows the row instead of
/// clipping it.
class SidewaysRow extends StatelessWidget {
  const SidewaysRow({super.key, required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    clipBehavior: Clip.none,
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (var i = 0; i < children.length; i++) ...[
          if (i > 0) const SizedBox(width: 10),
          children[i],
        ],
      ],
    ),
  );
}

/// Width of a card in a row: wider with larger text, so a name keeps two readable lines.
double cardWidth(BuildContext context, double base) =>
    base * MediaQuery.textScalerOf(context).scale(1).clamp(1.0, 1.6);

class CategoryTile extends StatelessWidget {
  const CategoryTile({super.key, required this.category, required this.onTap});
  final HomeCategory category;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: tr('قسم {name}', {'name': category.name}),
    excludeSemantics: true,
    child: Material(
      color: const Color(0xFFFFF1EA),
      shape: const StadiumBorder(),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.category_outlined, color: tayarakRed),
                const SizedBox(width: 8),
                Text(
                  category.name,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

class FeaturedShopCard extends StatelessWidget {
  const FeaturedShopCard({
    super.key,
    required this.api,
    required this.branch,
    required this.onTap,
    this.featured = true,
  });
  final TayarakApi api;
  final Branch branch;
  final VoidCallback onTap;

  /// False for the same card in a plain list of shops («مفتوح دلوقتي»): no «مميز» badge.
  final bool featured;
  @override
  Widget build(BuildContext context) {
    final closed = branch.closedLine();
    return SizedBox(
      width: cardWidth(context, 168),
      child: Semantics(
        button: true,
        label: [
          featured
              ? tr('محل مميز: {name}', {'name': branch.vendorName})
              : tr('محل: {name}', {'name': branch.vendorName}),
          ?closed,
        ].join(tr('، ')),
        excludeSemantics: true,
        child: Material(
          color: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(18),
            side: const BorderSide(color: tayarakLine),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Wraps instead of overflowing when the badge's word is long or the text large.
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      ShopLogo(
                        api: api,
                        branch: branch,
                        fallback: categoryIcon(branch.category),
                      ),
                      if (featured)
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color: tayarakGold,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Text(
                            tr('مميز'),
                            style: const TextStyle(
                              color: tayarakInk,
                              fontSize: 12,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    branch.vendorName,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    closed ?? branch.label,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: closed == null ? tayarakMuted : tayarakDeepRed,
                      fontSize: 13,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// What a promotion gives, in words; the service has already checked that it can be used now.
String offerText(HomeOffer offer) {
  final percent = offer.percentBps == null
      ? null
      : (offer.percentBps! / 100).toStringAsFixed(
          offer.percentBps! % 100 == 0 ? 0 : 2,
        );
  final amount = offer.amountPiasters == null
      ? null
      : egp(offer.amountPiasters!);
  final line = switch (offer.kind) {
    'PERCENT_GOODS' => tr('خصم {percent}% على المنتجات', {'percent': percent}),
    'DELIVERY_FEE' when amount != null => tr('خصم {amount} على التوصيل', {
      'amount': amount,
    }),
    'DELIVERY_FEE' => tr('خصم {percent}% على التوصيل', {'percent': percent}),
    _ => tr('خصم {amount} على المنتجات', {'amount': amount}),
  };
  return [
    line,
    if (offer.maxDiscountPiasters != null && percent != null)
      tr('لحد {amount}', {'amount': egp(offer.maxDiscountPiasters!)}),
    if (offer.minGoodsPiasters > 0)
      tr('لطلب من {amount}', {'amount': egp(offer.minGoodsPiasters)}),
    if (offer.shopName != null)
      tr('من {shop}', {'shop': isolate(offer.shopName!)}),
  ].join(tr('، '));
}

class OfferCard extends StatelessWidget {
  const OfferCard({super.key, required this.offer});
  final HomeOffer offer;
  @override
  Widget build(BuildContext context) => SizedBox(
    width: cardWidth(context, 220),
    child: Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFFFFDFDC),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            offerText(offer),
            style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          Semantics(
            button: true,
            label: tr('انسخ الكود {code}', {'code': offer.code}),
            excludeSemantics: true,
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(48, 48),
                foregroundColor: tayarakDeepRed,
              ),
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: offer.code));
                if (context.mounted) {
                  ScaffoldMessenger.of(context)
                    ..hideCurrentSnackBar()
                    ..showSnackBar(
                      SnackBar(
                        content: Text(
                          tr(
                            'الكود {code} اتنسخ. اكتبه في السلة قبل التأكيد.',
                            {'code': offer.code},
                          ),
                        ),
                      ),
                    );
                }
              },
              icon: const Icon(Icons.copy_rounded, size: 18),
              label: Text(
                keepArabic(offer.code),
                style: const TextStyle(fontWeight: FontWeight.w900),
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

class RecentProductCard extends StatelessWidget {
  const RecentProductCard({
    super.key,
    required this.api,
    required this.item,
    required this.onTap,
  });
  final TayarakApi api;
  final RecentProduct item;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => SizedBox(
    width: cardWidth(context, 132),
    child: Semantics(
      button: true,
      label: tr('{name} من {shop}', {
        'name': item.product.name,
        'shop': item.branch.vendorName,
      }),
      excludeSemantics: true,
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(18),
          side: const BorderSide(color: tayarakLine),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AspectRatio(
                  aspectRatio: 1.15,
                  child: ProductPicture(
                    api: api,
                    imageId: item.product.imageId,
                    imageUrl: item.product.imageUrl,
                    thumbUrl: item.product.thumbUrl,
                    name: item.product.name,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  item.product.name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                Text(
                  item.branch.vendorName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

/// Grey shapes where the rows will be, calm when the phone asks for less motion.
class HomeRowSkeleton extends StatefulWidget {
  const HomeRowSkeleton({super.key});
  @override
  State<HomeRowSkeleton> createState() => _HomeRowSkeletonState();
}

class _HomeRowSkeletonState extends State<HomeRowSkeleton>
    with SingleTickerProviderStateMixin {
  late final pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 900),
  );
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      pulse.value = 1;
    } else if (!pulse.isAnimating) {
      pulse.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  Widget box(double width, double height, [double radius = 18]) => Container(
    width: width,
    height: height,
    decoration: BoxDecoration(
      color: const Color(0xFFF3ECEA),
      borderRadius: BorderRadius.circular(radius),
    ),
  );

  @override
  Widget build(BuildContext context) => Semantics(
    label: tr('جاري التحميل'),
    child: ExcludeSemantics(
      child: FadeTransition(
        opacity: Tween(begin: .45, end: 1.0).animate(pulse),
        child: Padding(
          padding: const EdgeInsets.only(top: 22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              box(140, 22, 8),
              const SizedBox(height: 12),
              ClipRect(
                child: Row(
                  children: [
                    for (var i = 0; i < 3; i++) ...[
                      if (i > 0) const SizedBox(width: 10),
                      box(96, 48, 24),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 22),
              box(100, 22, 8),
              const SizedBox(height: 12),
              ClipRect(
                child: Row(
                  children: [
                    for (var i = 0; i < 2; i++) ...[
                      if (i > 0) const SizedBox(width: 10),
                      Flexible(child: box(168, 110)),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

/// One category across the region's shops, open shops first, then the lower price. A tap opens the product on its
/// shop's page (with its sheet); «+» adds it straight to the same cart.
class CategoryProductsScreen extends StatefulWidget {
  const CategoryProductsScreen({
    super.key,
    required this.api,
    required this.category,
  });
  final TayarakApi api;
  final HomeCategory category;
  @override
  State<CategoryProductsScreen> createState() => _CategoryProductsScreenState();
}

class _CategoryProductsScreenState extends State<CategoryProductsScreen> {
  CategoryProducts? page;
  String? error;
  bool busy = true;
  late final store = CartStore.of(widget.api);

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final next = await widget.api.categoryProducts(widget.category.id);
      await store.load();
      if (mounted) setState(() => page = next);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> open(CatalogHit hit) async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => CustomerProducts(
          api: widget.api,
          branch: hit.branch,
          product: hit.product,
        ),
      ),
    );
    if (mounted) await store.load();
  }

  Future<void> openCart() async {
    await Navigator.push(
      context,
      MaterialPageRoute<void>(
        settings: withoutFloatingCart,
        builder: (_) => CustomerCart(api: widget.api, fromShops: true),
      ),
    );
    if (mounted) await store.load();
  }

  Widget row(CatalogHit hit) {
    final qty = store.qtyOf(hit.product.id);
    final closed = hit.branch.closedLine();
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => open(hit),
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox.square(
                dimension: 64,
                child: ProductPicture(
                  api: widget.api,
                  imageId: hit.product.imageId,
                  imageUrl: hit.product.imageUrl,
                  thumbUrl: hit.product.thumbUrl,
                  name: hit.product.name,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      hit.product.name,
                      style: const TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      closed == null
                          ? hit.branch.vendorName
                          : '${hit.branch.vendorName} • $closed',
                      style: const TextStyle(color: tayarakMuted),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      egp(hit.product.piasters),
                      style: const TextStyle(
                        color: tayarakDeepRed,
                        fontSize: 15,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 6),
                    QtyStepper(
                      qty: qty,
                      name: hit.product.name,
                      enabled:
                          store.cart?.id != null && closed == null && !busy,
                      addTooltip: tr('إضافة {name} للسلة', {
                        'name': hit.product.name,
                      }),
                      onSet: (value) => store.setQty(
                        hit.product.id,
                        value,
                        unitPiasters: hit.product.piasters,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => CartMessages(
    api: widget.api,
    child: ListenableBuilder(
      listenable: store,
      builder: (context, _) => Scaffold(
        appBar: AppBar(
          title: Text(page?.category.name ?? widget.category.name),
        ),
        bottomNavigationBar: widget.api.authenticated
            ? CartBar(api: widget.api, onOpen: openCart)
            : null,
        body: !widget.api.authenticated
            ? sessionLost(context)
            : PageBody(
                onRefresh: load,
                children: [
                  if (busy && page == null) const ProductSkeleton(),
                  if (error != null)
                    Notice(
                      error!,
                      action: OutlinedButton(
                        onPressed: busy ? null : load,
                        child: Text(tr('جرّب تاني')),
                      ),
                    ),
                  if (page != null && page!.products.isEmpty)
                    EmptyState(
                      icon: Icons.inventory_2_outlined,
                      title: tr('مفيش منتجات متاحة دلوقتي.'),
                    ),
                  for (final hit in page?.products ?? const <CatalogHit>[])
                    row(hit),
                ],
              ),
      ),
    ),
  );
}
