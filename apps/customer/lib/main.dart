import 'dart:async';
import 'dart:ui' as ui;

import 'package:latlong2/latlong.dart' show LatLng;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart' show newPasswordMinimum;
import 'package:tayarak_api/crash_reports.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:flutter/services.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/session_store.dart';
import 'package:tayarak_api/splash.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

import 'customer_anything.dart';
import 'customer_offers.dart';
import 'connected_customer.dart';
import 'customer_design.dart';
import 'customer_ride.dart';
import 'floating_cart.dart';
import 'l10n_en.dart';
import 'customer_search.dart';
import 'home_banners.dart';
import 'home_discovery.dart';
import 'home_live_strip.dart';
import 'saved_area.dart';

const brandRed = tayarakRed;
const ink = tayarakInk;

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  addEnglish(customerEnglish);
  await LanguageStore.load();
  // Off unless the build sets CRASH_REPORTS=true (roadmap F6e).
  installCrashReports(
    base: TayarakApi.configured().base,
    app: 'customer',
    version: const String.fromEnvironment('APP_VERSION', defaultValue: 'dev'),
  );
  // Customers may choose an 8-character password (owner decision D10).
  newPasswordMinimum = 8;
  runApp(const TayarakCustomer());
}

class TayarakCustomer extends StatefulWidget {
  const TayarakCustomer({super.key, this.client});
  final TayarakApi? client;
  @override
  State<TayarakCustomer> createState() => _TayarakCustomerState();
}

class _TayarakCustomerState extends State<TayarakCustomer> {
  final cart = FloatingCartController();
  @override
  void dispose() {
    cart.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => LanguageScope(
    builder: (context, language) => MaterialApp(
      debugShowCheckedModeBanner: false,
      title: tr('طيارك'),
      navigatorObservers: [cart],
      builder: (context, child) =>
          FloatingCartLayer(controller: cart, child: child!),
      locale: appLocale,
      supportedLocales: supportedAppLocales,
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      // Pages fade forward instead of zooming: calmer between the shop, the cart and the checkout.
      theme: tayarakTheme().copyWith(
        pageTransitionsTheme: const PageTransitionsTheme(
          builders: {
            TargetPlatform.android: FadeForwardsPageTransitionsBuilder(),
          },
        ),
      ),
      home: TayarakSplash(
        colors: SplashColors.customer,
        tagline: tr('طلباتك، بكل عناية'),
        onDone: cart.opened,
        child: CustomerHome(client: widget.client),
      ),
    ),
  );
}

// Runtime source rectangles retain the owner's actual art; all actionable UI
// and Arabic labels are native widgets with semantics, never screenshot buttons.
class ReferenceArt extends StatefulWidget {
  const ReferenceArt(this.source, this.rect, {super.key, this.fade = false});
  final int source;
  final Rect rect;

  /// Softens the crop's edges into a surrounding colour it nearly matches.
  final bool fade;
  @override
  State<ReferenceArt> createState() => _ReferenceArtState();
}

class _ReferenceArtState extends State<ReferenceArt> {
  static final Map<int, Future<ui.Image>> _cache = {};
  Future<ui.Image> load() => _cache.putIfAbsent(widget.source, () async {
    final data = await rootBundle.load('assets/reference-${widget.source}.jpg');
    final codec = await ui.instantiateImageCodec(data.buffer.asUint8List());
    final frame = await codec.getNextFrame();
    codec.dispose();
    return frame.image;
  });
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: FutureBuilder<ui.Image>(
      future: load(),
      builder: (context, snapshot) => snapshot.hasData
          ? CustomPaint(
              painter: _ArtPainter(snapshot.data!, widget.rect, widget.fade),
              size: Size.infinite,
            )
          : const SizedBox.expand(),
    ),
  );
}

