import 'dart:async';

import 'package:flutter/semantics.dart';

import 'package:tayarak_api/delivery_screen.dart';

import 'customer_anything.dart';
import 'customer_addresses.dart';
import 'shop_chat_button.dart';
import 'customer_quote_preview.dart';
import 'customer_ride.dart';
import 'customer_design.dart';
import 'customer_offers.dart' show DealPrice;
import 'floating_cart.dart';

import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/customer_funding_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/referral_screen.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/ui.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/pickup_card.dart';

import 'cart_store.dart';
import 'cart_ui.dart';
import 'product_options.dart';
import 'saved_area.dart';
import 'legal_links.dart';
import 'parcel_photo.dart';
import 'pickup_map.dart';

import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/shop_pictures.dart';

String statusLabel(String status) =>
    {
      'DRAFT': tr('مسودة'),
      'PENDING_CONFIRMATION': tr('بانتظار تأكيد المحلات'),
      'CONFIRMED': tr('الطلب اتأكد'),
      'PICKING_UP': tr('جاري الاستلام من المحلات'),
      'OUT_FOR_DELIVERY': tr('في الطريق ليك'),
      'DELIVERED': tr('تم التسليم'),
      'CANCELLATION_REQUESTED': tr('طلب الإلغاء قيد المتابعة'),
      'CANCELLED': tr('تم الإلغاء'),
      'DISPUTED': tr('قيد حل نزاع'),
      'REQUESTED': tr('اتسجل الطلب'),
      'PROCESSING': tr('قيد المراجعة'),
      'RESOLVED': tr('تمت المراجعة'),
      'PENDING': tr('بانتظار المحل'),
      'ACCEPTED': tr('المحل وافق'),
      'PREPARING': tr('جاري التجهيز'),
      'READY': tr('جاهز للاستلام'),
      'PICKED_UP': tr('تم الاستلام'),
      'RETURN_REQUESTED': tr('طلب إرجاع'),
      'RETURNED': tr('تم إرجاع المنتجات'),
    }[status] ??
    tr('الحالة محتاجة تحديث');

Tone statusTone(String status) => switch (status) {
  'DELIVERED' || 'RETURNED' || 'RESOLVED' => Tone.success,
  'CANCELLATION_REQUESTED' || 'DISPUTED' || 'RETURN_REQUESTED' => Tone.danger,
  'CANCELLED' || 'DRAFT' => Tone.neutral,
  'PICKING_UP' || 'OUT_FOR_DELIVERY' || 'READY' || 'PICKED_UP' => Tone.info,
  _ => Tone.warning,
};
IconData categoryIcon(String category) => switch (category) {
  'RESTAURANT' => Icons.restaurant,
  'GROCERY' => Icons.local_grocery_store_outlined,
  'BAKERY' => Icons.bakery_dining_outlined,
  'PHARMACY' => Icons.local_pharmacy_outlined,
  _ => Icons.storefront_outlined,
};

/// The amount moves to its own line when the text is large.
Widget amountRow(String label, int piasters, {bool strong = false}) => Wrap(
  alignment: WrapAlignment.spaceBetween,
  spacing: 12,
  children: [
    Text(
      label,
      style: TextStyle(
        fontSize: strong ? 18 : 14.5,
        fontWeight: strong ? FontWeight.w900 : FontWeight.w600,
      ),
    ),
    Text(
      egp(piasters),
      style: TextStyle(
        fontSize: strong ? 18 : 14.5,
        fontWeight: FontWeight.w800,
      ),
    ),
  ],
);

/// The parcel hub, with the customer's own address form for a new pickup or drop-off.
Future<void> openParcelHub(
  BuildContext context,
  TayarakApi api,
  ParcelAvailability area,
) => Navigator.push<void>(
  context,
  MaterialPageRoute(
    builder: (_) => ParcelHomeScreen(
      api: api,
      availability: area,
      pickPhoto: pickParcelPhoto,
      addAddress: (context) => Navigator.push<String>(
        context,
        MaterialPageRoute(builder: (_) => AddressForm(api: api)),
      ),
    ),
  ),
);

Future<void> openParcel(BuildContext context, TayarakApi api, String id) =>
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ParcelDetailScreen(
          api: api,
          parcelId: id,
          pickPhoto: pickParcelPhoto,
        ),
      ),
    );

Future<void> openNotifications(
  BuildContext context,
  TayarakApi api, {
  PushTarget? first,
}) => Navigator.push<void>(
  context,
  MaterialPageRoute(
    builder: (_) => NotificationsScreen(
      api: api,
      first: first,
      onOrder: (context, id) => Navigator.push<void>(
        context,
        MaterialPageRoute(
          settings: withoutFloatingCart,
          builder: (_) => CustomerOrderDetail(api: api, orderId: id),
        ),
      ),
      // A parcel opens its own page; any other real order opens the real-orders list.
      onLiveOrder: (context, id) async {
        try {
          await api.parcel(id);
        } on ApiException catch (_) {
          if (!context.mounted) return;
          return Navigator.push<void>(
            context,
            MaterialPageRoute(
              builder: (_) =>
                  CustomerLiveOrdersScreen(api: api, openMap: openShopMap),
            ),
          );
        }
        if (context.mounted) await openParcel(context, api, id);
      },
      onRide: (context, id) => Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => CustomerRideScreen(api: api, rideId: id),
        ),
      ),
    ),
  ),
);

mixin ApiWork<T extends StatefulWidget> on State<T> {
  bool busy = false;
  String? error;
  Timer? _liveTimer;
  AppLifecycleListener? _lifecycle;

  /// Reads [refresh] again every [every] while this page is the one on screen, and when the app comes back to
  /// the front, so an order's progress shows without pulling to refresh. [refresh] must be quiet (no spinner).
  void keepFresh(
    Future<void> Function() refresh, {
    Duration every = const Duration(seconds: 15),
  }) {
    bool showing() =>
        mounted && !busy && (ModalRoute.of(context)?.isCurrent ?? true);
    _liveTimer = Timer.periodic(every, (_) {
      if (showing()) refresh();
    });
    _lifecycle = AppLifecycleListener(
      onResume: () {
        if (showing()) refresh();
      },
    );
  }

  @override
  void dispose() {
    _liveTimer?.cancel();
    _lifecycle?.dispose();
    super.dispose();
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = tr('حصلت مشكلة. حدّث البيانات وجرب تاني.');
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }

  Widget stateNotice() => Column(
    children: [
      if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
      if (error != null) Notice(error!),
    ],
  );
}

class CustomerAccount extends StatefulWidget {
  const CustomerAccount({
    super.key,
    required this.api,
    this.onRegionSelected,
    this.onSignedIn,
    this.onSignedOut,
  });
  final TayarakApi api;
  final VoidCallback? onSignedIn, onSignedOut;
  final ValueChanged<String>? onRegionSelected;
  @override
  State<CustomerAccount> createState() => _CustomerAccountState();
}

class _CustomerAccountState extends State<CustomerAccount> with ApiWork {
  /// "My rides" appears once the customer has taken one; where rides are closed it never does.
  bool hasRides = false;
  @override
  void initState() {
    super.initState();
    loadRides();
  }

  Future<void> loadRides() async {
    if (!widget.api.authenticated) return;
    try {
      final any = (await widget.api.rides()).isNotEmpty;
      if (mounted && any != hasRides) setState(() => hasRides = any);
    } catch (_) {
      // The account page never depends on this.
    }
  }

