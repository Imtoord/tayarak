import 'package:flutter/foundation.dart';

import 'dart:async';
import 'dart:ui' as ui;

import 'package:latlong2/latlong.dart' show LatLng;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart' show newPasswordMinimum;
import 'package:tayarak_api/crash_reports.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:flutter/services.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/connection_gate.dart';
import 'package:tayarak_api/session_store.dart';
import 'package:tayarak_api/splash.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_store.dart';
import 'customer_anything.dart';
import 'connected_customer.dart';
import 'customer_design.dart';
import 'pharmacies.dart';
import 'customer_ride.dart';
import 'l10n_en.dart';
import 'customer_search.dart';
import 'saved_area.dart';

const brandRed = tayarakRed;
const ink = tayarakInk;

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  addEnglish(customerEnglish);
  await LanguageStore.load();
  // Off unless the build sets CRASH_REPORTS=true (roadmap F6e).
  // A build whose API address is refused (plain HTTP in a release build, for one) must not die here and leave a
  // blank screen: the connection gate says what is wrong, so crash reporting simply stays off.
  try {
    installCrashReports(
      base: TayarakApi.configured().base,
      app: 'customer',
      version: const String.fromEnvironment('APP_VERSION', defaultValue: 'dev'),
    );
  } on Object {
    // No crash reporting without a usable address.
  }
  // Customers may choose an 8-character password (owner decision D10).
  newPasswordMinimum = 8;
  runApp(const TayarakCustomer());
}

