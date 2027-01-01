import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/rendering.dart' show RenderAbstractViewport;
import 'package:flutter/semantics.dart';

import 'package:tayarak_api/delivery_screen.dart';

import 'clinics_here.dart';
import 'customer_anything.dart';
import 'customer_addresses.dart';
import 'shop_chat_button.dart';
import 'customer_quote_preview.dart';
import 'customer_ride.dart';
import 'cart_ui.dart';
import 'customer_design.dart';
import 'customer_help.dart';
import 'customer_offers.dart'
    show DealPrice, dealTag, discountHeadline, discountTag, showDiscountSheet;
import 'customer_search.dart';
import 'doctor_bookings.dart';
import 'doctor_turn.dart';
import 'floating_cart.dart';
import 'my_people.dart';
import 'order_tracking.dart';

import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/customer_funding_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/checkout_parts.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/pharmacy_invoice_screen.dart' show showInvoice;
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/reviews_screen.dart' hide RatingLine;
import 'package:tayarak_api/referral_screen.dart';
import 'package:tayarak_api/substitutions_screen.dart' show OrderLinesList;
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/ui.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/pickup_card.dart';

import 'cart_store.dart';
import 'product_options.dart';
import 'saved_area.dart';
import 'legal_links.dart';
import 'parcel_photo.dart';
import 'pickup_map.dart';

import 'package:tayarak_api/cuisines.dart';
import 'package:tayarak_api/tayarak_api.dart';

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

/// A name and its amount, on a line of its own when the text is large; [struck] when nobody pays it.
Widget amountRow(
  String label,
  int piasters, {
  bool strong = false,
  bool struck = false,
  bool short = false,
}) => Wrap(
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
      short ? egpShort(piasters) : egp(piasters),
      style: TextStyle(
        fontSize: strong ? 18 : 14.5,
        fontWeight: FontWeight.w800,
        color: struck ? tayarakMuted : null,
        decoration: struck ? TextDecoration.lineThrough : null,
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

/// «اطلب تاني»: what it adds shows in the red cart bar at once, and the cart is one tap from the done message.
Future<void> openReorder(
  BuildContext context,
  TayarakApi api,
  String orderId,
) => Navigator.push<void>(
  context,
  MaterialPageRoute(
    builder: (_) => ReorderScreen(
      api: api,
      orderId: orderId,
      onAdded: CartStore.of(api).load,
      onCart: (context) async {
        await Navigator.pushReplacement<void, void>(
          context,
          MaterialPageRoute(
            settings: withoutFloatingCart,
            builder: (_) => CustomerCart(api: api),
          ),
        );
        if (api.authenticated) await CartStore.of(api).load();
      },
    ),
  ),
);

Future<void> openNotifications(
  BuildContext context,
  TayarakApi api, {
  PushTarget? first,
  RideAgain? onRideAgain,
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
      // A parcel opens its own page; any other real order opens on its map.
      onLiveOrder: (context, id) async {
        try {
          await api.parcel(id);
        } on ApiException catch (e) {
          if (!context.mounted) return;
          if (e.status == 404) return openOrderTracking(context, api, id);
          // Not known yet which of the two it is: say so, and the notice stays there to tap again.
          ScaffoldMessenger.of(context)
            ..hideCurrentSnackBar()
            ..showSnackBar(SnackBar(content: Text(e.message)));
          return;
        }
        if (context.mounted) await openParcel(context, api, id);
      },
      onRide: (context, id) => Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) =>
              CustomerRideScreen(api: api, rideId: id, onAgain: onRideAgain),
        ),
      ),
      onAnything: (context, id) => Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => AnythingOrderScreen(api: api, id: id),
        ),
      ),
      onDoctorBooking: (context, id) => openDoctorTurn(context, api, id),
    ),
  ),
);

