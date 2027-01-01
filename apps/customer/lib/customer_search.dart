import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_ui.dart';
import 'clinics_here.dart';
import 'connected_customer.dart';
import 'customer_design.dart';
import 'doctors_common.dart';
import 'doctors_list.dart';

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

  /// Reads the area, then searches for what was typed before it was known.
  Future<void> prepare() async {
    var ready = false;
    await work((newest) async {
      final cart = await widget.api.cart();
      if (!newest()) return;
      setState(() => region = cart.regionId);
      ready = true;
    });
    if (ready && mounted) await search();
  }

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
    if (mounted) await prepare();
  }

  /// The doctors that the typed words mean, from the list the home has read; none where clinics are closed.
  List<Doctor> get doctors {
    final words = plainMessage(query.text);
    return words.length < 2
        ? const []
        : ClinicsHere.of(widget.api).doctors
              .where((doctor) => !openNow || doctor.openNow)
              .where((doctor) => matchesDoctor(doctor, words))
              .take(5)
              .toList();
  }

  Widget title(String value) =>
      SectionTitle(value, padding: const EdgeInsets.fromLTRB(16, 18, 16, 4));

  @override
  Widget build(BuildContext context) {
    final found = result, treating = doctors;
    Widget pad(Widget child) => Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: child,
    );
    return Scaffold(
      appBar: AppBar(title: Text(tr('البحث'))),
      body: !widget.api.authenticated
          ? sessionLost(context)
          : ListView(
              padding: EdgeInsets.only(
                bottom:
                    24 +
                    FootBarScope.roomOf(context) +
                    MediaQuery.paddingOf(context).bottom,
              ),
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
                  pad(
                    TextField(
                      controller: query,
                      autofocus: true,
                      maxLength: 60,
                      onChanged: typed,
                      onSubmitted: (_) => search(),
                      textInputAction: TextInputAction.search,
                      decoration: InputDecoration(
                        hintText: ClinicsHere.of(widget.api).open
                            ? tr('ابحث عن محل أو منتج أو دكتور')
                            : tr('ابحث عن محل أو منتج'),
                        prefixIcon: const Icon(
                          Icons.search_rounded,
                          color: tayarakMuted,
                        ),
                        counterText: '',
                      ),
                    ),
                  ),
                if (region != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: ChipRow(
                      children: [
                        V5Chip(
                          label: tr('مفتوح دلوقتي'),
                          icon: Icons.schedule,
                          outlined: true,
                          selected: openNow,
                          onTap: () {
                            setState(() => openNow = !openNow);
                            search();
                          },
                        ),
                        V5Chip(
                          label: tr('الأرخص الأول'),
                          icon: Icons.south_rounded,
                          outlined: true,
                          selected: cheapestFirst,
                          onTap: () {
                            setState(() => cheapestFirst = !cheapestFirst);
                            search();
                          },
                        ),
                      ],
                    ),
                  ),
                if (suggestions.isNotEmpty)
                  ChipRow(
                    children: [
                      for (final name in suggestions)
                        V5Chip(
                          label: name,
                          icon: Icons.north_west,
                          selected: false,
                          onTap: () {
                            query.text = name;
                            search();
                          },
                        ),
                    ],
                  ),
                if (busy)
                  pad(
                    LinearProgressIndicator(semanticsLabel: tr('جاري البحث')),
                  ),
                if (error != null)
                  pad(
                    Notice(
                      error!,
                      action: OutlinedButton(
                        onPressed: region == null ? prepare : search,
                        child: Text(tr('جرّب تاني')),
                      ),
                    ),
                  ),
                if (treating.isNotEmpty && region != null) ...[
                  title(tr('دكاترة')),
                  for (final doctor in treating)
                    DoctorRow(
                      key: ValueKey('doctor-${doctor.id}'),
                      api: widget.api,
                      doctor: doctor,
                      onTap: () => openDoctor(context, widget.api, doctor),
                    ),
                ],
                if (found != null &&
                    treating.isEmpty &&
                    found.shops.isEmpty &&
                    found.products.isEmpty)
                  EmptyState(
                    icon: Icons.search_off_rounded,
                    title: tr('مالقيناش حاجة بالاسم ده'),
                    message: tr('جرّب كلمة أقصر أو اسم تاني.'),
                  ),
                if (found?.shops.isNotEmpty ?? false) title(tr('المحلات')),
                for (final shop in found?.shops ?? <Branch>[])
                  ShopRow(
                    api: widget.api,
                    branch: shop,
                    onTap: () => open(shop),
                    trailing: FavoriteHeart(
                      set: favorites,
                      product: false,
                      id: shop.id,
                      name: shop.vendorName,
                    ),
                  ),
                if (found?.products.isNotEmpty ?? false) title(tr('المنتجات')),
                for (final (i, hit)
                    in (found?.products ?? <CatalogHit>[]).indexed) ...[
                  if (i > 0)
                    const Divider(height: 1, indent: 16, endIndent: 16),
                  ProductRow(
                    api: widget.api,
                    product: hit.product,
                    subtitle: hit.branch.vendorName,
                    onTap: () => open(hit.branch, hit.product),
                    favorite: FavoriteHeart(
                      set: favorites,
                      product: true,
                      id: hit.product.id,
                      name: hit.product.name,
                    ),
                    control: PlusButton(
                      floating: false,
                      tooltip: tr('اختار وضيف {name}', {
                        'name': hit.product.name,
                      }),
                      onPressed: () => open(hit.branch, hit.product),
                    ),
                  ),
                ],
              ],
            ),
    );
  }
}