class _ArtPainter extends CustomPainter {
  _ArtPainter(this.image, this.source, this.fade);
  final ui.Image image;
  final Rect source;
  final bool fade;
  @override
  void paint(Canvas canvas, Size size) {
    final fitted = applyBoxFit(BoxFit.contain, source.size, size);
    final target = Alignment.center.inscribe(
      fitted.destination,
      Offset.zero & size,
    );
    final paint = Paint()..filterQuality = FilterQuality.high;
    if (!fade) return canvas.drawImageRect(image, source, target, paint);
    canvas
      ..saveLayer(target, Paint())
      ..drawImageRect(image, source, target, paint);
    for (final (begin, end) in const [
      (Alignment.centerLeft, Alignment.centerRight),
      (Alignment.topCenter, Alignment.bottomCenter),
    ]) {
      canvas.drawRect(
        target,
        Paint()
          ..blendMode = BlendMode.dstIn
          ..shader = LinearGradient(
            begin: begin,
            end: end,
            stops: const [0, .07, .93, 1],
            colors: const [
              Color(0x00000000),
              Color(0xFF000000),
              Color(0xFF000000),
              Color(0x00000000),
            ],
          ).createShader(target),
      );
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_ArtPainter oldDelegate) =>
      image != oldDelegate.image ||
      source != oldDelegate.source ||
      fade != oldDelegate.fade;
}

/// Art, colour and the real vendor category. A null category has no shops yet.
List<(String, Color, Rect, String?)> get categories => [
  (tr('مخابز'), tayarakRedSoft, Rect.fromLTWH(450, 686, 114, 92), 'BAKERY'),
  (
    tr('خضار وفاكهة'),
    tayarakRedSoft,
    Rect.fromLTWH(310, 688, 115, 89),
    'GROCERY',
  ),
  (
    tr('سوبر ماركت'),
    Color(0xFFF0F0ED),
    Rect.fromLTWH(169, 688, 113, 89),
    'GROCERY',
  ),
  (tr('توصيل طرود'), tayarakRedSoft, Rect.fromLTWH(26, 688, 115, 91), null),
  (tr('مطاعم'), tayarakRedSoft, Rect.fromLTWH(311, 839, 113, 91), 'RESTAURANT'),
  (
    tr('محلات متنوعة'),
    tayarakGoldSoft,
    Rect.fromLTWH(169, 838, 112, 92),
    'OTHER',
  ),
  (tr('صيدليات'), infoSoft, Rect.fromLTWH(27, 838, 113, 91), null),
  (tr('المزيد'), tayarakRedSoft, Rect.fromLTWH(459, 846, 96, 75), 'ALL'),
];

class CustomerHome extends StatefulWidget {
  const CustomerHome({super.key, this.client});
  final TayarakApi? client;
  @override
  State<CustomerHome> createState() => _CustomerHomeState();
}

class _CustomerHomeState extends State<CustomerHome> {
  late final api =
      widget.client ??
      TayarakApi.configured(
        store: KeystoreSessionStore.forThisDevice('customer'),
      );
  @override
  void initState() {
    super.initState();
    // On Android the customer stays signed in between launches (roadmap F5d).
    if (widget.client == null) {
      // Off unless the build carries the Firebase settings (docs/production/PUSH.md).
      PushNotices.attach(
        api,
        onOpen: (target) {
          if (mounted && api.authenticated) {
            openNotifications(context, api, first: target);
          }
        },
      );
    }
    // Signed in already (a client handed in): whether rides are open here decides the ride tile.
    if (widget.client?.authenticated == true) {
      unawaited(loadRide().catchError((Object _) {}));
    }
    // A client handed in with a stored session but not signed in yet is a cold start too (tests).
    final client = widget.client;
    if (client == null || (client.store != null && !client.authenticated)) {
      unawaited(
        api.restore(requiredRole: 'CUSTOMER').then((me) {
          if (me != null && mounted) {
            setState(() {});
            // The home shows the area this account chose on this phone, as the shops page does (QA 1.0.0 re-test).
            loadRegion();
            loadRide();
          }
        }),
      );
    }
  }

  @override
  void dispose() {
    if (widget.client == null) api.close();
    super.dispose();
  }

  int tab = 2;
  String query = '';

  /// Null until a region is chosen.
  String? region;
  void setRegion(String? name) {
    if (!mounted) return;
    final changed = name != region;
    setState(() => region = name);
    if (changed) unawaited(loadRide().catchError((Object _) {}));
  }

  /// A returning customer sees their own region, not a request to choose one.
  Future<void> loadRegion() async {
    if (!api.authenticated || region != null) return;
    try {
      final areas = await api.regions();
      // The cart's area, or the one this account chose on this phone before (an order empties the cart, B12).
      final id = await SavedArea.of(api).restore(await api.cart(), areas);
      if (id == null) return;
      final name = areas.where((area) => area.id == id).firstOrNull?.name;
      if (name != null && api.authenticated) setRegion(name);
    } on ApiException catch (_) {}
  }

  /// The customer's open ride, for the shortcut on the home page. Null when there is none or rides are closed.
  String? activeRideId;

