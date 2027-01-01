import 'dart:async';

import 'package:latlong2/latlong.dart' show LatLng;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart'
    show SessionStart, newPasswordMinimum;
import 'package:tayarak_api/crash_reports.dart';
import 'package:tayarak_api/cuisines.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/live_signals.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:flutter/services.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/session_store.dart';
import 'package:tayarak_api/splash.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_store.dart';
import 'clinics_here.dart';
import 'customer_anything.dart';
import 'customer_offers.dart';
import 'connected_customer.dart';
import 'customer_design.dart';
import 'customer_ride.dart';
import 'doctors_list.dart';
import 'floating_cart.dart';
import 'l10n_en.dart';
import 'customer_search.dart';
import 'home_banners.dart';
import 'home_discovery.dart';
import 'home_live.dart';
import 'ride_request.dart';
import 'saved_area.dart';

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
      builder: (context, child) => AnnotatedRegion<SystemUiOverlayStyle>(
        value: tayarakSystemBars,
        child: FloatingCartLayer(controller: cart, child: child!),
      ),
      locale: appLocale,
      supportedLocales: supportedAppLocales,
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      // Pages fade forward instead of zooming: calmer between the shop, the cart and the checkout.
      theme: customerTheme().copyWith(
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

/// One service on the home: its name, picture and soft colour (the food types' own colours), and what it opens.
typedef HomeService = ({
  String title,
  String emoji,
  Color tint,
  VoidCallback onTap,
});

class CustomerHome extends StatefulWidget {
  const CustomerHome({super.key, this.client});
  final TayarakApi? client;
  @override
  State<CustomerHome> createState() => _CustomerHomeState();
}

/// The customer app's frame (design v5): four tabs — الرئيسية، عروض، طلباتي، حسابي — under white pages.
class _CustomerHomeState extends State<CustomerHome> {
  late final api =
      widget.client ??
      TayarakApi.configured(
        store: KeystoreSessionStore.forThisDevice('customer'),
      );
  late final AppLifecycleListener lifecycle;

  /// The open line from the service: the screens read again when it says that something changed. None in tests, which
  /// set [LiveSignals.current].
  LiveSignals? line;

  /// The ride's bar follows its ride: every few seconds while there is one, and on the way back from any page.
  late final KeepFresh rideFresh;
  @override
  void initState() {
    super.initState();
    // Before the first screen that listens to it.
    if (widget.client == null) line = LiveSignals.current = LiveSignals(api);
    // An area that could not be read is read again when the customer comes back to the app.
    lifecycle = AppLifecycleListener(onResume: () => unawaited(loadRegion()));
    rideFresh = KeepFresh(
      this,
      loadRide,
      next: () => Duration(seconds: activeRide == null ? 300 : 20),
      live: true,
    );
    if (widget.client == null) {
      // Off unless the build carries the Firebase settings (docs/production/PUSH.md).
      PushNotices.attach(
        api,
        onOpen: (target) {
          if (mounted && api.authenticated) {
            openNotifications(
              context,
              api,
              first: target,
              onRideAgain: rideAgain,
            );
          }
        },
      );
    }
    if (widget.client?.authenticated == true) unawaited(loadRide());
    // On Android the customer stays signed in between launches (roadmap F5d): [SessionStart] opens a kept session.
    unawaited(
      api.findSession().then((_) {
        if (mounted) setState(() => sessionRead = true);
      }),
    );
  }

  /// The service answered for the session this phone keeps.
  void sessionStarted(Identity? me) {
    setState(() {});
    if (me == null) return;
    // The home shows the area this account chose on this phone, as the shops page does (QA 1.0.0 re-test).
    unawaited(loadRegion());
    unawaited(loadRide());
  }

  @override
  void dispose() {
    lifecycle.dispose();
    rideFresh.dispose();
    line?.dispose();
    if (widget.client == null) api.close();
    super.dispose();
  }

  static const homeTab = 0, offersTab = 1, ordersTab = 2, accountTab = 3;
  int tab = homeTab;

  /// Whether this phone keeps a session is known; until then nobody is taken for a guest.
  bool sessionRead = false;

  /// Null until a region is chosen.
  String? region;

  /// The service answered that this account has no area yet.
  bool areaMissing = false;
  void setRegion(String? name) {
    if (!mounted) return;
    setState(() {
      region = name;
      areaMissing = false;
    });
    unawaited(clinics.load());
  }

  /// Whether doctors can be booked in this area: their card and the words of the search show only then.
  ClinicsHere get clinics => ClinicsHere.of(api);
  Future<void> openDoctors() async {
    await openPage(
      DoctorsScreen(api: api, regionId: clinics.regionId!, first: clinics.list),
    );
    unawaited(clinics.load());
  }

  /// A returning customer sees their own region, not a request to choose one.
  Future<void> loadRegion() async {
    if (!api.authenticated || region != null) return;
    try {
      final areas = await api.regions();
      // The cart's area, or the one this account chose on this phone before (an order empties the cart, B12).
      final id = await SavedArea.of(api).restore(await api.cart(), areas);
      final name = areas.where((area) => area.id == id).firstOrNull?.name;
      if (!mounted || !api.authenticated || region != null) return;
      name == null ? setState(() => areaMissing = true) : setRegion(name);
    } on ApiException catch (_) {}
  }

  /// The customer's open ride, for the bar on the home. A read that did not come changes nothing.
  CustomerRide? activeRide;
  Future<void> loadRide() async {
    if (!api.authenticated) return;
    final session = api.sessionRevision;
    try {
      final ride = await api.activeRide();
      // An answer for an account that has left since says nothing about the screen of now.
      if (!mounted || api.sessionRevision != session) return;
      if (ride?.id != activeRide?.id || ride?.stage != activeRide?.stage) {
        setState(() => activeRide = ride);
        rideFresh.restart();
      }
    } on ApiException catch (_) {}
  }

  /// The service that is being opened: its tile shows it, and no other one opens meanwhile.
  String? opening;

  /// Reads what a service needs while its tile shows it, then shows what [read] answers with: its page, or why it does
  /// not open. A failed read says so, and is never told as «the service is closed».
  Future<void> openService(
    String title,
    Future<VoidCallback> Function() read,
  ) async {
    if (opening != null) return;
    setState(() => opening = title);
    VoidCallback show;
    try {
      show = await read();
    } on ApiException catch (e) {
      show = () => details(
        title,
        e.message,
        action: tr('جرّب تاني'),
        onAction: () => openService(title, read),
      );
    } finally {
      if (mounted) setState(() => opening = null);
    }
    if (mounted) show();
  }

  /// A service that is open or closed by area: [read] gets the customer's own, and a customer without one is asked to
  /// choose it.
  Future<VoidCallback> inArea(
    String title,
    Future<VoidCallback> Function(Region area) read,
  ) async {
    final areas = await api.regions();
    // The cart's area, or the one kept on this phone after an order emptied the cart, or the only one there is.
    final id = await SavedArea.of(api).restore(await api.cart(), areas);
    final area = areas.where((area) => area.id == id).firstOrNull;
    if (area != null) return await read(area);
    return () => details(
      title,
      tr('اختار منطقتك الأول، علشان نعرف الخدمة دي شغالة فيها ولا لأ.'),
      action: tr('اختار منطقتك'),
      onAction: chooseRegion,
    );
  }

  Future<void> openPage(Widget page) =>
      Navigator.push<void>(context, MaterialPageRoute(builder: (_) => page));

  /// Personal ride: an open ride first, wherever the customer is; a new one only where the service has rides open.
  Future<void> openRide({CustomerRide? same}) async {
    final title = tr('مشوار شخصي');
    if (!api.authenticated) {
      return details(
        title,
        tr('سجّل دخولك علشان نشوف المشاوير متاحة في منطقتك ولا لأ.'),
        login: true,
      );
    }
    await openService(title, () async {
      final active = await api.activeRide();
      if (active != null) {
        return () => openPage(
          CustomerRideScreen(api: api, rideId: active.id, onAgain: rideAgain),
        );
      }
      return inArea(title, (area) async {
        final status = await api.rideRegion(area.id);
        if (!status.open || status.vehicles.isEmpty) {
          return () => details(
            title,
            tr(
              'المشاوير لسه مش شغالة في {area}. أول ما تشتغل هتطلبها من هنا.',
              {'area': area.name},
            ),
          );
        }
        if (status.paused) {
          return () => details(
            title,
            tr('طلبات المشاوير واقفة مؤقتًا في منطقتك. جرّب كمان شوية.'),
          );
        }
        return () => openPage(
          CustomerRideRequest(
            api: api,
            regionId: area.id,
            same: same,
            status: status,
            center: area.centerLat == null
                ? null
                : LatLng(area.centerLat!, area.centerLng!),
          ),
        );
      });
    });
  }

  /// Another ride after one that ended, in place of its page.
  void rideAgain(BuildContext page, {CustomerRide? same}) {
    Navigator.pop(page);
    openRide(same: same);
  }

  void details(
    String title,
    String message, {
    bool login = false,
    Widget? more,
    String? action,
    VoidCallback? onAction,
  }) => showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (sheet) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              title,
              style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 8),
            Text(message, style: const TextStyle(color: tayarakMuted)),
            ?more,
            const SizedBox(height: 20),
            FilledButton(
              onPressed: () {
                Navigator.pop(sheet);
                login ? askSignIn() : onAction?.call();
              },
              child: Text(login ? tr('تسجيل الدخول') : action ?? tr('تمام')),
            ),
          ],
        ),
      ),
    ),
  );

  /// Opens real shops for a signed-in customer; never a pretend catalogue. [cuisine] opens the restaurants on one
  /// food type.
  void openShops(String title, String? category, {String? cuisine}) {
    if (!api.authenticated) {
      details(
        title.isEmpty ? tr('المحلات') : title,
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
            cuisine: cuisine,
          ),
        ),
      );
    }
  }

  /// Pharmacies: the ones the customer can ask a question («كلّم الصيدلية», docs/production/PHARMACY_CHAT.md) where
  /// staff opened it for the area. Buying medicine stays off everywhere.
  Future<void> openPharmacies() async {
    final title = tr('صيدليات');
    if (!api.authenticated) {
      return details(
        title,
        tr('سجّل دخولك علشان تكلّم صيدليات منطقتك.'),
        login: true,
      );
    }
    await openService(
      title,
      () => inArea(title, (area) async {
        PharmacyList? list;
        try {
          list = await api.pharmacies(area.id);
        } on ApiException catch (e) {
          if (!e.closed) rethrow;
        }
        if (list == null || !list.open) {
          return () => details(
            title,
            tr(
              'الكلام مع الصيدليات لسه مش مفتوح في {area}. وشراء الأدوية من التطبيق مقفول لحد ما تخلص الموافقات القانونية.',
              {'area': area.name},
            ),
          );
        }
        return () => openPage(
          PharmacyListScreen(
            api: api,
            regionId: area.id,
            area: area.name,
            first: list,
          ),
        );
      }),
    );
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

  /// Parcel delivery: the hub where the service opened parcels for the customer's region, a sheet that says it does
  /// not work yet everywhere else (docs/production/PARCELS.md).
  Future<void> openParcels() async {
    final title = tr('توصيل طرد');
    if (!api.authenticated) {
      return details(title, tr('سجّل دخولك علشان تبعت طرد.'), login: true);
    }
    await openService(title, () async {
      final area = await findParcelRegion(api);
      return !area.open && !area.paused
          ? () => details(
              title,
              tr(
                'توصيل الطرود لسه مش شغال في منطقتك. أول ما يشتغل هتبعت طرودك من هنا.',
              ),
            )
          : () => openParcelHub(context, api, area);
    });
  }

  /// The service areas come with an account, so a guest is asked to sign in, as everywhere else on the home.
  void chooseRegion() {
    if (api.authenticated) return openShops('', 'ALL');
    details(
      tr('منطقة التوصيل'),
      tr('سجّل دخولك علشان تختار منطقتك وتشوف محلاتها.'),
      login: true,
      more: TayarakApi.showDemoNotes
          ? Builder(
              builder: (sheet) => ListRow(
                icon: Icons.science_outlined,
                title: tr('منطقة تجريبية'),
                subtitle: tr('للمعاينة فقط • مش نطاق خدمة حقيقي'),
                onTap: () {
                  Navigator.pop(sheet);
                  setRegion(tr('منطقة تجريبية'));
                },
              ),
            )
          : null,
    );
  }

  void openSearch() => api.authenticated
      ? Navigator.push<void>(
          context,
          MaterialPageRoute(
            builder: (_) =>
                CustomerSearch(api: api, onRegionSelected: setRegion),
          ),
        )
      : details(
          tr('البحث'),
          tr('سجّل دخولك علشان تدوّر في محلات منطقتك ومنتجاتها.'),
          login: true,
        );

  /// The tab that sent a guest to «حسابي» to sign in.
  int? signInFrom;
  void askSignIn() => setState(() {
    signInFrom = tab;
    tab = accountTab;
  });

  /// Back to the tab that asked for the account, or still on «حسابي» when the customer opened it themselves.
  void signedIn() {
    selectTab(signInFrom ?? tab);
    // Every tab works in the account's area; the home has just asked for it.
    if (tab != homeTab) unawaited(loadRegion());
  }

  /// The account left this phone, signed out or deleted.
  void signedOut() {
    // What the customer opened stays on the phone only, and never outlives the account (F10.1).
    unawaited(RecentlyViewed.of(api).clear());
    unawaited(SavedArea.of(api).forget());
    // Nor does its ride.
    activeRide = null;
    setRegion(null);
  }

  void selectTab(int index) {
    setState(() {
      tab = index;
      signInFrom = null;
    });
    if (index == homeTab) {
      loadRegion();
      loadRide();
    }
  }

  @override
  Widget build(BuildContext context) {
    FloatingCartScope.maybeOf(context)
        ?.attach(api.authenticated ? api : null, onRegionSelected: setRegion);
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: switch (tab) {
              _ when api.sessionWaiting => SessionStart(
                api: api,
                role: 'CUSTOMER',
                onDone: sessionStarted,
              ),
              offersTab => Column(
                children: [
                  TabHeader(
                    tr('العروض'),
                    actions: [
                      RoundIconButton(
                        icon: Icons.search_rounded,
                        tooltip: tr('البحث'),
                        onPressed: openSearch,
                      ),
                      const SizedBox(width: 4),
                    ],
                  ),
                  Expanded(
                    child: CustomerOffersPage(
                      api: api,
                      region: region,
                      onSignIn: askSignIn,
                      onBrowseShops: () => openShops(tr('المحلات'), 'ALL'),
                    ),
                  ),
                ],
              ),
              ordersTab when api.authenticated => CustomerOrders(
                api: api,
                onSignIn: askSignIn,
                onRideAgain: rideAgain,
              ),
              ordersTab => ListView(
                children: [
                  TabHeader(tr('طلباتي')),
                  EmptyState(
                    icon: Icons.receipt_long_outlined,
                    title: tr('لسه مفيش طلبات'),
                    message: tr('سجّل دخولك علشان تتابع طلباتك خطوة بخطوة.'),
                    action: FilledButton(
                      onPressed: askSignIn,
                      child: Text(tr('تسجيل الدخول')),
                    ),
                  ),
                ],
              ),
              accountTab => CustomerAccount(
                api: api,
                onSignedIn: signedIn,
                onRegionSelected: setRegion,
                onSignedOut: signedOut,
              ),
              _ => home(context),
            },
          ),
        ),
      ),
      bottomNavigationBar: _HomeBar(selected: tab, onSelected: selectTab),
    );
  }

  /// Everything the app offers, always in the same eight places (owner, 24 December 2026). A service that is not open
  /// in the customer's area says so when it is pressed.
  List<HomeService> services() => [
    (
      title: tr('مطاعم'),
      emoji: '🍽️',
      tint: Cuisine.of('GRILL')!.tint,
      onTap: () => openShops(tr('مطاعم'), 'RESTAURANT'),
    ),
    (
      title: tr('سوبر ماركت'),
      emoji: '🛒',
      tint: Cuisine.of('SHAWARMA')!.tint,
      onTap: () => openShops(tr('سوبر ماركت'), 'GROCERY'),
    ),
    // Questions to a pharmacy; medicine is never sold here.
    (
      title: tr('صيدليات'),
      emoji: '💊',
      tint: Cuisine.of('SEAFOOD')!.tint,
      onTap: openPharmacies,
    ),
    (
      title: tr('مشوار شخصي'),
      emoji: '🛵',
      tint: Cuisine.of('CREPE')!.tint,
      onTap: openRide,
    ),
    (
      title: tr('اطلب أي حاجة'),
      emoji: '🛍️',
      tint: Cuisine.of('PIZZA')!.tint,
      onTap: orderAnything,
    ),
    (
      title: tr('توصيل طرد'),
      emoji: '📦',
      tint: Cuisine.of('SEAFOOD')!.tint,
      onTap: openParcels,
    ),
    (
      title: tr('مخابز'),
      emoji: '🥖',
      tint: Cuisine.of('KOSHARY')!.tint,
      onTap: () => openShops(tr('مخابز'), 'BAKERY'),
    ),
    (
      title: tr('محلات متنوعة'),
      emoji: '🏪',
      tint: Cuisine.of('SHAWARMA')!.tint,
      onTap: () => openShops(tr('محلات متنوعة'), 'OTHER'),
    ),
  ];

  Widget home(BuildContext context) {
    final store = api.authenticated ? CartStore.of(api) : null;
    final list = ListView(
      padding: const EdgeInsets.only(bottom: 150),
      children: [
        _HomeTop(
          region: region,
          onRegion: chooseRegion,
          onNotifications: () => api.authenticated
              ? openNotifications(context, api, onRideAgain: rideAgain)
              : details(
                  tr('الإشعارات'),
                  tr('سجّل دخولك علشان تتابع تحديثات طلباتك.'),
                  login: true,
                ),
        ),
        ListenableBuilder(
          listenable: clinics,
          builder: (context, _) =>
              _SearchBox(onTap: openSearch, doctors: clinics.open),
        ),
        _ServiceTiles(services: services(), opening: opening),
        ListenableBuilder(
          listenable: clinics,
          builder: (context, _) => clinics.open
              ? DoctorsCard(onTap: openDoctors)
              : const SizedBox.shrink(),
        ),
        // The one step that is left before the shops, on the first screen.
        if (sessionRead && !api.authenticated)
          _NextStep(
            title: tr('شوف المحلات اللي بتوصل لك'),
            line: tr('ادخل بحسابك وهتظهر هنا.'),
            action: tr('تسجيل الدخول أو حساب جديد'),
            onTap: askSignIn,
          )
        else if (areaMissing)
          _NextStep(
            title: tr('فاضل تختار منطقتك'),
            line: tr('وهتشوف هنا المحلات اللي بتوصل لحد عندك.'),
            action: tr('اختار منطقتك'),
            onTap: chooseRegion,
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
          child: HomeBanners(
            api: api,
            region: region,
            fallbacks: [
              _PromoCard(
                title: tr('كل احتياجاتك في مكان واحد'),
                line: tr('وتوصيل سريع'),
                emoji: '🛵',
                onTap: () => openShops(tr('المحلات'), 'ALL'),
              ),
              _PromoCard(
                title: tr('اطلب من أكتر من محل'),
                line: tr('في طلب واحد'),
                emoji: '🛍️',
                onTap: () => openShops(tr('المحلات'), 'ALL'),
              ),
              _PromoCard(
                title: tr('ادفع كاش'),
                line: tr('عند الاستلام'),
                emoji: '💵',
                onTap: () => openShops(tr('المحلات'), 'ALL'),
              ),
            ],
          ),
        ),
        SectionTitle(
          tr('عايز تاكل إيه؟'),
          action: tr('كل الأنواع'),
          onAction: () => openShops(tr('مطاعم'), 'RESTAURANT'),
        ),
        _CuisineRow(
          onTap: (cuisine) =>
              openShops(tr('مطاعم'), 'RESTAURANT', cuisine: cuisine.id),
        ),
        HomeOpenNow(
          api: api,
          region: region,
          onAll: () => openShops(tr('المحلات'), 'ALL'),
        ),
        HomeDiscoveryRows(
          api: api,
          region: region,
          onRegionSelected: setRegion,
        ),
        if (TayarakApi.showDemoNotes)
          Padding(
            padding: const EdgeInsets.all(16),
            child: Text(
              tr('نسخة تجريبية • الطلب والدفع الحقيقي غير مفعّلين'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
          ),
      ],
    );
    final bars = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (activeRide case final ride?)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: LiveBar(
              title: tr('عندك مشوار شغال'),
              subtitle: rideStageText(ride.stage),
              onTap: () => openPage(
                CustomerRideScreen(
                  api: api,
                  rideId: ride.id,
                  onAgain: rideAgain,
                ),
              ),
            ),
          ),
        HomeLiveBar(
          api: api,
          region: region,
          onOrders: () => selectTab(ordersTab),
        ),
      ],
    );
    return Stack(
      children: [
        list,
        // The moving order floats over the end of the home, above the cart bar when the cart has something.
        PositionedDirectional(
          start: 12,
          end: 12,
          bottom: 0,
          child: store == null
              ? Padding(padding: const EdgeInsets.only(bottom: 10), child: bars)
              : ListenableBuilder(
                  listenable: store,
                  builder: (context, _) => AnimatedPadding(
                    duration: const Duration(milliseconds: 220),
                    padding: EdgeInsets.only(bottom: store.count > 0 ? 74 : 10),
                    child: bars,
                  ),
                ),
        ),
      ],
    );
  }
}