  @override
  Widget build(BuildContext context) => ListView(
    // The navigation bar floats over the page.
    padding: EdgeInsets.fromLTRB(
      16,
      8,
      16,
      24 + MediaQuery.paddingOf(context).bottom,
    ),
    children: [
      // Design v2: the account opens on a red card with the customer's initial and name.
      RedHeader(
        leading: InitialAvatar(
          name: widget.api.authenticated ? widget.api.identity!.name : null,
        ),
        title: widget.api.authenticated
            ? tr('أهلاً {name}', {'name': widget.api.identity!.name})
            : tr('أهلاً بيك في طيارك'),
        subtitle: widget.api.authenticated
            ? tr('طلباتك ومحلاتك وبلاغاتك في مكان واحد.')
            : tr('سجّل دخولك علشان تتصفح المحلات وتتابع طلباتك.'),
        trailing: const WhitePill(child: LanguageSwitch()),
      ),
      const SizedBox(height: 6),
      stateNotice(),
      if (!widget.api.authenticated)
        SignInCard(
          api: widget.api,
          role: 'CUSTOMER',
          onSignedIn: () async {
            setState(() {});
            widget.onSignedIn?.call();
            loadRides();
          },
        )
      else ...[
        const SizedBox(height: 10),
        LinkTile(
          icon: Icons.storefront_outlined,
          title: tr('المحلات والسلة'),
          subtitle: tr('اطلب من أكتر من محل في مرة واحدة'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CustomerMarket(
                api: widget.api,
                onRegionSelected: widget.onRegionSelected,
              ),
            ),
          ),
        ),
        ...legalLinks(),
        LinkTile(
          icon: Icons.shopping_basket_outlined,
          title: tr('طلبات «اطلب أي حاجة»'),
          subtitle: tr('اللي طلبته بالكتابة، والفاتورة وحالة كل طلب'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => AnythingOrdersScreen(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.payments_outlined,
          title: tr('طلباتي بالدفع عند الاستلام'),
          subtitle: tr('هتدفع كام، وفين الطلب، وتأكيد الاستلام'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CustomerLiveOrdersScreen(
                api: widget.api,
                openMap: openShopMap,
              ),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.favorite_border_rounded,
          title: tr('المفضلة'),
          subtitle: tr('المنتجات والمحلات اللي حفظتها'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => FavoritesScreen(
                api: widget.api,
                onOpen: (item) {
                  final shop = item.shop;
                  if (shop == null) return;
                  Navigator.push(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => CustomerProducts(
                        api: widget.api,
                        branch: shop,
                        productId: item.isProduct ? item.id : null,
                      ),
                    ),
                  );
                },
                picture: (item) => item.isProduct
                    ? SizedBox.square(
                        dimension: 48,
                        child: ProductPicture(
                          api: widget.api,
                          imageId: item.imageId,
                          imageUrl: item.imageUrl,
                          thumbUrl: item.thumbUrl,
                          name: item.title,
                        ),
                      )
                    : const Icon(Icons.storefront_outlined, color: tayarakRed),
              ),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.receipt_long_outlined,
          title: tr('طلباتي وحالة الإلغاء'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CustomerOrders(api: widget.api),
            ),
          ),
        ),
        if (hasRides)
          LinkTile(
            icon: Icons.two_wheeler,
            title: tr('مشاويري'),
            subtitle: tr('مشاويرك الشخصية وحالتها'),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute<void>(
                builder: (_) => CustomerRides(api: widget.api),
              ),
            ),
          ),
        LinkTile(
          icon: Icons.assignment_return_outlined,
          title: tr('المرتجعات والبلاغات'),
          subtitle: tr('تابع رد المحل والإدارة'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => ReturnsScreen(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.card_giftcard_outlined,
          title: tr('ادعي صحابك'),
          subtitle: tr('كودك، وكود صاحبك قبل أول طلب'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => ReferralScreen(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.account_balance_wallet_outlined,
          title: tr('رصيدي'),
          subtitle: tr('رصيد الخصم من الدعوات وصلاحيته'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CreditsScreen(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.support_agent,
          title: tr('المساعدة'),
          subtitle: tr('اكتب لطيارك وتابع الرد'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => SupportScreen(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.notifications_outlined,
          title: tr('إشعارات الطلبات'),
          onTap: () => openNotifications(context, widget.api),
        ),
        LinkTile(
          icon: Icons.forum_outlined,
          title: tr('محادثاتي'),
          subtitle: tr('رسايلك مع المندوب والمحلات والصيدليات'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              settings: chatRouteSettings,
              builder: (_) => ChatInboxScreen(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.place_outlined,
          title: tr('عناويني'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CustomerAddresses(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.manage_accounts_outlined,
          title: tr('بيانات حسابي'),
          subtitle: tr('الاسم والموبايل وكلمة المرور'),
          onTap: () async {
            await Navigator.push(
              context,
              MaterialPageRoute<void>(
                builder: (_) => AccountScreen(api: widget.api),
              ),
            );
            if (mounted) setState(() {});
          },
        ),
        const SizedBox(height: 8),
        TextButton.icon(
          onPressed: busy
              ? null
              : () => work(() async {
                  await widget.api.logout();
                  widget.onSignedOut?.call();
                }),
          icon: const Icon(Icons.logout),
          label: Text(tr('تسجيل الخروج')),
        ),
      ],
      if (TayarakApi.showDemoNotes)
        Padding(
          padding: EdgeInsets.only(top: 16),
          child: Text(
            tr('نسخة تجريبية • الشراء والدفع الحقيقي غير مفعّلين'),
            textAlign: TextAlign.center,
            style: TextStyle(color: tayarakMuted, fontSize: 13),
          ),
        ),
    ],
  );
}

Widget sessionLost(BuildContext context, {VoidCallback? onSignIn}) => Center(
  child: EmptyState(
    icon: Icons.lock_outline,
    title: tr('الجلسة انتهت'),
    message: tr('ارجع لحسابك وسجّل دخولك من جديد.'),
    action: OutlinedButton(
      onPressed:
          onSignIn ??
          () => Navigator.popUntil(context, (route) => route.isFirst),
      child: Text(tr('الرجوع للحساب')),
    ),
  ),
);

class CustomerMarket extends StatefulWidget {
  const CustomerMarket({
    super.key,
    required this.api,
    this.onRegionSelected,
    this.category,
  });
  final TayarakApi api;
  final String? category;
  final ValueChanged<String>? onRegionSelected;
  @override
  State<CustomerMarket> createState() => _CustomerMarketState();
}

class _CustomerMarketState extends State<CustomerMarket> with ApiWork {
  List<Region> regions = [];
  List<Branch> branches = [];
  String? regionId, cursor;
  late String? category = widget.category;
  bool more = false;
  int regionPick = 0;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final areas = await widget.api.regions();
    final cart = await widget.api.cart();
    // The cart's area, or the one chosen on this phone before an order emptied the cart (B12).
    final area = await SavedArea.of(widget.api).restore(cart, areas);
    final selected = areas.any((r) => r.id == area) ? area : null;
    final shops = selected == null
        ? <Branch>[]
        : await widget.api.branches(selected);
    if (mounted) {
      setState(() {
        regions = areas;
        regionId = selected;
        branches = shops;
        more = shops.length == 50;
        cursor = shops.isEmpty ? null : shops.last.id;
      });
      if (selected != null) {
        widget.onRegionSelected?.call(
          areas.firstWhere((area) => area.id == selected).name,
        );
      }
    }
  });
  Future<void> select(String id) async {
    if (busy || id == regionId) return;
    Cart? current;
    await work(() async => current = await widget.api.cart());
    if (current == null || !mounted) return;
    if (current!.lines.isNotEmpty) {
      final agreed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(tr('نفضّي السلة؟')),
          content: Text(
            tr(
              'محلات السلة الحالية مش بتوصل للمنطقة الجديدة، فلازم تبدأ سلة جديدة.',
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(tr('أفضل في منطقتي')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(tr('فضّي السلة وغيّر')),
            ),
          ],
        ),
      );
      if (agreed != true || !mounted) {
        if (mounted) setState(() => regionPick++);
        return;
      }
    }
    await change(id, current!);
  }

  Future<void> change(String id, Cart current) => work(() async {
    var cart = current;
    for (final line in current.lines) {
      cart = await widget.api.setLine(
        line.id,
        0,
        cart.version,
        mutationKey(),
        optionIds: line.optionIds,
      );
    }
    await widget.api.createCart(id, mutationKey());
    unawaited(SavedArea.of(widget.api).remember(id));
    final shops = await widget.api.branches(id);
    if (mounted) {
      setState(() {
        regionId = id;
        branches = shops;
        more = shops.length == 50;
        cursor = shops.isEmpty ? null : shops.last.id;
      });
      widget.onRegionSelected?.call(
        regions.firstWhere((area) => area.id == id).name,
      );
    }
  });
  @override
  Widget build(BuildContext context) {
    final shown = category == null
        ? branches
        : branches.where((b) => b.category == category).toList();
    return Scaffold(
      appBar: AppBar(title: Text(tr('محلات طيارك'))),
      bottomNavigationBar: widget.api.authenticated
          ? CartBar(
              api: widget.api,
              onOpen: () async {
                await Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) =>
                        CustomerCart(api: widget.api, fromShops: true),
                  ),
                );
                if (mounted) await CartStore.of(widget.api).load();
              },
            )
          : null,
      body: !widget.api.authenticated
          ? sessionLost(context)
          : PageBody(
              onRefresh: load,
              children: [
                TayarakSelect<String>(
                  key: ValueKey('$regionId-$busy-$regionPick'),
                  initialValue: regionId,
                  decoration: InputDecoration(
                    labelText: tr('منطقة الخدمة'),
                    prefixIcon: Icon(Icons.location_on, color: tayarakRed),
                  ),
                  options: [
                    for (final r in regions) SelectOption(r.id, r.name),
                  ],
                  onChanged: busy
                      ? null
                      : (value) {
                          if (value != null) {
                            select(value);
                          }
                        },
                ),
                const SizedBox(height: 10),
                stateNotice(),
                if (regionId != null)
                  FilterChips<String?>(
                    value: category,
                    options: [
                      (null, tr('الكل')),
                      ('RESTAURANT', tr('مطاعم')),
                      ('GROCERY', tr('بقالة')),
                      ('BAKERY', tr('مخابز')),
                      ('OTHER', tr('متنوع')),
                    ],
                    onSelected: (value) => setState(() => category = value),
                  ),
                if (regions.isEmpty && !busy)
                  EmptyState(
                    icon: Icons.location_off_outlined,
                    title: tr('لسه مفيش مناطق خدمة متاحة للحساب.'),
                    action: OutlinedButton(
                      onPressed: load,
                      child: Text(tr('إعادة المحاولة')),
                    ),
                  )
                else if (regionId == null && !busy)
                  EmptyState(
                    icon: Icons.map_outlined,
                    title: tr('اختار منطقتك الأول'),
                    message: tr('هنعرضلك المحلات اللي بتوصل لحد عندك.'),
                  )
                else if (shown.isEmpty && !busy)
                  EmptyState(
                    icon: Icons.storefront_outlined,
                    title: branches.isEmpty
                        ? tr('لسه مفيش محلات بمنتجات متاحة في المنطقة دي.')
                        : tr('مفيش محلات في القسم ده'),
                  ),
                if (busy && branches.isEmpty) const ProductSkeleton(),
                for (final branch in shown)
                  ShopCard(
                    api: widget.api,
                    branch: branch,
                    onTap: () async {
                      await Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) =>
                              CustomerProducts(api: widget.api, branch: branch),
                        ),
                      );
                    },
                  ),
                if (more)
                  OutlinedButton(
                    onPressed: busy
                        ? null
                        : () => work(() async {
                            final next = await widget.api.branches(
                              regionId!,
                              cursor: cursor,
                            );
                            if (mounted) {
                              setState(() {
                                branches = [...branches, ...next];
                                more = next.length == 50;
                                cursor = next.isEmpty ? null : next.last.id;
                              });
                            }
                          }),
                    child: Text(tr('محلات أكتر')),
                  ),
              ],
            ),
    );
  }
}

class CustomerProducts extends StatefulWidget {
  const CustomerProducts({
    super.key,
    required this.api,
    required this.branch,
    this.product,
    this.productId,
  });

  /// Opens on this product, when it was chosen in a search.
  final Product? product;

  /// Opens on the product with this id once the shop's list has it (a saved favorite).
  final String? productId;
  final TayarakApi api;
  final Branch branch;
  @override
  State<CustomerProducts> createState() => _CustomerProductsState();
}

class _CustomerProductsState extends State<CustomerProducts> with ApiWork {
  List<Product> products = [];
  bool more = false;
  late final favorites = FavoriteSet(widget.api);
  late final store = CartStore.of(widget.api);
  final pictures = <String, GlobalKey>{};
  final scroll = ScrollController();
  @override
  void dispose() {
    favorites.dispose();
    scroll.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    favorites.load();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      await load();
      final saved = widget.productId == null
          ? null
          : products.where((p) => p.id == widget.productId).firstOrNull;
      if (mounted && error == null && saved != null) {
        await showProduct(saved);
      } else if (mounted && error == null && widget.product != null) {
        // The shop's own list carries the sizes and add-ons; a search result may not.
        await showProduct(
          products.where((p) => p.id == widget.product!.id).firstOrNull ??
              widget.product!,
        );
      }
    });
  }

  Future<void> load() => work(() async {
    final rows = await widget.api.products(widget.branch.id);
    // Order funnel (F13.13): in the background, once per shop while the app runs.
    unawaited(
      widget.api.funnelEvent(FunnelStep.shopViewed, branchId: widget.branch.id),
    );
    final current = await widget.api.cart();
    store.replace(current);
    if (mounted) {
      setState(() {
        products = rows;
        more = rows.length == 50;
      });
    }
  });

  bool get canOrder => store.cart?.id != null && widget.branch.openNow && !busy;

  /// Sets the quantity of one line ([line] is a [cartLineKey]; the product alone by default); a unit added flies into
  /// the cart icon. [unit] is the price shown until the service answers (a size and its add-ons).
  void setQty(
    Product product,
    int qty, {
    bool fly = true,
    String? line,
    int? unit,
  }) {
    final key = line ?? product.id;
    final before = store.qtyOf(key);
    if (qty > before && fly) {
      final from = pictures[product.id];
      if (from != null) {
        flyToCart(
          context,
          from: from,
          to: FloatingCartScope.maybeOf(context)?.buttonKey,
          picture: ProductPicture(
            api: widget.api,
            imageId: product.imageId,
            imageUrl: product.imageUrl,
            thumbUrl: product.thumbUrl,
            name: product.name,
            radius: 0,
          ),
        );
      }
    }
    if (qty > before && before == 0) {
      unawaited(
        widget.api.funnelEvent(
          FunnelStep.cartAdded,
          branchId: widget.branch.id,
        ),
      );
    }
    if (qty > before) {
      SemanticsService.sendAnnouncement(
        View.of(context),
        tr('اتضاف {name} للسلة', {'name': product.name}),
        Directionality.of(context),
      );
    }
    store.setQty(key, qty, unitPiasters: unit ?? product.piasters);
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

  Future<void> showProduct(Product product) {
    // Kept on the phone only, for «شفتها قريب» on the home (F10.1).
    unawaited(RecentlyViewed.of(widget.api).add(product, widget.branch));
    return _productSheet(product);
  }

  Future<void> _productSheet(Product product) {
    // Kept outside the sheet's builder: Flutter runs that builder again whenever the sheet's route rebuilds (a
    // scroll, the keyboard, a cart refresh), and the customer's size and add-ons must survive it (QA 2026-12-17:
    // «وسط» + add-ons went into the cart as «صغير»).
    var pick = 1;
    // Sizes and add-ons: the first available size is chosen, no add-ons.
    var chosen = defaultChoice(product);
    return showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (sheet) {
        return StatefulBuilder(
          builder: (sheet, setSheet) => SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 420),
                      child: AspectRatio(
                        aspectRatio: 1.15,
                        child: ProductPicture(
                          api: widget.api,
                          imageId: product.imageId,
                          imageUrl: product.imageUrl,
                          thumbUrl: product.thumbUrl,
                          name: product.name,
                          radius: 22,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 16),
                  Text(
                    product.name,
                    style: const TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  Text(
                    tr('من {vendorName}', {
                      'vendorName': widget.branch.vendorName,
                    }),
                    style: const TextStyle(color: tayarakMuted),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    egp(choicePiasters(product, chosen)),
                    key: const ValueKey('sheet-unit-price'),
                    style: const TextStyle(
                      color: tayarakDeepRed,
                      fontSize: 18,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  if (product.description != null) ...[
                    const SizedBox(height: 8),
                    Text(product.description!),
                  ],
                  if (product.hasOptions)
                    OptionChoices(
                      product: product,
                      chosen: chosen,
                      enabled: canOrder,
                      onChanged: (value) => setSheet(() => chosen = value),
                    ),
                  if (store.productQty(product.id) > 0) ...[
                    const SizedBox(height: 10),
                    Notice(
                      tr('في سلتك منه {count}', {
                        'count': store.productQty(product.id),
                      }),
                      tone: Tone.info,
                    ),
                  ],
                  if (product.hasOptions &&
                      choiceProblem(product, chosen) != null) ...[
                    const SizedBox(height: 10),
                    Notice(choiceProblem(product, chosen)!, tone: Tone.warning),
                  ],
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      QtyStepper(
                        qty: pick,
                        name: product.name,
                        enabled: canOrder,
                        onSet: (value) =>
                            setSheet(() => pick = value.clamp(1, 99)),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: FilledButton.icon(
                          key: const ValueKey('sheet-add'),
                          onPressed:
                              !canOrder ||
                                  choiceProblem(product, chosen) != null
                              ? null
                              : () {
                                  Navigator.pop(sheet);
                                  final line = cartLineKey(product.id, chosen);
                                  setQty(
                                    product,
                                    store.qtyOf(line) + pick,
                                    line: line,
                                    unit: choicePiasters(product, chosen),
                                  );
                                },
                          icon: const Icon(Icons.add_shopping_cart),
                          label: Text(
                            widget.branch.openNow
                                ? tr('ضيف للسلة • {amount}', {
                                    'amount': egp(
                                      pick * choicePiasters(product, chosen),
                                    ),
                                  })
                                : tr('المحل مقفول دلوقتي'),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  /// One product across the whole width, as in the big delivery apps (owner, 2026-12-17): name, a line of
  /// description and the price on one side, the picture on the other, and the add button under the words.
  Widget productRow(Product product) {
    final qty = store.productQty(product.id);
    final picture = pictures[product.id] ??= GlobalKey();
    return Material(
      color: qty > 0 ? tayarakRedSoft : Colors.white,
      borderRadius: BorderRadius.circular(16),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => showProduct(product),
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      product.name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 15.5,
                        height: 1.4,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (product.description != null)
                      Text(
                        product.description!,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 13,
                          height: 1.4,
                        ),
                      ),
                    const SizedBox(height: 6),
                    // A deal shows its old price struck out (docs/production/OFFERS.md); the price paid is the same.
                    if (product.onOffer && !product.hasOptions)
                      DealPrice(product: product)
                    else
                      Text(
                        product.hasOptions
                            ? tr('من {amount}', {
                                'amount': egp(product.fromPiasters),
                              })
                            : egp(product.piasters),
                        style: const TextStyle(
                          color: tayarakDeepRed,
                          fontSize: 15,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    const SizedBox(height: 8),
                    // A product with sizes or add-ons is chosen on its sheet; each choice is its own cart line.
                    if (product.hasOptions)
                      OutlinedButton.icon(
                        key: ValueKey('choose-${product.id}'),
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, QtyStepper.size),
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          foregroundColor: tayarakRed,
                          backgroundColor: Colors.white,
                          side: const BorderSide(color: tayarakRed, width: 1.5),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        onPressed: canOrder ? () => showProduct(product) : null,
                        icon: const Icon(Icons.tune, size: 20),
                        label: Text(
                          qty > 0
                              ? tr('في السلة {count} • ضيف تاني', {
                                  'count': qty,
                                })
                              : tr('اختار وضيف'),
                          style: const TextStyle(fontWeight: FontWeight.w900),
                        ),
                      )
                    else
                      QtyStepper(
                        qty: qty,
                        name: product.name,
                        enabled: canOrder,
                        addTooltip: tr('إضافة {name} للسلة', {
                          'name': product.name,
                        }),
                        onSet: (value) => setQty(product, value),
                        light: true,
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              SizedBox(
                width: 108,
                child: Stack(
                  children: [
                    AspectRatio(
                      key: picture,
                      aspectRatio: 1,
                      child: ProductPicture(
                        api: widget.api,
                        imageId: product.imageId,
                        imageUrl: product.imageUrl,
                        thumbUrl: product.thumbUrl,
                        name: product.name,
                      ),
                    ),
                    PositionedDirectional(
                      top: 0,
                      start: 0,
                      child: FavoriteHeart(
                        set: favorites,
                        product: true,
                        id: product.id,
                        name: product.name,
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
          title: Text(widget.branch.vendorName),
          actions: [
            FavoriteHeart(
              set: favorites,
              product: false,
              id: widget.branch.id,
              name: widget.branch.vendorName,
            ),
          ],
        ),
        bottomNavigationBar: widget.api.authenticated
            ? CartBar(api: widget.api, onOpen: openCart)
            : null,
        body: !widget.api.authenticated
            ? sessionLost(context)
            : PageBody(
                onRefresh: load,
                children: [
                  shopHeader(),
                  ShopChatButton(
                    api: widget.api,
                    branchId: widget.branch.id,
                    shopName: widget.branch.vendorName,
                  ),
                  const SizedBox(height: 12),
                  stateNotice(),
                  if (error != null)
                    OutlinedButton(
                      onPressed: busy ? null : load,
                      child: Text(tr('تحديث المنتجات')),
                    ),
                  if (busy && products.isEmpty) const ProductSkeleton(),
                  if (products.isEmpty && !busy)
                    EmptyState(
                      icon: Icons.inventory_2_outlined,
                      title: tr('مفيش منتجات متاحة دلوقتي.'),
                    ),
                  productGrid(),
                  const SizedBox(height: 12),
                  if (more)
                    OutlinedButton(
                      onPressed: busy
                          ? null
                          : () => work(() async {
                              final next = await widget.api.products(
                                widget.branch.id,
                                cursor: products.last.id,
                              );
                              if (mounted) {
                                setState(() {
                                  products = [...products, ...next];
                                  more = next.length == 50;
                                });
                              }
                            }),
                      child: Text(tr('منتجات أكتر')),
                    ),
                ],
              ),
      ),
    ),
  );

  void openReviews() => Navigator.push(
    context,
    MaterialPageRoute<void>(
      builder: (_) => ShopReviewsScreen(
        api: widget.api,
        branchId: widget.branch.id,
        title: widget.branch.vendorName,
      ),
    ),
  );

  /// The cover, then the logo, the name with its stars and whether it is open, in one block.
  Widget shopHeader() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      ShopCover(api: widget.api, branch: widget.branch),
      const SizedBox(height: 10),
      Row(
        children: [
          ShopLogo(
            api: widget.api,
            branch: widget.branch,
            fallback: categoryIcon(widget.branch.category),
            size: 60,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  widget.branch.vendorName,
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                if (widget.branch.label != widget.branch.vendorName)
                  Text(
                    widget.branch.label,
                    style: const TextStyle(color: tayarakMuted),
                  ),
                const SizedBox(height: 2),
                Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    InkWell(
                      key: const Key('shop-rating'),
                      borderRadius: BorderRadius.circular(10),
                      onTap: openReviews,
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 48),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            RatingLine(rating: widget.branch.rating, size: 15),
                            const Icon(
                              Icons.chevron_right,
                              size: 20,
                              color: tayarakMuted,
                            ),
                          ],
                        ),
                      ),
                    ),
                    StatusChip(
                      widget.branch.openNow ? tr('مفتوح') : tr('مقفول'),
                      tone: widget.branch.openNow ? Tone.success : Tone.neutral,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
      if (widget.branch.closedLine() != null) ...[
        const SizedBox(height: 8),
        Notice(widget.branch.closedLine()!),
      ],
    ],
  );

  /// Where each section starts, so its chip can scroll to it.
  final sectionKeys = <String, GlobalKey>{};

  Widget productGrid() {
    final groups = productSections(products);
    final headed = groups.any((g) => g.section != null);
    String name(({String? section, List<Product> products}) g) =>
        g.section ?? tr('منتجات تانية');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // The sections in one line to jump between them, as in the big delivery apps.
        if (headed && groups.length > 1)
          SingleChildScrollView(
            key: const Key('shop-sections'),
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                for (final group in groups) ...[
                  ActionChip(
                    label: Text(name(group)),
                    onPressed: () {
                      final at = sectionKeys[name(group)]?.currentContext;
                      if (at != null) {
                        Scrollable.ensureVisible(
                          at,
                          duration: motion(context, 300),
                        );
                      }
                    },
                  ),
                  const SizedBox(width: 8),
                ],
              ],
            ),
          ),
        for (final group in groups) ...[
          if (headed)
            Padding(
              key: sectionKeys[name(group)] ??= GlobalKey(),
              padding: const EdgeInsets.only(top: 14, bottom: 8),
              child: Semantics(
                header: true,
                child: Text(
                  name(group),
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
            ),
          for (final (i, product) in group.products.indexed) ...[
            if (i > 0) const Divider(height: 10, color: tayarakLine),
            productRow(product),
          ],
        ],
      ],
    );
  }
}

/// Grey cards while the shop's products load, so the page never looks empty.
class ProductSkeleton extends StatefulWidget {
  const ProductSkeleton({super.key});
  @override
  State<ProductSkeleton> createState() => _ProductSkeletonState();
}

class _ProductSkeletonState extends State<ProductSkeleton>
    with SingleTickerProviderStateMixin {
  late final pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 900),
  )..repeat(reverse: true);
  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: FadeTransition(
      opacity: Tween(begin: .45, end: 1.0).animate(pulse),
      child: LayoutBuilder(
        builder: (context, box) {
          final columns = (box.maxWidth / 168).floor().clamp(1, 4);
          final width = (box.maxWidth - (columns - 1) * 12) / columns;
          return Wrap(
            spacing: 12,
            runSpacing: 12,
            children: [
              for (var i = 0; i < columns * 2; i++)
                Container(
                  width: width,
                  height: width * 1.25,
                  decoration: BoxDecoration(
                    color: tayarakDivider,
                    borderRadius: BorderRadius.circular(18),
                  ),
                ),
            ],
          );
        },
      ),
    ),
  );
}

/// The shop's own approved picture, or a calm placeholder while there is none.
///
/// The service keeps a small copy (480 pixels a side) next to each picture. Whatever is drawn at most about that
/// size on this screen loads the small one, a fraction of the data; bigger places load the full picture.
class ProductPicture extends StatelessWidget {
  const ProductPicture({
    super.key,
    required this.api,
    required this.imageId,
    required this.name,
    this.imageUrl,
    this.thumbUrl,
    this.radius = 14,
  });
  final TayarakApi api;
  final String? imageId, imageUrl, thumbUrl;
  final String name;
  final double radius;

  /// Physical pixels up to which the small copy still looks sharp.
  static const smallEnough = 560.0;
  static const _empty = ColoredBox(
    color: tayarakRedSoft,
    child: Center(
      child: Icon(Icons.shopping_basket_outlined, color: tayarakRed, size: 34),
    ),
  );

  /// Whether a picture drawn in [box] on a screen of [pixelRatio] needs only the small copy.
  static bool small(BoxConstraints box, double pixelRatio) {
    final side = [
      box.maxWidth,
      box.maxHeight,
    ].where((v) => v.isFinite).fold<double>(0, (a, b) => a > b ? a : b);
    return side > 0 && side * pixelRatio <= smallEnough;
  }

  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(radius),
    child: imageId == null
        ? const ExcludeSemantics(child: _empty)
        : LayoutBuilder(
            builder: (context, box) {
              final little = small(box, MediaQuery.devicePixelRatioOf(context));
              return Image.network(
                api
                    .pictureUrl(
                      imageId!,
                      link: little ? thumbUrl : imageUrl,
                      small: little,
                    )
                    .toString(),
                fit: BoxFit.cover,
                semanticLabel: tr('صورة {name}', {'name': name}),
                errorBuilder: (_, _, _) =>
                    const ExcludeSemantics(child: _empty),
                frameBuilder: (_, child, frame, now) => ColoredBox(
                  color: tayarakRedSoft,
                  child: AnimatedOpacity(
                    opacity: frame == null && !now ? 0 : 1,
                    duration: const Duration(milliseconds: 180),
                    child: SizedBox.expand(child: child),
                  ),
                ),
              );
            },
          ),
  );
}

class CustomerCart extends StatefulWidget {
  const CustomerCart({
    super.key,
    required this.api,
    this.fromShops = false,
    this.onRegionSelected,
  });
  final TayarakApi api;

  /// Opened from a list of shops or products, so «تصفح المحلات» only has to go back there.
  final bool fromShops;
  final ValueChanged<String>? onRegionSelected;
  @override
  State<CustomerCart> createState() => _CustomerCartState();
}

class _CustomerCartState extends State<CustomerCart> with ApiWork {
  void browse() => widget.fromShops
      ? Navigator.maybePop(context)
      : Navigator.pushReplacement(
          context,
          MaterialPageRoute<void>(
            builder: (_) => CustomerMarket(
              api: widget.api,
              onRegionSelected: widget.onRegionSelected,
            ),
          ),
        );

  late final store = CartStore.of(widget.api);
  Cart? get cart => store.cart;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  /// Real cash-on-delivery orders are open in the cart's region (roadmap F3i), and whether «استلام من المحل» is on.
  bool live = false, pickup = false, promotionCodes = false;
  List<String>? vehicles;
  Future<void> load() => work(() async {
    final value = await widget.api.cart();
    final region = value.regionId;
    final status = region == null
        ? const LiveRegionStatus()
        : await widget.api.liveRegionStatus(region);
    store.replace(value);
    if (mounted) {
      setState(() {
        live = status.live;
        pickup = status.pickup;
        promotionCodes = status.promotionCodes;
        vehicles = status.vehicles;
      });
    }
  });

  Future<void> reviewDelivery() async {
    final api = widget.api, epoch = widget.api.sessionRevision;
    if (live && cart != null) {
      final placed = await Navigator.of(context).push<String>(
        MaterialPageRoute(
          settings: withoutFloatingCart,
          builder: (_) => LiveCheckoutScreen(
            api: api,
            cart: cart!,
            pickupAvailable: pickup,
            promotionCodes: promotionCodes,
            vehicles: vehicles,
            addAddress: (context) => Navigator.push<String>(
              context,
              MaterialPageRoute(
                settings: withoutFloatingCart,
                builder: (_) => AddressForm(api: api),
              ),
            ),
            editAddress: (context, address) => Navigator.push<String>(
              context,
              MaterialPageRoute(
                settings: withoutFloatingCart,
                builder: (_) => AddressForm(api: api, current: address),
              ),
            ),
          ),
        ),
      );
      if (!mounted) return;
      await load();
      if (placed != null && mounted && api.sessionRevision == epoch) {
        // Only the order just placed; «كل طلباتي» under it opens the rest.
        await Navigator.of(context).push<void>(
          MaterialPageRoute(
            settings: withoutFloatingCart,
            builder: (_) => CustomerLiveOrdersScreen(
              api: api,
              openMap: openShopMap,
              onlyOrderId: placed,
            ),
          ),
        );
      }
      return;
    }
    final created = await Navigator.of(context).push<SandboxCheckoutReceipt>(
      MaterialPageRoute(
        settings: withoutFloatingCart,
        builder: (_) => CustomerQuotePreview(api: api),
      ),
    );
    if (!mounted) return;
    if (widget.api != api ||
        !api.authenticated ||
        api.sessionRevision != epoch) {
      return;
    }
    await load();
    if (created != null &&
        mounted &&
        api.authenticated &&
        api.sessionRevision == epoch) {
      await Navigator.of(
        context,
      ).push<void>(MaterialPageRoute(builder: (_) => CustomerOrders(api: api)));
    }
  }

  /// Removing a line asks nothing: it can be undone from the message.
  void remove(CartLine line) {
    final before = store.qtyOf(line.key);
    store.setQty(line.key, 0);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(tr('شلنا {name} من السلة', {'name': line.name})),
          action: SnackBarAction(
            label: tr('تراجع'),
            onPressed: () => store.setQty(line.key, before),
          ),
        ),
      );
  }

  bool get blocked =>
      cart == null ||
      store.settling ||
      cart!.lines.any((l) => !l.available || l.priceChanged);

  @override
  Widget build(BuildContext context) => CartMessages(
    api: widget.api,
    child: ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final groups = <String, List<CartLine>>{};
        for (final line in cart?.lines ?? <CartLine>[]) {
          if (store.qtyOf(line.key) > 0) {
            (groups[line.branchId] ??= []).add(line);
          }
        }
        final filled = groups.isNotEmpty && cart != null;
        // Real orders open here: the cart and the confirmation are one screen (owner, 18 December 2026), with the
        // lines still editable above the address, the price and «أكّد الطلب».
        if (live && filled && widget.api.authenticated) {
          return oneScreen(groups);
        }
        return Scaffold(
          appBar: AppBar(
            title: Text(tr('سلتك')),
            actions: [
              IconButton(
                tooltip: tr('تحديث السلة'),
                onPressed: busy ? null : load,
                icon: const Icon(Icons.refresh),
              ),
            ],
          ),
          bottomNavigationBar: widget.api.authenticated && filled
              ? summary()
              : null,
          body: !widget.api.authenticated
              ? sessionLost(context)
              : PageBody(
                  children: [
                    stateNotice(),
                    if (error != null)
                      OutlinedButton(
                        onPressed: busy ? null : load,
                        child: Text(tr('تحديث السلة قبل المحاولة')),
                      ),
                    if (groups.isEmpty && !busy && error == null)
                      EmptyState(
                        icon: Icons.shopping_cart_outlined,
                        title: tr('السلة لسه فاضية'),
                        message: tr('ضيف احتياجاتك من أي عدد محلات في منطقتك.'),
                        action: FilledButton.icon(
                          onPressed: browse,
                          icon: const Icon(Icons.storefront_outlined),
                          label: Text(tr('تصفح المحلات')),
                        ),
                      ),
                    if (filled)
                      Text(
                        groups.length == 1
                            ? tr('{count} منتجات من محل واحد', {
                                'count': store.count,
                              })
                            : tr(
                                '{count} منتجات من {shops} محلات، في طلب واحد ومندوب واحد',
                                {'count': store.count, 'shops': groups.length},
                              ),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    for (final group in groups.entries) shopCard(group.value),
                    if (filled && !live) ...[
                      const SizedBox(height: 4),
                      Notice(
                        tr(
                          'الطلب الحقيقي لسه مش متاح في منطقتك. تقدر تشوف سعر التوصيل بس.',
                        ),
                        tone: Tone.info,
                      ),
                    ],
                  ],
                ),
        );
      },
    ),
  );

  /// «سلتك» and «تأكيد الطلب» together: the editable lines on top of [LiveCheckoutScreen].
  Widget oneScreen(Map<String, List<CartLine>> groups) {
    final api = widget.api, epoch = api.sessionRevision;
    return LiveCheckoutScreen(
      api: api,
      cart: cart!,
      title: tr('سلتك'),
      actions: [
        IconButton(
          tooltip: tr('تحديث السلة'),
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
      settling: blocked,
      pickupAvailable: pickup,
      promotionCodes: promotionCodes,
      vehicles: vehicles,
      items: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          stateNotice(),
          Text(
            groups.length == 1
                ? tr('{count} منتجات من محل واحد', {'count': store.count})
                : tr(
                    '{count} منتجات من {shops} محلات، في طلب واحد ومندوب واحد',
                    {'count': store.count, 'shops': groups.length},
                  ),
            style: const TextStyle(
              color: tayarakMuted,
              fontWeight: FontWeight.w600,
            ),
          ),
          for (final group in groups.entries) shopCard(group.value),
        ],
      ),
      addAddress: (context) => Navigator.push<String>(
        context,
        MaterialPageRoute(
          settings: withoutFloatingCart,
          builder: (_) => AddressForm(api: api),
        ),
      ),
      editAddress: (context, address) => Navigator.push<String>(
        context,
        MaterialPageRoute(
          settings: withoutFloatingCart,
          builder: (_) => AddressForm(api: api, current: address),
        ),
      ),
      onPlaced: (id) async {
        // The cart is empty now; the order just placed takes this screen's place.
        try {
          store.replace(await api.cart());
        } on ApiException catch (_) {}
        if (!mounted || api.sessionRevision != epoch) return;
        await Navigator.of(context).pushReplacement<void, void>(
          MaterialPageRoute(
            settings: withoutFloatingCart,
            builder: (_) => CustomerLiveOrdersScreen(
              api: api,
              openMap: openShopMap,
              onlyOrderId: id,
            ),
          ),
        );
      },
    );
  }

  Widget shopCard(List<CartLine> lines) => Container(
    margin: const EdgeInsets.only(top: 12),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(20),
      border: Border.all(color: tayarakLine),
    ),
    clipBehavior: Clip.antiAlias,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          color: tayarakRedSoft,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              const Icon(Icons.storefront_outlined, color: tayarakRed),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  lines.first.branchLabel,
                  style: const TextStyle(
                    fontSize: 16.5,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
              if (!lines.first.branchOpenNow)
                StatusChip(tr('مقفول دلوقتي'), tone: Tone.warning),
            ],
          ),
        ),
        for (final line in lines) ...[
          cartLine(line),
          if (line != lines.last) const Divider(height: 1, indent: 14),
        ],
        Container(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
          decoration: const BoxDecoration(
            border: Border(top: BorderSide(color: tayarakLine)),
          ),
          child: amountRow(
            tr('منتجات المحل'),
            lines.fold<int>(
              0,
              (sum, line) =>
                  sum + store.qtyOf(line.key) * line.observedPiasters,
            ),
          ),
        ),
      ],
    ),
  );

  Widget cartLine(CartLine line) {
    final qty = store.qtyOf(line.key);
    return Dismissible(
      key: ValueKey('line-${line.key}'),
      direction: DismissDirection.endToStart,
      onDismissed: (_) => remove(line),
      background: Container(
        color: tayarakRed,
        alignment: AlignmentDirectional.centerEnd,
        padding: const EdgeInsets.symmetric(horizontal: 20),
        child: const Icon(Icons.delete_outline, color: Colors.white),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: 72,
                  height: 72,
                  child: ProductPicture(
                    api: widget.api,
                    imageId: line.imageId,
                    imageUrl: line.imageUrl,
                    thumbUrl: line.thumbUrl,
                    name: line.name,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        line.name,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 15.5,
                          height: 1.4,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      if (line.options.isNotEmpty)
                        Text(
                          line.options.map((o) => o.name).join(' + '),
                          key: ValueKey('options-${line.key}'),
                          style: const TextStyle(
                            color: tayarakInk,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      const SizedBox(height: 2),
                      Text(
                        tr('{price} × {qty}', {
                          'price': egp(line.observedPiasters),
                          'qty': qty,
                        }),
                        style: const TextStyle(color: tayarakMuted),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        egp(qty * line.observedPiasters),
                        style: const TextStyle(
                          color: tayarakDeepRed,
                          fontSize: 16,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                QtyStepper(
                  qty: qty,
                  name: line.name,
                  enabled: !busy && !line.priceChanged,
                  onSet: (value) =>
                      value == 0 ? remove(line) : store.setQty(line.key, value),
                ),
              ],
            ),
            if (!line.available && line.optionsProblem != null) ...[
              const SizedBox(height: 8),
              Notice(
                tr(
                  'الحجم أو الإضافات اللي اخترتها اتغيّرت. احذف المنتج وضيفه تاني من المحل.',
                ),
              ),
            ] else if (!line.available) ...[
              const SizedBox(height: 8),
              Notice(tr('المنتج مش متاح بالكمية دي. احذفه أو حدّث السلة.')),
            ],
            if (line.priceChanged && line.optionsProblem == null) ...[
              const SizedBox(height: 8),
              Notice(
                tr('السعر اتغيّر إلى {amount}. راجعه قبل تحديث الكمية.', {
                  'amount': egp(line.currentPiasters),
                }),
                tone: Tone.warning,
                action: OutlinedButton(
                  onPressed: busy
                      ? null
                      : () => store.setQty(line.key, line.qty, force: true),
                  child: Text(tr('الموافقة على السعر الجديد')),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget summary() => Material(
    color: Colors.white,
    elevation: 12,
    shadowColor: tayarakInk.withValues(alpha: .25),
    child: SafeArea(
      top: false,
      minimum: const EdgeInsets.fromLTRB(16, 12, 16, 12),
      // With very large text the summary scrolls instead of covering the cart.
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * .42,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              amountRow(tr('إجمالي المنتجات'), store.total, strong: true),
              Text(
                tr(
                  'التوصيل بيتحسب حسب العنوان ووسيلة التوصيل، وهتشوفه قبل أي تأكيد.',
                ),
                style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
              ),
              const SizedBox(height: 10),
              if (live)
                FilledButton.icon(
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(54),
                  ),
                  onPressed: busy || blocked ? null : reviewDelivery,
                  icon: const Icon(
                    Icons.arrow_back,
                    textDirection: TextDirection.ltr,
                  ),
                  label: Text(
                    tr('كمّل الطلب • {amount}', {'amount': egp(store.total)}),
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                )
              else ...[
                FilledButton.icon(
                  onPressed: busy || blocked ? null : reviewDelivery,
                  icon: const Icon(Icons.delivery_dining),
                  label: Text(tr('العنوان والتوصيل')),
                ),
                const SizedBox(height: 8),
                FilledButton(
                  onPressed: null,
                  child: Text(tr('الطلب والدفع الحقيقي لسه مقفولين')),
                ),
              ],
            ],
          ),
        ),
      ),
    ),
  );
}

class CustomerOrders extends StatefulWidget {
  const CustomerOrders({super.key, required this.api, this.onSignIn});
  final TayarakApi api;

  /// Set when this is a tab, where there is no earlier page to go back to.
  final VoidCallback? onSignIn;
  @override
  State<CustomerOrders> createState() => _CustomerOrdersState();
}

class _CustomerOrdersState extends State<CustomerOrders> with ApiWork {
  List<OrderSummary> orders = [];

  /// «اطلب أي حاجة» requests, listed with the other orders (owner, 16 December 2026).
  List<AnythingOrder> anything = [];
  Future<void> loadAnything() async {
    try {
      final rows = await widget.api.anythingOrders();
      if (mounted) setState(() => anything = rows);
    } on ApiException catch (_) {
      // The shop orders still show; the next refresh tries the requests again.
    }
  }

  /// A new value reloads the order-anything requests with the rest.
  int stripVersion = 0;
  String? cursor;

  /// Design v2: «طلباتي» can show only orders in progress, delivered or cancelled. Only the loaded pages are filtered.
  OrderFilter filter = OrderFilter.all;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    keepFresh(quietRefresh);
  }

  /// Newest page again, in place: shown orders get their new status, new ones come on top, older pages stay.
  Future<void> quietRefresh() async {
    unawaited(loadAnything());
    try {
      final page = await widget.api.orders();
      if (!mounted || busy) return;
      final fresh = {for (final order in page.items) order.id: order};
      setState(() {
        final shown = orders.map((order) => fresh[order.id] ?? order).toList();
        final known = shown.map((order) => order.id).toSet();
        orders = [
          ...page.items.where((order) => !known.contains(order.id)),
          ...shown,
        ];
      });
    } catch (_) {
      // A quiet refresh never replaces the page with an error; the next one or a manual refresh tries again.
    }
  }

  Future<void> load([bool next = false]) => work(() async {
    if (!next && mounted) setState(() => stripVersion++);
    if (!next) unawaited(loadAnything());
    final page = await widget.api.orders(cursor: next ? cursor : null);
    if (mounted) {
      setState(() {
        orders = next ? [...orders, ...page.items] : page.items;
        cursor = page.cursor;
      });
    }
  });
  Future<void> cancel(OrderSummary order) async {
    var reason = '';
    final form = GlobalKey<FormState>();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('طلب إلغاء الطلب بالكامل')),
        content: Form(
          key: form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                order.sandbox
                    ? tr(
                        'الطلب ده يشمل كل المحلات. طلب الإلغاء مش تأكيد استرداد فلوس؛ المرتجعات والمبالغ بتتراجع بشكل منفصل.',
                      )
                    : tr(
                        'الإلغاء بيشمل كل المحلات. لو المندوب لسه ما استلمش حاجة، الطلب بيتلغى. لو استلم، طلبك بيروح لخدمة العملاء.',
                      ),
              ),
              const SizedBox(height: 14),
              TextFormField(
                onChanged: (value) {
                  reason = value;
                },
                maxLength: 500,
                decoration: InputDecoration(labelText: tr('سبب الإلغاء')),
                validator: (value) => (value?.trim().isNotEmpty ?? false)
                    ? null
                    : tr('اكتب السبب'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('رجوع')),
          ),
          FilledButton(
            onPressed: () {
              if (form.currentState!.validate()) {
                Navigator.pop(context, true);
              }
            },
            child: Text(tr('إرسال طلب الإلغاء')),
          ),
        ],
      ),
    );
    final value = reason.trim();
    if (confirmed == true && mounted) {
      await work(() async {
        Json? answer;
        try {
          answer = await widget.api.requestCancellation(
            order.id,
            value,
            mutationKey(),
          );
        } finally {
          // Refused or done, the list shows the order as it is now (the shop or support may have been first).
          try {
            final page = await widget.api.orders();
            if (mounted) {
              setState(() {
                orders = page.items;
                cursor = page.cursor;
              });
            }
          } on ApiException {
            // The cancellation's own answer matters more; pulling down reads the list again.
          }
        }
        if (mounted && !order.sandbox) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(cancellationOutcome(answer))));
        }
      });
    }
  }

  /// The requests to list just before [order] (newer than it and not yet listed), or the newest ones before every
  /// order when [order] is null; each request is listed once, in date order with the orders, and follows the filter.
  Iterable<AnythingOrder> anythingBefore(OrderSummary? order) {
    final index = order == null ? -1 : orders.indexOf(order);
    final newer = index < 0 ? null : orders[index].createdAt;
    final older = index <= 0 ? null : orders[index - 1].createdAt;
    return anything.where((request) {
      if (filter != OrderFilter.all && orderGroup(request.status) != filter) {
        return false;
      }
      final at = request.createdAt;
      if (order == null) {
        return orders.isEmpty ||
            (at != null && at.isAfter(orders.first.createdAt));
      }
      if (at == null || !at.isAfter(newer!)) return false;
      return older == null ? false : !at.isAfter(older);
    });
  }

  /// Requests older than the oldest loaded order (or without a date), after the list.
  Iterable<AnythingOrder> anythingAfterAll() => orders.isEmpty
      ? const []
      : anything.where(
          (request) =>
              (filter == OrderFilter.all ||
                  orderGroup(request.status) == filter) &&
              (request.createdAt == null ||
                  !request.createdAt!.isAfter(orders.last.createdAt)),
        );

  /// A «اطلب أي حاجة» request, shaped like the other order cards.
  Widget anythingCard(AnythingOrder request) {
    final first = request.lines.isEmpty ? '' : request.lines.first.text;
    final more = request.lines.length - 1;
    return Card(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: tayarakRedSoft,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Icon(
                    Icons.shopping_basket_outlined,
                    color: tayarakRed,
                    size: 22,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Wrap(
                        spacing: 8,
                        runSpacing: 2,
                        alignment: WrapAlignment.spaceBetween,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            tr('اطلب أي حاجة'),
                            style: const TextStyle(
                              fontSize: 15.5,
                              height: 1.5,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          StatusChip(
                            request.statusLabel,
                            tone: anythingTone(request.status),
                          ),
                        ],
                      ),
                      Text(
                        [
                          if (request.createdAt != null)
                            cairoDay(request.createdAt!),
                          tr('طلب رقم {code}', {'code': request.code}),
                        ].join(' • '),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 13,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            if (first.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  more > 0
                      ? tr('{first} و{n} حاجات تانية', {
                          'first': isolate(first),
                          'n': '$more',
                        })
                      : first,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            const Divider(height: 14),
            Row(
              children: [
                Expanded(
                  child: Text(
                    tr('توصيل {amount}', {'amount': egp(request.feePiasters)}),
                    style: const TextStyle(
                      color: tayarakDeepRed,
                      fontSize: 14,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                FilledButton(
                  style: const ButtonStyle(
                    minimumSize: WidgetStatePropertyAll(Size(64, 40)),
                  ),
                  onPressed: () async {
                    await Navigator.push<void>(
                      context,
                      MaterialPageRoute(
                        settings: withoutFloatingCart,
                        builder: (_) => AnythingOrderScreen(
                          api: widget.api,
                          id: request.id,
                        ),
                      ),
                    );
                    await loadAnything();
                  },
                  child: Text(tr('تفاصيل الطلب')),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget orderCard(OrderSummary order) => Card(
    child: Padding(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: tayarakRedSoft,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(
                  orderStatusIcon(order.status),
                  color: tayarakRed,
                  size: 22,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // The status sits at the far end of the card; a long one moves under the title.
                    Wrap(
                      spacing: 8,
                      runSpacing: 2,
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          order.vendors == 1
                              ? tr('طلب من محل واحد')
                              : tr('طلب من {count} محلات', {
                                  'count': order.vendors,
                                }),
                          style: const TextStyle(
                            fontSize: 15.5,
                            height: 1.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        StatusChip(
                          statusLabel(order.status),
                          tone: statusTone(order.status),
                        ),
                      ],
                    ),
                    Text(
                      tr('{day} • طلب رقم {code}', {
                        'day': cairoDay(order.createdAt),
                        'code': order.code,
                      }),
                      style: const TextStyle(color: tayarakMuted, fontSize: 13),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (order.cancellation != null)
            Text(
              tr('طلب الإلغاء: {status} • مش تأكيد استرداد', {
                'status': statusLabel(order.cancellation!),
              }),
              style: const TextStyle(fontSize: 13),
            ),
          const Divider(height: 14),
          // The price and the two buttons share a line; at large text or on a narrow phone they stack.
          LayoutBuilder(
            builder: (context, box) {
              final compact = const ButtonStyle(
                minimumSize: WidgetStatePropertyAll(Size(64, 40)),
                padding: WidgetStatePropertyAll(
                  EdgeInsets.symmetric(horizontal: 12),
                ),
                textStyle: WidgetStatePropertyAll(
                  TextStyle(
                    fontFamily: 'Cairo',
                    fontSize: 13.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              );
              final price = Text(
                tr('منتجات {amount}', {'amount': egp(order.productsPiasters)}) +
                    (order.sandbox ? tr(' • تجريبي') : ''),
                style: const TextStyle(
                  color: tayarakDeepRed,
                  fontSize: 14,
                  fontWeight: FontWeight.w800,
                ),
              );
              final details = FilledButton(
                style: compact,
                onPressed: () => Navigator.push(
                  context,
                  // A placed order is not the cart: no floating cart button over it (owner, 15 December 2026).
                  MaterialPageRoute<void>(
                    settings: withoutFloatingCart,
                    builder: (_) =>
                        CustomerOrderDetail(api: widget.api, orderId: order.id),
                  ),
                ),
                child: Text(tr('تفاصيل الطلب')),
              );
              final again = OutlinedButton(
                style: compact,
                onPressed: busy
                    ? null
                    : () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) =>
                              ReorderScreen(api: widget.api, orderId: order.id),
                        ),
                      ),
                child: Text(tr('اطلب تاني')),
              );
              final scale = MediaQuery.textScalerOf(context).scale(1);
              if (box.maxWidth >= 330 && scale <= 1.1) {
                return Row(
                  children: [
                    Expanded(child: price),
                    again,
                    const SizedBox(width: 8),
                    details,
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  price,
                  const SizedBox(height: 6),
                  if (scale <= 1.3)
                    Row(
                      children: [
                        Expanded(child: again),
                        const SizedBox(width: 8),
                        Expanded(child: details),
                      ],
                    )
                  else ...[
                    details,
                    again,
                  ],
                ],
              );
            },
          ),
          if (order.cancellable &&
              !const [
                'REQUESTED',
                'PROCESSING',
                'DISPUTED',
              ].contains(order.cancellation))
            TextButton(
              onPressed: busy ? null : () => cancel(order),
              child: Text(tr('طلب إلغاء الطلب بالكامل')),
            ),
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(tr('طلباتي')),
      actions: [
        IconButton(
          tooltip: tr('تحديث الطلبات'),
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: !widget.api.authenticated
        ? sessionLost(context, onSignIn: widget.onSignIn)
        : PageBody(
            onRefresh: load,
            children: [
              stateNotice(),
              if (orders.isEmpty && anything.isEmpty && !busy && error == null)
                EmptyState(
                  icon: Icons.receipt_long_outlined,
                  title: tr('لسه مفيش طلبات في حسابك.'),
                ),
              if (orders.isNotEmpty || anything.isNotEmpty)
                FilterChips<OrderFilter>(
                  value: filter,
                  options: [
                    (OrderFilter.all, tr('الكل')),
                    (OrderFilter.active, tr('جارية')),
                    (OrderFilter.delivered, tr('اتسلّمت')),
                    (OrderFilter.cancelled, tr('اتلغت')),
                  ],
                  onSelected: (value) => setState(() => filter = value),
                ),
              if ((orders.isNotEmpty || anything.isNotEmpty) &&
                  ![
                    ...orders.map((o) => o.status),
                    ...anything.map((o) => o.status),
                  ].any(
                    (status) =>
                        filter == OrderFilter.all ||
                        orderGroup(status) == filter,
                  ))
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 18),
                  child: Text(
                    tr('مفيش طلبات هنا في الصفحات اللي اتحمّلت.'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: tayarakMuted),
                  ),
                ),
              for (final request in anythingBefore(null)) anythingCard(request),
              for (final order in orders) ...[
                for (final request in anythingBefore(order))
                  anythingCard(request),
                if (filter != OrderFilter.all &&
                    orderGroup(order.status) != filter)
                  const SizedBox.shrink()
                else if (order.kind == 'PARCEL')
                  LinkTile(
                    icon: Icons.local_shipping_outlined,
                    title: tr('طرد'),
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        StatusChip(
                          parcelOrderStatusLabel(order.status),
                          tone: switch (order.status) {
                            'DELIVERED' => Tone.success,
                            'CANCELLED' => Tone.neutral,
                            _ => Tone.info,
                          },
                        ),
                        const Icon(Icons.chevron_right, color: tayarakMuted),
                      ],
                    ),
                    subtitle: tr('{day} • رقم {code}', {
                      'day': cairoDay(order.createdAt),
                      'code': order.code,
                    }),
                    onTap: () => openParcel(context, widget.api, order.id),
                  )
                else
                  orderCard(order),
              ],
              // Requests older than every loaded order, once the last page is in.
              if (cursor == null)
                for (final request in anythingAfterAll()) anythingCard(request),
              if (cursor != null)
                OutlinedButton(
                  onPressed: busy ? null : () => load(true),
                  child: Text(tr('طلبات أقدم')),
                ),
            ],
          ),
  );
}

class CustomerOrderDetail extends StatefulWidget {
  const CustomerOrderDetail({
    super.key,
    required this.api,
    required this.orderId,
  });
  final TayarakApi api;
  final String orderId;
  @override
  State<CustomerOrderDetail> createState() => _CustomerOrderDetailState();
}

class _CustomerOrderDetailState extends State<CustomerOrderDetail>
    with ApiWork {
  Json? order;
  int deliveryRefresh = 0, readEpoch = 0;
  late final TayarakApi pageApi;
  late final String? pageActor;
  late final int pageRevision;
  late final String pageOrder;
  Timer? sessionTimer;
  bool get currentPage =>
      identical(widget.api, pageApi) &&
      widget.orderId == pageOrder &&
      widget.api.authenticated &&
      widget.api.identity?.id == pageActor &&
      widget.api.identity?.role == 'CUSTOMER' &&
      widget.api.sessionRevision == pageRevision;
  void clearPrivate() {
    order = null;
    deliveryRefresh = 0;
    readEpoch++;
  }

  @override
  void initState() {
    super.initState();
    pageApi = widget.api;
    pageActor = widget.api.identity?.id;
    pageRevision = widget.api.sessionRevision;
    pageOrder = widget.orderId;
    sessionTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && !currentPage) {
        sessionTimer?.cancel();
        setState(clearPrivate);
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    keepFresh(quietRefresh);
  }

  /// The same read as [load] without the spinner or the empty page. A refused read (signed out, no longer this
  /// customer's order) still clears the private view at once.
  Future<void> quietRefresh() async {
    if (!currentPage || order == null) return;
    final epoch = ++readEpoch;
    try {
      final result = await widget.api.order(pageOrder);
      if (!mounted || !currentPage || epoch != readEpoch || busy) return;
      final changed =
          result['version'] != order?['version'] ||
          result['status'] != order?['status'];
      setState(() {
        order = result;
        if (changed) deliveryRefresh++;
      });
    } on ApiException catch (e) {
      if (mounted && const [401, 403, 404].contains(e.status)) {
        setState(clearPrivate);
      }
    } catch (_) {}
  }

  Future<void> load() => work(() async {
    if (!currentPage) {
      clearPrivate();
      throw ApiException(401, tr('الجلسة أو صفحة الطلب اتغيّرت.'));
    }
    // A failed current-authority read must not leave an older private view.
    order = null;
    final epoch = ++readEpoch, result = await widget.api.order(pageOrder);
    if (!mounted || !currentPage || epoch != readEpoch) {
      clearPrivate();
      throw ApiException(401, tr('الجلسة أو صفحة الطلب اتغيّرت.'));
    }
    if (mounted) {
      setState(() {
        order = result;
        deliveryRefresh++;
      });
    }
  });
  @override
  void dispose() {
    sessionTimer?.cancel();
    clearPrivate();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!currentPage) clearPrivate();
    return buildPage(context);
  }

  Widget buildPage(BuildContext context) {
    final value = order, sandbox = value?['isSandbox'] == true;
    final status = value == null ? null : text(value['status']);
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('تفاصيل الطلب')),
        actions: [
          IconButton(
            tooltip: tr('تحديث التفاصيل'),
            onPressed: busy ? null : load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: !currentPage
          ? sessionLost(context)
          : PageBody(
              onRefresh: load,
              children: [
                stateNotice(),
                if (value != null && status != null) ...[
                  OrderProgress(
                    status: status,
                    pickup: value['fulfilment'] == 'PICKUP',
                  ),
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(
                      tr('طلب رقم {code}', {'code': orderCode(widget.orderId)}),
                      style: const TextStyle(color: tayarakMuted),
                    ),
                  ),
                  // «استلام من المحل»: when and where to collect it, and the map.
                  if (LivePickup.maybe(value['pickup']) case final pickup?)
                    PickupCard(
                      pickup: pickup,
                      orderStatus: status,
                      toPayPiasters: integer(value['productsTotalPiasters']),
                      openMap: openShopMap,
                    ),
                  for (final cancellation in objects(
                    value['cancellations'] ?? [],
                  ))
                    Notice(
                      tr(
                        'متابعة الإلغاء: {status} • مفيش وعد باسترداد تلقائي',
                        {'status': statusLabel(text(cancellation['status']))},
                      ),
                      tone: Tone.warning,
                    ),
                  if (sandbox)
                    DeliveryEntry(
                      api: widget.api,
                      orderId: widget.orderId,
                      refreshToken: deliveryRefresh,
                      onReturned: load,
                    ),
                  if (status == 'DELIVERED')
                    LinkTile(
                      icon: Icons.star_rate_rounded,
                      title: tr('قيّم الطلب'),
                      subtitle: tr('قيّم المحلات والمندوب'),
                      onTap: () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => ReviewOrderScreen(
                            api: widget.api,
                            orderId: widget.orderId,
                          ),
                        ),
                      ),
                    ),
                  if (sandbox && status == 'DELIVERED')
                    LinkTile(
                      icon: Icons.report_problem_outlined,
                      title: tr('بلّغ عن مشكلة'),
                      subtitle: tr('منتج تالف أو ناقص أو غلط'),
                      onTap: () async {
                        await Navigator.push(
                          context,
                          MaterialPageRoute<void>(
                            builder: (_) => ReturnRequestScreen(
                              api: widget.api,
                              orderId: widget.orderId,
                            ),
                          ),
                        );
                        if (mounted) await load();
                      },
                    ),
                  if (sandbox &&
                      const [
                        'PICKING_UP',
                        'OUT_FOR_DELIVERY',
                        'CONFIRMED',
                      ].contains(status))
                    LinkTile(
                      icon: Icons.chat_bubble_outline,
                      title: tr('محادثة المندوب'),
                      subtitle: tr('بعد ما مندوب يقبل الطلب'),
                      onTap: () => chat('rider', tr('محادثة المندوب')),
                    ),
                  const SizedBox(height: 8),
                  for (final child in objects(value['vendorOrders']))
                    branchCard(child, sandbox),
                  const SizedBox(height: 8),
                  // Only the delivery fee: each shop's goods are in its own card above (owner, 15 December 2026).
                  if (value['deliveryFeePiasters'] != null)
                    amountRow(
                      tr('التوصيل'),
                      integer(value['deliveryFeePiasters']),
                      strong: true,
                    ),
                ],
              ],
            ),
    );
  }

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
  Widget branchCard(Json child, bool sandbox) {
    final status = text(child['status']);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: 10,
              runSpacing: 6,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  child['branchLabel'] is String
                      ? child['branchLabel'] as String
                      : tr('محل'),
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                StatusChip(statusLabel(status), tone: statusTone(status)),
              ],
            ),
            const Divider(),
            for (final item in objects(child['items']))
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        '${text(item['productNameSnapshot'])} × ${integer(item['qty'])}',
                      ),
                    ),
                    Text(egp(integer(item['totalPiasters']))),
                  ],
                ),
              ),
            const Divider(),
            amountRow(tr('منتجات المحل'), integer(child['itemTotalPiasters'])),
            if (sandbox)
              Wrap(
                spacing: 8,
                children: [
                  TextButton.icon(
                    onPressed: () =>
                        chat(text(child['id']), tr('محادثة المحل')),
                    icon: const Icon(Icons.chat_bubble_outline),
                    label: Text(tr('محادثة المحل')),
                  ),
                  TextButton.icon(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) => CustomerFundingScreen(
                          api: widget.api,
                          vendorOrderId: text(child['id']),
                        ),
                      ),
                    ),
                    icon: const Icon(Icons.receipt_outlined),
                    label: Text(tr('دفع منتجات المحل')),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

/// Four plain milestones. A cancelled or disputed order shows its state instead
/// of pretending it is still moving forward.
class OrderProgress extends StatelessWidget {
  const OrderProgress({super.key, required this.status, this.pickup = false});
  final String status;

  /// «استلام من المحل»: no road in between, so two milestones: the shop, then collected.
  final bool pickup;
  static List<(String, String)> get steps => [
    ('CONFIRMED', tr('المحلات')),
    ('PICKING_UP', tr('الاستلام')),
    ('OUT_FOR_DELIVERY', tr('في الطريق')),
    ('DELIVERED', tr('وصل')),
  ];
  static List<(String, String)> get pickupSteps => [
    ('CONFIRMED', tr('المحل')),
    ('DELIVERED', tr('استلمته')),
  ];
  @override
  Widget build(BuildContext context) {
    final steps = pickup ? pickupSteps : OrderProgress.steps;
    final at = steps.indexWhere((step) => step.$1 == status);
    final moving = at >= 0 || status == 'PENDING_CONFIRMATION';
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        gradient: const LinearGradient(colors: [tayarakDeepRed, tayarakRed]),
        borderRadius: BorderRadius.circular(22),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            statusLabel(status),
            style: const TextStyle(
              color: Colors.white,
              fontSize: 22,
              fontWeight: FontWeight.w900,
            ),
          ),
          if (moving) ...[
            const SizedBox(height: 14),
            ExcludeSemantics(
              child: Row(
                children: [
                  for (final (index, step) in steps.indexed)
                    Expanded(
                      child: Column(
                        children: [
                          Container(
                            height: 6,
                            margin: const EdgeInsets.symmetric(horizontal: 3),
                            decoration: BoxDecoration(
                              color: index <= at
                                  ? tayarakGold
                                  : const Color(0x55FFFFFF),
                              borderRadius: BorderRadius.circular(9),
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            step.$2,
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

extension on String {
  String? get nullIfEmpty => isEmpty ? null : this;
}

/// The line under a shop's name: its branch and rating, and when it opens if it is shut now.
/// A shop in the list: its kind, name, whether it is open and its rating, in one calm card.
class ShopCard extends StatelessWidget {
  const ShopCard({
    super.key,
    required this.branch,
    required this.onTap,
    this.api,
  });
  final Branch branch;
  final VoidCallback onTap;

  /// Shows the shop's logo when given; the category icon otherwise.
  final TayarakApi? api;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Ink(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: tayarakLine),
          ),
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              if (api != null && branch.logo != null)
                ShopLogo(
                  api: api!,
                  branch: branch,
                  fallback: categoryIcon(branch.category),
                  size: 56,
                )
              else
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: tayarakRedSoft,
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Icon(
                    categoryIcon(branch.category),
                    color: tayarakRed,
                    size: 28,
                  ),
                ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      branch.vendorName,
                      style: const TextStyle(
                        fontSize: 16.5,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 2),
                    RatingLine(rating: branch.rating),
                    if (shopSubtitle(branch) != null)
                      Text(
                        shopSubtitle(branch)!,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: tayarakMuted),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              StatusChip(
                branch.openNow ? tr('مفتوح') : tr('مقفول'),
                tone: branch.openNow ? Tone.success : Tone.neutral,
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

/// The shop's stars beside its name, before the customer opens it (owner, 2026-12-17): «★ 4.5 (12)», or
/// «★ جديد» while nobody has rated it yet.
class RatingLine extends StatelessWidget {
  const RatingLine({super.key, required this.rating, this.size = 14});
  final RatingSummary? rating;
  final double size;
  @override
  Widget build(BuildContext context) {
    final r = rating;
    final rated = r != null && r.count > 0;
    return Semantics(
      label: rated
          ? tr('تقييم {average} من 5، {count} تقييم', {
              'average': r.average!.toStringAsFixed(1),
              'count': '${r.count}',
            })
          : tr('لسه مفيش تقييمات'),
      excludeSemantics: true,
      // One run of text, so very large text wraps instead of overflowing.
      child: Text.rich(
        TextSpan(
          children: [
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: Icon(
                Icons.star_rounded,
                color: warningInk,
                size: size + 4,
              ),
            ),
            TextSpan(
              text: rated
                  ? ' ${r.average!.toStringAsFixed(1)}'
                  : ' ${tr('جديد')}',
              style: TextStyle(fontSize: size, fontWeight: FontWeight.w900),
            ),
            if (rated)
              TextSpan(
                text: ' (${r.count})',
                style: TextStyle(fontSize: size - 1, color: tayarakMuted),
              ),
          ],
        ),
      ),
    );
  }
}

String? shopSubtitle(Branch branch) {
  final label = [if (branch.label != branch.vendorName) branch.label]
      .join(' • ')
      .nullIfEmpty;
  final closed = branch.closedLine();
  if (closed == null) return label;
  return label == null ? closed : '$label\n$closed';
}
