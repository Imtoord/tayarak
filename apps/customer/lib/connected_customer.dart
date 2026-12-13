import 'dart:async';

import 'package:flutter/semantics.dart';

import 'package:tayarak_api/delivery_screen.dart';

import 'customer_anything.dart';
import 'customer_addresses.dart';
import 'customer_quote_preview.dart';
import 'customer_ride.dart';
import 'customer_design.dart';
import 'pharmacy_code.dart';

import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/customer_funding_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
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
import 'package:tayarak_api/tracking_screen.dart';

import 'cart_store.dart';
import 'cart_ui.dart';
import 'product_options.dart';
import 'saved_area.dart';
import 'legal_links.dart';
import 'parcel_photo.dart';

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
Widget cartButton(
  BuildContext context,
  TayarakApi api, {
  VoidCallback? onReturn,
  GlobalKey? target,
}) => CartIconButton(
  api: api,
  target: target,
  onOpen: () async {
    await Navigator.push(
      context,
      MaterialPageRoute<void>(builder: (_) => CustomerCart(api: api)),
    );
    if (context.mounted) {
      await CartStore.of(api).load();
      onReturn?.call();
    }
  },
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

Future<void> openNotifications(BuildContext context, TayarakApi api) =>
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => NotificationsScreen(
          api: api,
          onOrder: (context, id) => Navigator.push<void>(
            context,
            MaterialPageRoute(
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
                  builder: (_) => CustomerLiveOrdersScreen(api: api),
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
    this.onSignedOut,
  });
  final TayarakApi api;
  final VoidCallback? onSignedOut;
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
      22,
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
            loadRides();
          },
        )
      else ...[
        const SizedBox(height: 10),
        // His screen: who you are, then the rows he draws, in his order. Our own rows follow underneath
        // under their own small heading, because each of them does a job his drawing does not have.
        ProfileBlock(api: widget.api),
        const SizedBox(height: 10),
        LinkTile(
          icon: Icons.manage_accounts_outlined,
          title: tr('بياناتي الشخصية'),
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
        LinkTile(
          icon: Icons.place_outlined,
          title: tr('عناويني المحفوظة'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CustomerAddresses(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.credit_card_outlined,
          title: tr('طرق الدفع'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(builder: (_) => PaymentMethodsScreen()),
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
        const SizedBox(height: 6),
        GroupHeading(tr('طلباتك وحسابك')),
        const SizedBox(height: 6),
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
              builder: (_) => CustomerLiveOrdersScreen(api: widget.api),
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
          subtitle: tr('رسايلك مع المندوب والمحلات'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => ChatInboxScreen(api: widget.api),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.settings_outlined,
          title: tr('الإعدادات'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(builder: (_) => const SettingsScreen()),
          ),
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
      if (TayarakApi.demoMode)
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

/// The board's chip: a chosen chip is solid brand red with white type, and its label sits on that
/// red so a colour check measures the pair the eye sees. No material tick: his sheets do not draw one.
Widget boardChip(
  String label, {
  required bool selected,
  required VoidCallback onTap,
}) => ChoiceChip(
  label: ColoredBox(
    color: selected ? tayarakRed : Colors.white,
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 2),
      child: Text(
        label,
        style: TextStyle(
          color: selected ? Colors.white : tayarakInk,
          fontSize: 14.5,
          fontWeight: FontWeight.w800,
        ),
      ),
    ),
  ),
  selected: selected,
  showCheckmark: false,
  backgroundColor: Colors.white,
  selectedColor: tayarakRed,
  side: const BorderSide(color: tayarakLine),
  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
  onSelected: (_) => onTap(),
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
      appBar: AppBar(
        title: Text(tr('محلات طيارك')),
        actions: [cartButton(context, widget.api)],
      ),
      bottomNavigationBar: widget.api.authenticated
          ? CartBar(
              api: widget.api,
              onOpen: () async {
                await Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) => CustomerCart(api: widget.api),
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
                DropdownButtonFormField<String>(
                  key: ValueKey('$regionId-$busy-$regionPick'),
                  initialValue: regionId,
                  isExpanded: true,
                  decoration: InputDecoration(
                    labelText: tr('منطقة الخدمة'),
                    prefixIcon: Icon(Icons.location_on, color: tayarakRed),
                  ),
                  items: regions
                      .map(
                        (r) =>
                            DropdownMenuItem(value: r.id, child: Text(r.name)),
                      )
                      .toList(),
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
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: [
                          for (final option in [
                            (null, tr('الكل')),
                            ('RESTAURANT', tr('مطاعم')),
                            ('GROCERY', tr('سوبر ماركت')),
                            ('BAKERY', tr('مخابز')),
                            ('OTHER', tr('متنوع')),
                          ])
                            Padding(
                              padding: const EdgeInsetsDirectional.only(end: 8),
                              child: boardChip(
                                option.$2,
                                selected: category == option.$1,
                                onTap: () =>
                                    setState(() => category = option.$1),
                              ),
                            ),
                        ],
                      ),
                    ),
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

  /// The chosen category chip; null is «الكل», which shows one continuous grid.
  String? activeSection;
  final TextEditingController searchField = TextEditingController();
  String query = '';
  late final favorites = FavoriteSet(widget.api);
  late final store = CartStore.of(widget.api);
  final cartIcon = GlobalKey(debugLabel: 'cart icon');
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

  /// What the card may do with one product: the shop must be open, and the product must be in stock.
  bool canAdd(Product product) => canOrder && product.available;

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
          to: cartIcon,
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
      MaterialPageRoute<void>(builder: (_) => CustomerCart(api: widget.api)),
    );
    if (mounted) await store.load();
  }

  Future<void> showProduct(Product product) {
    // Kept on the phone only, for «شفتها قريب» on the home (F10.1).
    unawaited(RecentlyViewed.of(widget.api).add(product, widget.branch));
    return _productSheet(product);
  }

  Future<void> _productSheet(Product product) => showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheet) {
      var pick = 1;
      // Sizes and add-ons: the first available size is chosen, no add-ons.
      var chosen = defaultChoice(product);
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
                      aspectRatio: 4 / 3,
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
                            !canOrder || choiceProblem(product, chosen) != null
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

  Widget productCard(Product product) {
    final qty = store.productQty(product.id);
    final picture = pictures[product.id] ??= GlobalKey();
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: () => showProduct(product),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Row(
            children: [
              ClipRRect(
                key: picture,
                borderRadius: BorderRadius.circular(14),
                child: SizedBox.square(
                  dimension: 72,
                  child: ProductPicture(
                    api: widget.api,
                    imageId: product.imageId,
                    imageUrl: product.imageUrl,
                    thumbUrl: product.thumbUrl,
                    name: product.name,
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      product.name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 15,
                        height: 1.35,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      product.hasOptions
                          ? tr('من {amount}', {
                              'amount': egp(product.fromPiasters),
                            })
                          : egp(product.piasters),
                      // A shut shop still shows its prices so they can be compared, but not in the colour
                      // that means "act on this": the price steps back with the buttons.
                      style: TextStyle(
                        color: widget.branch.openNow
                            ? tayarakDeepRed
                            : tayarakMuted,
                        fontSize: 14.5,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              if (product.hasOptions)
                SizedBox(
                  width: 128,
                  child: FilledButton.icon(
                    key: ValueKey('choose-${product.id}'),
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    onPressed: canAdd(product)
                        ? () => showProduct(product)
                        : null,
                    icon: const Icon(Icons.tune, size: 20),
                    label: FittedBox(
                      child: Text(
                        qty > 0
                            ? tr('في السلة {count} • ضيف تاني', {'count': qty})
                            : tr('اختار وضيف'),
                        style: const TextStyle(fontWeight: FontWeight.w900),
                      ),
                    ),
                  ),
                )
              else if (!product.available)
                FilledButton(
                  key: ValueKey('sold-out-${product.id}'),
                  onPressed: null,
                  child: FittedBox(
                    child: Text(
                      tr('خلص من المخزون'),
                      style: const TextStyle(fontWeight: FontWeight.w900),
                    ),
                  ),
                )
              else
                QtyStepper(
                  qty: qty,
                  name: product.name,
                  square: true,
                  enabled: canOrder,
                  addTooltip: tr('إضافة {name} للسلة', {'name': product.name}),
                  onSet: (value) => setQty(product, value),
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
              backed: true,
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: CartIconButton(
                api: widget.api,
                target: cartIcon,
                onOpen: openCart,
              ),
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
                // The bar is 59 high plus its 12 margin; 96 under the content plus the device's
                // own safe area keeps the last card fully scrollable above it.
                bottomInset: 96 + MediaQuery.paddingOf(context).bottom,
                children: [
                  shopHeader(),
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

  Widget shopHeader() => Container(
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: const Color(0xFFFFFFFF),
      borderRadius: BorderRadius.circular(18),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            CircleAvatar(
              radius: 24,
              backgroundColor: Colors.white,
              child: Icon(
                categoryIcon(widget.branch.category),
                color: tayarakRed,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // The shop's name is already the page title above; the card
                  // carries the branch and nothing the header repeats.
                  ShopCover(api: widget.api, branch: widget.branch),
                  Text(
                    widget.branch.label,
                    style: const TextStyle(color: tayarakMuted),
                  ),
                ],
              ),
            ),
            StatusChip(
              widget.branch.openNow ? tr('مفتوح') : tr('مقفول'),
              tone: widget.branch.openNow ? Tone.success : Tone.neutral,
            ),
          ],
        ),
        // One line, across the card's own width: inside the narrow column the time broke onto a
        // line of its own, which read as two separate statements.
        if (!widget.branch.openNow && widget.branch.closedLine() != null)
          Padding(
            padding: const EdgeInsetsDirectional.only(top: 8),
            child: Text(
              widget.branch.closedLine()!,
              style: const TextStyle(
                color: tayarakMuted,
                fontSize: 13,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        const SizedBox(height: 4),
        if ((widget.branch.rating?.count ?? 0) == 0)
          Material(
            color: Colors.white,
            borderRadius: BorderRadius.circular(14),
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => ShopReviewsScreen(
                    api: widget.api,
                    branchId: widget.branch.id,
                    title: widget.branch.vendorName,
                  ),
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 10,
                ),
                child: Row(
                  children: [
                    const Icon(
                      Icons.star_rate_rounded,
                      size: 18,
                      color: Color(0xFFB27A00),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        tr('مفيش تقييمات لسه — كن أول واحد يقيّم المحل'),
                        style: const TextStyle(
                          fontSize: 13,
                          color: tayarakMuted,
                        ),
                      ),
                    ),
                    const Icon(
                      Icons.chevron_left,
                      size: 18,
                      color: tayarakMuted,
                    ),
                  ],
                ),
              ),
            ),
          )
        else
          LinkTile(
            icon: Icons.star_rate_rounded,
            title: tr('تقييمات المحل'),
            subtitle: widget.branch.rating?.label ?? tr('شوف آراء العملاء'),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute<void>(
                builder: (_) => ShopReviewsScreen(
                  api: widget.api,
                  branchId: widget.branch.id,
                  title: widget.branch.vendorName,
                ),
              ),
            ),
          ),
      ],
    ),
  );

  Widget productGrid() {
    final groups = productSections(products);
    final sections = <String>[
      for (final group in groups)
        if (group.section != null) group.section!,
    ];
    // The shop's own search: a shop with two hundred products cannot be crossed on chips alone.
    final needle = query.trim();
    final matched = needle.isEmpty
        ? products
        : <Product>[
            for (final product in products)
              if (product.name.contains(needle) ||
                  (product.section ?? '').contains(needle))
                product,
          ];
    final shown = activeSection == null
        ? matched
        : <Product>[
            for (final product in matched)
              if (product.section == activeSection) product,
          ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 12),
        TextField(
          controller: searchField,
          onChanged: (value) => setState(() => query = value),
          textInputAction: TextInputAction.search,
          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
          decoration: InputDecoration(
            hintText: tr('ابحث في منتجات المحل'),
            hintStyle: const TextStyle(
              fontSize: 15,
              fontWeight: FontWeight.w500,
              color: tayarakMuted,
            ),
            prefixIcon: const Icon(
              Icons.search_rounded,
              size: 22,
              color: tayarakMuted,
            ),
            filled: true,
            fillColor: Colors.white,
            contentPadding: const EdgeInsets.symmetric(vertical: 15),
          ),
        ),
        if (sections.isNotEmpty) ...[
          const SizedBox(height: 12),
          sectionChips(sections),
        ],
        const SizedBox(height: 12),
        if (shown.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 32),
            child: Text(
              needle.isEmpty
                  ? tr('مفيش منتجات في القسم ده.')
                  : tr('مفيش نتائج للبحث ده.'),
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 14, color: tayarakMuted),
            ),
          )
        else
          Column(
            children: [
              for (var i = 0; i < shown.length; i++) ...[
                productCard(shown[i]),
                if (i < shown.length - 1)
                  const Divider(height: 1, thickness: 1, color: tayarakLine),
              ],
            ],
          ),
      ],
    );
  }

  Widget sectionChips(List<String> sections) => SizedBox(
    height: 44,
    child: ListView(
      scrollDirection: Axis.horizontal,
      children: [
        for (final section in <String?>[null, ...sections])
          Padding(
            padding: const EdgeInsetsDirectional.only(end: 8),
            child: boardChip(
              section ?? tr('الكل'),
              selected: activeSection == section,
              onTap: () => setState(() => activeSection = section),
            ),
          ),
      ],
    ),
  );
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
                    color: const Color(0xFFF3ECEA),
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
    color: Color(0xFFF8F9FC),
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
                  color: const Color(0xFFF8F9FC),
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
  const CustomerCart({super.key, required this.api});
  final TayarakApi api;
  @override
  State<CustomerCart> createState() => _CustomerCartState();
}

class _CustomerCartState extends State<CustomerCart> with ApiWork {
  late final store = CartStore.of(widget.api);
  Cart? get cart => store.cart;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  /// Real cash-on-delivery orders are open in the cart's region (roadmap F3i).
  bool live = false;
  Future<void> load() => work(() async {
    final value = await widget.api.cart();
    final region = value.regionId;
    final open = region != null && await widget.api.liveRegion(region);
    store.replace(value);
    if (mounted) setState(() => live = open);
  });

  Future<void> reviewDelivery() async {
    final api = widget.api, epoch = widget.api.sessionRevision;
    if (live && cart != null) {
      final placed = await Navigator.of(context).push<String>(
        MaterialPageRoute(
          builder: (_) => LiveCheckoutScreen(
            api: api,
            cart: cart!,
            addAddress: (context) => Navigator.push<String>(
              context,
              MaterialPageRoute(builder: (_) => AddressForm(api: api)),
            ),
          ),
        ),
      );
      if (!mounted) return;
      await load();
      if (placed != null && mounted && api.sessionRevision == epoch) {
        await Navigator.of(context).push<void>(
          MaterialPageRoute(builder: (_) => CustomerLiveOrdersScreen(api: api)),
        );
      }
      return;
    }
    final created = await Navigator.of(context).push<SandboxCheckoutReceipt>(
      MaterialPageRoute(builder: (_) => CustomerQuotePreview(api: api)),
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

  /// Empties a whole shop, or the basket, with one message and one undo.
  void removeGroup(List<CartLine> lines) {
    if (lines.isEmpty) return;
    final before = {for (final line in lines) line.key: store.qtyOf(line.key)};
    for (final line in lines) {
      store.setQty(line.key, 0);
    }
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(
            lines.length == 1
                ? tr('شلنا {name} من السلة', {'name': lines.first.name})
                : tr('شلنا {count} منتجات من السلة', {'count': lines.length}),
          ),
          action: SnackBarAction(
            label: tr('تراجع'),
            onPressed: () {
              for (final entry in before.entries) {
                store.setQty(entry.key, entry.value);
              }
            },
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
        final pharmacy = cart?.pharmacy ?? const <PharmacyGroup>[];
        final filled =
            (groups.isNotEmpty || pharmacy.isNotEmpty) && cart != null;
        // A pharmacy in the basket is a merchant like a shop, and its items are items: the line above the cards
        // counts what is really in the basket, not only the catalogue.
        final merchants = groups.length + pharmacy.length;
        final units =
            store.count +
            pharmacy.fold<int>(
              0,
              (sum, invoice) =>
                  sum + invoice.lines.fold<int>(0, (n, line) => n + line.qty),
            );
        return Scaffold(
          appBar: AppBar(
            title: Text(
              merchants == 1
                  ? tr('السلة ({count} محل)', {'count': merchants})
                  : tr('السلة ({count} محلات)', {'count': merchants}),
            ),
            actions: [
              // The pharmacy code lived only inside the empty state, so a basket with anything in it
              // never offered it. It stays in the header now, empty or full.
              IconButton(
                tooltip: tr('كود صيدلية'),
                onPressed: busy
                    ? null
                    : () => Navigator.of(context).push<void>(
                        MaterialPageRoute(
                          builder: (_) => PharmacyCodeScreen(
                            api: widget.api,
                            onAdded: load,
                          ),
                        ),
                      ),
                icon: const Icon(Icons.redeem_outlined),
              ),
              IconButton(
                tooltip: tr('تحديث السلة'),
                onPressed: busy ? null : load,
                icon: const Icon(Icons.refresh),
              ),
              // A pharmacy's lines are written by the pharmacy, so they cannot be emptied here;
              // the bin says so rather than emptying half the basket.
              IconButton(
                tooltip: pharmacy.isEmpty
                    ? tr('فضّي السلة')
                    : tr('أصناف الصيدلية بيحددها الصيدلي'),
                onPressed: busy || groups.isEmpty || pharmacy.isNotEmpty
                    ? null
                    : () => removeGroup([
                        for (final group in groups.values) ...group,
                      ]),
                icon: const Icon(Icons.delete_outline),
              ),
            ],
          ),
          bottomNavigationBar: widget.api.authenticated && filled
              ? summary()
              : null,
          body: !widget.api.authenticated
              ? sessionLost(context)
              : PageBody(
                  // The summary sits over the list; without this the last shop hides behind it.
                  bottomInset: 260 + MediaQuery.paddingOf(context).bottom,
                  children: [
                    stateNotice(),
                    if (error != null)
                      OutlinedButton(
                        onPressed: busy ? null : load,
                        child: Text(tr('تحديث السلة قبل المحاولة')),
                      ),
                    if (groups.isEmpty &&
                        pharmacy.isEmpty &&
                        !busy &&
                        error == null)
                      EmptyState(
                        icon: Icons.shopping_bag_outlined,
                        title: tr('السلة لسه فاضية'),
                        message: tr('ضيف احتياجاتك من أي عدد محلات في منطقتك.'),
                        action: FilledButton.icon(
                          onPressed: () => Navigator.maybePop(context),
                          icon: const Icon(Icons.storefront_outlined),
                          label: Text(tr('تصفح المحلات')),
                        ),
                      ),
                    if (filled)
                      Text(
                        merchants == 1
                            ? tr('{count} منتجات من محل واحد', {'count': units})
                            : tr(
                                '{count} منتجات من {shops} محلات، في طلب واحد ومندوب واحد',
                                {'count': units, 'shops': merchants},
                              ),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    for (var i = 0; i < groups.length; i++) ...[
                      shopCard(groups.values.elementAt(i)),
                      if (i < groups.length - 1)
                        const Divider(height: 1, color: tayarakLine),
                    ],
                    for (final invoice in pharmacy) pharmacyCard(invoice),
                    // The header carries the pharmacy code now, so the empty state does not repeat it.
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

  Future<void> openPharmacyCode() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => PharmacyCodeScreen(api: widget.api, onAdded: load),
      ),
    );
    if (mounted) await load();
  }

  /// A pharmacy's invoice lines: its own words, its own prices, and the prescription behind them.
  Widget pharmacyCard(PharmacyGroup invoice) => Container(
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
          color: const Color(0xFFF7F2F4),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              const Icon(
                Icons.local_pharmacy_outlined,
                color: Color(0xFF1F7A4D),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  invoice.pharmacyName,
                  style: const TextStyle(
                    fontSize: 16.5,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
              if (invoice.needsPrescription)
                StatusChip(tr('بروشتة'), tone: Tone.success),
            ],
          ),
        ),
        for (final line in invoice.lines)
          ListTile(
            title: Text(line.name),
            subtitle: line.substituteFor == null
                ? null
                : Text(tr('بديل عن {name}', {'name': line.substituteFor!})),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (line.qty > 1) ...[
                  Text(
                    tr('×{qty}', {'qty': line.qty}),
                    style: const TextStyle(
                      color: tayarakMuted,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(width: 8),
                ],
                Text(
                  tr('{price} جنيه', {
                    'price': (line.unitPiasters / 100).toStringAsFixed(2),
                  }),
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              ],
            ),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 4, 14, 12),
          child: Text(
            tr('إجمالي الصيدلية {total} جنيه', {
              'total': (invoice.totalPiasters / 100).toStringAsFixed(2),
            }),
            style: const TextStyle(
              color: tayarakMuted,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    ),
  );

  Widget shopCard(List<CartLine> lines) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 6),
          child: Row(
            children: [
              const Icon(Icons.storefront_outlined, color: tayarakRed),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  lines.first.branchLabel == lines.first.vendorName
                      ? lines.first.vendorName
                      : '${lines.first.vendorName} • ${lines.first.branchLabel}',
                  style: const TextStyle(
                    fontSize: 16.5,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
              if (!lines.first.branchOpenNow)
                StatusChip(tr('مقفول دلوقتي'), tone: Tone.warning),
              IconButton(
                tooltip: tr('شيل محل {name} من السلة', {
                  'name': lines.first.vendorName,
                }),
                onPressed: busy ? null : () => removeGroup(lines),
                icon: const Icon(Icons.delete_outline, color: tayarakRed),
              ),
            ],
          ),
        ),
        for (final line in lines) cartLine(line),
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
                  pale: true,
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
              amountRow(tr('الإجمالي'), store.total, strong: true),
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

  Widget filterChips() => Padding(
    padding: const EdgeInsets.only(bottom: 6),
    child: Wrap(
      spacing: 8,
      runSpacing: 6,
      children: [
        for (final (value, label) in [
          (OrderFilter.all, tr('الكل')),
          (OrderFilter.active, tr('جارية')),
          (OrderFilter.delivered, tr('اتسلّمت')),
          (OrderFilter.cancelled, tr('اتلغت')),
        ])
          ChoiceChip(
            label: Text(label),
            selected: filter == value,
            showCheckmark: false,
            selectedColor: tayarakRed,
            labelStyle: TextStyle(
              color: filter == value ? Colors.white : tayarakInk,
              fontWeight: FontWeight.w800,
            ),
            onSelected: (_) => setState(() => filter = value),
          ),
      ],
    ),
  );

  Widget orderCard(OrderSummary order) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: const Color(0xFFFCE8ED),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(orderStatusIcon(order.status), color: tayarakRed),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      order.vendors == 1
                          ? tr('طلب من محل واحد')
                          : tr('طلب من {count} محلات', {
                              'count': order.vendors,
                            }),
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      tr('{day} • طلب رقم {code}', {
                        'day': cairoDay(order.createdAt),
                        'code': order.code,
                      }),
                      style: const TextStyle(color: tayarakMuted),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 10,
            runSpacing: 6,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              StatusChip(
                statusLabel(order.status),
                tone: statusTone(order.status),
              ),
              Text(
                tr('منتجات {amount}', {'amount': egp(order.productsPiasters)}) +
                    (order.sandbox ? tr(' • تجريبي') : ''),
                style: const TextStyle(
                  color: tayarakDeepRed,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
          if (order.cancellation != null)
            Text(
              tr('طلب الإلغاء: {status} • مش تأكيد استرداد', {
                'status': statusLabel(order.cancellation!),
              }),
            ),
          const SizedBox(height: 10),
          // Two buttons side by side; at large text they stack so neither is cut.
          LayoutBuilder(
            builder: (context, box) {
              final details = FilledButton(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) =>
                        CustomerOrderDetail(api: widget.api, orderId: order.id),
                  ),
                ),
                child: Text(
                  tr('تفاصيل الطلب وكل المحلات'),
                  textAlign: TextAlign.center,
                ),
              );
              final again = OutlinedButton.icon(
                onPressed: busy
                    ? null
                    : () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) =>
                              ReorderScreen(api: widget.api, orderId: order.id),
                        ),
                      ),
                icon: const Icon(Icons.replay_rounded),
                label: Text(tr('اطلب تاني')),
              );
              final wide =
                  box.maxWidth >= 300 &&
                  MediaQuery.textScalerOf(context).scale(1) <= 1.3;
              return wide
                  ? Row(
                      children: [
                        Expanded(flex: 3, child: details),
                        const SizedBox(width: 8),
                        Expanded(flex: 2, child: again),
                      ],
                    )
                  : Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [details, const SizedBox(height: 8), again],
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
              AnythingOrdersStrip(key: ValueKey(stripVersion), api: widget.api),
              if (orders.isEmpty && !busy && error == null)
                EmptyState(
                  icon: Icons.receipt_long_outlined,
                  title: tr('لسه مفيش طلبات في حسابك.'),
                ),
              if (orders.isNotEmpty) filterChips(),
              if (orders.isNotEmpty &&
                  !orders.any(
                    (o) =>
                        filter == OrderFilter.all ||
                        orderGroup(o.status) == filter,
                  ))
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 18),
                  child: Text(
                    tr('مفيش طلبات هنا في الصفحات اللي اتحمّلت.'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: tayarakMuted),
                  ),
                ),
              for (final order in orders)
                if (filter != OrderFilter.all &&
                    orderGroup(order.status) != filter)
                  const SizedBox.shrink()
                else if (order.kind == 'PARCEL')
                  LinkTile(
                    icon: Icons.local_shipping_outlined,
                    title: tr('طرد • {status}', {
                      'status': parcelOrderStatusLabel(order.status),
                    }),
                    subtitle: tr('{day} • رقم {code}', {
                      'day': cairoDay(order.createdAt),
                      'code': order.code,
                    }),
                    onTap: () => openParcel(context, widget.api, order.id),
                  )
                else
                  orderCard(order),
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

  /// The tracking endpoint's own arrival estimate, asked for only while a Rider carries the order.
  DateTime? etaAt;
  bool etaLive = false;

  void clearPrivate() {
    order = null;
    deliveryRefresh = 0;
    etaAt = null;
    etaLive = false;
    readEpoch++;
  }

  /// The arrival the tracking endpoint computes, read only while a Rider carries the order. A refused or failed
  /// read leaves the row without a time rather than with an old one.
  Future<void> readEta(Map order) async {
    final status = text(order['status']);
    final carried =
        order['riderAssigned'] == true ||
        const ['PICKING_UP', 'OUT_FOR_DELIVERY'].contains(status);
    if (!carried) {
      if (etaAt != null && mounted) {
        setState(() {
          etaAt = null;
          etaLive = false;
        });
      }
      return;
    }
    try {
      final view = OrderTrackingView.fromJson(
        await widget.api.orderTracking(widget.orderId),
      );
      if (!mounted || !currentPage) return;
      setState(() {
        etaAt = view.arrivesAt;
        etaLive = view.liveEta;
      });
    } catch (_) {
      if (!mounted || !currentPage) return;
      setState(() {
        etaAt = null;
        etaLive = false;
      });
    }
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
      unawaited(readEta(result));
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
      unawaited(readEta(result));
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
                  OrderHeader(status: status, code: orderCode(widget.orderId)),
                  if (OrderTimeline.holds(status))
                    Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: OrderTimeline(
                        status: status,
                        placedAt: stamp(value['createdAt']),
                        receivedAt: stamp(value['receivedConfirmedAt']),
                      ),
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
                  if (const [
                    'CONFIRMED',
                    'PICKING_UP',
                    'OUT_FOR_DELIVERY',
                  ].contains(status))
                    TrackingPanel(
                      riderAssigned: value['riderAssigned'] == true,
                      onOpen: () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => OrderTrackingScreen(
                            api: widget.api,
                            orderId: widget.orderId,
                          ),
                        ),
                      ),
                    ),
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: ArrivalRow(etaAt: etaAt, etaLive: etaLive),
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
                  LinkTile(
                    icon: Icons.support_agent,
                    title: tr('محتاج مساعدة في الطلب؟'),
                    subtitle: tr('اكتب لطيارك والرد هيوصلك هنا'),
                    onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) => SupportRequestScreen(
                          api: widget.api,
                          orderId: widget.orderId,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  for (final child in objects(value['vendorOrders']))
                    branchCard(child, sandbox),
                  const SizedBox(height: 8),
                  amountRow(
                    tr('كل المنتجات'),
                    integer(value['productsTotalPiasters']),
                    strong: value['deliveryFeePiasters'] == null,
                  ),
                  if (value['deliveryFeePiasters'] != null) ...[
                    amountRow(
                      tr('التوصيل'),
                      integer(value['deliveryFeePiasters']),
                    ),
                    amountRow(
                      tr('إجمالي الطلب'),
                      integer(
                        integer(value['productsTotalPiasters']) +
                            integer(value['deliveryFeePiasters']),
                      ),
                      strong: true,
                    ),
                  ],
                  Text(
                    tr(
                      'الأرقام دي المحفوظة في الطلب، ومش تأكيد دفع أو استرداد.',
                    ),
                    style: TextStyle(color: tayarakMuted),
                  ),
                ],
              ],
            ),
    );
  }

  void chat(String channel, String title) => Navigator.push<void>(
    context,
    MaterialPageRoute(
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
/// A stamp the API sent, or nothing when it did not send one.
DateTime? stamp(Object? value) =>
    value is String ? DateTime.tryParse(value) : null;

/// A stage's time, the way people say it.
String clockOn(DateTime instant) {
  final local = cairoClock(instant),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  return tr('{time} {period}', {
    'time': '$hour:${local.minute.toString().padLeft(2, '0')}',
    'period': local.hour < 12 ? tr('ص') : tr('م'),
  });
}

/// The order's status and its number. The stages are drawn below it, the way his sheet draws them.
class OrderHeader extends StatelessWidget {
  const OrderHeader({super.key, required this.status, required this.code});
  final String status, code;
  @override
  Widget build(BuildContext context) => Container(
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
        const SizedBox(height: 6),
        Text(
          tr('طلب رقم {code}', {'code': code}),
          style: const TextStyle(
            color: Color(0xD9FFFFFF),
            fontSize: 14,
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    ),
  );
}

/// His four stages down the screen: a dot and a line per stage, the time beside the stages the system recorded one
/// for, and no time on the rest. One short line names the stages that happened with no time recorded, so a missing
/// time is said once instead of a dash beside every stage.
class OrderTimeline extends StatelessWidget {
  const OrderTimeline({
    super.key,
    required this.status,
    this.placedAt,
    this.receivedAt,
  });
  final String status;
  final DateTime? placedAt, receivedAt;

  /// The stage the order stands on: 0 placed, 1 preparing, 2 on the way, 3 delivered, 4 when all are behind it.
  static int stageOf(String status) => switch (status) {
    'PENDING_CONFIRMATION' => 0,
    'CONFIRMED' => 1,
    'PICKING_UP' || 'OUT_FOR_DELIVERY' => 2,
    'DELIVERED' => 4,
    _ => -1,
  };

  /// An order that is still moving through the stages has a timeline; a cancelled or disputed one does not.
  static bool holds(String status) => stageOf(status) >= 0;

  @override
  Widget build(BuildContext context) {
    final at = stageOf(status);
    final labels = [
      tr('تم تأكيد الطلب'),
      tr('جار تجهيز الطلب'),
      tr('الطيار في الطريق'),
      tr('تم التوصيل'),
    ];
    final times = <DateTime?>[placedAt, null, null, receivedAt];
    final missing = [
      for (var i = 0; i < labels.length; i++)
        if (i < at && times[i] == null) labels[i],
    ];
    return Card(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < labels.length; i++)
              SizedBox(
                height: 46,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(
                      width: 26,
                      child: Column(
                        children: [
                          _dot(done: i < at, current: i == at),
                          if (i < labels.length - 1)
                            Expanded(
                              child: Container(
                                width: 2,
                                color: i < at ? tayarakRed : tayarakLine,
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                labels[i],
                                style: TextStyle(
                                  fontSize: 15,
                                  fontWeight: i == at
                                      ? FontWeight.w900
                                      : FontWeight.w700,
                                  color: i <= at ? tayarakInk : tayarakMuted,
                                ),
                              ),
                            ),
                            if (i < at && times[i] != null)
                              Text(
                                clockOn(times[i]!),
                                style: const TextStyle(
                                  fontSize: 13,
                                  color: tayarakMuted,
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            if (missing.isNotEmpty)
              Text(
                tr('مفيش وقت مسجل في النظام للخطوات دي: {steps}.', {
                  'steps': joinNames(missing),
                }),
                style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
              ),
          ],
        ),
      ),
    );
  }

  Widget _dot({required bool done, required bool current}) => Container(
    width: 20,
    height: 20,
    decoration: BoxDecoration(
      shape: BoxShape.circle,
      color: done
          ? tayarakRed
          : current
          ? tayarakGold
          : Colors.transparent,
      border: Border.all(
        color: done
            ? tayarakRed
            : current
            ? tayarakGold
            : tayarakLine,
        width: 2,
      ),
    ),
    child: done ? const Icon(Icons.check, size: 13, color: Colors.white) : null,
  );
}

/// When the order is expected, in one row. The order carries no window, so the row holds its place with a dash and
/// says so underneath; the tracking screen shows the Rider's own estimate when there is one.
class ArrivalRow extends StatelessWidget {
  const ArrivalRow({super.key, this.etaAt, this.etaLive = false});

  /// The arrival the tracking endpoint computed, or null before a Rider carries the order.
  final DateTime? etaAt;

  /// The estimate comes from the Rider's current position rather than the plan made at assignment.
  final bool etaLive;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(Icons.schedule_rounded, size: 22),
              const SizedBox(width: 12),
              Expanded(child: Text(tr('الوقت المتوقع للوصول'))),
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  etaAt == null ? '—' : clockOn(etaAt!),
                  textAlign: TextAlign.end,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            etaAt == null
                ? tr(
                    'مفيش موعد وصول معروف دلوقتي. الموعد الحقيقي بيظهر في تتبع المندوب لما الطلب يتحرك.',
                  )
                : etaLive
                ? tr('محسوب من مكان المندوب دلوقتي، مش وعد.')
                : tr('تقدير من خطة المشوار، مش وعد.'),
            style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
          ),
        ],
      ),
    ),
  );
}

