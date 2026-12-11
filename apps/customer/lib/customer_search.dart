import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart';

import 'package:tayarak_api/shop_pictures.dart';

/// Shops and products of the customer's own region, as they type.
class CustomerSearch extends StatefulWidget {
  const CustomerSearch({super.key, required this.api, this.onRegionSelected});
  final TayarakApi api;
  final ValueChanged<String>? onRegionSelected;
  @override
  State<CustomerSearch> createState() => _CustomerSearchState();
}

class _CustomerSearchState extends State<CustomerSearch> {
  final query = TextEditingController();
  Timer? wait;
  String? region, error;
  CatalogResult? result;
  List<String> suggestions = const [];
  bool busy = true, openNow = false, cheapestFirst = false;
  int turn = 0;
  late final favorites = FavoriteSet(widget.api);
  @override
  void initState() {
    super.initState();
    favorites.load();
    WidgetsBinding.instance.addPostFrameCallback((_) => prepare());
  }

  @override
  void dispose() {
    wait?.cancel();
    query.dispose();
    favorites.dispose();
    super.dispose();
  }

  /// Only the newest answer is shown, however slowly the older ones arrive.
  Future<void> work(
    Future<void> Function(bool Function() newest) action,
  ) async {
    final mine = ++turn;
    bool newest() => mounted && mine == turn;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action(newest);
    } on ApiException catch (e) {
      if (newest()) {
        setState(() {
          error = e.message;
          result = null;
        });
      }
    } catch (_) {
      if (newest()) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (newest()) setState(() => busy = false);
    }
  }

  Future<void> prepare() => work((newest) async {
    final cart = await widget.api.cart();
    if (newest()) setState(() => region = cart.regionId);
  });
  void typed(String _) {
    wait?.cancel();
    wait = Timer(const Duration(milliseconds: 350), search);
  }

  Future<void> search() async {
    wait?.cancel();
    final words = plainMessage(query.text);
    if (region == null) return;
    if (words.length < 2) {
      turn++;
      setState(() {
        result = null;
        suggestions = const [];
        busy = false;
        error = null;
      });
      return;
    }
    await work((newest) async {
      final next = await widget.api.searchCatalog(
        region!,
        words,
        openNow: openNow,
        cheapestFirst: cheapestFirst,
      );
      // Suggestions are a help, never a reason to fail the search.
      final names = await widget.api
          .suggestCatalog(region!, words)
          .catchError((Object _) => <String>[]);
      if (newest()) {
        setState(() {
          result = next;
          suggestions = names
              .where((n) => plainMessage(n) != words)
              .take(6)
              .toList();
        });
      }
    });
  }

  Future<void> open(Branch branch, [Product? product]) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) =>
          CustomerProducts(api: widget.api, branch: branch, product: product),
    ),
  );
  Future<void> chooseRegion() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => CustomerMarket(
          api: widget.api,
          onRegionSelected: widget.onRegionSelected,
        ),
      ),
    );
    if (mounted) {
      await prepare();
      await search();
    }
  }

  Widget title(String value) => Padding(
    padding: const EdgeInsets.only(top: 18, bottom: 4),
    child: Semantics(
      header: true,
      child: Text(
        value,
        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final found = result;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('البحث')),
        actions: [cartButton(context, widget.api)],
      ),
      body: !widget.api.authenticated
          ? sessionLost(context)
          : PageBody(
              children: [
                if (region == null && !busy && error == null)
                  EmptyState(
                    icon: Icons.map_outlined,
                    title: tr('اختار منطقتك الأول'),
                    message: tr('علشان نبحث في المحلات اللي بتوصل لحد عندك.'),
                    action: FilledButton(
                      onPressed: chooseRegion,
                      child: Text(tr('اختار المنطقة')),
                    ),
                  )
                else
                  TextField(
                    controller: query,
                    autofocus: true,
                    maxLength: 60,
                    onChanged: typed,
                    onSubmitted: (_) => search(),
                    textInputAction: TextInputAction.search,
                    decoration: InputDecoration(
                      labelText: tr('ابحث عن محل أو منتج'),
                      prefixIcon: Icon(Icons.search_rounded),
                      counterText: '',
                    ),
                  ),
                if (region != null)
                  Wrap(
                    spacing: 8,
                    children: [
                      FilterChip(
                        label: Text(tr('مفتوح دلوقتي')),
                        selected: openNow,
                        onSelected: (on) {
                          setState(() => openNow = on);
                          search();
                        },
                      ),
                      FilterChip(
                        label: Text(tr('الأرخص الأول')),
                        selected: cheapestFirst,
                        onSelected: (on) {
                          setState(() => cheapestFirst = on);
                          search();
                        },
                      ),
                    ],
                  ),
                if (suggestions.isNotEmpty)
                  Wrap(
                    spacing: 8,
                    children: [
                      for (final name in suggestions)
                        ActionChip(
                          avatar: const Icon(Icons.north_west, size: 16),
                          label: Text(name),
                          onPressed: () {
                            query.text = name;
                            search();
                          },
                        ),
                    ],
                  ),
                if (busy)
                  LinearProgressIndicator(semanticsLabel: tr('جاري البحث')),
                if (error != null)
                  Notice(
                    error!,
                    action: OutlinedButton(
                      onPressed: region == null ? prepare : search,
                      child: Text(tr('جرّب تاني')),
                    ),
                  ),
                if (found != null &&
                    found.shops.isEmpty &&
                    found.products.isEmpty)
                  EmptyState(
                    icon: Icons.search_off_rounded,
                    title: tr('مالقيناش حاجة بالاسم ده'),
                    message: tr('جرّب كلمة أقصر أو اسم تاني.'),
                  ),
                if (found?.products.isNotEmpty ?? false) title(tr('المنتجات')),
                for (final hit in found?.products ?? <CatalogHit>[])
                  Card(
                    clipBehavior: Clip.antiAlias,
                    child: ListTile(
                      contentPadding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 6,
                      ),
                      leading: SizedBox.square(
                        dimension: 56,
                        child: ProductPicture(
                          api: widget.api,
                          imageId: hit.product.imageId,
                          imageUrl: hit.product.imageUrl,
                          thumbUrl: hit.product.thumbUrl,
                          name: hit.product.name,
                        ),
                      ),
                      title: Text(
                        hit.product.name,
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      subtitle: Text.rich(
                        TextSpan(
                          text: '${hit.branch.vendorName}\n',
                          children: [
                            TextSpan(
                              text: egp(hit.product.piasters),
                              style: const TextStyle(
                                color: tayarakDeepRed,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                      trailing: FavoriteHeart(
                        set: favorites,
                        product: true,
                        id: hit.product.id,
                        name: hit.product.name,
                      ),
                      onTap: () => open(hit.branch, hit.product),
                    ),
                  ),
                if (found?.shops.isNotEmpty ?? false) title(tr('المحلات')),
                for (final shop in found?.shops ?? <Branch>[])
                  LinkTile(
                    icon: categoryIcon(shop.category),
                    leading: ShopLogo(
                      api: widget.api,
                      branch: shop,
                      fallback: categoryIcon(shop.category),
                    ),
                    title: shop.vendorName,
                    subtitle: shopSubtitle(shop),
                    trailing: FavoriteHeart(
                      set: favorites,
                      product: false,
                      id: shop.id,
                      name: shop.vendorName,
                    ),
                    onTap: () => open(shop),
                  ),
              ],
            ),
    );
  }
}