/// «التوصيل لـ» and the area at the start, the bell at the end.
class _HomeTop extends StatelessWidget {
  const _HomeTop({
    required this.region,
    required this.onRegion,
    required this.onNotifications,
  });
  final String? region;
  final VoidCallback onRegion, onNotifications;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsetsDirectional.fromSTEB(8, 6, 8, 6),
    child: Row(
      children: [
        Expanded(
          child: Semantics(
            button: true,
            label: tr('التوصيل لـ {area}', {
              'area': region ?? tr('اختار منطقة التوصيل'),
            }),
            excludeSemantics: true,
            onTap: onRegion,
            child: InkWell(
              onTap: onRegion,
              borderRadius: BorderRadius.circular(14),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 52),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: Row(
                    children: [
                      const Icon(
                        Icons.location_on_outlined,
                        color: tayarakRed,
                        size: 28,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              tr('التوصيل لـ'),
                              style: const TextStyle(
                                color: tayarakMuted,
                                fontSize: 12,
                                height: 1.3,
                              ),
                            ),
                            Text.rich(
                              TextSpan(
                                children: [
                                  TextSpan(
                                    text: region ?? tr('اختار منطقة التوصيل'),
                                  ),
                                  const WidgetSpan(
                                    alignment: PlaceholderAlignment.middle,
                                    child: Icon(
                                      Icons.keyboard_arrow_down_rounded,
                                      size: 20,
                                      color: tayarakDeepRed,
                                    ),
                                  ),
                                ],
                              ),
                              style: const TextStyle(
                                fontSize: 15.5,
                                height: 1.4,
                                fontWeight: FontWeight.w800,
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
          ),
        ),
        RoundIconButton(
          icon: Icons.notifications_none_rounded,
          tooltip: tr('الإشعارات'),
          onPressed: onNotifications,
        ),
      ],
    ),
  );
}

/// The grey search field; it opens the search page.
class _SearchBox extends StatelessWidget {
  const _SearchBox({required this.onTap, this.doctors = false});
  final VoidCallback onTap;

  /// Doctors are found here too.
  final bool doctors;
  String get words =>
      doctors ? tr('دوّر على مطعم أو دكتور…') : tr('دوّر على مطعم أو أكلة…');
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
    child: Semantics(
      button: true,
      label: words,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          key: const Key('home-search'),
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              child: Row(
                children: [
                  const Icon(Icons.search_rounded, color: tayarakMuted),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      words,
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 14.5,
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
  );
}

/// The services, four to a row, or two where large words need the room: a picture on its soft colour and the name
/// under it.
class _ServiceTiles extends StatelessWidget {
  const _ServiceTiles({required this.services, this.opening});
  final List<HomeService> services;

  /// The name of the service that is being opened.
  final String? opening;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
    child: LayoutBuilder(
      builder: (context, box) {
        // The longest word of a name in two words must fit a quarter of the row whole.
        final word = MediaQuery.textScalerOf(context).scale(12.5) * 4.3;
        final perRow = (box.maxWidth - 30) / 4 < word ? 2 : 4;
        return Column(
          children: [
            for (var i = 0; i < services.length; i += perRow) ...[
              if (i > 0) const SizedBox(height: 12),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (var j = i; j < i + perRow; j++) ...[
                    if (j > i) const SizedBox(width: 10),
                    Expanded(
                      child: j < services.length
                          ? _ServiceTile(
                              service: services[j],
                              opening: services[j].title == opening,
                            )
                          : const SizedBox.shrink(),
                    ),
                  ],
                ],
              ),
            ],
          ],
        );
      },
    ),
  );
}

class _ServiceTile extends StatelessWidget {
  const _ServiceTile({required this.service, this.opening = false});
  final HomeService service;
  final bool opening;
  static const _name = TextStyle(
    fontSize: 12.5,
    height: 1.3,
    fontWeight: FontWeight.w700,
  );
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: service.title,
    excludeSemantics: true,
    onTap: service.onTap,
    child: InkWell(
      onTap: service.onTap,
      borderRadius: BorderRadius.circular(18),
      child: Column(
        children: [
          Container(
            height: 64,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: service.tint,
              borderRadius: BorderRadius.circular(18),
            ),
            child: opening
                ? const SizedBox.square(
                    dimension: 24,
                    child: CircularProgressIndicator(strokeWidth: 2.5),
                  )
                : Text(
                    service.emoji,
                    textScaler: TextScaler.noScaling,
                    style: const TextStyle(fontSize: 30, height: 1.1),
                  ),
          ),
          const SizedBox(height: 6),
          // A name of one word is made smaller where it is too wide, never cut in the middle («Supermarket»).
          service.title.contains(' ')
              ? Text(service.title, textAlign: TextAlign.center, style: _name)
              : OneLine(
                  service.title,
                  alignment: Alignment.center,
                  style: _name,
                ),
        ],
      ),
    ),
  );
}