/// The place the map takes on his sheet. The map itself is the live tracking screen, which draws the Rider's real
/// position; until a Rider carries the order this panel says so instead of showing an empty box.
class TrackingPanel extends StatelessWidget {
  const TrackingPanel({
    super.key,
    required this.riderAssigned,
    required this.onOpen,
  });
  final bool riderAssigned;
  final VoidCallback onOpen;
  @override
  Widget build(BuildContext context) => Card(
    child: riderAssigned
        ? ListTile(
            leading: const Icon(Icons.map_outlined),
            title: Text(tr('تابع المندوب على الخريطة')),
            subtitle: Text(tr('شوف مكان المندوب وإمتى هيوصل')),
            trailing: const Icon(Icons.chevron_left),
            onTap: onOpen,
          )
        : Padding(
            padding: const EdgeInsets.fromLTRB(16, 18, 16, 18),
            child: Row(
              children: [
                const Icon(Icons.map_outlined, color: tayarakMuted),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    tr('الخريطة هتظهر هنا لما المندوب يستلم طلبك.'),
                    style: const TextStyle(color: tayarakMuted),
                  ),
                ),
              ],
            ),
          ),
  );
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
              Stack(
                children: [
                  Opacity(opacity: branch.openNow ? 1 : .55, child: _photo()),
                  if (!branch.openNow)
                    Positioned(
                      left: 6,
                      bottom: 6,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: tayarakRed,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          tr('مغلق'),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      branch.vendorName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 16.5,
                        fontWeight: FontWeight.w900,
                        color: branch.openNow ? tayarakInk : tayarakMuted,
                      ),
                    ),
                    if (branch.rating != null && branch.rating!.count > 0) ...[
                      const SizedBox(height: 4),
                      Row(
                        children: [
                          const Icon(
                            Icons.star_rounded,
                            size: 15,
                            color: tayarakGold,
                          ),
                          const SizedBox(width: 3),
                          Text(
                            branch.rating!.label,
                            style: const TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          Text(
                            ' (${branch.rating!.count})',
                            style: const TextStyle(
                              fontSize: 12.5,
                              color: tayarakMuted,
                            ),
                          ),
                        ],
                      ),
                    ],
                    const SizedBox(height: 4),
                    Text(
                      branch.openNow ? tr('مفتوح الآن') : tr('مغلق الآن'),
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w800,
                        color: branch.openNow
                            ? const Color(0xFF0F5B3A)
                            : tayarakRed,
                      ),
                    ),
                    if (!branch.openNow && branch.closedLine() != null)
                      Text(
                        branch.closedLine()!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 12,
                          color: tayarakMuted,
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );

  Widget _photo() {
    const size = 72.0;
    if (api != null && branch.logo != null) {
      return ShopLogo(
        api: api!,
        branch: branch,
        fallback: categoryIcon(branch.category),
        size: size,
      );
    }
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: const Color(0xFFF8F9FC),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Icon(categoryIcon(branch.category), color: tayarakRed, size: 32),
    );
  }
}

