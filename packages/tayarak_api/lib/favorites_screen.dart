/// Favorites: the heart on products and shops, the Favorites list, and "اطلب تاني" for a previous order.
library;

import 'package:material_ui/material_ui.dart';

import 'cuisines.dart';
import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// What the customer has saved, kept on the server so it follows them across devices.
class FavoriteSet extends ChangeNotifier {
  FavoriteSet(this.api);
  final TayarakApi api;
  final _keys = <String>{};
  bool loaded = false, busy = false;
  String? error;
  String _k(bool product, String id) => '${product ? 'p' : 'b'}:$id';
  bool has(bool product, String id) => _keys.contains(_k(product, id));

  Future<void> load() async {
    try {
      final rows = await api.favorites();
      _keys
        ..clear()
        ..addAll(rows.map((row) => _k(row.isProduct, row.id)));
      loaded = true;
      error = null;
    } on ApiException catch (e) {
      error = e.message;
    } catch (_) {
      error = tr('حصلت مشكلة. جرّب تاني.');
    }
    notifyListeners();
  }

  /// The heart changes only after the server agrees.
  Future<void> toggle(bool product, String id) async {
    if (busy || !loaded) return;
    busy = true;
    error = null;
    notifyListeners();
    final on = !has(product, id);
    try {
      await api.setFavorite(
        product: product,
        id: id,
        on: on,
        key: mutationKey(),
      );
      on ? _keys.add(_k(product, id)) : _keys.remove(_k(product, id));
    } on ApiException catch (e) {
      error = switch (e.status) {
        409 => tr('وصلت للحد الأقصى من المفضلة. شيل حاجة الأول.'),
        404 => tr('العنصر ده مش متاح دلوقتي.'),
        _ => e.message,
      };
    } catch (_) {
      error = tr('حصلت مشكلة. جرّب تاني.');
    } finally {
      busy = false;
      notifyListeners();
    }
  }
}

class FavoriteHeart extends StatelessWidget {
  const FavoriteHeart({
    super.key,
    required this.set,
    required this.product,
    required this.id,
    required this.name,
    this.onPicture = false,
  });
  final FavoriteSet set;
  final bool product;
  final String id, name;

  /// Over a photo: a white disc of the same size as the round buttons beside it.
  final bool onPicture;
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: set,
    builder: (context, _) {
      final on = set.has(product, id);
      return IconButton(
        tooltip: on
            ? tr('شيل {name} من المفضلة', {'name': name})
            : tr('ضيف {name} للمفضلة', {'name': name}),
        isSelected: on,
        style: onPicture
            ? IconButton.styleFrom(
                fixedSize: const Size.square(40),
                minimumSize: const Size.square(40),
                padding: EdgeInsets.zero,
                tapTargetSize: MaterialTapTargetSize.padded,
                backgroundColor: Colors.white,
                disabledBackgroundColor: Colors.white,
                elevation: 2,
                shadowColor: const Color(0x33000000),
              )
            : null,
        onPressed: set.loaded && !set.busy
            ? () async {
                await set.toggle(product, id);
                if (context.mounted && set.error != null) {
                  ScaffoldMessenger.of(context)
                    ..hideCurrentSnackBar()
                    ..showSnackBar(SnackBar(content: Text(set.error!)));
                }
              }
            : null,
        icon: const Icon(Icons.favorite_border_rounded),
        selectedIcon: const Icon(Icons.favorite_rounded, color: tayarakRed),
      );
    },
  );
}

class FavoritesScreen extends StatefulWidget {
  const FavoritesScreen({
    super.key,
    required this.api,
    this.picture,
    this.onOpen,
  });
  final TayarakApi api;

  /// The app draws product pictures; here a plain icon is the fallback.
  final Widget Function(FavoriteItem item)? picture;

  /// Opens a product or a shop in the app.
  final void Function(FavoriteItem item)? onOpen;
  @override
  State<FavoritesScreen> createState() => _FavoritesScreenState();
}

class _FavoritesScreenState extends State<FavoritesScreen> {
  List<FavoriteItem>? items;
  String? error;
  bool offline = false, busy = true;