  /// Whether personal rides are open in the customer's area: the home shows «مشوار شخصي» only then.
  bool rideOpen = false;
  Future<void> loadRide() async {
    if (!api.authenticated) return;
    final ride = await api.activeRide();
    var open = false;
    try {
      final id = (await api.cart()).regionId;
      if (id != null) open = (await api.rideRegion(id)).open;
    } on ApiException catch (_) {}
    if (mounted && (ride?.id != activeRideId || open != rideOpen)) {
      setState(() {
        activeRideId = ride?.id;
        rideOpen = open;
      });
    }
  }

  bool openingRide = false;

  /// Personal ride: open only where the service says so for the customer's region; an open ride is shown first.
  Future<void> openRide() async {
    final title = tr('مشوار شخصي');
    if (!api.authenticated) {
      return details(
        title,
        tr('سجّل دخولك علشان نشوف المشاوير متاحة في منطقتك ولا لأ.'),
        login: true,
      );
    }
    if (openingRide) return;
    openingRide = true;
    try {
      Region? area;
      var status = RideRegionStatus.closed;
      try {
        final id = (await api.cart()).regionId;
        if (id != null) {
          status = await api.rideRegion(id);
          if (status.open) {
            area = (await api.regions()).where((r) => r.id == id).firstOrNull;
          }
        }
      } on ApiException catch (_) {}
      if (!mounted) return;
      if (!status.open || status.vehicles.isEmpty || area == null) {
        return details(
          title,
          tr('الخدمة دي لسه مش متاحة. هتظهر هنا أول ما تتفعّل.'),
        );
      }
      final open = await api.activeRide();
      if (!mounted) return;
      if (open == null && status.paused) {
        return details(
          title,
          tr('طلبات المشاوير واقفة مؤقتًا في منطقتك. جرّب كمان شوية.'),
        );
      }
      final region = area;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => open != null
              ? CustomerRideScreen(api: api, rideId: open.id)
              : CustomerRideRequest(
                  api: api,
                  regionId: region.id,
                  status: status,
                  center: region.centerLat == null
                      ? null
                      : LatLng(region.centerLat!, region.centerLng!),
                ),
        ),
      );
      if (mounted) await loadRide();
    } finally {
      openingRide = false;
    }
  }

  void details(String title, String message, {bool login = false}) =>
      showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        builder: (sheet) => SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 23,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                const SizedBox(height: 8),
                Text(message),
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: () {
                    Navigator.pop(sheet);
                    if (login) setState(() => tab = 4);
                  },
                  child: Text(login ? tr('تسجيل الدخول') : tr('تمام')),
                ),
              ],
            ),
          ),
        ),
      );

  /// Opens real shops for a signed-in customer; never a pretend catalogue.
  void openShops(String title, String? category) {
    if (title == tr('صيدليات')) {
      unawaited(openPharmacies(title));
    } else if (category == null) {
      details(title, tr('الخدمة دي لسه مش متاحة. هتظهر هنا أول ما تتفعّل.'));
    } else if (!api.authenticated) {
      details(
        title,
        tr('سجّل دخولك علشان تشوف المحلات المتاحة في منطقتك.'),
        login: true,
      );
    } else {
      Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => CustomerMarket(
            api: api,
            onRegionSelected: setRegion,
            category: category == 'ALL' ? null : category,
          ),
        ),
      );
    }
  }

  /// Pharmacies: buying medicine stays off. Where staff opened pharmacy chat for the customer's region, the list of
  /// pharmacies to ask a question («كلّم الصيدلية», docs/production/PHARMACY_CHAT.md); the same message everywhere else.
  bool openingPharmacies = false;
  Future<void> openPharmacies(String title) async {
    void closed() => details(
      title,
      tr(
        'شراء الأدوية غير مفعّل. لازم مراجعة صيدلي مرخّص والموافقات القانونية قبل إتاحته.',
      ),
    );
    if (!api.authenticated) return closed();
    if (openingPharmacies) return;
    openingPharmacies = true;
    try {
      String? regionId;
      PharmacyList? list;
      try {
        regionId = (await api.cart()).regionId;
        if (regionId != null) list = await api.pharmacies(regionId);
      } on ApiException catch (_) {}
      if (!mounted) return;
      if (regionId == null || list == null || !list.open) return closed();
      final region = regionId;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) =>
              PharmacyListScreen(api: api, regionId: region, first: list),
        ),
      );
    } finally {
      openingPharmacies = false;
    }
  }

  /// «اطلب أي حاجة»: the request screen where the service opened it; it offers the shop list everywhere else.
  void orderAnything() {
    if (!api.authenticated) {
      details(
        tr('اطلب أي حاجة'),
        tr('سجّل دخولك علشان تطلب أي حاجة من أي محل في منطقتك.'),
        login: true,
      );
      return;
    }
    openAnything(
      context,
      api,
      onShops: () => openShops(tr('اطلب أي حاجة'), 'ALL'),
    );
  }

  /// Parcel delivery: the hub where the service opened parcels for the customer's region, the same "not available
  /// yet" sheet everywhere else (docs/production/PARCELS.md).
  bool openingParcels = false;
  Future<void> openParcels() async {
    final title = tr('توصيل طرد');
    if (!api.authenticated) {
      return details(title, tr('سجّل دخولك علشان تبعت طرد.'), login: true);
    }
    if (openingParcels) return;
    setState(() => openingParcels = true);
    try {
      final area = await findParcelRegion(api);
      if (!mounted) return;
      if (!area.open && !area.paused) {
        return details(
          title,
          tr('الخدمة دي لسه مش متاحة. هتظهر هنا أول ما تتفعّل.'),
        );
      }
      await openParcelHub(context, api, area);
    } finally {
      if (mounted) setState(() => openingParcels = false);
    }
  }

  Future<void> chooseRegion() async {
    if (api.authenticated) return openShops('', 'ALL');
    final selected = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                tr('منطقة التوصيل'),
                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900),
              ),
              Text(tr('مناطق الخدمة الفعلية بتظهر بعد تسجيل الدخول.')),
              if (TayarakApi.showDemoNotes)
                ListTile(
                  leading: const Icon(Icons.science_outlined),
                  title: Text(tr('منطقة تجريبية')),
                  subtitle: Text(tr('للمعاينة فقط • مش نطاق خدمة حقيقي')),
                  onTap: () => Navigator.pop(context, tr('منطقة تجريبية')),
                ),
            ],
          ),
        ),
      ),
    );
    if (selected != null) setRegion(selected);
  }

  @override
  Widget build(BuildContext context) {
    FloatingCartScope.maybeOf(context)
        ?.attach(api.authenticated ? api : null, onRegionSelected: setRegion);
    return page();
  }

  Widget page() => Scaffold(
    extendBody: true,
    // Built under the Scaffold, so the padding counts the bar that floats over the body.
    body: Builder(
      builder: (context) => tab == 2
          ? home(context)
          : AnnotatedRegion<SystemUiOverlayStyle>(
              value: SystemUiOverlayStyle.dark,
              child: SafeArea(
                bottom: false,
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 720),
                    child: destination(context),
                  ),
                ),
              ),
            ),
    ),
    bottomNavigationBar: _HomeBar(
      selected: tab,
      onSelected: (index) {
        setState(() => tab = index);
        if (index == 2) {
          loadRegion();
          loadRide();
        }
      },
    ),
  );

  /// The bar of a tab that is not a page of its own.
  Widget tabBar(BuildContext context, String title) => AppBar(
    primary: false,
    automaticallyImplyLeading: false,
    title: Text(title),
  );

  Widget home(BuildContext context) {
    final visible = categories
        .where((c) => c.$1.contains(query.trim()))
        .toList();
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Column(
        children: [
          // Stays red while the page scrolls, so the phone's clock and battery stay readable.
          SizedBox(
            height: MediaQuery.paddingOf(context).top,
            width: double.infinity,
            child: const ColoredBox(color: brandRed),
          ),
          Expanded(
            child: ListView(
              padding: EdgeInsets.only(
                bottom: MediaQuery.paddingOf(context).bottom + 12,
              ),
              children: [
                _HomeHeader(
                  onNotifications: () => api.authenticated
                      ? openNotifications(context, api)
                      : details(
                          tr('الإشعارات'),
                          tr('سجّل دخولك علشان تتابع تحديثات طلباتك.'),
                          login: true,
                        ),
                  region: regionPill(),
                  search: searchField(),
                ),
                Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 720),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          HomeBanners(
                            api: api,
                            region: region,
                            fallbacks: [
                              _WelcomeBanner(
                                title: tr('كل احتياجاتك في مكان واحد'),
                                badge: tr('وتوصيل سريع'),
                                color: const Color(0xFFDDEFFB),
                                source: 1,
                                art: const Rect.fromLTWH(20, 366, 318, 286),
                              ),
                              _WelcomeBanner(
                                title: tr('اطلب من أكتر من محل'),
                                badge: tr('في طلب واحد'),
                                color: tayarakRedSoft,
                                source: 2,
                                art: const Rect.fromLTWH(44, 762, 216, 187),
                              ),
                              _WelcomeBanner(
                                title: tr('ادفع كاش'),
                                badge: tr('عند الاستلام'),
                                color: tayarakGoldSoft,
                                source: 2,
                                art: const Rect.fromLTWH(332, 466, 217, 176),
                              ),
                            ],
                          ),
                          HomeLiveStrip(
                            api: api,
                            region: region,
                            onOpenOrders: () => setState(() => tab = 3),
                          ),
                          if (activeRideId != null)
                            Padding(
                              padding: const EdgeInsets.only(top: 12),
                              child: LinkTile(
                                icon: Icons.two_wheeler,
                                title: tr('عندك مشوار شغال'),
                                subtitle: tr('دوس علشان تتابعه'),
                                onTap: openRide,
                              ),
                            ),
                          heading(tr('يومك أسهل مع طيارك')),
                          serviceGrid(),
                          heading(tr('كل اللي محتاجه')),
                          if (visible.isEmpty)
                            Padding(
                              padding: const EdgeInsets.all(24),
                              child: Text(
                                tr(
                                  'مفيش أقسام باسم «{query}». جرّب كلمة تانية.',
                                  {'query': query},
                                ),
                              ),
                            ),
                          categoryGrid(
                            visible
                                .where(
                                  (c) =>
                                      c.$1 != tr('توصيل طرود') &&
                                      c.$4 != 'RESTAURANT',
                                )
                                .toList(),
                            columns: 3,
                          ),
                          HomeDiscoveryRows(api: api, region: region),
                          const SizedBox(height: 18),
                          careNote(),
                          if (TayarakApi.showDemoNotes)
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 16),
                              child: Text(
                                tr(
                                  'نسخة تجريبية • الطلب والدفع الحقيقي غير مفعّلين',
                                ),
                                textAlign: TextAlign.center,
                                style: const TextStyle(
                                  color: tayarakMuted,
                                  fontSize: 13,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget careNote() => Container(
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
    decoration: BoxDecoration(
      color: tayarakRedSoft,
      borderRadius: BorderRadius.circular(18),
    ),
    child: Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                tr('طلباتك، بكل عناية'),
                style: const TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w900,
                ),
              ),
              Text(
                tr('السعر ووقت الوصول بيظهروا قبل تأكيد الطلب.'),
                style: const TextStyle(fontSize: 13),
              ),
              Text(
                tr('ادفع كاش عند الاستلام، واطلب من أكتر من محل في نفس الطلب.'),
                style: const TextStyle(fontSize: 13),
              ),
            ],
          ),
        ),
        const SizedBox(width: 12),
        const SizedBox(
          width: 72,
          height: 54,
          child: ReferenceArt(1, Rect.fromLTWH(58, 996, 150, 100)),
        ),
      ],
    ),
  );

  Widget heading(String title) => Padding(
    padding: const EdgeInsets.only(top: 14, bottom: 8),
    child: Semantics(
      header: true,
      child: Text(
        title,
        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
      ),
    ),
  );

  /// Reads the way the search under it does: the pin first, then the area.
  Widget regionPill() => Material(
    color: const Color(0x24000000),
    borderRadius: BorderRadius.circular(14),
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: chooseRegion,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: Row(
            children: [
              const Icon(Icons.location_on, color: Colors.white, size: 22),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  region ?? tr('اختار منطقة التوصيل'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 15,
                    height: 1.4,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              const Icon(Icons.expand_more, color: Colors.white),
            ],
          ),
        ),
      ),
    ),
  );

  Widget searchField() => TextField(
    // Signed-in customers search shops and products. Others filter the sections.
    readOnly: api.authenticated,
    onTap: api.authenticated
        ? () => Navigator.push<void>(
            context,
            MaterialPageRoute(
              builder: (_) =>
                  CustomerSearch(api: api, onRegionSelected: setRegion),
            ),
          )
        : null,
    onChanged: (value) => setState(() => query = value),
    textInputAction: TextInputAction.search,
    decoration: InputDecoration(
      hintText: api.authenticated
          ? tr('ابحث عن محل أو منتج…')
          : tr('ابحث عن قسم…'),
      prefixIcon: const Icon(Icons.search_rounded, size: 24),
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
      fillColor: Colors.white,
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide.none,
      ),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide.none,
      ),
    ),
  );

  /// Rows of [columns] equal tiles; the tallest one sets the height of its row.
  Widget tileRows(int columns, List<Widget> tiles) => Column(
    children: [
      for (var i = 0; i < tiles.length; i += columns) ...[
        if (i > 0) const SizedBox(height: 10),
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var j = i; j < i + columns; j++) ...[
                if (j > i) const SizedBox(width: 10),
                Expanded(
                  child: j < tiles.length ? tiles[j] : const SizedBox.shrink(),
                ),
              ],
            ],
          ),
        ),
      ],
    ],
  );

  void openCategory((String, Color, Rect, String?) c) =>
      // The parcels tile is the parcel service itself, not a kind of shop.
      c.$1 == tr('توصيل طرود') ? openParcels() : openShops(c.$1, c.$4);

  /// [large]: the sections page, with room for three to a row and bigger art.
  Widget categoryGrid(
    List<(String, Color, Rect, String?)> visible, {
    bool large = false,
    int? columns,
  }) => LayoutBuilder(
    builder: (context, box) {
      // Larger text needs fewer columns, not clipped labels.
      final scale = MediaQuery.textScalerOf(context).scale(1);
      final perRow = scale > 1.4
          ? 2
          : columns ?? (large || box.maxWidth < 340 ? 3 : 4);
      final width = (box.maxWidth - (perRow - 1) * 10) / perRow;
      return tileRows(perRow, [
        for (final c in visible)
          Material(
            color: c.$2,
            borderRadius: BorderRadius.circular(18),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: () => openCategory(c),
              child: Padding(
                padding: EdgeInsets.fromLTRB(4, large ? 10 : 6, 4, 8),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    SizedBox(
                      height: (width * (large ? .66 : .6)).clamp(44.0, 110.0),
                      child: ReferenceArt(1, c.$3, fade: true),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      c.$1,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: large ? 14 : 12,
                        height: 1.4,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
      ]);
    },
  );

  Widget serviceGrid() => LayoutBuilder(
    builder: (context, box) {
      final scale = MediaQuery.textScalerOf(context).scale(1);
      final columns = scale > 1.4 || box.maxWidth < 280 ? 1 : 2;
      final tiles = [
        service(
          tr('طلبات المطاعم'),
          const Rect.fromLTWH(332, 466, 217, 176),
          () => openShops(tr('طلبات المطاعم'), 'RESTAURANT'),
        ),
        service(
          tr('توصيل طرد'),
          const Rect.fromLTWH(34, 478, 222, 164),
          openParcels,
        ),
        service(
          tr('اطلب أي حاجة'),
          const Rect.fromLTWH(44, 762, 216, 187),
          orderAnything,
        ),
        // Cars and drivers are a different service: shown only where the area has them open.
        if (rideOpen || activeRideId != null)
          service(
            tr('مشوار شخصي'),
            const Rect.fromLTWH(334, 762, 222, 187),
            openRide,
          ),
      ];
      // An odd last service takes the whole row instead of leaving a hole.
      if (columns == 2 && tiles.length.isOdd) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            tileRows(2, tiles.sublist(0, tiles.length - 1)),
            const SizedBox(height: 10),
            tiles.last,
          ],
        );
      }
      return tileRows(columns, tiles);
    },
  );

  /// The name beside its art, so the four services take two short rows.
  Widget service(String title, Rect artwork, VoidCallback onTap) => Material(
    color: tayarakCanvas,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(18),
      side: const BorderSide(color: brandRed, width: 1.2),
    ),
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 76),
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(12, 6, 6, 6),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  title,
                  style: const TextStyle(
                    fontSize: 14,
                    height: 1.35,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
              const SizedBox(width: 4),
              SizedBox(
                width: 64,
                height: 62,
                child: ReferenceArt(2, artwork, fade: true),
              ),
            ],
          ),
        ),
      ),
    ),
  );

  Widget destination(BuildContext context) {
    final bottom = MediaQuery.paddingOf(context).bottom;
    if (tab == 4) {
      final account = CustomerAccount(
        api: api,
        onSignedIn: () => setState(() {}),
        onRegionSelected: setRegion,
        onSignedOut: () {
          // What the customer opened stays on the phone only, and never outlives the account (F10.1).
          unawaited(RecentlyViewed.of(api).clear());
          unawaited(SavedArea.of(api).forget());
          setRegion(null);
        },
      );
      return Column(
        children: [
          tabBar(context, tr('حسابي')),
          Expanded(child: account),
        ],
      );
    }
    if (tab == 3 && api.authenticated) {
      return CustomerOrders(api: api, onSignIn: () => setState(() => tab = 4));
    }
    if (tab == 0) {
      return Column(
        children: [
          tabBar(context, tr('العروض')),
          Expanded(
            child: CustomerOffersPage(
              api: api,
              region: region,
              onSignIn: () => setState(() => tab = 4),
              onBrowseShops: () => openShops(tr('المحلات'), 'ALL'),
            ),
          ),
        ],
      );
    }
    final page = ListView(
      padding: EdgeInsets.fromLTRB(16, 8, 16, 16 + bottom),
      children: [
        if (tab == 3)
          EmptyState(
            icon: Icons.receipt_long_outlined,
            title: tr('لسه مفيش طلبات'),
            message: tr('سجّل دخولك علشان تتابع طلباتك خطوة بخطوة.'),
            action: FilledButton(
              onPressed: () => setState(() => tab = 4),
              child: Text(tr('تسجيل الدخول')),
            ),
          )
        else ...[
          if (api.authenticated) ...[
            // Design v2: the way to reach Tayarak is the first, red card.
            RedHeader(
              leading: const InitialAvatar(icon: Icons.support_agent),
              title: tr('فريق طيارك معاك'),
              subtitle: tr('اكتب مشكلتك وتابع الرد'),
              child: FilledButton.icon(
                style: whiteOnRed(),
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) => SupportScreen(api: api),
                  ),
                ),
                icon: const Icon(Icons.chat_outlined),
                label: Text(tr('كلّم طيارك')),
              ),
            ),
            const SizedBox(height: 6),
          ],
          if (api.authenticated)
            LinkTile(
              icon: Icons.assignment_return_outlined,
              title: tr('المرتجعات والبلاغات'),
              subtitle: tr('تابع رد المحل والإدارة'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => ReturnsScreen(api: api),
                ),
              ),
            ),
          for (final topic in _help)
            Card(
              clipBehavior: Clip.antiAlias,
              child: ExpansionTile(
                shape: const Border(),
                title: Text(
                  topic.$1,
                  style: const TextStyle(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                children: [Text(topic.$2)],
              ),
            ),
          if (!api.authenticated)
            Notice(
              tr('سجّل دخولك علشان تكتب لطيارك وتتابع الرد.'),
              tone: Tone.info,
            ),
        ],
      ],
    );
    return Column(
      children: [
        tabBar(
          context,
          [tr('العروض'), tr('إزاي نساعدك؟'), '', tr('متابعة الطلبات')][tab],
        ),
        Expanded(child: page),
      ],
    );
  }
}