/// «عايز تاكل إيه؟»: the food types as round pictures; a tap lists the restaurants that cook it.
class _CuisineRow extends StatelessWidget {
  const _CuisineRow({required this.onTap});
  final ValueChanged<Cuisine> onTap;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    key: const Key('home-cuisines'),
    scrollDirection: Axis.horizontal,
    padding: const EdgeInsets.symmetric(horizontal: 12),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final cuisine in Cuisine.all)
          Semantics(
            button: true,
            label: cuisine.name,
            excludeSemantics: true,
            onTap: () => onTap(cuisine),
            child: InkWell(
              key: ValueKey('home-cuisine-${cuisine.id}'),
              onTap: () => onTap(cuisine),
              borderRadius: BorderRadius.circular(16),
              child: SizedBox(
                width: 76,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Column(
                    children: [
                      CuisinePicture(cuisine: cuisine, size: 64, circle: true),
                      const SizedBox(height: 5),
                      OneLine(
                        cuisine.name,
                        alignment: Alignment.center,
                        style: const TextStyle(
                          fontSize: 12.5,
                          height: 1.3,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    ),
  );
}

/// Where the shops will show, for somebody who sees none yet: what to do first, and the button that does it.
class _NextStep extends StatelessWidget {
  const _NextStep({
    required this.title,
    required this.line,
    required this.action,
    required this.onTap,
  });
  final String title, line, action;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Panel(
    margin: const EdgeInsets.fromLTRB(16, 18, 16, 0),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const RoundGlyph(Icons.storefront_outlined),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 15.5,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    line,
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        FilledButton(onPressed: onTap, child: Text(action)),
      ],
    ),
  );
}

/// A built-in card of the moving strip while the area has no banners of its own: red, white words, and a white
/// «اطلب دلوقتي» that opens the shops.
class _PromoCard extends StatelessWidget {
  const _PromoCard({
    required this.title,
    required this.line,
    required this.emoji,
    required this.onTap,
  });
  final String title, line, emoji;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: tr('{title} {line}، اطلب دلوقتي', {'title': title, 'line': line}),
    excludeSemantics: true,
    onTap: onTap,
    child: Material(
      color: tayarakRed,
      borderRadius: BorderRadius.circular(18),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 128),
          decoration: const BoxDecoration(
            gradient: LinearGradient(
              begin: AlignmentDirectional.centerStart,
              end: AlignmentDirectional.centerEnd,
              colors: [tayarakRed, tayarakDeepRed],
            ),
          ),
          padding: const EdgeInsetsDirectional.fromSTEB(18, 14, 12, 14),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 19,
                        height: 1.35,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      line,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 14,
                        height: 1.4,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(
                        tr('اطلب دلوقتي'),
                        style: const TextStyle(
                          color: tayarakDeepRed,
                          fontSize: 13,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              ExcludeSemantics(
                child: Text(
                  emoji,
                  textScaler: TextScaler.noScaling,
                  style: const TextStyle(fontSize: 64, height: 1.1),
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

/// The four tabs: white, a thin line on top, the chosen one red with a filled icon.
class _HomeBar extends StatelessWidget {
  const _HomeBar({required this.selected, required this.onSelected});
  final int selected;
  final ValueChanged<int> onSelected;
  static List<(String, IconData, IconData)> get items => [
    (tr('الرئيسية'), Icons.home_outlined, Icons.home_rounded),
    // «عروض» (owner, 17 December 2026): the shops' deals and codes.
    (tr('عروض'), Icons.local_offer_outlined, Icons.local_offer),
    (tr('طلباتي'), Icons.receipt_long_outlined, Icons.receipt_long),
    (tr('حسابي'), Icons.person_outline_rounded, Icons.person_rounded),
  ];
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: const BoxDecoration(
      color: Colors.white,
      border: Border(top: BorderSide(color: tayarakLine)),
    ),
    child: SafeArea(
      top: false,
      child: SizedBox(
        height: homeTabsHeight,
        child: Row(
          children: [
            for (final (index, (label, icon, filled)) in items.indexed)
              Expanded(
                child: Semantics(
                  button: true,
                  selected: selected == index,
                  child: InkWell(
                    onTap: () => onSelected(index),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          selected == index ? filled : icon,
                          color: selected == index ? tayarakRed : tayarakMuted,
                          size: 25,
                        ),
                        // The bar has a fixed height, so labels shrink instead of overflowing it.
                        SizedBox(
                          height: 20,
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              label,
                              style: TextStyle(
                                color: selected == index
                                    ? tayarakRed
                                    : tayarakMuted,
                                fontSize: 12,
                                fontWeight: selected == index
                                    ? FontWeight.w800
                                    : FontWeight.w600,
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
        ),
      ),
    ),
  );
}