  /// The tab the person chose: products or shops; null until they choose.
  bool? products;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() {
      busy = true;
      error = null;
      offline = false;
    });
    try {
      final rows = await widget.api.favorites();
      if (mounted) setState(() => items = rows);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          offline = e.status == 0;
        });
      }
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> remove(FavoriteItem item) async {
    try {
      await widget.api.setFavorite(
        product: item.isProduct,
        id: item.id,
        on: false,
        key: mutationKey(),
      );
      if (mounted) {
        setState(
          () => items = items!
              .where((i) => !(i.id == item.id && i.isProduct == item.isProduct))
              .toList(),
        );
      }
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  /// One saved shop or product: a big rounded picture, the name (a shop's rating beside it), a quiet line, what
  /// it costs or whether it is open, and the heart that removes it.
  Widget row(FavoriteItem item) {
    final ok = item.available, shop = item.shop;
    final rating = item.isProduct ? null : shop?.rating;
    final kinds = item.isProduct || shop == null
        ? ''
        : Cuisine.line(shop.cuisines);
    final second = item.isProduct
        ? item.vendorName
        : kinds.isNotEmpty
        ? kinds
        : branchNote(
            item.vendorName ?? '',
            item.branchLabel ?? (item.vendorName == null ? null : item.label),
          );
    final (String state, Color ink) = item.isProduct
        ? (!ok || item.piasters == null)
              ? (tr('مش متاح دلوقتي'), tayarakDeepRed)
              : (egp(item.piasters!), tayarakInk)
        : ok
        ? (tr('مفتوح'), successInk)
        : (tr('مقفول دلوقتي'), tayarakDeepRed);
    // An item that is out of stock still opens its shop, as long as the shop itself can be shown.
    final open = shop != null && widget.onOpen != null
        ? () => widget.onOpen!(item)
        : null;
    return InkWell(
      onTap: open,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(
          children: [
            Opacity(
              opacity: ok ? 1 : 0.55,
              child: PicBox(
                size: 92,
                icon: item.isProduct
                    ? Icons.shopping_bag_outlined
                    : Icons.storefront_outlined,
                child: widget.picture?.call(item),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        item.title,
                        style: TextStyle(
                          fontSize: 15,
                          height: 1.5,
                          fontWeight: FontWeight.w700,
                          color: ok ? tayarakInk : tayarakMuted,
                        ),
                      ),
                      if (rating != null && rating.count > 0)
                        // Shrinks instead of overflowing beside a long name at a large text size.
                        FittedBox(
                          fit: BoxFit.scaleDown,
                          child: RatingBeside(
                            average: rating.average!.toStringAsFixed(1),
                            count: rating.count,
                          ),
                        ),
                    ],
                  ),
                  if (second != null && second.isNotEmpty)
                    Text(
                      second,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 12.5,
                        height: 1.6,
                      ),
                    ),
                  Text(
                    state,
                    style: TextStyle(
                      color: ink,
                      fontSize: 13,
                      height: 1.6,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
            IconButton(
              tooltip: tr('شيل {name} من المفضلة', {'name': item.title}),
              icon: const Icon(Icons.favorite_rounded, color: tayarakRed),
              onPressed: () => remove(item),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final all = items ?? <FavoriteItem>[];
    final shops = all.where((i) => !i.isProduct).toList();
    final goods = all.where((i) => i.isProduct).toList();
    // Shops first, as on the home screen; products when no shop is saved or the person asked for them.
    final showProducts = products ?? (shops.isEmpty && goods.isNotEmpty);
    final shown = showProducts ? goods : shops;
    return Scaffold(
      appBar: tayarakBar(context, title: tr('المفضلة')),
      body: PageBody(
        onRefresh: load,
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحميل')),
          if (error != null && items == null)
            ErrorState(
              title: offline ? tr('مفيش اتصال بالإنترنت') : null,
              message: offline
                  ? tr('مفيش اتصال بالخدمة. اتأكد من النت وجرّب تاني.')
                  : error!,
              icon: offline
                  ? Icons.wifi_off_rounded
                  : Icons.error_outline_rounded,
              onRetry: busy ? null : load,
            ),
          if (error != null && items != null)
            Notice(
              offline
                  ? tr('مفيش اتصال بالخدمة. اتأكد من النت وجرّب تاني.')
                  : error!,
              tone: offline ? Tone.warning : Tone.danger,
              action: OutlinedButton(
                onPressed: busy ? null : load,
                child: Text(tr('جرّب تاني')),
              ),
            ),
          if (items != null && items!.isEmpty && error == null)
            EmptyState(
              icon: Icons.favorite_border_rounded,
              title: tr('لسه مفيش مفضلة'),
              message: tr('دوس على القلب جنب أي منتج أو محل علشان يظهر هنا.'),
            ),
          if (all.isNotEmpty) ...[
            ViewSwitch<bool>(
              options: [
                (false, tr('محلات {n}', {'n': shops.length})),
                (true, tr('منتجات {n}', {'n': goods.length})),
              ],
              value: showProducts,
              onChanged: (value) => setState(() => products = value),
            ),
            const SizedBox(height: 4),
            if (shown.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 28),
                child: Text(
                  showProducts
                      ? tr('لسه ماحفظتش منتجات.')
                      : tr('لسه ماحفظتش محلات.'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: tayarakMuted),
                ),
              ),
            for (final (index, item) in shown.indexed) ...[
              // The thin line starts after the picture.
              if (index > 0) const Divider(height: 1, indent: 104),
              row(item),
            ],
          ],
        ],
      ),
    );
  }
}

/// "اطلب تاني": shows what is still available at today's prices, asks, and only then adds to the cart.
class ReorderScreen extends StatefulWidget {
  const ReorderScreen({
    super.key,
    required this.api,
    required this.orderId,
    this.picture,
    this.onAdded,
    this.onCart,
  });
  final TayarakApi api;
  final String orderId;

  /// The app draws product pictures; here a plain icon is the fallback.
  final Widget Function(ReorderLine line)? picture;

  /// Something was put in the cart, so the app's own count of it is old.
  final VoidCallback? onAdded;

  /// Opens the app's cart from the done message.
  final void Function(BuildContext context)? onCart;
  @override
  State<ReorderScreen> createState() => _ReorderScreenState();
}

class _ReorderScreenState extends State<ReorderScreen> {
  ReorderPreview? preview;
  String? error, done;
  bool busy = true, offline = false;

  /// The command that was sent and has no answer. It may have been done, so until the service answers it goes out again
  /// as it was, with its key: the products are never added twice.
  ({int cartVersion, List<String> products, String key})? _held;

  /// What «جرّب تاني» does: the step that failed last.
  late Future<void> Function() _again = load;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() {
      busy = true;
      error = null;
      offline = false;
    });
    try {
      final next = await widget.api.reorderPreview(widget.orderId);
      if (mounted) setState(() => preview = next);
    } on ApiException catch (e) {
      _again = load;
      if (mounted) {
        setState(() {
          error = e.message;
          offline = e.status == 0;
        });
      }
    } catch (_) {
      _again = load;
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> confirm() async {
    final p = preview!;
    final lines = p.lines.where((l) => l.orderable).toList();
    final ids = lines.map((l) => l.productId!).toList();
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(
          tr('تضيف للسلة؟'),
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        content: Text(
          tr(
            'هنضيف {products} للسلة بالأسعار الحالية ({amount}). ده مش طلب؛ التوصيل بيتحسب وانت بتكمّل الطلب.',
            {
              'products': productsText(lines.length),
              'amount': egp(p.totalPiasters),
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('رجوع')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('ضيف للسلة')),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    _held ??= (cartVersion: p.cartVersion, products: ids, key: mutationKey());
    await _send();
  }

  Future<void> _send() async {
    final command = _held!;
    setState(() {
      busy = true;
      error = null;
      offline = false;
    });
    try {
      final result = await widget.api.reorder(
        widget.orderId,
        command.cartVersion,
        command.products,
        command.key,
      );
      _held = null;
      if (result.added > 0) widget.onAdded?.call();
      if (mounted) {
        setState(
          () => done = result.skipped == 0
              ? tr('اتضاف {added} منتج للسلة.', {'added': result.added})
              : tr('اتضاف {added} منتج للسلة، و{skipped} مش متاح دلوقتي.', {
                  'added': result.added,
                  'skipped': result.skipped,
                }),
        );
      }
    } on ApiException catch (e) {
      // After a clear refusal nothing was added, and the next choice is a new command.
      if (const [400, 401, 403, 404, 409].contains(e.status)) _held = null;
      // The new prices first, then why they are here: reading them clears the last message.
      if (e.status == 409 && mounted) await load();
      if (mounted && (e.status != 409 || error == null)) {
        setState(() {
          error = e.status == 409
              ? tr('السلة اتغيّرت. راجع الأسعار تاني وبعدين كمّل.')
              : e.message;
          offline = e.status == 0;
        });
      }
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      _again = _held == null ? load : _send;
      if (mounted) setState(() => busy = false);
    }
  }

  Widget line(ReorderLine l) {
    final tone = l.orderable
        ? (l.priceChanged || l.cappedByStock ? Tone.warning : Tone.success)
        : Tone.danger;
    final reason = l.reason == null
        ? tr('متاح')
        : (reorderReasons[l.reason] ?? tr('مش متاح'));
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Opacity(
            opacity: l.orderable ? 1 : 0.55,
            child: PicBox(
              size: 56,
              icon: Icons.fastfood_outlined,
              child: widget.picture?.call(l),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  runSpacing: 4,
                  children: [
                    Text(
                      l.label,
                      style: TextStyle(
                        fontSize: 14.5,
                        height: 1.5,
                        fontWeight: FontWeight.w700,
                        color: l.orderable ? tayarakInk : tayarakMuted,
                      ),
                    ),
                    StatusChip(reason, tone: tone),
                  ],
                ),
                Text(
                  tr('المرة اللي فاتت: {qty} × {amount}', {
                    'qty': l.oldQty,
                    'amount': egp(l.oldPiasters),
                  }),
                  style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                ),
                if (l.orderable) ...[
                  Text(
                    tr('دلوقتي: {qty} × {amount}', {
                      'qty': l.addableQty,
                      'amount': egp(l.currentPiasters!),
                    }),
                    style: const TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  if (l.cappedByStock)
                    Text(
                      tr('المتاح {available} بس من {wanted}.', {
                        'available': l.addableQty,
                        'wanted': l.oldQty,
                      }),
                      style: const TextStyle(color: warningInk, fontSize: 12.5),
                    ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = preview;
    final ready = p?.lines.where((l) => l.orderable).length ?? 0;
    return Scaffold(
      appBar: tayarakBar(context, title: tr('اطلب تاني')),
      body: PageBody(
        onRefresh: done == null ? load : null,
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحميل')),
          if (error != null)
            Notice(
              offline
                  ? tr('مفيش اتصال بالخدمة. اتأكد من النت وجرّب تاني.')
                  : error!,
              tone: offline ? Tone.warning : Tone.danger,
              action: OutlinedButton(
                onPressed: busy ? null : _again,
                child: Text(tr('جرّب تاني')),
              ),
            ),
          if (done != null) Notice(done!, tone: Tone.success),
          if (p != null && p.lines.isEmpty)
            EmptyState(
              icon: Icons.receipt_long_outlined,
              title: tr('الطلب ده مفيهوش منتجات'),
            ),
          if (p != null && done == null) ...[
            Hint(
              tr(
                'الأسعار دي الحالية، مش أسعار الطلب القديم. التوصيل بيتحسب بعدين.',
              ),
              tone: Tone.warning,
            ),
            for (final (index, l) in p.lines.indexed) ...[
              if (index > 0) const Divider(height: 1, indent: 68),
              line(l),
            ],
            if (ready == 0 && p.lines.isNotEmpty)
              EmptyState(
                icon: Icons.remove_shopping_cart_outlined,
                title: tr('مفيش حاجة متاحة دلوقتي'),
                message: tr('كل منتجات الطلب ده مش متاحة حاليًا.'),
              ),
          ],
        ],
      ),
      bottomNavigationBar: done != null
          ? BottomBar(
              child: widget.onCart == null
                  ? FilledButton(
                      onPressed: () => Navigator.pop(context, true),
                      child: Text(tr('تمام')),
                    )
                  : Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed: () => Navigator.pop(context, true),
                            child: Text(tr('تمام')),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton(
                            onPressed: () => widget.onCart!(context),
                            child: Text(tr('شوف السلة')),
                          ),
                        ),
                      ],
                    ),
            )
          : p != null && ready > 0
          ? BottomBar(
              note: tr('الإجمالي بالأسعار الحالية: {amount}', {
                'amount': egp(p.totalPiasters),
              }),
              child: FilledButton.icon(
                onPressed: busy ? null : confirm,
                icon: const Icon(Icons.add_shopping_cart),
                label: Text(tr('ضيف {count} للسلة', {'count': ready})),
              ),
            )
          : null,
    );
  }
}