String? shopSubtitle(Branch branch) {
  final label = [
    if (branch.label != branch.vendorName) branch.label,
    if (branch.rating != null && branch.rating!.count > 0)
      '★ ${branch.rating!.label}',
  ].join(' • ').nullIfEmpty;
  final closed = branch.closedLine();
  if (closed == null) return label;
  return label == null ? closed : '$label\n$closed';
}

/// The app's own version, kept in step with pubspec.yaml; the settings screen shows it and a test compares them.
const appVersion = '1.0.0+4';

/// A small heading over a group of rows, so two kinds of action on one screen stay apart.
class GroupHeading extends StatelessWidget {
  const GroupHeading(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsetsDirectional.only(start: 6, top: 10, bottom: 2),
    child: Text(
      text,
      style: const TextStyle(
        fontSize: 13,
        fontWeight: FontWeight.w800,
        color: tayarakMuted,
      ),
    ),
  );
}

/// Who is signed in: the initial, the name and the mobile, all read from the account. A failed read shows the
/// name only, because a mobile that the service did not send is not ours to guess.
class ProfileBlock extends StatefulWidget {
  const ProfileBlock({super.key, required this.api});
  final TayarakApi api;
  @override
  State<ProfileBlock> createState() => _ProfileBlockState();
}

class _ProfileBlockState extends State<ProfileBlock> {
  String? phone;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() async {
    if (!widget.api.authenticated) return;
    try {
      final account = await widget.api.account();
      if (mounted) setState(() => phone = account.phone);
    } catch (_) {
      // No mobile rather than an invented one.
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.api.identity?.name;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(
          children: [
            InitialAvatar(name: name),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    name ?? tr('حسابي'),
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  if (phone != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Text(
                        phone!,
                        style: const TextStyle(color: tayarakMuted),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// How an order is paid for, and nothing else: the platform takes cash at the door and stores no card.
class PaymentMethodsScreen extends StatelessWidget {
  const PaymentMethodsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('طرق الدفع'))),
    body: PageBody(
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Icon(Icons.payments_outlined, color: tayarakRed),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        tr('كاش عند الاستلام'),
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  tr(
                    'هتدفع للمندوب لما الطلب يوصلك. مفيش كارت بيتحفظ في التطبيق.',
                  ),
                  style: const TextStyle(color: tayarakMuted),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        Text(
          tr('رصيد الخصم من الدعوات بيتحسب لوحده على الطلب.'),
          style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
        ),
      ],
    ),
  );
}

/// His settings rows that have something real behind them: the language, the legal pages, and what this build
/// is. The night-mode, notification and auto-location switches wait until there is a theme and a preference to
/// switch, because a switch that changes nothing is a promise the app cannot keep.
class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('الإعدادات'))),
    body: PageBody(
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 6, 8, 6),
            child: Row(
              children: [
                const Icon(Icons.language, color: tayarakMuted),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(tr('اللغة')),
                      Text(
                        isEnglish ? 'English' : tr('العربية'),
                        style: const TextStyle(
                          fontSize: 12.5,
                          color: tayarakMuted,
                        ),
                      ),
                    ],
                  ),
                ),
                const LanguageSwitch(),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        LinkTile(
          icon: Icons.privacy_tip_outlined,
          title: tr('الخصوصية والأمان'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => Scaffold(
                appBar: AppBar(title: Text(tr('الخصوصية والأمان'))),
                body: PageBody(children: legalLinks()),
              ),
            ),
          ),
        ),
        LinkTile(
          icon: Icons.info_outline,
          title: tr('حول طيارك'),
          onTap: () => Navigator.push(
            context,
            MaterialPageRoute<void>(builder: (_) => const AboutScreen()),
          ),
        ),
        Card(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
            child: Row(
              children: [
                const Icon(Icons.tag, color: tayarakMuted),
                const SizedBox(width: 12),
                Expanded(child: Text(tr('الإصدار'))),
                Text(
                  appVersion,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    ),
  );
}

/// What the app is, and the credits it owes: the category artwork is Apache 2.0 and the line stays reachable
/// here as well as under the icons it belongs to.
class AboutScreen extends StatelessWidget {
  const AboutScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('حول طيارك'))),
    body: PageBody(
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  tr('طيارك'),
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w900,
                    color: tayarakRed,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  tr('اطلب من محلات منطقتك، والدفع كاش عند الاستلام.'),
                  style: const TextStyle(color: tayarakMuted),
                ),
                const SizedBox(height: 10),
                Text(tr('الإصدار {version}', {'version': appVersion})),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        ...legalLinks(),
        const SizedBox(height: 14),
        Text(
          tr('أيقونات الأقسام من Noto Color Emoji (Apache 2.0).'),
          style: const TextStyle(fontSize: 11.5, color: tayarakMuted),
        ),
      ],
    ),
  );
}
