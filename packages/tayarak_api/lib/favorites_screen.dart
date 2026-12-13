/// Favorites: the heart on products and shops, the Favorites list, and "اطلب تاني" for a previous order.
library;

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';
import 'l10n.dart';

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
    this.backed = false,
  });
  final FavoriteSet set;
  final bool product;
  final String id, name;

  /// A white disc behind the heart, for a heart that sits over a photograph.
  final bool backed;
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
        // Over a photograph the heart needs its own surface, or a light picture
        // swallows the outline.
        style: backed
            ? IconButton.styleFrom(
                backgroundColor: Colors.white,
                shadowColor: const Color(0x33000000),
                elevation: 1,
              )
            : null,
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

  Widget row(FavoriteItem item) {
    final ok = item.available;
    final subtitle = item.isProduct
        ? [
            if (item.vendorName != null) item.vendorName!,
            if (!ok)
              tr('مش متاح دلوقتي')
            else if (item.piasters != null)
              egp(item.piasters!),
          ].join(' • ')
        : (ok ? tr('مفتوح') : tr('مقفول دلوقتي'));
    return Card(
      child: ListTile(
        minTileHeight: 64,
        leading:
            widget.picture?.call(item) ??
            Icon(
              item.isProduct
                  ? Icons.shopping_bag_outlined
                  : Icons.storefront_outlined,
              color: ok ? tayarakRed : tayarakMuted,
            ),
        title: Text(
          item.title,
          style: TextStyle(
            fontWeight: FontWeight.w700,
            color: ok ? null : tayarakMuted,
          ),
        ),
        subtitle: Text(subtitle.isEmpty ? tr('مش متاح دلوقتي') : subtitle),
        trailing: IconButton(
          tooltip: tr('شيل {name} من المفضلة', {'name': item.title}),
          icon: const Icon(Icons.favorite_rounded, color: tayarakRed),
          onPressed: () => remove(item),
        ),
        // An item that is out of stock still opens its shop, as long as the shop itself can be shown.
        onTap: item.shop != null && widget.onOpen != null
            ? () => widget.onOpen!(item)
            : null,
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('المفضلة'))),
    body: PageBody(
      onRefresh: load,
      children: [
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحميل')),
        if (error != null)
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
        for (final item in items ?? <FavoriteItem>[]) row(item),
      ],
    ),
  );
}

/// "اطلب تاني": shows what is still available at today's prices, asks, and only then adds to the cart.
class ReorderScreen extends StatefulWidget {
  const ReorderScreen({super.key, required this.api, required this.orderId});
  final TayarakApi api;
  final String orderId;
  @override
  State<ReorderScreen> createState() => _ReorderScreenState();
}

class _ReorderScreenState extends State<ReorderScreen> {
  ReorderPreview? preview;
  String? error, done;
  bool busy = true, offline = false;
  String? _key, _sent;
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

  Future<void> confirm() async {
    final p = preview!;
    final lines = p.lines.where((l) => l.orderable).toList();
    final ids = lines.map((l) => l.productId!).toList();
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('تضيف للسلة؟')),
        content: Text(
          tr(
            'هنضيف {count} منتج للسلة بالأسعار الحالية ({amount}). ده مش طلب؛ التوصيل بيتحسب وانت بتكمّل الطلب.',
            {'count': lines.length, 'amount': egp(p.totalPiasters)},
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
    setState(() {
      busy = true;
      error = null;
    });
    // The same choice is sent with the same key, so a lost answer never adds twice.
    final signature = '${p.cartVersion}:${ids.join(',')}';
    if (_sent != signature) _key = null;
    _sent = signature;
    _key ??= mutationKey();
    try {
      final result = await widget.api.reorder(
        widget.orderId,
        p.cartVersion,
        ids,
        _key!,
      );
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
      if (mounted) {
        setState(() {
          error = e.status == 409
              ? tr('السلة اتغيّرت. راجع الأسعار تاني وبعدين كمّل.')
              : e.message;
          offline = e.status == 0;
        });
        if (const [400, 401, 403, 404, 409].contains(e.status)) _key = null;
        if (e.status == 409) await load();
      }
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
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
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              children: [
                Text(
                  l.label,
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 16,
                  ),
                ),
                StatusChip(reason, tone: tone),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              tr('المرة اللي فاتت: {qty} × {amount}', {
                'qty': l.oldQty,
                'amount': egp(l.oldPiasters),
              }),
              style: const TextStyle(color: tayarakMuted),
            ),
            if (l.orderable) ...[
              Text(
                tr('دلوقتي: {qty} × {amount}', {
                  'qty': l.addableQty,
                  'amount': egp(l.currentPiasters!),
                }),
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
              if (l.cappedByStock)
                Text(
                  tr('المتاح {available} بس من {wanted}.', {
                    'available': l.addableQty,
                    'wanted': l.oldQty,
                  }),
                  style: const TextStyle(color: Color(0xFF7A4B00)),
                ),
            ],
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = preview;
    final ready = p?.lines.where((l) => l.orderable).length ?? 0;
    return Scaffold(
      appBar: AppBar(title: Text(tr('اطلب تاني'))),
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
                onPressed: busy ? null : load,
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
            Notice(
              tr(
                'الأسعار دي الحالية، مش أسعار الطلب القديم. التوصيل بيتحسب بعدين.',
              ),
              tone: Tone.info,
            ),
            for (final l in p.lines) line(l),
            if (ready > 0) ...[
              Text(
                tr('الإجمالي بالأسعار الحالية: {amount}', {
                  'amount': egp(p.totalPiasters),
                }),
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w900,
                ),
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: busy ? null : confirm,
                icon: const Icon(Icons.add_shopping_cart),
                label: Text(tr('ضيف {count} للسلة', {'count': ready})),
              ),
            ] else if (p.lines.isNotEmpty)
              EmptyState(
                icon: Icons.remove_shopping_cart_outlined,
                title: tr('مفيش حاجة متاحة دلوقتي'),
                message: tr('كل منتجات الطلب ده مش متاحة حاليًا.'),
              ),
          ],
          if (done != null)
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(tr('تمام')),
            ),
        ],
      ),
    );
  }
}