mixin ApiWork<T extends StatefulWidget> on State<T> {
  bool busy = false;
  String? error;
  KeepFresh? _fresh;

  /// Reads [refresh] again at the moment the service says that something changed, every 15 seconds while it cannot say
  /// so, and whenever the customer comes back to this page, so an order's progress shows without pulling to refresh.
  /// [refresh] must be quiet (no spinner).
  void keepFresh(Future<void> Function() refresh) =>
      _fresh = KeepFresh(this, refresh, idle: () => !busy, live: true);

  @override
  void dispose() {
    _fresh?.dispose();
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

/// «حسابي» (design v5, picture 9): the customer's name, the invite card, and one clean list.
class _CustomerAccountState extends State<CustomerAccount> with ApiWork {
  Future<void> go(Widget page) async {
    await Navigator.push(
      context,
      MaterialPageRoute<void>(builder: (_) => page),
    );
    if (mounted) setState(() {});
  }

  /// The customer's own details. The account can be deleted there, and it then leaves the phone as after «خروج».
  Future<void> openDetails() async {
    await go(AccountScreen(api: widget.api));
    if (mounted && !widget.api.authenticated) widget.onSignedOut?.call();
  }

  Widget favorites() => FavoritesScreen(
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
        : const Icon(Icons.storefront_outlined, color: tayarakMuted),
  );

  bool get large => MediaQuery.textScalerOf(context).scale(1) > 1.3;

  /// The gold card that invites friends; the code and its terms are on its own page.
  Widget invite() => Padding(
    padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
    child: Material(
      color: tayarakGoldSoft,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => go(ReferralScreen(api: widget.api)),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              const Icon(
                Icons.card_giftcard_outlined,
                color: warningInk,
                size: 30,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      tr('ادعي صحابك'),
                      style: const TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      tr('كودك، وكود صاحبك قبل أول طلب'),
                      style: const TextStyle(color: warningInk, fontSize: 13),
                    ),
                    if (large) ...[const SizedBox(height: 8), share],
                  ],
                ),
              ),
              if (!large) ...[const SizedBox(width: 8), share],
            ],
          ),
        ),
      ),
    ),
  );

  /// «شارك الكود»: the code itself is on the invite page.
  Widget get share => FilledButton(
    style: FilledButton.styleFrom(
      backgroundColor: tayarakInk,
      minimumSize: const Size(48, 48),
      padding: const EdgeInsets.symmetric(horizontal: 14),
      textStyle: const TextStyle(
        fontFamily: 'Cairo',
        fontSize: 13.5,
        fontWeight: FontWeight.w800,
      ),
    ),
    onPressed: () => go(ReferralScreen(api: widget.api)),
    child: Text(tr('شارك الكود')),
  );

  @override
  Widget build(BuildContext context) {
    final api = widget.api, signedIn = api.authenticated;
    return ListView(
      // The cart bar and the tabs sit over the end of the page.
      padding: EdgeInsets.only(
        bottom: 96 + MediaQuery.paddingOf(context).bottom,
      ),
      children: [
        TabHeader(
          tr('حسابي'),
          actions: [
            if (signedIn)
              TextButton(
                style: TextButton.styleFrom(
                  backgroundColor: tayarakCanvas,
                  foregroundColor: tayarakInk,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                ),
                onPressed: openDetails,
                child: Text(tr('تعديل')),
              ),
            const SizedBox(width: 8),
          ],
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
          child: Row(
            children: [
              LetterAvatar(name: signedIn ? api.identity!.name : null),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      signedIn ? api.identity!.name : tr('أهلاً بيك في طيارك'),
                      style: const TextStyle(
                        fontSize: 20,
                        height: 1.35,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      signedIn
                          ? tr('طلباتك ومحلاتك وبلاغاتك في مكان واحد.')
                          : tr('سجّل دخولك علشان تتصفح المحلات وتتابع طلباتك.'),
                      style: const TextStyle(color: tayarakMuted, fontSize: 13),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: stateNotice(),
        ),
        if (!signedIn)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            child: SignInCard(
              api: api,
              role: 'CUSTOMER',
              onSignedIn: () async {
                setState(() {});
                widget.onSignedIn?.call();
              },
            ),
          )
        else ...[
          invite(),
          const GreyBand(margin: 16),
          ListRow(
            icon: Icons.place_outlined,
            title: tr('عناويني'),
            onTap: () => go(CustomerAddresses(api: api)),
          ),
          // Only where doctors can be booked, or while somebody is still saved there.
          ListenableBuilder(
            listenable: ClinicsHere.of(api),
            builder: (context, _) => ClinicsHere.of(api).showPeople
                ? ListRow(
                    key: const Key('my-people'),
                    icon: Icons.groups_outlined,
                    title: tr('ناسي'),
                    subtitle: tr('اللي بتحجزلهم عند الدكاترة'),
                    onTap: () => go(MyPeopleScreen(api: api)),
                  )
                : const SizedBox.shrink(),
          ),
          ListRow(
            icon: Icons.favorite_border_rounded,
            title: tr('المفضلة'),
            subtitle: tr('المنتجات والمحلات اللي حفظتها'),
            onTap: () => go(favorites()),
          ),
          ListRow(
            icon: Icons.assignment_return_outlined,
            title: tr('المرتجعات والبلاغات'),
            subtitle: tr('تابع رد المحل والإدارة'),
            onTap: () => go(ReturnsScreen(api: api)),
          ),
          ListRow(
            icon: Icons.account_balance_wallet_outlined,
            title: tr('رصيدي'),
            subtitle: tr('رصيد الخصم من الدعوات وصلاحيته'),
            onTap: () => go(CreditsScreen(api: api)),
          ),
          ListRow(
            icon: Icons.forum_outlined,
            title: tr('محادثاتي'),
            subtitle: tr('رسايلك مع المندوب والمحلات والصيدليات'),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute<void>(
                settings: chatRouteSettings,
                builder: (_) => ChatInboxScreen(api: api),
              ),
            ),
          ),
          ListRow(
            icon: Icons.notifications_none_rounded,
            title: tr('إشعارات الطلبات'),
            onTap: () => openNotifications(context, api),
          ),
        ],
        const GreyBand(margin: 16),
        ListRow(
          icon: Icons.headset_mic_outlined,
          title: tr('الدعم'),
          subtitle: tr('كلّمنا لو فيه أي مشكلة'),
          onTap: () => go(CustomerHelpScreen(api: api)),
        ),
        ListRow(
          key: const ValueKey('language-switch'),
          icon: Icons.language,
          title: tr('اللغة'),
          onTap: () =>
              LanguageStore.choose(isEnglish ? AppLanguage.ar : AppLanguage.en),
          trailing: Text(
            isEnglish ? 'English' : keepArabic('العربية'),
            style: const TextStyle(
              color: tayarakMuted,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
        ...legalLinks(),
        if (signedIn) ...[
          const GreyBand(margin: 16),
          ListRow(
            icon: Icons.logout,
            title: tr('خروج'),
            danger: true,
            onTap: busy
                ? null
                : () => work(() async {
                    await api.logout();
                    widget.onSignedOut?.call();
                  }),
          ),
        ],
        if (TayarakApi.showDemoNotes)
          Padding(
            padding: const EdgeInsets.all(16),
            child: Text(
              tr('نسخة تجريبية • الشراء والدفع الحقيقي غير مفعّلين'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
          ),
      ],
    );
  }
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

/// The kinds of shops, for the list's chips when it is not the restaurants.
List<(String?, String)> get shopKinds => [
  (null, tr('الكل')),
  ('RESTAURANT', tr('مطاعم')),
  ('GROCERY', tr('سوبر ماركت')),
  ('BAKERY', tr('مخابز')),
  ('OTHER', tr('متنوع')),
];

/// The title of a list of shops of one kind.
String shopsTitle(String? category) => switch (category) {
  'RESTAURANT' => tr('المطاعم'),
  'GROCERY' => tr('سوبر ماركت'),
  'BAKERY' => tr('مخابز'),
  'OTHER' => tr('محلات متنوعة'),
  _ => tr('المحلات'),
};

/// The shops of the customer's area (design v5, picture 2): food types or kinds of shop on top, a few honest filters,
/// how many, then one row per shop with its picture, name and rating, food, time and fee.
class CustomerMarket extends StatefulWidget {
  const CustomerMarket({
    super.key,
    required this.api,
    this.onRegionSelected,
    this.category,
    this.cuisine,
    this.kind,
  });
  final TayarakApi api;
  final String? category;

  /// Opens on one kind of shop the staff added («خضار وفاكهة»).
  final ShopKind? kind;

  /// Opens on one food type («مشويات») of the restaurants.
  final String? cuisine;
  final ValueChanged<String>? onRegionSelected;
  @override
  State<CustomerMarket> createState() => _CustomerMarketState();
}

class _CustomerMarketState extends State<CustomerMarket> with ApiWork {
  List<Region> regions = [];
  List<Branch> branches = [];
  String? regionId, cursor;
  late String? category = widget.kind == null ? widget.category : 'OTHER';
  late String? cuisine = widget.cuisine;

  /// The added kind chosen, and all of them in this area. Its shops are «متنوع» to every rule.
  late ShopKind? kind = widget.kind;
  late List<ShopKind> added = [?widget.kind];
  bool more = false;
  int regionPick = 0;

  /// The newest request for the list wins: an older answer that comes late is dropped.
  int asked = 0;

  /// The area (and the cart with it) is moving to another one; the list is read again right after.
  bool moving = false;

  /// The food type, and the added kind, of the shops on the screen.
  late String? listed = cuisineFilter;
  late ShopKind? listedKind = kind;

  /// Design v5: the area is chosen on the home; here it is one quiet line until the customer asks to change it.
  bool changingRegion = false;

  /// The quiet filters; each one works from what the list already says.
  bool openOnly = false, topRated = false, withOffer = false;

  /// Shops with a deal or a discount code of their own, and the short label on their picture.
  Map<String, String> offers = const {};

  bool get restaurants => category == 'RESTAURANT';

  /// The food type the service filters by; only the restaurants have one.
  String? get cuisineFilter => restaurants ? cuisine : null;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  /// One [page] of 50 shops of a food type or an added kind, or the [next] one after those on the screen.
  void showShops(
    List<Branch> page,
    String? cuisine,
    ShopKind? kind, {
    bool next = false,
  }) {
    branches = next ? [...branches, ...page] : page;
    more = page.length == 50;
    cursor = page.isEmpty ? null : page.last.id;
    listed = cuisine;
    listedKind = kind;
  }

  /// Like [work], but a second tap is not dropped: only the newest request may show its answer ([mine]). When it does
  /// not come, the chips go back to what the list shows.
  Future<void> newest(Future<void> Function(bool Function() mine) read) async {
    if (!mounted || moving) return;
    final number = ++asked;
    bool mine() => mounted && number == asked;
    void failed(String message) {
      if (mine()) {
        setState(() {
          error = message;
          chipsBack();
        });
      }
    }

    setState(() {
      busy = true;
      error = null;
    });
    try {
      await read(mine);
    } on ApiException catch (e) {
      failed(e.message);
    } catch (_) {
      failed(tr('حصلت مشكلة. حدّث البيانات وجرب تاني.'));
    } finally {
      if (mine()) setState(() => busy = false);
    }
  }

  void chipsBack() {
    cuisine = listed;
    kind = listedKind;
    if (listed != null) category = 'RESTAURANT';
    if (listedKind != null) category = 'OTHER';
  }

  /// The shops for the area and the chips as they are now.
  Future<void> list() => newest((mine) async {
    final region = regionId, wanted = cuisineFilter, only = kind;
    if (region == null) return;
    final shops = await widget.api.branches(
      region,
      cuisine: wanted,
      kind: only?.id,
    );
    if (mine()) setState(() => showShops(shops, wanted, only));
  });

  Future<void> nextPage() => newest((mine) async {
    final next = await widget.api.branches(
      regionId!,
      cursor: cursor,
      cuisine: listed,
      kind: listedKind?.id,
    );
    if (mine()) {
      setState(() => showShops(next, listed, listedKind, next: true));
    }
  });

  Future<void> load() => newest((mine) async {
    final areas = await widget.api.regions();
    final cart = await widget.api.cart();
    // The cart's area, or the one chosen on this phone before an order emptied the cart (B12).
    final area = await SavedArea.of(widget.api).restore(cart, areas);
    final selected = areas.any((r) => r.id == area) ? area : null;
    final wanted = cuisineFilter, only = kind;
    final shops = selected == null
        ? <Branch>[]
        : await widget.api.branches(selected, cuisine: wanted, kind: only?.id);
    if (mine()) {
      setState(() {
        regions = areas;
        regionId = selected;
        showShops(shops, wanted, only);
      });
      if (selected != null) {
        unawaited(loadOffers(selected));
        unawaited(loadKinds(selected));
        widget.onRegionSelected?.call(
          areas.firstWhere((area) => area.id == selected).name,
        );
      }
    }
  });

  /// Which shops have an offer now: a bonus for the filter and the pictures, never a reason for an error.
  Future<void> loadOffers(String region) async {
    try {
      final found = await widget.api.regionOffers(region);
      final next = <String, String>{
        for (final deal in found.deals) deal.branch.id: tr('عليه عرض'),
        for (final discount in found.discounts)
          if (discount.branch case final shop?) shop.id: discountTag(discount),
      };
      if (mounted && regionId == region) setState(() => offers = next);
    } catch (_) {}
  }

  /// The kinds the staff added, as more chips: a bonus too. The one on screen stays when it has no shop left here.
  Future<void> loadKinds(String region) async {
    try {
      final found = await widget.api.shopKinds(region);
      if (!mounted || regionId != region) return;
      setState(
        () => added = [
          ...found,
          if (kind case final on? when !found.any((one) => one.id == on.id)) on,
        ],
      );
    } catch (_) {}
  }

  /// Another food type: the service lists only the restaurants that cook it.
  Future<void> chooseCuisine(String? id) async {
    if (id == cuisine || regionId == null) return;
    setState(() => cuisine = id);
    await list();
  }

  Future<void> chooseKind(String? next, [ShopKind? only]) async {
    if (next == category && only?.id == kind?.id) return;
    final again = restaurants || only != null || kind != null;
    setState(() {
      category = next;
      kind = only;
      cuisine = null;
    });
    // Leaving the restaurants or an added kind, or choosing one, lists the shops again.
    if (again && regionId != null) await list();
  }

  Future<void> select(String id) async {
    if (busy || moving || id == regionId) return;
    moving = true;
    await move(id);
    moving = false;
    if (!mounted) return;
    if (regionId == id ||
        error == null &&
            (cuisineFilter != listed || kind?.id != listedKind?.id)) {
      await list();
    } else {
      setState(chipsBack);
    }
  }

  Future<void> move(String id) async {
    Cart? current;
    await work(() async => current = await widget.api.cart());
    if (current == null || !mounted) return;
    if (!current!.isEmpty) {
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
    // The red cart bar counts from the shared cart, so it hears about every step.
    final store = CartStore.of(widget.api);
    var cart = current;
    for (final line in current.lines) {
      cart = await widget.api.setLine(
        line.id,
        0,
        cart.version,
        mutationKey(),
        optionIds: line.optionIds,
      );
      store.replace(cart, changed: true);
    }
    // The invoices stay waiting with their pharmacies; only the cart lets them go.
    for (final invoice in current.invoices) {
      cart = await widget.api.setInvoice(
        invoice.id,
        mutationKey(),
        inCart: false,
        version: cart.version,
      );
      store.replace(cart, changed: true);
    }
    store.replace(
      await widget.api.createCart(id, mutationKey()),
      changed: true,
    );
    unawaited(SavedArea.of(widget.api).remember(id));
    if (mounted) {
      setState(() {
        regionId = id;
        offers = const {};
        added = [?kind];
        showShops(const [], cuisineFilter, kind);
      });
      unawaited(loadOffers(id));
      unawaited(loadKinds(id));
      widget.onRegionSelected?.call(
        regions.firstWhere((area) => area.id == id).name,
      );
    }
  });

  List<Branch> get shown => [
    for (final b in branches)
      if ((category == null || b.category == category) &&
          (!openOnly || b.openNow) &&
          (!topRated ||
              (b.rating != null &&
                  b.rating!.count > 0 &&
                  (b.rating!.average ?? 0) >= 4.5)) &&
          (!withOffer || offers.containsKey(b.id)))
        b,
  ];

  Widget addedChip(ShopKind one) => V5Chip(
    key: ValueKey('kind-${one.id}'),
    label: one.name,
    emoji: one.emoji,
    selected: kind?.id == one.id,
    onTap: () => chooseKind('OTHER', one),
  );

  Widget kinds() => restaurants
      ? ChipRow(
          key: const Key('cuisine-chips'),
          children: [
            V5Chip(
              label: tr('الكل'),
              selected: cuisine == null,
              onTap: () => chooseCuisine(null),
            ),
            for (final c in Cuisine.all)
              V5Chip(
                key: ValueKey('cuisine-${c.id}'),
                label: c.name,
                emoji: c.emoji,
                selected: cuisine == c.id,
                onTap: () => chooseCuisine(c.id),
              ),
          ],
        )
      : ChipRow(
          children: [
            // The kind the home opened is beside «الكل», so the chosen chip is in sight.
            for (final (i, (fixed, label)) in shopKinds.indexed) ...[
              V5Chip(
                label: label,
                selected: category == fixed && kind == null,
                onTap: () => chooseKind(fixed),
              ),
              if (i == 0)
                for (final one in added)
                  if (one.id == widget.kind?.id) addedChip(one),
            ],
            for (final one in added)
              if (one.id != widget.kind?.id) addedChip(one),
          ],
        );

  Widget filters() => ChipRow(
    children: [
      V5Chip(
        label: tr('مفتوح دلوقتي'),
        icon: Icons.schedule,
        outlined: true,
        selected: openOnly,
        onTap: () => setState(() => openOnly = !openOnly),
      ),
      V5Chip(
        label: tr('4.5 وأعلى'),
        icon: Icons.star_border_rounded,
        outlined: true,
        selected: topRated,
        onTap: () => setState(() => topRated = !topRated),
      ),
      if (offers.isNotEmpty || withOffer)
        V5Chip(
          label: tr('عليه عرض'),
          icon: Icons.local_offer_outlined,
          outlined: true,
          selected: withOffer,
          onTap: () => setState(() => withOffer = !withOffer),
        ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    final list = shown;
    final filtered = openOnly || topRated || withOffer;
    return Scaffold(
      appBar: AppBar(
        title: Text(kind?.name ?? shopsTitle(category)),
        actions: [
          if (widget.api.authenticated)
            RoundIconButton(
              icon: Icons.search_rounded,
              tooltip: tr('البحث'),
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => CustomerSearch(
                    api: widget.api,
                    onRegionSelected: widget.onRegionSelected,
                  ),
                ),
              ),
            ),
          const SizedBox(width: 8),
        ],
      ),
      bottomNavigationBar: widget.api.authenticated
          ? CartBar(
              api: widget.api,
              onOpen: () async {
                await Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    settings: withoutFloatingCart,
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
          : RefreshIndicator(
              onRefresh: load,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.only(bottom: 24),
                children: [
                  // No area is known yet: there is nothing to choose from.
                  if (regions.isEmpty)
                    const SizedBox.shrink()
                  else if (regionId == null || changingRegion)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 6),
                      child: TayarakSelect<String>(
                        key: ValueKey('$regionId-$busy-$regionPick'),
                        initialValue: regionId,
                        decoration: InputDecoration(
                          labelText: tr('منطقة الخدمة'),
                          prefixIcon: const Icon(
                            Icons.location_on_outlined,
                            color: tayarakRed,
                          ),
                        ),
                        options: [
                          for (final r in regions) SelectOption(r.id, r.name),
                        ],
                        onChanged: busy
                            ? null
                            : (value) {
                                if (value != null) {
                                  setState(() => changingRegion = false);
                                  select(value);
                                }
                              },
                      ),
                    )
                  else
                    Padding(
                      padding: const EdgeInsetsDirectional.fromSTEB(
                        16,
                        0,
                        8,
                        4,
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.location_on,
                            color: tayarakRed,
                            size: 20,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              tr('التوصيل لـ {area}', {
                                'area':
                                    regions
                                        .where((r) => r.id == regionId)
                                        .firstOrNull
                                        ?.name ??
                                    '',
                              }),
                              style: const TextStyle(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                          Flexible(
                            child: TextButton(
                              onPressed: busy
                                  ? null
                                  : () => setState(() => changingRegion = true),
                              child: Text(tr('غيّر المنطقة')),
                            ),
                          ),
                        ],
                      ),
                    ),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: stateNotice(),
                  ),
                  if (regionId != null) ...[
                    kinds(),
                    filters(),
                    if (branches.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 6, 16, 2),
                        child: Text(
                          tr('{shops} بتوصيل لحد عندك', {
                            'shops': restaurants
                                ? restaurantsText(list.length)
                                : shopsText(list.length),
                          }),
                          style: const TextStyle(
                            color: tayarakMuted,
                            fontSize: 13,
                          ),
                        ),
                      ),
                  ],
                  // A read that failed says nothing about the areas or the shops.
                  if (branches.isEmpty && error != null)
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: OutlinedButton(
                        onPressed: busy ? null : load,
                        child: Text(tr('إعادة المحاولة')),
                      ),
                    )
                  else if (regions.isEmpty && !busy)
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
                  else if (list.isEmpty && !busy)
                    EmptyState(
                      icon: Icons.storefront_outlined,
                      title: branches.isEmpty && cuisineFilter == null
                          ? tr('لسه مفيش محلات بمنتجات متاحة في المنطقة دي.')
                          : filtered
                          ? tr('مفيش محلات بالاختيارات دي')
                          : tr('مفيش محلات في القسم ده'),
                    ),
                  if (busy && branches.isEmpty) const ProductSkeleton(),
                  for (final (i, branch) in list.indexed) ...[
                    if (i > 0)
                      const Divider(height: 1, indent: 120, endIndent: 16),
                    ShopRow(
                      api: widget.api,
                      branch: branch,
                      tag: offers[branch.id],
                      onTap: () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) =>
                              CustomerProducts(api: widget.api, branch: branch),
                        ),
                      ),
                    ),
                  ],
                  if (more)
                    Padding(
                      padding: const EdgeInsets.all(16),
                      child: OutlinedButton(
                        onPressed: busy ? null : nextPage,
                        child: Text(tr('محلات أكتر')),
                      ),
                    ),
                ],
              ),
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
    this.remembered = false,
  });

  /// [branch] was kept on the phone («شفتها قريب»): its name and logo are shown, but whether it is open now, and
  /// whether it still delivers here, is read again before anything can be added.
  final bool remembered;

  /// Opens on this product, when it was chosen in a search.
  final Product? product;

  /// Opens on the product with this id once the shop's list has it (a saved favorite).
  final String? productId;
  final TayarakApi api;
  final Branch branch;
  @override
  State<CustomerProducts> createState() => _CustomerProductsState();
}