List<(String, String)> get _help => [
  (
    tr('عايز ألغي طلبي'),
    tr(
      'افتح «طلباتي» واختار «طلب إلغاء الطلب بالكامل». الإلغاء بيشمل كل المحلات، والإدارة بتراجع اللي اتجهز أو اتسلم للمندوب.',
    ),
  ),
  (
    tr('المنتج وصل تالف أو ناقص'),
    tr(
      'افتح تفاصيل الطلب بعد التسليم واختار «بلّغ عن مشكلة». هتختار المحل والمنتج، والفرع هيرد عليك. لو رفض تقدر تعترض للإدارة.',
    ),
  ),
  (
    tr('إزاي أكلم المحل أو المندوب؟'),
    tr('من تفاصيل الطلب. محادثة المندوب بتفتح بعد ما يقبل الطلب.'),
  ),
  (
    tr('سعر التوصيل بيتحسب إزاي؟'),
    tr(
      'السعر بيطلع من عنوانك والمحلات ووسيلة التوصيل، وبيظهر لك قبل أي تأكيد.',
    ),
  ),
];

/// The brand, the language and the bell in one row; the area and the search under them.
class _HomeHeader extends StatelessWidget {
  const _HomeHeader({
    required this.onNotifications,
    required this.region,
    required this.search,
  });
  final VoidCallback onNotifications;
  final Widget region, search;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: const BoxDecoration(
      color: brandRed,
      borderRadius: BorderRadius.vertical(bottom: Radius.circular(22)),
    ),
    child: Center(
      heightFactor: 1,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 720),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  // Gives way to the words beside it when the text is large.
                  Expanded(
                    child: Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 146),
                        child: const SizedBox(
                          height: 52,
                          child: ReferenceArt(
                            2,
                            Rect.fromLTWH(70, 62, 500, 172),
                            fade: true,
                          ),
                        ),
                      ),
                    ),
                  ),
                  TextButtonTheme(
                    data: TextButtonThemeData(
                      // A small outlined pill, lighter than the bell: a setting, not a tab.
                      style: TextButton.styleFrom(
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        minimumSize: const Size(48, 32),
                        tapTargetSize: MaterialTapTargetSize.padded,
                        shape: const StadiumBorder(
                          side: BorderSide(color: Color(0x99FFFFFF)),
                        ),
                        textStyle: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    child: const LanguageSwitch(),
                  ),
                  IconButton(
                    tooltip: tr('الإشعارات'),
                    onPressed: onNotifications,
                    icon: const Icon(
                      Icons.notifications,
                      color: Colors.white,
                      size: 26,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 2),
              region,
              const SizedBox(height: 8),
              Material(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
                child: search,
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

/// What the home says when the area has no banner of its own: the owner's rider beside native words, so it follows
/// the language and stays short.
class _WelcomeBanner extends StatelessWidget {
  const _WelcomeBanner({
    required this.title,
    required this.badge,
    required this.color,
    required this.source,
    required this.art,
  });
  final String title, badge;
  final Color color;
  final int source;
  final Rect art;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsetsDirectional.fromSTEB(16, 8, 8, 8),
    decoration: BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(18),
    ),
    child: Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 17,
                  height: 1.4,
                  fontWeight: FontWeight.w900,
                ),
              ),
              const SizedBox(height: 6),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 2,
                ),
                decoration: BoxDecoration(
                  color: brandRed,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  badge,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 13.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 8),
        SizedBox(
          width: 118,
          height: 106,
          child: ReferenceArt(source, art, fade: true),
        ),
      ],
    ),
  );
}