class TayarakCustomer extends StatelessWidget {
  const TayarakCustomer({super.key});
  @override
  Widget build(BuildContext context) => LanguageScope(
    builder: (context, language) => MaterialApp(
      debugShowCheckedModeBanner: false,
      title: tr('طيارك'),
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
        child: ConnectionGate(
          enabled: !kDebugMode,
          child: const CustomerHome(),
        ),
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

/// A category: the Arabic key it is stored under, the vendor type behind it, and the glyph it falls back to.
/// A category is drawn with a photograph only when that photograph shows what the label says; otherwise the
/// glyph carries it. Nothing is ever mapped to a label by position.
List<(String, IconData, String?, String?)> get categories => [
  // The first row is what people order every day, and it carries photography.
  (
    tr('مطاعم'),
    Icons.restaurant_outlined,
    'RESTAURANT',
    'assets/demo/restaurant.jpg',
  ),
  (
    tr('سوبر ماركت'),
    Icons.shopping_basket_outlined,
    'GROCERY',
    'assets/demo/supermarket.jpg',
  ),
  (tr('خضار وفاكهة'), Icons.eco_outlined, 'GROCERY', 'assets/demo/produce.jpg'),
  (
    tr('مخابز'),
    Icons.bakery_dining_outlined,
    'BAKERY',
    'assets/demo/bakery.jpg',
  ),
  // The second row is everything else, and it carries glyphs.
  (tr('توصيل طرود'), Icons.inventory_2_outlined, null, null),
  (tr('صيدليات'), Icons.local_pharmacy_outlined, null, null),
  (tr('محلات متنوعة'), Icons.storefront_outlined, 'OTHER', null),
  (tr('المزيد'), Icons.grid_view_rounded, 'ALL', null),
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
        onOpen: () {
          if (mounted && api.authenticated) openNotifications(context, api);
        },
      );
    }
    // A client handed in with a stored session but not signed in yet is a cold start too (tests).
    final client = widget.client;
    if (client == null || (client.store != null && !client.authenticated)) {
      unawaited(
        api
            .restore(requiredRole: 'CUSTOMER')
            .then((me) {
              if (me != null && mounted) {
                setState(() {});
                // The home shows the area this account chose on this phone, as the shops page does (QA 1.0.0 re-test).
                loadRegion();
                loadRide();
              }
            })
            .catchError((Object _) {}),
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
    if (mounted) setState(() => region = name);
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
  Future<void> loadRide() async {
    if (!api.authenticated) return;
    final ride = await api.activeRide();
    if (mounted && ride?.id != activeRideId) {
      setState(() => activeRideId = ride?.id);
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
      details(
        title,
        tr(
          'شراء الأدوية غير مفعّل. لازم مراجعة صيدلي مرخّص والموافقات القانونية قبل إتاحته.',
        ),
      );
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

  /// «صيدلية»: the pharmacies that serve this area, and the code a pharmacy issued. Medicines never come from the
  /// catalogue, so this is the way in.
  Future<void> openPharmacies() async {
    if (!api.authenticated) {
      return details(
        tr('صيدلية'),
        tr('سجّل دخولك علشان تلاقي صيدليات منطقتك.'),
        login: true,
      );
    }
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => PharmaciesScreen(api: api)));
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
              if (TayarakApi.demoMode)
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
  Widget build(BuildContext context) => Scaffold(
    extendBody: true,
    body: tab == 2
        ? home()
        : SafeArea(
            bottom: false,
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 720),
                child: destination(),
              ),
            ),
          ),
    // The cart is one tap away from home as soon as it holds something.
    floatingActionButton: api.authenticated ? homeCart() : null,
    bottomNavigationBar: _HomeBar(
      selected: tab,
      onSelected: (index) {
        // The bar's search item is not a page: it opens the search screen, as the sheet's magnifier does.
        if (index == 5) {
          Navigator.push<void>(
            context,
            MaterialPageRoute(
              builder: (_) =>
                  CustomerSearch(api: api, onRegionSelected: setRegion),
            ),
          );
          return;
        }
        setState(() => tab = index);
        if (index == 2) {
          loadRegion();
          loadRide();
        }
      },
    ),
  );

  Widget homeCart() {
    final store = CartStore.of(api);
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final count = store.count;
        return AnimatedScale(
          scale: count > 0 ? 1 : 0,
          duration: count > 0
              ? const Duration(milliseconds: 260)
              : Duration.zero,
          curve: Curves.easeOutBack,
          child: Padding(
            padding: const EdgeInsets.only(bottom: 70),
            child: FloatingActionButton.extended(
              heroTag: 'home-cart',
              backgroundColor: tayarakRed,
              foregroundColor: Colors.white,
              onPressed: count == 0
                  ? null
                  : () async {
                      await Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => CustomerCart(api: api),
                        ),
                      );
                      if (mounted) await store.load();
                    },
              icon: const Icon(Icons.shopping_bag),
              label: Text(
                tr('السلة • {count}', {'count': count}),
                style: const TextStyle(fontWeight: FontWeight.w900),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget home() {
    // The service row above already owns these destinations. Repeating مطاعم and سوبر ماركت one row
    // lower was the redundancy the review caught: two routes to the same shop list, stacked.
    final ownedByServices = {
      tr('مطاعم'),
      tr('سوبر ماركت'),
      tr('خضار وفاكهة'),
      tr('توصيل طرود'),
      tr('صيدليات'),
    };
    final visible = categories
        .where(
          (c) => c.$1.contains(query.trim()) && !ownedByServices.contains(c.$1),
        )
        .toList();
    // The sheet's header, shared by the filling layout and the scrolling one.
    final header = Stack(
      clipBehavior: Clip.none,
      children: [
        _HomeHeader(
          onNotifications: () => api.authenticated
              ? openNotifications(context, api)
              : details(
                  tr('الإشعارات'),
                  tr('سجّل دخولك علشان تتابع تحديثات طلباتك.'),
                  login: true,
                ),
          onCart: () => Navigator.push<void>(
            context,
            MaterialPageRoute<void>(builder: (_) => CustomerCart(api: api)),
          ),
          address: region,
          onRegion: chooseRegion,
        ),
        Positioned(
          left: 16,
          right: 16,
          bottom: -24,
          child: DecoratedBox(
            decoration: const BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.all(Radius.circular(26)),
              boxShadow: [
                BoxShadow(
                  color: Color(0x14000000),
                  blurRadius: 14,
                  offset: Offset(0, 4),
                ),
              ],
            ),
            child: searchField(),
          ),
        ),
      ],
    );
    // The sheet's screen fills its phone. A signed-in customer at a normal text size gets a layout whose
    // gaps grow and whose tiles take the leftover height, so the gold band sits just above the navigation.
    // A larger text size keeps the scrolling layout, where the tiles keep their own height and nothing
    // clips: the accessibility tests at 2.0 exercise that path.
    final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
    // Only where there is height to share: on a short screen the fixed pieces (heading, band, the demo
    // note) already fill it, so the scrolling layout is the honest one there.
    // The filling layout needs room for the header, the heading, the grid, the band's own content and
    // the navigation. On a narrower or shorter screen the scrolling layout is the honest one; the two
    // measured phones this ships for (390x844 and up) take the filling one.
    final size = MediaQuery.sizeOf(context);
    final roomy = size.width >= 390 && size.height >= 760;
    if (api.authenticated && textScale <= 1.3 && roomy) {
      final gap = size.width * 0.08;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          header,
          const SizedBox(height: 26),
          // The scaffold extends the body under the navigation bar, so the fill layout keeps its own
          // clearance: the gold band must sit above the bar, not behind it.
          Expanded(
            child: Padding(
              padding: EdgeInsets.only(
                bottom: 64 + MediaQuery.paddingOf(context).bottom,
              ),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 720),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (activeRideId != null)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 12),
                            child: LinkTile(
                              icon: Icons.two_wheeler,
                              title: tr('عندك مشوار شغال'),
                              subtitle: tr('دوس علشان تتابعه'),
                              onTap: openRide,
                            ),
                          ),
                        // Three gaps of the same size, the board's proportion: it measures about 8% of
                        // the phone's width for each of them. The search pill hangs 24 px below the
                        // header, so the first gap carries that too. The band is the one generous surface
                        // on the sheet, so it takes whatever height is left.
                        SizedBox(height: 24 + gap),
                        heading(tr('اختار خدمتك'), top: 0),
                        SizedBox(height: gap),
                        serviceGridWithCredit(),
                        // The credit line under the grid takes the height the gap here used to hold, so the
                        // filling layout keeps the same total height and the band keeps its room.
                        Expanded(child: goldBand(fill: true)),
                        if (TayarakApi.demoMode)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 10),
                            child: Text(
                              tr(
                                'نسخة تجريبية • الطلب والدفع الحقيقي غير مفعّلين',
                              ),
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                color: tayarakMuted,
                                fontSize: 12,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      );
    }
    return ListView(
      padding: EdgeInsets.only(bottom: MediaQuery.paddingOf(context).bottom),
      children: [
        // The sheet's header: the wordmark with a bell beside it, then the address with its pin and the
        // cart, and the search pill hanging over the header's bottom edge as the sheet draws it.
        header,
        const SizedBox(height: 38),
        Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (activeRideId != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: LinkTile(
                        icon: Icons.two_wheeler,
                        title: tr('عندك مشوار شغال'),
                        subtitle: tr('دوس علشان تتابعه'),
                        onTap: openRide,
                      ),
                    ),
                  heading(tr('اختار خدمتك'), top: 4),
                  serviceGridWithCredit(),
                  goldBand(),
                  // Guests still filter the sections with the search field, so the grid stays for them and
                  // only the signed-in home follows the sheet's short list of eight.
                  if (!api.authenticated) ...[
                    heading(tr('كل اللي محتاجه'), top: 28),
                    if (visible.isEmpty)
                      Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text(
                          tr('مفيش أقسام باسم «{query}». جرّب كلمة تانية.', {
                            'query': query,
                          }),
                        ),
                      ),
                    categoryGrid(visible.where((c) => c.$4 != null).toList()),
                  ],
                  if (TayarakApi.demoMode)
                    Padding(
                      padding: EdgeInsets.symmetric(vertical: 20),
                      child: Text(
                        tr('نسخة تجريبية • الطلب والدفع الحقيقي غير مفعّلين'),
                        textAlign: TextAlign.center,
                        style: TextStyle(color: tayarakMuted, fontSize: 13),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget heading(String title, {double top = 24}) => Padding(
    padding: EdgeInsets.only(top: top, bottom: 12),
    child: Semantics(
      header: true,
      child: Text(
        title,
        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
      ),
    ),
  );

  /// The sheet's four destinations in the sheet's own positions: the parcel tile top right, the restaurant
  /// tile top left, the request tile and the errand tile under them. Tints sampled off the board crop:
  /// #FDECD2 cream, #F8DDD6 pink, #E8ECDE green, #E1E3F2 blue.
  /// The grid with the artwork's credit directly under it: the icons are Noto Color Emoji (Apache 2.0), and
  /// the line a person can read belongs beside the icons, not in the middle of a list of actions.
  Widget serviceGridWithCredit({bool fill = false}) => Column(
    mainAxisSize: MainAxisSize.min,
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      serviceGrid(fill: fill),
      const SizedBox(height: 2),
      Text(
        tr('أيقونات الأقسام من Noto Color Emoji (Apache 2.0).'),
        textAlign: TextAlign.center,
        style: const TextStyle(fontSize: 10, color: tayarakMuted),
      ),
    ],
  );

  Widget serviceGrid({bool fill = false}) {
    final tiles = <(String, String, Color, VoidCallback)>[
      (
        tr('توصيل طرود'),
        'assets/icons/home/parcel.png',
        const Color(0xFFFDECD2),
        openParcels,
      ),
      (
        tr('طلبات المطاعم'),
        'assets/icons/home/restaurants.png',
        const Color(0xFFF8DDD6),
        () => openShops(tr('مطاعم'), 'RESTAURANT'),
      ),
      (
        tr('اطلب أي حاجة'),
        'assets/icons/home/request.png',
        const Color(0xFFE8ECDE),
        orderAnything,
      ),
      (
        tr('مشوار شخصي'),
        'assets/icons/home/errand.png',
        const Color(0xFFE1E3F2),
        openRide,
      ),
    ];
    if (fill) {
      // Filling layout: the two rows share the height the screen has left, so the tiles are taller than
      // their sheet ratio and the band lands just above the navigation.
      Widget row(int from) => Row(
        children: [
          for (var i = from; i < from + 2; i++) ...[
            if (i > from) const SizedBox(width: 12),
            Expanded(
              child: serviceTile(
                tiles[i].$1,
                tiles[i].$2,
                tiles[i].$3,
                tiles[i].$4,
              ),
            ),
          ],
        ],
      );
      return Column(
        children: [
          Expanded(child: row(0)),
          const SizedBox(height: 12),
          Expanded(child: row(2)),
        ],
      );
    }
    return LayoutBuilder(
      builder: (context, box) {
        final width = (box.maxWidth - 12) / 2;
        return Wrap(
          spacing: 12,
          runSpacing: 12,
          children: [
            for (final tile in tiles)
              SizedBox(
                width: width,
                child: ConstrainedBox(
                  // A minimum, not a fixed height: the tile grows with a larger text size instead of
                  // clipping the label, which is what the accessibility tests at 2.0 caught.
                  constraints: BoxConstraints(minHeight: width / 1.28),
                  child: serviceTile(tile.$1, tile.$2, tile.$3, tile.$4),
                ),
              ),
          ],
        );
      },
    );
  }

  Widget serviceTile(
    String label,
    String asset,
    Color tint,
    VoidCallback onTap,
  ) => Material(
    color: tint,
    borderRadius: BorderRadius.circular(20),
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Image.asset(
              asset,
              width: 56,
              height: 56,
              filterQuality: FilterQuality.high,
              excludeFromSemantics: true,
            ),
            const SizedBox(height: 10),
            Text(
              label,
              textAlign: TextAlign.center,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w800,
                color: tayarakInk,
              ),
            ),
          ],
        ),
      ),
    ),
  );

  /// The gold band the sheet puts under the grid: the rider art at the left, two right-aligned lines at the
  /// right, and no button. Gold sampled off the crop at #FED385.
  /// The gold band. [fill] lets it take the height the screen has left: on the board it is the one
  /// generous surface, so the slack goes here rather than into white paper.
  Widget goldBand({bool fill = false}) => Container(
    margin: EdgeInsets.only(top: fill ? 0 : 14),
    alignment: fill ? AlignmentDirectional.centerStart : null,
    padding: const EdgeInsets.fromLTRB(14, 12, 16, 12),
    decoration: BoxDecoration(
      color: const Color(0xFFFED385),
      borderRadius: BorderRadius.circular(20),
    ),
    child: Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                tr('من البلد لحد باب بيتك'),
                style: const TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w800,
                  color: tayarakInk,
                  height: 1.3,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                tr('كل محلاتك في مكان واحد'),
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                  color: tayarakInk,
                  height: 1.3,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 10),
        Image.asset(
          'assets/icons/home/band.png',
          width: 60,
          height: 60,
          filterQuality: FilterQuality.high,
          excludeFromSemantics: true,
        ),
      ],
    ),
  );

  Widget searchField() => SizedBox(
    height: 48,
    child: TextField(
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
      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
      decoration: InputDecoration(
        hintText: api.authenticated
            ? tr('بتدور على إيه النهارده؟')
            : tr('ابحث عن قسم…'),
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
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide.none,
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: const BorderSide(color: tayarakGold, width: 1.6),
        ),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: const BorderSide(color: tayarakLine),
        ),
      ),
    ),
  );

  /// A photograph where one honestly shows the category, a glyph where none does.
  /// The sheet's «الأقسام»: a plain header with the title centred, then two columns of cards, each a
  /// photograph over a bold label on white. The board's card is about square with a 1.28 photo, so the
  /// grid keeps that proportion and the label keeps its own strip.
  Widget categoriesScreen() {
    final bottom = MediaQuery.paddingOf(context).bottom;
    return Column(
      children: [
        Padding(
          padding: EdgeInsets.fromLTRB(
            8,
            MediaQuery.paddingOf(context).top + 6,
            8,
            10,
          ),
          child: Row(
            children: [
              const SizedBox(width: 48),
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(
                    tr('الأقسام'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: tayarakInk,
                    ),
                  ),
                ),
              ),
              // The board shows a back chevron because it is a pushed screen there; as a tab there is
              // nothing to go back to, so the space stays and the chevron appears only when it can pop.
              SizedBox(
                width: 48,
                child: Navigator.canPop(context)
                    ? IconButton(
                        tooltip: tr('رجوع'),
                        onPressed: () => Navigator.maybePop(context),
                        icon: const Icon(Icons.chevron_right, size: 26),
                        color: tayarakInk,
                      )
                    : null,
              ),
            ],
          ),
        ),
        Expanded(
          child: ListView(
            padding: EdgeInsets.fromLTRB(16, 4, 16, 16 + bottom),
            children: [categoryCards(categories)],
          ),
        ),
      ],
    );
  }

  /// Two columns of the sheet's category cards.
  Widget categoryCards(List<(String, IconData, String?, String?)> items) =>
      LayoutBuilder(
        builder: (context, box) {
          final width = (box.maxWidth - 14) / 2;
          return Wrap(
            spacing: 14,
            runSpacing: 14,
            children: [
              for (final c in items)
                SizedBox(width: width, child: categoryCard(c)),
            ],
          );
        },
      );

  /// A category with no photograph keeps the photograph's frame: the same height, the same corners,
  /// and a glyph drawn at picture scale rather than a small icon in a flat block, so the grid still reads
  /// as one grid. A wrong photograph would be worse than an honest tile.
  Widget categoryPhotoFallback(IconData icon) => DecoratedBox(
    decoration: const BoxDecoration(
      color: tayarakRedSoft,
      border: Border.fromBorderSide(BorderSide(color: Color(0xFFF3D8DE))),
    ),
    child: Center(
      child: Icon(icon, size: 56, color: brandRed.withValues(alpha: 0.5)),
    ),
  );

  Widget categoryCard((String, IconData, String?, String?) c) => Material(
    color: Colors.white,
    borderRadius: BorderRadius.circular(20),
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: () => openShops(c.$1, c.$3),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          AspectRatio(
            aspectRatio: 1.28,
            child: c.$4 == null
                ? categoryPhotoFallback(c.$2)
                : Image.asset(
                    c.$4!,
                    fit: BoxFit.cover,
                    errorBuilder: (context, _, _) =>
                        categoryPhotoFallback(c.$2),
                  ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
            child: Text(
              c.$1,
              textAlign: TextAlign.center,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w800,
                color: tayarakInk,
              ),
            ),
          ),
        ],
      ),
    ),
  );

  Widget categoryGrid(List<(String, IconData, String?, String?)> visible) =>
      LayoutBuilder(
        builder: (context, box) {
          final scale = MediaQuery.textScalerOf(context).scale(1);
          final columns = scale > 1.4
              ? 2
              : box.maxWidth < 340
              ? 3
              : 4;
          final width = (box.maxWidth - (columns - 1) * 10) / columns;
          return Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final c in visible)
                SizedBox(
                  width: width,
                  height: width * 0.94,
                  child: Material(
                    color: c.$4 == null ? const Color(0xFFF1EFF4) : tayarakInk,
                    borderRadius: BorderRadius.circular(14),
                    clipBehavior: Clip.antiAlias,
                    child: InkWell(
                      onTap: () => openShops(c.$1, c.$3),
                      child: c.$4 == null
                          ? _GlyphTile(icon: c.$2, label: c.$1)
                          : Stack(
                              fit: StackFit.expand,
                              children: [
                                Image.asset(
                                  c.$4!,
                                  fit: BoxFit.cover,
                                  errorBuilder: (context, _, _) =>
                                      _GlyphTile(icon: c.$2, label: c.$1),
                                ),
                                const DecoratedBox(
                                  decoration: BoxDecoration(
                                    gradient: LinearGradient(
                                      begin: Alignment.topCenter,
                                      end: Alignment.bottomCenter,
                                      colors: [
                                        Color(0x00000000),
                                        Color(0x99000000),
                                      ],
                                      stops: [0.45, 1],
                                    ),
                                  ),
                                ),
                                Align(
                                  alignment: Alignment.bottomCenter,
                                  child: Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      6,
                                      0,
                                      6,
                                      8,
                                    ),
                                    child: Text(
                                      c.$1,
                                      textAlign: TextAlign.center,
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 12.5,
                                        height: 1.25,
                                        fontWeight: FontWeight.w800,
                                        shadows: [
                                          Shadow(
                                            color: Color(0x66000000),
                                            blurRadius: 6,
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                    ),
                  ),
                ),
            ],
          );
        },
      );

  /// One service, one line of meaning: a flat card, a glyph, and the action.
  Widget service(
    String title,
    String note,
    IconData icon,
    double width,
    double? height,
    VoidCallback onTap,
  ) => SizedBox(
    width: width,
    // A minimum, not a fixed height: 118 is the resting size the review asked
    // for, and a larger text size grows the card instead of clipping it.
    child: ConstrainedBox(
      constraints: BoxConstraints(minHeight: height ?? 0),
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: tayarakLine),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: tayarakRedSoft,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(icon, size: 24, color: brandRed),
                ),
                const SizedBox(height: 10),
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w800,
                    color: tayarakInk,
                    height: 1.25,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  note,
                  style: const TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w500,
                    color: tayarakMuted,
                    height: 1.35,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );

  Widget destination() {
    final bottom = MediaQuery.paddingOf(context).bottom;
    if (tab == 4) {
      return CustomerAccount(
        api: api,
        onRegionSelected: setRegion,
        onSignedOut: () {
          // What the customer opened stays on the phone only, and never outlives the account (F10.1).
          unawaited(RecentlyViewed.of(api).clear());
          unawaited(SavedArea.of(api).forget());
          setRegion(null);
        },
      );
    }
    if (tab == 3 && api.authenticated) {
      return CustomerOrders(api: api, onSignIn: () => setState(() => tab = 4));
    }
    if (tab == 0) return categoriesScreen();
    return ListView(
      padding: EdgeInsets.fromLTRB(16, 22, 16, 16 + bottom),
      children: [
        Text(
          [tr('كل الأقسام'), tr('إزاي نساعدك؟'), '', tr('متابعة الطلبات')][tab],
          style: const TextStyle(fontSize: 25, fontWeight: FontWeight.w900),
        ),
        const SizedBox(height: 14),
        if (tab == 0)
          categoryGrid(categories)
        else if (tab == 3)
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

class _HomeHeader extends StatelessWidget {
  const _HomeHeader({
    required this.onNotifications,
    required this.onCart,
    required this.address,
    required this.onRegion,
  });
  final VoidCallback onNotifications;
  final VoidCallback onCart;
  final String? address;
  final VoidCallback onRegion;

  /// The sheet's header, drawn literally: a bell on the left with the wordmark on the right, then the cart
  /// on the left with the delivery address on the right, the address under a small «التوصيل إلى» and a
  /// yellow pin beside it. No greeting, no avatar, no language toggle: the sheet has none of them.
  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top;
    return Container(
      color: brandRed,
      padding: EdgeInsets.fromLTRB(16, top + 6, 16, 26),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        tr('طيارك'),
                        style: const TextStyle(
                          fontSize: 30,
                          fontWeight: FontWeight.w800,
                          color: Colors.white,
                          letterSpacing: -0.5,
                          height: 34 / 30,
                        ),
                      ),
                      // The gold arc the sheets draw under the wordmark. There is no logo file in the
                      // repository yet, so this is a traced curve, not the real mark; docs/BRAND.md
                      // keeps the file on the list of things only the owner can supply.
                      const Padding(
                        padding: EdgeInsets.only(top: 2),
                        child: SizedBox(
                          width: 104,
                          height: 15,
                          child: CustomPaint(painter: _WordmarkArc()),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              IconButton(
                tooltip: tr('الإشعارات'),
                onPressed: onNotifications,
                // Flush to the header's left edge, on the wordmark's row, as the sheet draws it.
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints.tightFor(
                  width: 48,
                  height: 48,
                ),
                icon: const Icon(Icons.notifications_none_rounded, size: 24),
                color: Colors.white,
              ),
            ],
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              const Icon(Icons.place, color: tayarakGold, size: 22),
              const SizedBox(width: 8),
              Expanded(
                child: InkWell(
                  onTap: onRegion,
                  // 34 px of text plus 7 above and below: the address stays a 48 px tap target.
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 7),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          tr('التوصيل إلى'),
                          style: const TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                            color: Colors.white,
                            height: 1.2,
                          ),
                        ),
                        Text(
                          address ?? tr('اختار منطقة التوصيل'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                            color: Colors.white,
                            height: 1.3,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              IconButton(
                tooltip: tr('السلة'),
                onPressed: onCart,
                icon: const Icon(Icons.shopping_cart_outlined, size: 24),
                color: Colors.white,
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _HomeBar extends StatelessWidget {
  const _HomeBar({required this.selected, required this.onSelected});
  final int selected;
  final ValueChanged<int> onSelected;

  /// One icon set, drawn in the same weight whether the item is selected or not. The order is the order on
  /// the bar: the sections, support, home, orders, account.
  /// The sheet's bar, read right to left: search, sections, home, orders, account, with home drawn as the
  /// filled disc. The fourth field is the tab the item opens (5 is the search screen), so the display order
  /// and the page order stay separate.
  static List<(String, IconData, IconData, int)> get items => [
    (tr('بحث'), Icons.search_rounded, Icons.search_rounded, 5),
    (tr('الأقسام'), Icons.grid_view_outlined, Icons.grid_view_rounded, 0),
    (tr('الرئيسية'), Icons.home_outlined, Icons.home_rounded, 2),
    (tr('طلباتي'), Icons.receipt_long_outlined, Icons.receipt_long_rounded, 3),
    (tr('حسابي'), Icons.person_outline_rounded, Icons.person_rounded, 4),
  ];

  /// A flat surface with a hairline top edge. The selected item is told apart by colour and weight, not by a
  /// raised disc: on a light, flat screen the loudest thing must not be the navigation.
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: const BoxDecoration(
      color: Colors.white,
      border: Border(top: BorderSide(color: Color(0xFFECECF1))),
    ),
    child: SafeArea(
      top: false,
      child: SizedBox(
        height: 64,
        child: Row(
          children: [
            for (final (index, item) in items.indexed)
              Expanded(
                child: Semantics(
                  button: true,
                  selected: selected == index,
                  child: barItem(index, item),
                ),
              ),
          ],
        ),
      ),
    ),
  );

  Widget barItem(int index, (String, IconData, IconData, int) item) {
    final isSelected = selected == item.$4;
    return InkWell(
      onTap: () => onSelected(item.$4),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          // The sheet draws every item the same way: an icon over its label, home included. The selected item
          // is told apart by colour and weight alone, never by a disc.
          SizedBox(
            height: 34,
            child: Center(
              // The sheet draws home as a filled red disc with a white house, and the other four as plain
              // glyphs. It is the only item with a shape of its own.
              child: item.$4 == 2
                  ? Container(
                      width: 34,
                      height: 34,
                      decoration: const BoxDecoration(
                        color: brandRed,
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(
                        Icons.home_rounded,
                        color: Colors.white,
                        size: 20,
                      ),
                    )
                  : Icon(
                      isSelected ? item.$3 : item.$2,
                      color: isSelected ? brandRed : const Color(0xFF5C5867),
                      size: 23,
                    ),
            ),
          ),
          const SizedBox(height: 3),
          SizedBox(
            height: 16,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                item.$1,
                style: TextStyle(
                  color: isSelected ? brandRed : const Color(0xFF5C5867),
                  fontSize: 11.5,
                  fontWeight: isSelected ? FontWeight.w800 : FontWeight.w600,
                  letterSpacing: 0.1,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// A category with no honest photograph: the glyph, on the same tile shape.
class _GlyphTile extends StatelessWidget {
  const _GlyphTile({required this.icon, required this.label});
  final IconData icon;
  final String label;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: const BoxDecoration(color: Colors.white),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(
            color: brandRed.withValues(alpha: 0.07),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Icon(icon, size: 20, color: brandRed),
        ),
        const SizedBox(height: 6),
        // The label takes the room that is left, so a long word or a large text size cannot push the tile over.
        Flexible(
          child: Text(
            label,
            textAlign: TextAlign.center,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 12.5,
              height: 1.2,
              fontWeight: FontWeight.w700,
              color: tayarakInk,
            ),
          ),
        ),
      ],
    ),
  );
}

/// The shallow gold smile the sheets put under the wordmark, drawn as one stroked curve.
class _WordmarkArc extends CustomPainter {
  const _WordmarkArc();
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = tayarakGold
      ..style = PaintingStyle.stroke
      ..strokeWidth = 4
      ..strokeCap = StrokeCap.round;
    final path = Path()
      ..moveTo(3, 1.5)
      ..quadraticBezierTo(
        size.width / 2,
        size.height + 3.5,
        size.width - 3,
        1.5,
      );
    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