/// A shop's page (design v5, picture 3): its cover, then a white sheet with its name and rating, food, a small info
/// strip, its discount code when it has one, the sections in a strip that stays on top, and its products.
class _CustomerProductsState extends State<CustomerProducts> with ApiWork {
  List<Product> products = [];
  bool more = false;

  /// The remembered shop as the service has it now; it does not deliver to the customer's area when [away].
  Branch? fresh;
  bool away = false;
  Branch get branch => fresh ?? widget.branch;

  /// Whether [branch] says how the shop is now, not only what the phone kept.
  bool get known => fresh != null || !widget.remembered;
  late final favorites = FavoriteSet(widget.api);
  late final store = CartStore.of(widget.api);
  final pictures = <String, GlobalKey>{};
  final scroll = ScrollController();

  /// Where an added product flies to: this page's own cart bar.
  final cartKey = GlobalKey(debugLabel: 'shop cart bar');

  /// The shop's own discount codes in the customer's area, when it has any.
  List<OfferDiscount> discounts = const [];

  /// Grows with every change of this page: a product's sheet lies over it as a route of its own, and follows it.
  final changes = ValueNotifier(0);
  @override
  void setState(VoidCallback fn) {
    super.setState(fn);
    changes.value++;
  }

  @override
  void dispose() {
    favorites.dispose();
    scroll.dispose();
    changes.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    favorites.load();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      await load();
      final wanted = widget.productId ?? widget.product?.id;
      if (wanted == null) return;
      // The shop's own list carries the sizes and add-ons; a search result may not.
      final found = await find(wanted) ?? widget.product;
      if (!mounted || error != null || busy) return;
      if (found != null) return showProduct(found);
      // «Not available» only when the whole list was read and the shop itself still delivers here.
      if (away || more) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(tr('المنتج ده مش متاح دلوقتي'))));
    });
  }

  /// The product with this id, reading on while the shop has more: a long menu comes 50 at a time.
  Future<Product?> find(String id) async {
    Product? here() => products.where((p) => p.id == id).firstOrNull;
    for (
      var page = 0;
      page < 20 && here() == null && more && mounted && error == null;
      page++
    ) {
      await nextPage();
    }
    return here();
  }

  Future<void> nextPage() => work(() async {
    final next = await widget.api.products(branch.id, cursor: products.last.id);
    if (mounted) {
      setState(() {
        products = [...products, ...next];
        more = next.length == 50;
      });
    }
  });

  /// The remembered shop among those that deliver to [region] now.
  Future<Branch?> shopNow(String? region) async {
    String? cursor;
    for (var page = 0; region != null && page < 20; page++) {
      final rows = await widget.api.branches(region, cursor: cursor);
      final found = rows.where((b) => b.id == branch.id).firstOrNull;
      if (found != null || rows.length < 50) return found;
      cursor = rows.last.id;
    }
    return null;
  }

  Future<void> load() => work(() async {
    final rows = await widget.api.products(branch.id);
    // Order funnel (F13.13): in the background, once per shop while the app runs.
    unawaited(
      widget.api.funnelEvent(FunnelStep.shopViewed, branchId: branch.id),
    );
    final current = await widget.api.cart();
    store.replace(current);
    if (current.regionId case final region?) unawaited(loadDiscounts(region));
    final now = widget.remembered ? await shopNow(current.regionId) : null;
    if (mounted) {
      setState(() {
        fresh = now;
        away = widget.remembered && now == null;
        products = rows;
        more = rows.length == 50;
      });
    }
  });

  /// The shop's discount codes: a bonus line, never a reason for an error.
  Future<void> loadDiscounts(String region) async {
    try {
      final found = (await widget.api.regionOffers(region)).discounts
          .where((d) => d.branch?.id == branch.id)
          .toList();
      if (mounted) setState(() => discounts = found);
    } catch (_) {}
  }

  bool get canOrder =>
      store.cart?.id != null && known && branch.openNow && !busy;

  /// Sets the quantity of one line ([line] is a [cartLineKey]; the product alone by default); a unit added flies into
  /// the cart bar. [unit] is the price shown until the service answers (a size and its add-ons).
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
          to: cartKey,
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
        widget.api.funnelEvent(FunnelStep.cartAdded, branchId: branch.id),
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
    unawaited(RecentlyViewed.of(widget.api).add(product, branch));
    return _productSheet(product);
  }

  /// The product's sheet (design v5, picture 4): the picture on top, the name and price, the size to choose, the
  /// add-ons, and the count with «ضيف للسلة • the final price».
  Future<void> _productSheet(Product product) {
    // Kept outside the sheet's builder: Flutter runs that builder again whenever the sheet's route rebuilds (a
    // scroll, the keyboard, a cart refresh), and the customer's size and add-ons must survive it (QA 2026-12-17:
    // «وسط» + add-ons went into the cart as «صغير»).
    var pick = 1;
    // Sizes and add-ons: the first available size is chosen, no add-ons.
    var chosen = defaultChoice(product);
    void setSheet(VoidCallback change) {
      change();
      changes.value++;
    }

    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      clipBehavior: Clip.antiAlias,
      builder: (sheet) {
        return ListenableBuilder(
          listenable: Listenable.merge([changes, store]),
          builder: (sheet, _) {
            final problem = product.hasOptions
                ? choiceProblem(product, chosen)
                : null;
            return ConstrainedBox(
              constraints: BoxConstraints(
                maxHeight: MediaQuery.sizeOf(sheet).height * .92,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Flexible(
                    child: SingleChildScrollView(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Stack(
                            children: [
                              AspectRatio(
                                // No picture to look at: the choices come up instead of a tall empty box.
                                aspectRatio: product.imageId == null
                                    ? 3.2
                                    : 1.7,
                                child: ProductPicture(
                                  api: widget.api,
                                  imageId: product.imageId,
                                  imageUrl: product.imageUrl,
                                  thumbUrl: product.thumbUrl,
                                  name: product.name,
                                  radius: 0,
                                ),
                              ),
                              // Saved from here: the shop's rows stay calm.
                              PositionedDirectional(
                                top: 8,
                                start: 8,
                                child: FavoriteHeart(
                                  set: favorites,
                                  product: true,
                                  id: product.id,
                                  name: product.name,
                                  onPicture: true,
                                ),
                              ),
                              PositionedDirectional(
                                top: 8,
                                end: 8,
                                child: RoundIconButton(
                                  icon: Icons.close,
                                  onPicture: true,
                                  tooltip: MaterialLocalizations.of(sheet)
                                      .closeButtonTooltip,
                                  onPressed: () => Navigator.pop(sheet),
                                ),
                              ),
                            ],
                          ),
                          Padding(
                            padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Expanded(
                                      child: Text(
                                        product.name,
                                        style: const TextStyle(
                                          fontSize: 20,
                                          height: 1.4,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 12),
                                    Text(
                                      egp(choicePiasters(product, chosen)),
                                      key: const ValueKey('sheet-unit-price'),
                                      style: const TextStyle(
                                        fontSize: 17,
                                        height: 1.6,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                  ],
                                ),
                                Text(
                                  tr('من {vendorName}', {
                                    'vendorName': branch.vendorName,
                                  }),
                                  style: const TextStyle(
                                    color: tayarakMuted,
                                    fontSize: 13,
                                  ),
                                ),
                                if (product.description != null)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 4),
                                    child: Text(
                                      product.description!,
                                      style: const TextStyle(
                                        color: tayarakMuted,
                                        fontSize: 13.5,
                                      ),
                                    ),
                                  ),
                                if (product.onOffer && !product.hasOptions)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 6),
                                    child: DealPrice(product: product),
                                  ),
                                if (product.hasOptions)
                                  OptionChoices(
                                    product: product,
                                    chosen: chosen,
                                    enabled: canOrder,
                                    onChanged: (value) =>
                                        setSheet(() => chosen = value),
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
                                if (problem != null) ...[
                                  const SizedBox(height: 10),
                                  Notice(problem, tone: Tone.warning),
                                ],
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const Divider(height: 1),
                  SafeArea(
                    top: false,
                    minimum: const EdgeInsets.fromLTRB(16, 10, 16, 12),
                    child: Row(
                      children: [
                        QtyStepper(
                          qty: pick,
                          name: product.name,
                          enabled: canOrder,
                          min: 1,
                          onSet: (value) =>
                              setSheet(() => pick = value.clamp(1, 99)),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton(
                            key: const ValueKey('sheet-add'),
                            onPressed: !canOrder || problem != null
                                ? null
                                : () {
                                    Navigator.pop(sheet);
                                    final line = cartLineKey(
                                      product.id,
                                      chosen,
                                    );
                                    setQty(
                                      product,
                                      store.qtyOf(line) + pick,
                                      line: line,
                                      unit: choicePiasters(product, chosen),
                                    );
                                  },
                            child: Text(
                              away
                                  ? tr('مش متاح دلوقتي')
                                  : branch.openNow
                                  ? tr('ضيف للسلة • {amount}', {
                                      'amount': egp(
                                        pick * choicePiasters(product, chosen),
                                      ),
                                    })
                                  : tr('المحل مقفول دلوقتي'),
                              textAlign: TextAlign.center,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  /// One product across the whole width: its name, a line of description and the price on one side, the picture
  /// with its «+» on the other. A product with sizes or add-ons opens its sheet instead.
  Widget productRow(Product product) => ProductRow(
    api: widget.api,
    product: product,
    pictureKey: pictures[product.id] ??= GlobalKey(),
    onTap: () => showProduct(product),
    control: control(product),
  );

  /// A grocery or bakery shows its products two to a row (v5 picture 15): a big picture with its «+», the name, the
  /// size line and the price.
  bool get grid => branch.category != 'RESTAURANT';

  Widget productTile(Product product) => Material(
    type: MaterialType.transparency,
    child: InkWell(
      onTap: () => showProduct(product),
      borderRadius: BorderRadius.circular(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AspectRatio(
            aspectRatio: 1.05,
            child: Stack(
              children: [
                Positioned.fill(
                  bottom: 14,
                  child: KeyedSubtree(
                    key: pictures[product.id] ??= GlobalKey(),
                    child: ProductPicture(
                      api: widget.api,
                      imageId: product.imageId,
                      imageUrl: product.imageUrl,
                      thumbUrl: product.thumbUrl,
                      name: product.name,
                    ),
                  ),
                ),
                if (dealTag(product) case final tag?)
                  PositionedDirectional(top: 8, start: 8, child: RedTag(tag)),
                PositionedDirectional(
                  bottom: 0,
                  end: 0,
                  child: control(product),
                ),
              ],
            ),
          ),
          const SizedBox(height: 4),
          Text(
            product.name,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 15,
              height: 1.4,
              fontWeight: FontWeight.w700,
            ),
          ),
          if (product.description != null)
            Text(
              product.description!,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
            ),
          if (product.onOffer && !product.hasOptions)
            DealPrice(product: product)
          else
            Text(
              product.hasOptions
                  ? tr('من {amount}', {'amount': egp(product.fromPiasters)})
                  : egp(product.piasters),
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
            ),
        ],
      ),
    ),
  );

  /// Two tiles to a row; one with large text or on a narrow phone.
  List<Widget> gridRows(List<Product> list) {
    final columns =
        MediaQuery.textScalerOf(context).scale(1) > 1.4 ||
            MediaQuery.sizeOf(context).width < 300
        ? 1
        : 2;
    return [
      for (var i = 0; i < list.length; i += columns)
        Padding(
          padding: EdgeInsets.fromLTRB(16, i == 0 ? 10 : 0, 16, 16),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (var j = i; j < i + columns; j++) ...[
                if (j > i) const SizedBox(width: 12),
                Expanded(
                  child: j < list.length
                      ? productTile(list[j])
                      : const SizedBox.shrink(),
                ),
              ],
            ],
          ),
        ),
    ];
  }

  /// Each row carries its own line, so the rows not measured yet are guessed from rows and not from lines.
  List<Widget> listRows(List<Product> list) => [
    for (final (i, product) in list.indexed)
      i == 0
          ? productRow(product)
          : Column(
              children: [
                const Divider(height: 1, indent: 16, endIndent: 16),
                productRow(product),
              ],
            ),
  ];

  /// «+» or the count on a product's picture; a product with choices opens its sheet.
  Widget control(Product product) {
    final qty = store.productQty(product.id);
    return product.hasOptions
        ? ChooseButton(
            key: ValueKey('choose-${product.id}'),
            qty: qty,
            name: product.name,
            onPressed: canOrder ? () => showProduct(product) : null,
          )
        : QtyStepper(
            qty: qty,
            name: product.name,
            enabled: canOrder,
            floating: true,
            addTooltip: tr('إضافة {name} للسلة', {'name': product.name}),
            onSet: (value) => setQty(product, value),
          );
  }

  void openReviews() => Navigator.push(
    context,
    MaterialPageRoute<void>(
      builder: (_) => ShopReviewsScreen(
        api: widget.api,
        branchId: branch.id,
        title: branch.vendorName,
      ),
    ),
  );

  /// Each section's heading and its tab, by place on the page: a shop may name two of them the same.
  final sectionKeys = <int, GlobalKey>{};
  final tabKeys = <int, GlobalKey>{};
  int current = 0;

  /// The jump under way: the strip does not follow the page meanwhile; a newer tap or the finger takes over.
  Object? jumping;

  String sectionName(({String? section, List<Product> products}) g) =>
      g.section ?? tr('منتجات تانية');

  /// The scroll that puts a section's heading right under the strip; the viewport already counts the strip itself.
  double? startOf(int section) {
    final heading = sectionKeys[section]?.currentContext?.findRenderObject();
    return heading == null
        ? null
        : RenderAbstractViewport.maybeOf(heading)
              ?.getOffsetToReveal(heading, 0)
              .offset;
  }

  void mark(int section) {
    setState(() => current = section);
    final tab = tabKeys[section]?.currentContext;
    if (tab == null) return;
    // Moves the strip alone: Scrollable.ensureVisible would pull the page along with it.
    Scrollable.of(tab).position.ensureVisible(
      tab.findRenderObject()!,
      alignment: .5,
      duration: motion(context, 200),
    );
  }

  Future<void> jump(int section) async {
    double? target() =>
        startOf(section)?.clamp(0.0, scroll.position.maxScrollExtent);
    if (!scroll.hasClients || target() == null) return;
    final mine = jumping = Object();
    mark(section);
    final time = motion(context, 300);
    if (time > Duration.zero) {
      await scroll.animateTo(
        target()!,
        duration: time,
        curve: Curves.easeOutCubic,
      );
    }
    // Rows are measured only when they come near the screen, so the way there may turn out longer or shorter.
    for (var i = 0; i < 4; i++) {
      if (!mounted || jumping != mine || !scroll.hasClients) return;
      final to = target();
      if (to == null || (to - scroll.offset).abs() < 1) break;
      scroll.jumpTo(to);
      await WidgetsBinding.instance.endOfFrame;
    }
    if (jumping == mine) jumping = null;
  }

  /// The section under the strip while the customer scrolls.
  void follow() {
    if (jumping != null) return;
    bool reached(int section) {
      final start = startOf(section);
      return start != null && start <= scroll.offset + 8;
    }

    var seen = 0;
    while (reached(seen + 1)) {
      seen++;
    }
    if (seen != current) mark(seen);
  }

  @override
  Widget build(BuildContext context) => CartMessages(
    api: widget.api,
    child: ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final groups = productSections(products);
        final headed = groups.any((g) => g.section != null);
        final tabs = headed && groups.length > 1;
        return Scaffold(
          bottomNavigationBar: widget.api.authenticated
              ? CartBar(api: widget.api, onOpen: openCart, countKey: cartKey)
              : null,
          body: !widget.api.authenticated
              ? SafeArea(child: sessionLost(context))
              : SafeArea(
                  bottom: false,
                  child: NotificationListener<ScrollUpdateNotification>(
                    onNotification: (note) {
                      if (note.depth == 0 && note.dragDetails != null) {
                        jumping = null;
                      }
                      if (note.depth == 0 && headed) follow();
                      return false;
                    },
                    child: RefreshIndicator(
                      onRefresh: load,
                      child: CustomScrollView(
                        controller: scroll,
                        physics: const AlwaysScrollableScrollPhysics(),
                        slivers: [
                          SliverPersistentHeader(
                            pinned: true,
                            delegate: _ShopCover(
                              cover: shopCover(),
                              name: branch.vendorName,
                              line: !tabs,
                              actions: shopActions(),
                            ),
                          ),
                          SliverToBoxAdapter(child: shopHeader()),
                          if (tabs)
                            SliverPersistentHeader(
                              pinned: true,
                              delegate: _SectionTabs(
                                key: const Key('shop-sections'),
                                names: [for (final g in groups) sectionName(g)],
                                current: math.min(current, groups.length - 1),
                                keys: tabKeys,
                                onTap: jump,
                              ),
                            ),
                          SliverList.list(
                            children: [
                              Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 16,
                                ),
                                child: stateNotice(),
                              ),
                              if (error != null)
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 16,
                                  ),
                                  child: OutlinedButton(
                                    onPressed: busy ? null : load,
                                    child: Text(tr('تحديث المنتجات')),
                                  ),
                                ),
                              if (busy && products.isEmpty)
                                const ProductSkeleton(),
                              if (products.isEmpty && !busy && error == null)
                                EmptyState(
                                  icon: Icons.inventory_2_outlined,
                                  title: tr('مفيش منتجات متاحة دلوقتي.'),
                                ),
                            ],
                          ),
                          // Every heading is laid out from the start, so its place is known; the rows come as the
                          // customer reaches them.
                          for (final (i, group) in groups.indexed) ...[
                            if (headed)
                              SliverToBoxAdapter(
                                child: Padding(
                                  key: sectionKeys[i] ??= GlobalKey(),
                                  padding: const EdgeInsets.fromLTRB(
                                    16,
                                    18,
                                    16,
                                    2,
                                  ),
                                  child: Semantics(
                                    header: true,
                                    child: Text(
                                      sectionName(group),
                                      style: const TextStyle(
                                        fontSize: 17.5,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            SliverList.list(
                              children: grid
                                  ? gridRows(group.products)
                                  : listRows(group.products),
                            ),
                          ],
                          SliverToBoxAdapter(
                            child: Padding(
                              padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                              child: more
                                  ? Padding(
                                      padding: const EdgeInsets.symmetric(
                                        vertical: 16,
                                      ),
                                      child: OutlinedButton(
                                        onPressed: busy ? null : nextPage,
                                        child: Text(tr('منتجات أكتر')),
                                      ),
                                    )
                                  : null,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
        );
      },
    ),
  );

  /// The shop's cover picture, or its food's own colour and sign.
  Widget shopCover() {
    final cuisine = branch.cuisines.isEmpty
        ? null
        : Cuisine.of(branch.cuisines.first);
    final cover = branch.cover;
    return cover == null
        ? ExcludeSemantics(
            child: Container(
              color: cuisine?.tint ?? tayarakTint,
              alignment: Alignment.center,
              padding: const EdgeInsets.only(bottom: 24),
              child: cuisine == null
                  ? Icon(
                      categoryIcon(branch.category),
                      size: 64,
                      color: tayarakMuted,
                    )
                  : Text(
                      cuisine.emoji,
                      textScaler: TextScaler.noScaling,
                      style: const TextStyle(fontSize: 84),
                    ),
            ),
          )
        : Image.network(
            widget.api.shopPictureUrl(cover).toString(),
            fit: BoxFit.cover,
            semanticLabel: tr('صورة غلاف {name}', {'name': branch.vendorName}),
            errorBuilder: (_, _, _) =>
                ColoredBox(color: cuisine?.tint ?? tayarakTint),
          );
  }

  /// Search and the heart, at the end of the page's bar.
  List<Widget> shopActions() => [
    RoundIconButton(
      icon: Icons.search_rounded,
      onPicture: true,
      tooltip: tr('البحث'),
      onPressed: () => Navigator.push(
        context,
        MaterialPageRoute<void>(
          builder: (_) => CustomerSearch(api: widget.api),
        ),
      ),
    ),
    FavoriteHeart(
      set: favorites,
      product: false,
      id: branch.id,
      name: branch.vendorName,
      onPicture: true,
    ),
  ];

  /// The shop's name, food, rating and what an order from it takes.
  Widget shopHeader() => Padding(
    padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Semantics(
                    header: true,
                    child: Text(
                      branch.vendorName,
                      style: const TextStyle(
                        fontSize: 22,
                        height: 1.35,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  if (Cuisine.line(branch.cuisines) case final line
                      when line.isNotEmpty)
                    Text(
                      line,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 13.5,
                      ),
                    )
                  else if (branchNote(branch.vendorName, branch.label)
                      case final note?)
                    Text(
                      note,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 13.5,
                      ),
                    ),
                  Wrap(
                    spacing: 6,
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
                              RatingLine(rating: branch.rating),
                              const Icon(
                                Icons.chevron_right,
                                size: 20,
                                color: tayarakMuted,
                              ),
                            ],
                          ),
                        ),
                      ),
                      if (known)
                        StatusChip(
                          branch.openNow ? tr('مفتوح') : tr('مقفول'),
                          tone: branch.openNow ? Tone.success : Tone.neutral,
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            SmallLogo(api: widget.api, branch: branch),
          ],
        ),
        if (away
                ? tr('المحل ده مش بيوصّل لمنطقتك دلوقتي.')
                : known
                ? branch.closedLine()
                : null
            case final line?) ...[
          const SizedBox(height: 4),
          Notice(line, tone: Tone.warning),
        ],
        const SizedBox(height: 12),
        ShopChatButton(
          api: widget.api,
          branchId: branch.id,
          shopName: branch.vendorName,
          builder: (context, chat) => infoStrip(chat),
        ),
        for (final discount in discounts) discountStrip(discount),
        const SizedBox(height: 6),
      ],
    ),
  );

  /// Delivery from, preparation time and «اسأل المحل», each only when it is known or open.
  Widget infoStrip(Widget? chat) {
    final cells = <Widget>[
      if (branch.deliveryFromPiasters case final fee?)
        _InfoCell(
          value: tr('من {amount}', {'amount': egp(fee)}),
          label: tr('التوصيل'),
        ),
      if (branch.readyInSeconds case final seconds? when seconds > 0)
        _InfoCell(
          value: tr('~{n} د', {'n': (seconds / 60).ceil()}),
          label: tr('وقت التجهيز'),
        ),
      ?chat,
    ];
    if (cells.isEmpty) return const SizedBox.shrink();
    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: tayarakLine),
      ),
      clipBehavior: Clip.antiAlias,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, cell) in cells.indexed) ...[
              if (i > 0) const VerticalDivider(width: 1, color: tayarakLine),
              Expanded(child: cell),
            ],
          ],
        ),
      ),
    );
  }

  /// The shop's own discount code, in a soft gold strip; a tap explains it.
  Widget discountStrip(OfferDiscount discount) => Padding(
    padding: const EdgeInsets.only(top: 10),
    child: Material(
      color: tayarakGoldSoft,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () =>
            showDiscountSheet(context, widget.api, discount, onOrder: () {}),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(
              children: [
                const Icon(
                  Icons.local_offer_outlined,
                  color: warningInk,
                  size: 22,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    [
                      discountHeadline(discount),
                      if (discount.minGoodsPiasters > 0)
                        tr('على الطلبات فوق {amount}', {
                          'amount': egp(discount.minGoodsPiasters),
                        }),
                    ].join(' '),
                    style: const TextStyle(
                      color: warningInk,
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                    ),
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

/// One cell of the shop's info strip: a value over a quiet label.
class _InfoCell extends StatelessWidget {
  const _InfoCell({required this.value, required this.label});
  final String value, label;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
    child: Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Text(
          value,
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
        ),
        Text(
          label,
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
        ),
      ],
    ),
  );
}

/// The shop's cover with the round buttons on it and the edge of the white sheet below. As the page scrolls it closes
/// to a white bar with the same buttons and the shop's name: in a long menu, back and search stay at hand.
class _ShopCover extends SliverPersistentHeaderDelegate {
  const _ShopCover({
    required this.cover,
    required this.name,
    required this.line,
    required this.actions,
  });
  static const height = 184.0, sheet = 24.0, bar = 60.0;
  final Widget cover;
  final String name;

  /// Whether the bar draws a line under itself: with no sections there is no strip to do it.
  final bool line;
  final List<Widget> actions;

  @override
  double get minExtent => bar;
  @override
  double get maxExtent => height;

  @override
  Widget build(BuildContext context, double shrinkOffset, bool overlaps) {
    // From the moment the sheet touches the buttons until it is as high as they are.
    final closed = ((shrinkOffset - (height - sheet - bar)) / sheet).clamp(
      0.0,
      1.0,
    );
    return Stack(
      clipBehavior: Clip.hardEdge,
      children: [
        Positioned(bottom: 0, left: 0, right: 0, height: height, child: cover),
        const Positioned(
          // One point lower than the edge, so no line of the picture shows between the two whites.
          bottom: -1,
          left: 0,
          right: 0,
          height: sheet + 1,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.vertical(top: Radius.circular(sheet)),
            ),
          ),
        ),
        if (closed > 0)
          Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: closed),
                border: line && closed == 1
                    ? const Border(bottom: BorderSide(color: tayarakLine))
                    : null,
              ),
            ),
          ),
        PositionedDirectional(
          top: 6,
          start: 6,
          end: 6,
          child: Row(
            children: [
              RoundIconButton(
                icon: Icons.arrow_back,
                onPicture: true,
                tooltip: MaterialLocalizations.of(context).backButtonTooltip,
                onPressed: () => Navigator.maybePop(context),
              ),
              Expanded(
                child: closed == 0
                    ? const SizedBox.shrink()
                    // The sheet already says it, as the page's heading.
                    : ExcludeSemantics(
                        child: Opacity(
                          opacity: closed,
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            child: Text(
                              name,
                              key: const Key('shop-bar-name'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 17,
                                height: 1.35,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                        ),
                      ),
              ),
              ...actions,
            ],
          ),
        ),
      ],
    );
  }

  @override
  bool shouldRebuild(_ShopCover old) => true;
}

/// The shop's sections in one line that stays on top while the products scroll; the current one is underlined red.
class _SectionTabs extends SliverPersistentHeaderDelegate {
  const _SectionTabs({
    required this.key,
    required this.names,
    required this.current,
    required this.keys,
    required this.onTap,
  });
  static const height = 50.0;
  final Key key;
  final List<String> names;
  final int current;
  final Map<int, GlobalKey> keys;
  final ValueChanged<int> onTap;

  @override
  double get minExtent => height;
  @override
  double get maxExtent => height;

  @override
  Widget build(
    BuildContext context,
    double shrinkOffset,
    bool overlaps,
  ) => Container(
    key: key,
    decoration: const BoxDecoration(
      color: Colors.white,
      border: Border(bottom: BorderSide(color: tayarakLine)),
    ),
    // All of them at once: a tab far along the strip can be brought into view.
    child: SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, name) in names.indexed)
            Semantics(
              selected: i == current,
              button: true,
              child: InkWell(
                key: keys[i] ??= GlobalKey(),
                onTap: () => onTap(i),
                child: Container(
                  constraints: const BoxConstraints(minWidth: 48),
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    border: Border(
                      bottom: BorderSide(
                        color: i == current ? tayarakRed : Colors.transparent,
                        width: 3,
                      ),
                    ),
                  ),
                  child: Text(
                    name,
                    maxLines: 1,
                    style: TextStyle(
                      color: i == current ? tayarakInk : tayarakMuted,
                      fontSize: 14.5,
                      fontWeight: i == current
                          ? FontWeight.w800
                          : FontWeight.w600,
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    ),
  );

  @override
  bool shouldRebuild(_SectionTabs old) =>
      old.current != current || old.names.join() != names.join();
}

/// Grey rows while a list loads, so the page never looks empty.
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

  Widget box(double? width, double height) => Container(
    width: width,
    height: height,
    decoration: BoxDecoration(
      color: tayarakTint,
      borderRadius: BorderRadius.circular(10),
    ),
  );

  @override
  Widget build(BuildContext context) => Semantics(
    label: tr('جاري التحميل'),
    child: ExcludeSemantics(
      child: FadeTransition(
        opacity: Tween(begin: .45, end: 1.0).animate(pulse),
        child: Column(
          children: [
            for (var i = 0; i < 4; i++)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                child: Row(
                  children: [
                    Container(
                      width: 92,
                      height: 92,
                      decoration: BoxDecoration(
                        color: tayarakTint,
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          box(160, 16),
                          const SizedBox(height: 10),
                          box(110, 12),
                          const SizedBox(height: 10),
                          box(140, 12),
                        ],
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
    color: tayarakTint,
    child: Center(
      child: Icon(Icons.fastfood_outlined, color: tayarakMuted, size: 34),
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
                  color: tayarakTint,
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

/// A product across the whole width (design v5): its name, a quiet line under it and the price (the old one struck
/// out on a deal) on one side; the picture with [control] («+» or the count) on its corner on the other.
class ProductRow extends StatelessWidget {
  const ProductRow({
    super.key,
    required this.api,
    required this.product,
    required this.onTap,
    required this.control,
    this.subtitle,
    this.pictureKey,
    this.favorite,
  });
  final TayarakApi api;
  final Product product;
  final VoidCallback onTap;
  final Widget control;

  /// Instead of the description (the shop's name in a search).
  final String? subtitle;
  final GlobalKey? pictureKey;

  /// The heart on the picture's top corner.
  final Widget? favorite;
  @override
  Widget build(BuildContext context) {
    final line = subtitle ?? product.description;
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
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
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  if (line != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Text(
                        line,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 13,
                          height: 1.45,
                        ),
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
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            // The picture, with room under its corner for the «+» so every part of it can be touched.
            SizedBox(
              // Wide enough for the count's stepper at any text size.
              width: math.max(
                124,
                104 + 22 * MediaQuery.textScalerOf(context).scale(1),
              ),
              height: 112,
              child: Stack(
                children: [
                  PositionedDirectional(
                    top: 0,
                    start: 0,
                    width: 108,
                    height: 98,
                    child: KeyedSubtree(
                      key: pictureKey,
                      child: ProductPicture(
                        api: api,
                        imageId: product.imageId,
                        imageUrl: product.imageUrl,
                        thumbUrl: product.thumbUrl,
                        name: product.name,
                      ),
                    ),
                  ),
                  if (favorite != null)
                    PositionedDirectional(top: 0, start: 0, child: favorite!),
                  PositionedDirectional(bottom: 0, end: 0, child: control),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class CustomerCart extends StatefulWidget {
  const CustomerCart({
    super.key,
    required this.api,
    this.fromShops = false,
    this.onSheet = false,
    this.onRegionSelected,
  });
  final TayarakApi api;

  /// Opened from a list of shops or products, so «تصفح المحلات» only has to go back there.
  final bool fromShops;

  /// On a sheet over a conversation (a pharmacy's invoice ordered from its chat): the new order's id closes the sheet,
  /// and the customer is back in the conversation.
  final bool onSheet;
  final ValueChanged<String>? onRegionSelected;
  @override
  State<CustomerCart> createState() => _CustomerCartState();
}

/// «السلة» (owner, 31 December 2026): white cards on the grey page. «طلبك» has each shop's lines with their counts;
/// where real orders are open the address, the bill and one red «أكّد الطلب» are on the same page. Pulling it down
/// reads the cart again.
class _CustomerCartState extends State<CustomerCart> with ApiWork {
  void browse() => widget.fromShops || widget.onSheet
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
    store.addListener(findOrder);
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  @override
  void dispose() {
    store.removeListener(findOrder);
    super.dispose();
  }

  /// What the cart's region offers for real cash-on-delivery orders (roadmap F3i); null until it was asked. «Closed» is
  /// only said when the service says it: an answer that did not come offers to try again.
  LiveRegionStatus? region;
  bool get live => region?.live ?? false;
  bool get pickup => region?.pickup ?? false;
  bool get promotionCodes => region?.promotionCodes ?? false;
  List<String>? get vehicles => region?.vehicles;
  Future<void> load() async {
    await work(() async {
      final value = await widget.api.cart();
      final id = value.regionId;
      final status = id == null
          ? const LiveRegionStatus()
          : await widget.api.liveRegionStatus(id);
      store.replace(value);
      // A later read that fails keeps the last answer: the service checks it again with the order.
      if (mounted && (status.known || region == null)) {
        setState(() => region = status);
      }
    });
    await findOrder();
  }

  /// The customer looks at this page, so an order's page may take its place.
  bool get onTop => mounted && (ModalRoute.of(context)?.isCurrent ?? true);

  /// The cart came back empty while a confirmation has no answer yet: the service may have made the order. The same
  /// confirmation goes out again. An empty cart makes no order, so the answer is the order that was made, and its page
  /// opens, or a refusal. Without an answer it stays open, and the page says so.
  Future<void> findOrder() async {
    if (busy || !onTop || !store.maybeOrdered) return;
    final api = widget.api, epoch = api.sessionRevision;
    String? found;
    await work(() async {
      for (final sent in store.unanswered) {
        if (api.sessionRevision != epoch) return;
        try {
          found = await sent.send(api, refused: () => store.refused(sent));
          return;
        } on ApiException catch (_) {
          // The next one may be the order's.
        }
      }
    });
    if (found case final id? when onTop && api.sessionRevision == epoch) {
      openPlaced(id);
    }
  }

  /// The order just made takes this page's place, on its map. Its cart is empty now, and is read again behind it.
  void openPlaced(String id) {
    store.ordered();
    if (widget.onSheet) {
      Navigator.pop(context, id);
      unawaited(store.load());
      return;
    }
    unawaited(
      Navigator.of(context).pushReplacement<void, void>(
        MaterialPageRoute(
          settings: withoutFloatingCart,
          builder: (_) => CustomerOrderTracking(api: widget.api, orderId: id),
        ),
      ),
    );
    unawaited(store.load());
  }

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
            online: region?.online,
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
                builder: (_) =>
                    AddressForm(api: api, current: address, removable: true),
              ),
            ),
          ),
        ),
      );
      if (!mounted) return;
      await load();
      if (placed != null && mounted && api.sessionRevision == epoch) {
        // The order just placed, on its map.
        await Navigator.of(context).push<void>(
          MaterialPageRoute(
            settings: withoutFloatingCart,
            builder: (_) => CustomerOrderTracking(api: api, orderId: placed),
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

  /// The page's own messages, so «تراجع» never stays on screen after the cart it belongs to.
  final messages = GlobalKey<ScaffoldMessengerState>();

  /// Removing a line asks nothing: it can be undone from the message for a few seconds, unless the shop no longer has
  /// it.
  void remove(CartLine line) {
    final before = store.qtyOf(line.key);
    store.setQty(line.key, 0);
    messages.currentState
      ?..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(tr('شلنا {name} من السلة', {'name': line.name})),
          duration: const Duration(seconds: 5),
          persist: false,
          action: line.available
              ? SnackBarAction(
                  label: tr('تراجع'),
                  onPressed: () => store.setQty(line.key, before),
                )
              : null,
        ),
      );
  }

  /// The region's answer is on its way, or about to be asked.
  bool get waiting => busy || (region == null && error == null);

  bool get blocked => cart == null || store.settling || cart!.needsReview;

  /// «4 قطع من محلين»: under the page's name.
  String countLine(List<CartShop> groups) => tr('{pieces} من {shops}', {
    'pieces': piecesText(store.count),
    'shops': shopsText(groups.length),
  });

  @override
  Widget build(BuildContext context) => ScaffoldMessenger(
    key: messages,
    child: CartMessages(api: widget.api, child: cartPage()),
  );

  Widget cartPage() => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      final groups =
          cart?.shops((line) => store.qtyOf(line.key) > 0) ?? const [];
      final filled = groups.isNotEmpty && cart != null;
      // Real orders open here: the cart and the confirmation are one screen (owner, 18 December 2026), with the
      // lines still editable above the address, the price and «أكّد الطلب».
      if (live && filled && widget.api.authenticated) {
        return oneScreen(groups);
      }
      return Scaffold(
        backgroundColor: filled ? tayarakCanvas : null,
        appBar: tayarakBar(
          context,
          title: tr('السلة'),
          subtitle: filled ? countLine(groups) : null,
        ),
        bottomNavigationBar: widget.api.authenticated && filled
            ? summary()
            : null,
        body: !widget.api.authenticated
            ? sessionLost(context)
            : PageBody(
                side: 12,
                onRefresh: load,
                children: [
                  // With lines on the page the bar at its foot says that it is reading.
                  if (!filled)
                    stateNotice()
                  else if (error != null)
                    Notice(error!),
                  if (error != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: OutlinedButton(
                        onPressed: busy ? null : load,
                        child: Text(tr('تحديث السلة قبل المحاولة')),
                      ),
                    ),
                  if (store.maybeOrdered && !busy)
                    EmptyState(
                      icon: Icons.receipt_long_outlined,
                      title: tr('ممكن طلبك يكون اتسجّل'),
                      message: tr(
                        'الرد ماوصلش. شوف «طلباتي» قبل ما تطلب تاني.',
                      ),
                      action: FilledButton(
                        onPressed: openOrders,
                        child: Text(tr('طلباتي')),
                      ),
                    )
                  else if (groups.isEmpty && !busy && error == null)
                    EmptyState(
                      icon: Icons.shopping_bag_outlined,
                      title: tr('السلة لسه فاضية'),
                      message: tr('ضيف احتياجاتك من أي عدد محلات في منطقتك.'),
                      action: FilledButton.icon(
                        onPressed: browse,
                        icon: const Icon(Icons.storefront_outlined),
                        label: Text(tr('تصفح المحلات')),
                      ),
                    ),
                  if (filled)
                    CheckoutCard(title: tr('طلبك'), children: goods(groups)),
                  if (region case final region? when filled && !live)
                    Notice(
                      region.known
                          ? tr(
                              'الطلب الحقيقي لسه مش متاح في منطقتك. تقدر تشوف سعر التوصيل بس.',
                            )
                          : tr('مقدرناش نعرف الطلب متاح في منطقتك ولا لأ.'),
                      tone: region.known ? Tone.info : Tone.warning,
                    ),
                ],
              ),
      );
    },
  );

  /// «السلة» and «تأكيد الطلب» together: the editable lines on top of [LiveCheckoutScreen].
  Widget oneScreen(List<CartShop> groups) {
    final api = widget.api, epoch = api.sessionRevision;
    return LiveCheckoutScreen(
      api: api,
      cart: cart!,
      title: tr('السلة'),
      subtitle: countLine(groups),
      onRefresh: load,
      goods: store.total,
      settling: blocked,
      onStale: store.load,
      onUnanswered: (sent) {
        if (api.sessionRevision == epoch) store.keepUnanswered(sent);
      },
      onRefused: store.refused,
      pickupAvailable: pickup,
      promotionCodes: promotionCodes,
      vehicles: vehicles,
      online: region?.online,
      items: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [if (error != null) Notice(error!), ...goods(groups)],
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
          builder: (_) =>
              AddressForm(api: api, current: address, removable: true),
        ),
      ),
      onPlaced: (id) {
        if (mounted && api.sessionRevision == epoch) openPlaced(id);
      },
    );
  }

  /// «طلباتي», to see whether the order is there. Back here the cart is read again, and the order looked for.
  Future<void> openOrders() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(builder: (_) => CustomerOrders(api: widget.api)),
    );
    if (mounted) await load();
  }

  /// Every shop's lines, one shop under the other, and the way back to add more.
  List<Widget> goods(List<CartShop> groups) => [
    for (final shop in groups) ...[
      shopName(shop),
      for (final invoice in shop.invoices) invoiceLine(invoice),
      for (final line in shop.lines) cartLine(line),
    ],
    Align(
      alignment: AlignmentDirectional.centerStart,
      child: TextButton.icon(
        style: TextButton.styleFrom(
          padding: const EdgeInsetsDirectional.only(end: 12),
        ),
        onPressed: browse,
        icon: const Icon(Icons.add_circle_outline, size: 20),
        label: Text(tr('ضيف منتجات تانية')),
      ),
    ),
  ];

  /// A shop's name on the line that parts its products from the ones above.
  Widget shopName(CartShop shop) {
    final name = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(
          shop.invoices.isEmpty
              ? Icons.storefront_outlined
              : Icons.local_pharmacy_outlined,
          color: tayarakMuted,
          size: 18,
        ),
        const SizedBox(width: 8),
        Flexible(
          child: Text(
            shop.title,
            style: const TextStyle(
              color: tayarakMuted,
              fontSize: 13.5,
              height: 1.45,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    );
    return Padding(
      padding: const EdgeInsets.only(top: 10, bottom: 2),
      child: shop.openNow
          ? Stack(
              alignment: AlignmentDirectional.centerStart,
              children: [
                const Positioned.fill(child: Center(child: Divider(height: 1))),
                ColoredBox(
                  color: tayarakSurface,
                  child: Padding(
                    padding: const EdgeInsetsDirectional.only(end: 10),
                    child: name,
                  ),
                ),
              ],
            )
          : Wrap(
              spacing: 10,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                name,
                StatusChip(tr('مقفول دلوقتي'), tone: Tone.warning),
              ],
            ),
    );
  }

  /// Takes a pharmacy's invoice out of the cart. It stays with its pharmacy, so it can be put back at once.
  Future<void> removeInvoice(CartInvoice invoice) async {
    final problem = await store.setInvoice(invoice.id, inCart: false);
    if (!mounted) return;
    messages.currentState
      ?..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(
            problem ??
                tr('شلنا الفاتورة {number} من السلة', {
                  'number': isolate(invoice.number),
                }),
          ),
          duration: const Duration(seconds: 5),
          persist: false,
          action: problem == null && invoice.available
              ? SnackBarAction(
                  label: tr('تراجع'),
                  onPressed: () =>
                      unawaited(store.setInvoice(invoice.id, inCart: true)),
                )
              : null,
        ),
      );
  }

  /// A pharmacy's invoice in the cart: whole, so there is no count to change.
  Widget invoiceLine(CartInvoice invoice) => Padding(
    key: ValueKey('invoice-${invoice.id}'),
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    tr('فاتورة رقم {number}', {
                      'number': isolate(invoice.number),
                    }),
                    style: const TextStyle(
                      fontSize: 15,
                      height: 1.4,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  Text(
                    tr('{medicines} • السعر والكمية من الصيدلية', {
                      'medicines': medicinesText(invoice.medicineCount),
                    }),
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
                  Text(
                    egpShort(invoice.totalPiasters),
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  TextButton(
                    style: TextButton.styleFrom(
                      foregroundColor: tayarakDeepRed,
                      padding: EdgeInsets.zero,
                    ),
                    onPressed: () =>
                        showInvoice(context, widget.api, invoice.id),
                    child: Text(tr('شوف الأدوية')),
                  ),
                ],
              ),
            ),
            IconButton(
              tooltip: tr('شيل الفاتورة {number} من السلة', {
                'number': invoice.number,
              }),
              color: tayarakInk,
              onPressed: busy || store.settling
                  ? null
                  : () => removeInvoice(invoice),
              icon: const Icon(Icons.delete_outline, size: 21),
            ),
          ],
        ),
        if (!invoice.available)
          Notice(
            tr('الفاتورة دي مش متاحة دلوقتي. شيلها من السلة وكمّل الباقي.'),
          ),
      ],
    ),
  );

  /// A product: its picture, its name, what its count comes to, and the count itself.
  Widget cartLine(CartLine line) {
    final qty = store.qtyOf(line.key);
    final picture = SizedBox(
      width: 60,
      height: 60,
      child: ProductPicture(
        api: widget.api,
        imageId: line.imageId,
        imageUrl: line.imageUrl,
        thumbUrl: line.thumbUrl,
        name: line.name,
      ),
    );
    final name = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          line.name,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
            fontSize: 15,
            height: 1.4,
            fontWeight: FontWeight.w700,
          ),
        ),
        if (line.options.isNotEmpty)
          Text(
            line.options.map((o) => o.name).join(' + '),
            key: ValueKey('options-${line.key}'),
            style: const TextStyle(color: tayarakMuted, fontSize: 13),
          ),
      ],
    );
    final price = Text(
      egpShort(qty * line.observedPiasters),
      style: const TextStyle(
        color: tayarakMuted,
        fontSize: 14,
        height: 1.5,
        fontWeight: FontWeight.w600,
      ),
    );
    final count = QtyStepper(
      qty: qty,
      name: line.name,
      quiet: true,
      enabled: !busy,
      // More of it waits for the customer's review; taking less, or none, is never locked.
      canAdd: line.available && !line.priceChanged,
      // A choice the shop no longer has cannot be ordered in any quantity.
      onSet: (value) => value == 0 || line.optionsProblem != null
          ? remove(line)
          : store.setQty(line.key, value),
    );
    return Dismissible(
      key: ValueKey('line-${line.key}'),
      direction: DismissDirection.endToStart,
      onDismissed: (_) => remove(line),
      background: Container(
        decoration: BoxDecoration(
          color: tayarakRed,
          borderRadius: BorderRadius.circular(14),
        ),
        alignment: AlignmentDirectional.centerEnd,
        padding: const EdgeInsets.symmetric(horizontal: 20),
        child: const Icon(Icons.delete_outline, color: Colors.white),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            LayoutBuilder(
              builder: (context, box) {
                // The picture, the gaps and the count. A name needs room for a word or two beside them; on a narrow phone
                // the count goes under it, beside the price.
                final left = box.maxWidth - 60 - 12 - 4 - 118;
                final beside =
                    left >= MediaQuery.textScalerOf(context).scale(76);
                return Row(
                  crossAxisAlignment: beside
                      ? CrossAxisAlignment.center
                      : CrossAxisAlignment.start,
                  children: [
                    picture,
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: beside
                            ? CrossAxisAlignment.start
                            : CrossAxisAlignment.stretch,
                        children: [
                          name,
                          if (beside)
                            price
                          else
                            Wrap(
                              alignment: WrapAlignment.spaceBetween,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [price, count],
                            ),
                        ],
                      ),
                    ),
                    if (beside) ...[const SizedBox(width: 4), count],
                  ],
                );
              },
            ),
            if (!line.available && line.optionsProblem != null) ...[
              const SizedBox(height: 8),
              Notice(
                tr(
                  'الحجم أو الإضافات اللي اخترتها اتغيّرت. احذف المنتج وضيفه تاني من المحل.',
                ),
                action: removeButton(line),
              ),
            ] else if (!line.available) ...[
              const SizedBox(height: 8),
              Notice(
                tr('المنتج مش متاح بالكمية دي. احذفه أو حدّث السلة.'),
                action: removeButton(line),
              ),
            ],
            if (line.priceChanged && line.optionsProblem == null) ...[
              const SizedBox(height: 8),
              Notice(
                tr('السعر اتغيّر إلى {amount}. راجعه قبل تحديث الكمية.', {
                  'amount': egpShort(line.currentPiasters),
                }),
                tone: Tone.warning,
                // The service refuses the new price too while there is not enough of the product.
                action: !line.available
                    ? null
                    : OutlinedButton(
                        onPressed: busy
                            ? null
                            : () =>
                                  store.setQty(line.key, line.qty, force: true),
                        child: Text(tr('الموافقة على السعر الجديد')),
                      ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  /// What a line's notice asks for, as a button: the swipe says nothing to a new customer or a screen reader.
  Widget removeButton(CartLine line) => OutlinedButton(
    onPressed: busy ? null : () => remove(line),
    child: Text(tr('احذف المنتج')),
  );

  Widget summary() => DecoratedBox(
    decoration: const BoxDecoration(
      color: Colors.white,
      border: Border(top: BorderSide(color: tayarakLine)),
    ),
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
              amountRow(
                tr('إجمالي المنتجات'),
                store.total,
                strong: true,
                short: true,
              ),
              Text(
                tr(
                  'التوصيل بيتحسب حسب العنوان ووسيلة التوصيل، وهتشوفه قبل أي تأكيد.',
                ),
                style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
              ),
              const SizedBox(height: 10),
              if (region?.known != true)
                FilledButton(
                  onPressed: waiting ? null : load,
                  child: Text(waiting ? tr('جاري التحديث') : tr('جرّب تاني')),
                )
              else if (live)
                FilledButton(
                  onPressed: busy || blocked ? null : reviewDelivery,
                  child: Text(
                    tr('كمّل الطلب • {amount}', {'amount': egp(store.total)}),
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

/// The kinds of things «طلباتي» lists (design v5, picture 8).
enum OrdersPart { orders, doctors, anything, parcels, rides }

/// The real orders still on their way, the newest first: each has its card on «طلباتي», and the home's bar tells of
/// them.
List<LiveCustomerOrder> movingOrders(Iterable<LiveCustomerOrder> real) =>
    real
        .where(
          (o) =>
              !const ['DELIVERED', 'CANCELLED', 'DISPUTED'].contains(o.status),
        )
        .toList()
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));

class CustomerOrders extends StatefulWidget {
  const CustomerOrders({
    super.key,
    required this.api,
    this.onSignIn,
    this.onRideAgain,
  });
  final TayarakApi api;

  /// Set when this is a tab, where there is no earlier page to go back to.
  final VoidCallback? onSignIn;

  /// Opens a new ride in place of the page of one that ended.
  final RideAgain? onRideAgain;
  @override
  State<CustomerOrders> createState() => _CustomerOrdersState();
}

/// «طلباتي»: every order on its way on top, each with its progress and «تابع الطلب»; the earlier ones under them with
/// their status, «اطلب تاني» and «قيّم»; «اطلب أي حاجة» requests and parcels in their own parts. Each card says whose
/// goods they are, what was ordered and what it comes to, and opens the order's one page (owner, 24 December 2026).
class _CustomerOrdersState extends State<CustomerOrders> with ApiWork {
  List<OrderSummary> orders = [];

  /// «اطلب أي حاجة» requests (owner, 16 December 2026), in their own part of the page.
  List<AnythingOrder> anything = [];

  /// The real orders as their own page has them: the ones on their way, and what a delivered one still offers.
  List<LiveCustomerOrder> real = const [];

  /// Personal rides, in their own part once the customer has taken one.
  List<RideSummary> rides = const [];
  Future<void> loadRides() async {
    try {
      final rows = await widget.api.rides();
      if (mounted) setState(() => rides = rows);
    } catch (_) {
      // Rides closed in this area: no part for them.
    }
  }

  OrdersPart part = OrdersPart.orders;

  /// Doctors' turns, in their own part once one was booked: what is to come, and what is over.
  DoctorBookings? turns, visits;
  Future<void> loadTurns({bool whole = true}) async {
    try {
      final next = await widget.api.doctorBookings();
      // A turn that is not to come any more is a visit that is over; otherwise nothing changed there.
      if (!whole && turns!.items.every((turn) => next.has(turn.id))) {
        if (mounted) setState(() => turns = next);
        return;
      }
      final past = await widget.api.doctorBookings(past: true);
      if (!mounted) return;
      setState(() {
        turns = next;
        // Older visits that were opened already stay under the newest ones.
        final kept = [
          for (final visit in visits?.items ?? const <DoctorBooking>[])
            if (!past.has(visit.id) && !next.has(visit.id)) visit,
        ];
        visits = kept.isEmpty
            ? past
            : past.followedBy(kept, visits!.nextBefore);
      });
    } catch (_) {
      // Clinics closed on this service: no part for them.
    }
  }

  Future<void> olderVisits() => work(() async {
    final page = await widget.api.doctorBookings(
      past: true,
      before: visits!.nextBefore,
    );
    if (mounted) {
      setState(() => visits = visits!.followedBy(page.items, page.nextBefore));
    }
  });

  Future<void> loadAnything() async {
    try {
      final rows = await widget.api.anythingOrders();
      if (mounted) setState(() => anything = rows);
    } on ApiException catch (_) {
      // The shop orders still show; the next refresh tries the requests again.
    }
  }

  Future<void> loadReal() async {
    try {
      final rows = await widget.api.liveCustomerOrders();
      if (mounted) setState(() => real = rows);
    } catch (_) {
      // Real orders closed in this area: the list alone.
    }
  }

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
    unawaited(loadReal());
    unawaited(loadRides());
    // Asked again only while there is a turn to follow.
    if (turns?.items.isNotEmpty ?? false) {
      unawaited(loadTurns(whole: false));
    }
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
    if (!next) {
      unawaited(loadAnything());
      unawaited(loadReal());
      unawaited(loadRides());
      unawaited(loadTurns());
    }
    final page = await widget.api.orders(cursor: next ? cursor : null);
    if (mounted) {
      setState(() {
        orders = next ? [...orders, ...page.items] : page.items;
        cursor = page.cursor;
      });
    }
  });

  /// Asks to cancel a practice order. A real one is cancelled at the end of its own page.
  Future<void> cancel(OrderSummary order) async {
    var reason = '';
    final form = GlobalKey<FormState>();
    // Design v5 (picture 20): a sheet with the reason and two clear buttons, keep the order or cancel it.
    final confirmed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(sheet).bottom),
        child: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: Form(
              key: form,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    tr('طلب إلغاء الطلب بالكامل'),
                    style: const TextStyle(
                      fontSize: 21,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    tr('طلب رقم {code}', {'code': order.code}),
                    style: const TextStyle(color: tayarakMuted),
                  ),
                  const SizedBox(height: 14),
                  TextFormField(
                    onChanged: (value) {
                      reason = value;
                    },
                    maxLength: 500,
                    buildCounter: lateCounter,
                    decoration: InputDecoration(labelText: tr('سبب الإلغاء')),
                    autovalidateMode: recheck,
                    validator: (value) => (value?.trim().isNotEmpty ?? false)
                        ? null
                        : tr('اكتب السبب'),
                  ),
                  const SizedBox(height: 4),
                  Notice(
                    tr(
                      'الطلب ده يشمل كل المحلات. طلب الإلغاء مش تأكيد استرداد فلوس؛ المرتجعات والمبالغ بتتراجع بشكل منفصل.',
                    ),
                    tone: Tone.info,
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: FilledButton(
                          style: FilledButton.styleFrom(
                            backgroundColor: tayarakCanvas,
                            foregroundColor: tayarakInk,
                          ),
                          onPressed: () => Navigator.pop(sheet, false),
                          child: Text(tr('رجوع')),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: FilledButton(
                          onPressed: () {
                            if (form.currentState!.validate()) {
                              Navigator.pop(sheet, true);
                            }
                          },
                          child: Text(tr('إرسال طلب الإلغاء')),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    final value = reason.trim();
    if (confirmed == true && mounted) {
      await work(() async {
        try {
          await widget.api.requestCancellation(order.id, value, mutationKey());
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
      });
    }
  }

  /// A card's frame: white with a thin edge, a tap opens it.
  Widget frame({required Widget child, VoidCallback? onTap, Color? edge}) =>
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 6),
        child: Material(
          color: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: BorderSide(
              color: edge ?? tayarakLine,
              width: edge == null ? 1 : 1.5,
            ),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: Padding(padding: const EdgeInsets.all(14), child: child),
          ),
        ),
      );

  /// The icon square at a card's start.
  Widget badge(IconData icon) => Container(
    width: 48,
    height: 48,
    decoration: BoxDecoration(
      color: tayarakTint,
      borderRadius: BorderRadius.circular(14),
    ),
    child: Icon(icon, color: tayarakMuted, size: 24),
  );

  /// An order's day and number, beside its state.
  String dayAndCode(DateTime? at, String code) => at == null
      ? tr('رقم {code}', {'code': code})
      : tr('{day} • رقم {code}', {'day': cairoListDay(at), 'code': code});

  /// The top of an order's card: what it is, with the sign that the card opens, then its state beside a quiet [note].
  Widget cardHead(IconData icon, String title, Widget state, String note) =>
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          badge(icon),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 15.5,
                          height: 1.5,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    const SizedBox(width: 4),
                    const Padding(
                      padding: EdgeInsets.only(top: 2),
                      child: Icon(
                        Icons.chevron_right,
                        size: 20,
                        color: tayarakMuted,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 2),
                Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    state,
                    Text(
                      note,
                      style: const TextStyle(color: tayarakMuted, fontSize: 13),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      );

  /// What was ordered, in one short line under the card's top; nothing when it is not known.
  Widget itemsRow(String items) => items.isEmpty
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Text(
            items,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 14, height: 1.6),
          ),
        );

  /// What an order comes to. The delivery is in it, and the words say so.
  Widget totalText(int piasters, {bool delivery = true, String after = ''}) =>
      Text(
        (delivery
                ? tr('{amount} بالتوصيل', {'amount': egp(piasters)})
                : egp(piasters)) +
            after,
        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
      );

  /// An order on its way: its shops, its goods, what is paid, its progress and «تابع الطلب».
  Widget movingCard(LiveCustomerOrder order) => frame(
    edge: tayarakRed,
    onTap: () => openTracking(order.id),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        cardHead(
          order.isPickup ? Icons.storefront_outlined : Icons.delivery_dining,
          order.shopsLine.isEmpty ? tr('طلبك') : order.shopsLine,
          StatusChip(customerOrderState(order), tone: Tone.info),
          dayAndCode(order.createdAt, orderCode(order.id)),
        ),
        itemsRow(order.itemsLine),
        const SizedBox(height: 6),
        totalText(order.totalPiasters, delivery: !order.isPickup),
        if (stepsReached(order) case final done?) ...[
          const SizedBox(height: 12),
          StepBars(
            steps: order.isPickup ? pickupSteps : deliverySteps,
            done: done,
            labels: false,
          ),
        ],
        const SizedBox(height: 14),
        FilledButton(
          key: Key('orders-follow-${order.id}'),
          onPressed: () => openTracking(order.id),
          child: Text(tr('تابع الطلب')),
        ),
      ],
    ),
  );

  /// The order's one page; the list then shows what changed there.
  Future<void> openTracking(String id) async {
    await openOrderTracking(
      context,
      widget.api,
      id,
      known: real.where((o) => o.id == id).firstOrNull,
    );
    if (mounted) await quietRefresh();
  }

  /// A «اطلب أي حاجة» request, shaped like the other order cards.
  Widget anythingCard(AnythingOrder request) {
    final first = request.lines.isEmpty ? '' : request.lines.first.text;
    final more = request.lines.length - 1;
    Future<void> open() async {
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          settings: withoutFloatingCart,
          builder: (_) => AnythingOrderScreen(api: widget.api, id: request.id),
        ),
      );
      await loadAnything();
    }

    return frame(
      onTap: open,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          cardHead(
            Icons.shopping_basket_outlined,
            tr('اطلب أي حاجة'),
            StatusChip(request.statusLabel, tone: anythingTone(request.status)),
            dayAndCode(request.createdAt, request.code),
          ),
          if (first.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                andMore(first, more),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 14, height: 1.6),
              ),
            ),
          const SizedBox(height: 6),
          Text(
            tr('توصيل {amount}', {'amount': egp(request.feePiasters)}),
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
          ),
        ],
      ),
    );
  }

  Widget orderCard(OrderSummary order) {
    void open() {
      if (!order.sandbox) return unawaited(openTracking(order.id));
      Navigator.push(
        context,
        // A placed order is not the cart: no floating cart over it (owner, 15 December 2026).
        MaterialPageRoute<void>(
          settings: withoutFloatingCart,
          builder: (_) =>
              CustomerOrderDetail(api: widget.api, orderId: order.id),
        ),
      );
    }

    // An older service names neither the goods nor the whole price: the order's own page has them.
    final own = real.where((o) => o.id == order.id).firstOrNull;
    final shops = order.shops.isEmpty ? own?.shopsLine ?? '' : order.shops;
    final items = order.itemsLine.isEmpty
        ? own?.itemsLine ?? ''
        : order.itemsLine;
    final total = order.totalPiasters ?? own?.totalPiasters;
    final pickup = order.isPickup || (own?.isPickup ?? false);
    final trial = order.sandbox ? tr(' • تجريبي') : '';
    final small = ButtonStyle(
      minimumSize: const WidgetStatePropertyAll(Size(48, 44)),
      tapTargetSize: MaterialTapTargetSize.padded,
      padding: const WidgetStatePropertyAll(
        EdgeInsets.symmetric(horizontal: 14),
      ),
      shape: WidgetStatePropertyAll(
        RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      textStyle: const WidgetStatePropertyAll(
        TextStyle(
          fontFamily: 'Cairo',
          fontSize: 14,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
    final again = OutlinedButton.icon(
      style: small.copyWith(
        foregroundColor: const WidgetStatePropertyAll(tayarakDeepRed),
        side: const WidgetStatePropertyAll(
          BorderSide(color: tayarakRed, width: 1.5),
        ),
      ),
      onPressed: busy ? null : () => openReorder(context, widget.api, order.id),
      icon: const Icon(Icons.replay_rounded, size: 18),
      label: Text(tr('اطلب تاني')),
    );
    final rate = TextButton.icon(
      style: small.copyWith(
        backgroundColor: const WidgetStatePropertyAll(tayarakCanvas),
        foregroundColor: const WidgetStatePropertyAll(tayarakInk),
      ),
      onPressed: () => Navigator.push(
        context,
        MaterialPageRoute<void>(
          builder: (_) => ReviewOrderScreen(api: widget.api, orderId: order.id),
        ),
      ),
      icon: const Icon(Icons.star_border_rounded, size: 18),
      label: Text(tr('قيّم')),
    );
    return frame(
      onTap: open,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          cardHead(
            orderStatusIcon(order.status),
            shops.isEmpty
                ? tr('طلب من {shops}', {'shops': shopsText(order.vendors)})
                : shops,
            StatusChip(
              statusLabel(order.status),
              tone: statusTone(order.status),
            ),
            dayAndCode(order.createdAt, order.code),
          ),
          itemsRow(items),
          if (order.sandbox && order.cancellation != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                tr('طلب الإلغاء: {status} • مش تأكيد استرداد', {
                  'status': statusLabel(order.cancellation!),
                }),
                style: const TextStyle(fontSize: 13),
              ),
            ),
          const SizedBox(height: 10),
          // The price and the two buttons share a line; they wrap on a narrow phone or with large text.
          Wrap(
            spacing: 8,
            runSpacing: 4,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              total == null
                  ? Text(
                      tr('منتجات {amount}', {
                            'amount': egp(order.goodsPiasters),
                          }) +
                          trial,
                      style: const TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                      ),
                    )
                  : totalText(total, delivery: !pickup, after: trial),
              Wrap(
                spacing: 8,
                runSpacing: 4,
                children: [if (order.status == 'DELIVERED') rate, again],
              ),
            ],
          ),
          if (order.sandbox &&
              order.cancellable &&
              !const [
                'REQUESTED',
                'PROCESSING',
                'DISPUTED',
              ].contains(order.cancellation))
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton(
                onPressed: busy ? null : () => cancel(order),
                child: Text(tr('طلب إلغاء الطلب بالكامل')),
              ),
            ),
        ],
      ),
    );
  }

  /// A parcel: it opens on its own page.
  Widget parcelCard(OrderSummary order) => frame(
    onTap: () => openParcel(context, widget.api, order.id),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        cardHead(
          Icons.local_shipping_outlined,
          tr('طرد'),
          StatusChip(
            parcelOrderStatusLabel(order.status),
            tone: switch (order.status) {
              'DELIVERED' => Tone.success,
              'CANCELLED' => Tone.neutral,
              _ => Tone.info,
            },
          ),
          dayAndCode(order.createdAt, order.code),
        ),
        if (order.totalPiasters case final fee?)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              tr('توصيل {amount}', {'amount': egp(fee)}),
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
            ),
          ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final tab = widget.onSignIn != null;
    final shops = orders.where((o) => o.kind != 'PARCEL').toList();
    final parcels = orders.where((o) => o.kind == 'PARCEL').toList();
    final moving = movingOrders(real);
    final parts = [
      (OrdersPart.orders, tr('الطلبات')),
      if ((turns?.items.isNotEmpty ?? false) ||
          (visits?.items.isNotEmpty ?? false))
        (OrdersPart.doctors, tr('حجوزات الدكاترة')),
      if (anything.isNotEmpty) (OrdersPart.anything, tr('اطلب أي حاجة')),
      if (parcels.isNotEmpty) (OrdersPart.parcels, tr('الطرود')),
      if (rides.isNotEmpty) (OrdersPart.rides, tr('المشاوير')),
    ];
    var showing = parts.any((p) => p.$1 == part) ? part : OrdersPart.orders;
    // Nothing among the shop orders: the first part that has something opens instead.
    if (showing == OrdersPart.orders &&
        shops.isEmpty &&
        moving.isEmpty &&
        parts.length > 1) {
      showing = parts[1].$1;
    }
    final onTheWay = {for (final order in moving) order.id};
    final earlier = shops.where((o) => !onTheWay.contains(o.id)).toList();
    final listed = earlier
        .where(
          (o) => filter == OrderFilter.all || orderGroup(o.status) == filter,
        )
        .toList();
    void help() => Navigator.push(
      context,
      MaterialPageRoute<void>(
        builder: (_) => CustomerHelpScreen(api: widget.api),
      ),
    );
    final refresh = RoundIconButton(
      icon: Icons.refresh,
      tooltip: tr('تحديث الطلبات'),
      onPressed: busy ? null : load,
    );
    final support = RoundIconButton(
      icon: Icons.headset_mic_outlined,
      tooltip: tr('الدعم'),
      onPressed: help,
    );
    final body = !widget.api.authenticated
        ? sessionLost(context, onSignIn: widget.onSignIn)
        : RefreshIndicator(
            onRefresh: load,
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: EdgeInsets.only(
                bottom:
                    (tab ? 96 : 24) +
                    FootBarScope.roomOf(context) +
                    MediaQuery.paddingOf(context).bottom,
              ),
              children: [
                if (tab)
                  TabHeader(
                    tr('طلباتي'),
                    actions: [refresh, support, const SizedBox(width: 4)],
                  ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: stateNotice(),
                ),
                if (parts.length > 1)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
                    child: Segmented<OrdersPart>(
                      value: showing,
                      options: parts,
                      onChanged: (value) => setState(() => part = value),
                    ),
                  ),
                if (orders.isEmpty &&
                    anything.isEmpty &&
                    moving.isEmpty &&
                    showing == OrdersPart.orders &&
                    !busy &&
                    error == null)
                  EmptyState(
                    icon: Icons.receipt_long_outlined,
                    title: tr('لسه مفيش طلبات في حسابك.'),
                  ),
                if (showing == OrdersPart.orders) ...[
                  for (final order in moving) movingCard(order),
                  if (earlier.isNotEmpty) ...[
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                      child: Text(
                        tr('طلبات قبل كده'),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    FilterChips<OrderFilter>(
                      padding: 16,
                      value: filter,
                      options: [
                        (OrderFilter.all, tr('الكل')),
                        (OrderFilter.active, tr('جارية')),
                        (OrderFilter.delivered, tr('اتسلّمت')),
                        (OrderFilter.cancelled, tr('اتلغت')),
                      ],
                      onSelected: (value) => setState(() => filter = value),
                    ),
                  ],
                  if (earlier.isNotEmpty && listed.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 18),
                      child: Text(
                        tr('مفيش طلبات هنا في الصفحات اللي اتحمّلت.'),
                        textAlign: TextAlign.center,
                        style: const TextStyle(color: tayarakMuted),
                      ),
                    ),
                  for (final order in listed) orderCard(order),
                  if (cursor != null)
                    Padding(
                      padding: const EdgeInsets.all(16),
                      child: OutlinedButton(
                        onPressed: busy ? null : () => load(true),
                        child: Text(tr('طلبات أقدم')),
                      ),
                    ),
                ] else if (showing == OrdersPart.doctors) ...[
                  DoctorBookingCards(
                    api: widget.api,
                    next: turns,
                    past: visits,
                    onBack: loadTurns,
                    onOlder: visits?.nextBefore == null || busy
                        ? null
                        : olderVisits,
                  ),
                ] else if (showing == OrdersPart.anything) ...[
                  for (final request in anything) anythingCard(request),
                ] else if (showing == OrdersPart.rides) ...[
                  for (final ride in rides)
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: RideCard(
                        api: widget.api,
                        ride: ride,
                        onBack: loadRides,
                        onAgain: widget.onRideAgain,
                      ),
                    ),
                ] else ...[
                  for (final order in parcels) parcelCard(order),
                  if (cursor != null)
                    Padding(
                      padding: const EdgeInsets.all(16),
                      child: OutlinedButton(
                        onPressed: busy ? null : () => load(true),
                        child: Text(tr('طلبات أقدم')),
                      ),
                    ),
                ],
              ],
            ),
          );
    if (tab) return SafeArea(bottom: false, child: body);
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('طلباتي')),
        actions: [refresh, support, const SizedBox(width: 8)],
      ),
      body: body,
    );
  }
}