class _HomeBar extends StatelessWidget {
  const _HomeBar({required this.selected, required this.onSelected});
  final int selected;
  final ValueChanged<int> onSelected;
  static List<(String, IconData)> get items => [
    // «عروض» (owner, 17 December 2026): the shops' deals and codes; the categories stay on the home.
    (tr('عروض'), Icons.local_offer_outlined),
    (tr('الدعم'), Icons.headset_mic_outlined),
    (tr('الرئيسية'), Icons.home_rounded),
    (tr('طلباتي'), Icons.receipt_long_outlined),
    (tr('حسابي'), Icons.person_outline_rounded),
  ];
  @override
  Widget build(BuildContext context) => SizedBox(
    height: 92 + MediaQuery.paddingOf(context).bottom,
    child: Stack(
      children: [
        const Positioned.fill(
          top: 20,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: Colors.white,
              boxShadow: [BoxShadow(color: Color(0x1F38202A), blurRadius: 20)],
            ),
          ),
        ),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final (index, item) in items.indexed)
              Expanded(
                child: Semantics(
                  button: true,
                  selected: selected == index,
                  child: index == 2 ? home(item) : plain(index, item),
                ),
              ),
          ],
        ),
      ],
    ),
  );
  Widget home((String, IconData) item) => Center(
    child: Material(
      color: brandRed,
      elevation: 5,
      shadowColor: const Color(0x88E60012),
      shape: const CircleBorder(
        side: BorderSide(color: Colors.white, width: 4),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => onSelected(2),
        child: SizedBox.square(
          dimension: 84,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(item.$2, color: Colors.white, size: 36),
              label(item.$1, Colors.white),
            ],
          ),
        ),
      ),
    ),
  );
  Widget plain(int index, (String, IconData) item) {
    final color = selected == index ? brandRed : tayarakMuted;
    return Padding(
      padding: const EdgeInsets.only(top: 22),
      child: InkWell(
        onTap: () => onSelected(index),
        borderRadius: BorderRadius.circular(20),
        child: SizedBox(
          height: 66,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(item.$2, color: color, size: 27),
              label(item.$1, selected == index ? brandRed : ink),
            ],
          ),
        ),
      ),
    );
  }

  // The bar has a fixed height, so labels shrink instead of overflowing it.
  Widget label(String value, Color color) => SizedBox(
    height: 22,
    child: FittedBox(
      fit: BoxFit.scaleDown,
      child: Text(
        value,
        style: TextStyle(
          color: color,
          fontSize: 12.5,
          fontWeight: FontWeight.w800,
        ),
      ),
    ),
  );
}