/// The page of a practice order (sandbox). A real order has its own page, [CustomerOrderTracking].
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
          RoundIconButton(
            icon: Icons.refresh,
            tooltip: tr('تحديث التفاصيل'),
            onPressed: busy ? null : load,
          ),
          const SizedBox(width: 8),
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
                    padding: const EdgeInsets.only(top: 10, bottom: 6),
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
                    LinkRow(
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
                    LinkRow(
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
                    LinkRow(
                      icon: Icons.chat_bubble_outline,
                      title: tr('محادثة المندوب'),
                      subtitle: tr('بعد ما مندوب يقبل الطلب'),
                      onTap: () => chat('rider', tr('محادثة المندوب')),
                    ),
                  const SizedBox(height: 8),
                  // The shops whose goods came, then any that refused its part.
                  for (final billed in [true, false])
                    for (final child in objects(value['vendorOrders']))
                      if ((child['billed'] != false) == billed)
                        branchCard(child, sandbox),
                  const SizedBox(height: 8),
                  // Only the delivery fee: each shop's goods are in its own card above (owner, 15 December 2026).
                  if (value['deliveryFeePiasters'] != null)
                    amountRow(
                      tr('التوصيل'),
                      integer(value['deliveryFeePiasters']),
                    ),
                  const SizedBox(height: 8),
                  Center(
                    child: TextButton.icon(
                      style: TextButton.styleFrom(
                        foregroundColor: tayarakMuted,
                      ),
                      onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => SupportRequestScreen(
                            api: widget.api,
                            orderId: widget.orderId,
                          ),
                        ),
                      ),
                      icon: const Icon(Icons.headset_mic_outlined),
                      label: Text(tr('محتاج مساعدة في الطلب؟')),
                    ),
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
                  switch (shopPlace(
                    child['vendorName'] as String? ?? '',
                    child['branchLabel'] as String?,
                  )) {
                    '' => tr('محل'),
                    final place => place,
                  },
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                StatusChip(statusLabel(status), tone: statusTone(status)),
              ],
            ),
            const Divider(),
            // What is still in the order, as everywhere else: units taken out, chosen sizes and replacements.
            OrderLinesList(
              lines: [
                for (final (i, item) in objects(child['items']).indexed)
                  OrderLine.fromJson({
                    ...item,
                    // Without the lines' ids a replacement cannot name what it replaced.
                    if (item['id'] == null) ...{
                      'id': '$i',
                      'replacesItemId': null,
                    },
                  }),
              ],
            ),
            const Divider(),
            amountRow(
              tr('منتجات المحل'),
              integer(child['itemTotalPiasters']),
              struck: child['billed'] == false,
            ),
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

/// The order's state in big words, and its four milestones as short bars. A cancelled or disputed order shows its
/// state instead of pretending it is still moving forward.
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
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          header: true,
          child: Text(
            statusLabel(status),
            style: const TextStyle(
              fontSize: 22,
              height: 1.35,
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
        if (moving) ...[
          const SizedBox(height: 14),
          StepBars(steps: [for (final s in steps) s.$2], done: at + 1),
        ],
      ],
    );
  }
}

/// A shop in a list (design v5, picture 2): its square picture, its name with the rating right beside it, what it
/// cooks, and its preparation time and lowest delivery fee, each only when the service gives it. A closed shop is
/// quieter and says when it opens.
class ShopRow extends StatelessWidget {
  const ShopRow({
    super.key,
    required this.api,
    required this.branch,
    required this.onTap,
    this.tag,
    this.trailing,
  });
  final TayarakApi api;
  final Branch branch;
  final VoidCallback onTap;

  /// A short label on the picture («عليه عرض»).
  final String? tag;

  /// At the row's end, for example a heart.
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    final closed = branch.closedLine();
    final food = Cuisine.line(branch.cuisines);
    final kind = food.isNotEmpty
        ? food
        : branchNote(branch.vendorName, branch.label);
    return Semantics(
      button: true,
      label: [
        branch.vendorName,
        ratingWords(branch.rating),
        ?kind,
        ?prepText(branch),
        ?deliveryFromText(branch),
        ?tag,
        ?closed,
      ].join(tr('، ')),
      excludeSemantics: trailing == null,
      // With a button of its own beside it, the row keeps the press that is inside.
      onTap: trailing == null ? onTap : null,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
          child: Row(
            children: [
              ShopPicture(
                api: api,
                branch: branch,
                width: 92,
                height: 92,
                tag: tag,
                dim: closed != null,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    ShopTitle(name: branch.vendorName, rating: branch.rating),
                    if (kind != null)
                      Text(
                        kind,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 13,
                          height: 1.5,
                        ),
                      ),
                    if (closed != null)
                      Row(
                        children: [
                          const Icon(
                            Icons.lock_clock_outlined,
                            size: 15,
                            color: tayarakDeepRed,
                          ),
                          const SizedBox(width: 3),
                          Expanded(
                            child: Text(
                              closed,
                              style: const TextStyle(
                                color: tayarakDeepRed,
                                fontSize: 12.5,
                                height: 1.5,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ],
                      )
                    else
                      ShopMeta(branch: branch),
                  ],
                ),
              ),
              ?trailing,
            ],
          ),
        ),
      ),
    );
  }
}
