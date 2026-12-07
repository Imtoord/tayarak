import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/delivery_screen.dart';
import 'package:tayarak_api/rider_funding_screen.dart';
import 'package:tayarak_api/beneficiary_receipts_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/rider_custody_screen.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/rider_performance_screen.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/session_store.dart';
import 'package:tayarak_api/settlements_screen.dart';
import 'package:tayarak_api/ui.dart';

import 'dart:async';

import 'package:url_launcher/url_launcher.dart';

import 'device_position.dart';
import 'legal_links.dart';
import 'map_tiles.dart';
import 'main.dart' show RiderDemo;

import 'package:material_ui/material_ui.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:tayarak_api/tayarak_api.dart';

class ConnectedRider extends StatefulWidget {
  const ConnectedRider({
    super.key,
    this.client,
    this.simulatePosition = const bool.fromEnvironment('SIMULATED_POSITION'),
  });
  final TayarakApi? client;

  /// Set only by the offline demo build. A normal build never sends a position.
  final bool simulatePosition;
  @override
  State<ConnectedRider> createState() => _ConnectedRiderState();
}

class _ConnectedRiderState extends State<ConnectedRider>
    with WidgetsBindingObserver {
  late final api =
      widget.client ??
      TayarakApi.configured(store: KeystoreSessionStore.forThisDevice('rider'));
  final map = MapController();

  /// Offers above the map come and go. The key moves the same map down the
  /// page instead of building a second one on the same controller.
  final mapKey = GlobalKey();
  RiderSelf? rider;
  RouteSnapshot? route;
  CustodyCapabilities? custody;
  bool busy = false, foreground = true, panMap = false;
  int tab = 0;
  String? error, routeProblem;
  DateTime? lastRead;
  Timer? timer;
  int? readerRevision;
  String? readerActor;
  bool get currentReader =>
      api.authenticated &&
      api.identity?.role == 'RIDER' &&
      api.identity?.id == readerActor &&
      api.sessionRevision == readerRevision;
  void clearPrivate({bool sessionChanged = false}) {
    if (sessionChanged) unawaited(device.stop());
    rider = null;
    route = null;
    routeProblem = null;
    custody = null;
    readerRevision = null;
    readerActor = null;
    if (sessionChanged) {
      lastRead = null;
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // On Android the Rider stays signed in when the system closes the app mid-delivery (roadmap F5d).
    if (widget.client == null) {
      unawaited(
        api.restore(requiredRole: 'RIDER').then((me) {
          if (me != null && mounted) unawaited(perform(read));
        }),
      );
    }
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      if (readerRevision != null && !currentReader) {
        setState(() => clearPrivate(sessionChanged: true));
      }
      if (!api.authenticated || !foreground) {
        return;
      }
      setState(() {});
      if (!busy &&
          (lastRead == null ||
              DateTime.now().difference(lastRead!).inSeconds >=
                  (error == null ? 15 : 60))) {
        perform(read);
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    foreground = state == AppLifecycleState.resumed;
  }

  @override
  void dispose() {
    unawaited(device.stop());
    timer?.cancel();
    clearPrivate(sessionChanged: true);
    WidgetsBinding.instance.removeObserver(this);
    map.dispose();
    if (widget.client == null) {
      api.close();
    }
    super.dispose();
  }

  Future<void> perform(Future<void> Function() action) async {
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
          // 409 only means that one thing changed, such as an expired offer. The
          // trip itself is still the Rider's own.
          if ([401, 403, 404, 503].contains(e.status)) {
            clearPrivate(
              sessionChanged: readerRevision != null && !currentReader,
            );
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = 'تعذّر تحديث الرحلة. البيانات الظاهرة ممكن تكون قديمة.';
        });
      }
    } finally {
      lastRead = DateTime.now();
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }

  Future<void> read() async {
    // Dispatch forgets a Rider whose position is older than a few minutes.
    if (widget.simulatePosition &&
        rider?.online == true &&
        currentReader &&
        (positionSent == null ||
            DateTime.now().difference(positionSent!).inSeconds >= 60)) {
      await sendPosition();
    }
    if (!api.authenticated || api.identity?.role != 'RIDER') {
      clearPrivate(sessionChanged: true);
      throw const ApiException(401, 'سجّل الدخول بحساب المندوب الحالي.');
    }
    final revision = api.sessionRevision, actor = api.identity!.id;
    if (readerRevision != null && !currentReader) {
      clearPrivate(sessionChanged: true);
    }
    CustodyCapabilities? available;
    try {
      available = await api.custodyCapabilities();
    } on ApiException catch (e) {
      if (![404, 503].contains(e.status)) {
        rethrow;
      }
    }
    final self = await api.riderSelf();
    RouteSnapshot? current;
    ApiException? routeError;
    try {
      current = await api.riderRoute();
    } on ApiException catch (e) {
      // Offers do not depend on the map. Keep them usable when only it fails.
      if (![0, 409, 429, 502].contains(e.status)) rethrow;
      routeError = e;
    }
    if (!mounted ||
        !api.authenticated ||
        api.identity?.role != 'RIDER' ||
        api.identity?.id != actor ||
        api.sessionRevision != revision) {
      clearPrivate(sessionChanged: true);
      throw const ApiException(
        401,
        'جلسة المندوب اتغيّرت. حدّث الرحلة من جديد.',
      );
    }
    if (mounted) {
      final moved = current != null && route != null && current.id != route!.id;
      final done = route?.stops.firstOrNull;
      if (done != null &&
          current != null &&
          !current.stops.any((stop) => stop.id == done.id)) {
        position = done.point;
        positionSent = null;
      }
      setState(() {
        readerRevision = revision;
        readerActor = actor;
        rider = self;
        route = current ?? route;
        routeProblem = routeError?.message;
        custody = available;
      });
      if (moved && current.stops.isNotEmpty) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && mapKey.currentContext != null && currentReader) fit();
        });
      }
    }
  }

  LatLng point(Coordinate coordinate) =>
      LatLng(coordinate.latitude, coordinate.longitude);
  void fit() {
    if (!currentReader) {
      setState(() => clearPrivate(sessionChanged: true));
      return;
    }
    final points = route!.stops.map((s) => point(s.point)).toList();
    if (route!.location != null) {
      points.add(point(route!.location!));
    }
    if (points.isNotEmpty) {
      map.fitCamera(
        CameraFit.bounds(
          bounds: LatLngBounds.fromPoints(points),
          padding: const EdgeInsets.all(45),
        ),
      );
    }
  }

  String routeState(String state) => switch (state) {
    'NO_ROUTE' => 'مفيش رحلة مقبولة حاليًا',
    'FROZEN' => 'المسار متوقف للمراجعة • متبدأش استلام جديد',
    'STALE' => 'الموقع أو خطة المسار قديمة • محتاجة تحديث من الخدمة',
    'DISABLED' => 'عرض خط الطرق لسه غير مفعّل',
    'UNAVAILABLE' => 'مزوّد الطرق مش متاح • مفيش مسافة أو وقت تقديري بديل',
    _ => 'خط الطرق من الخدمة • السعر الأصلي محفوظ',
  };
  EdgeInsets responsiveBodyPadding(BuildContext context) {
    final width =
        MediaQuery.sizeOf(context).width -
        MediaQuery.paddingOf(context).horizontal;
    final limit = api.authenticated ? 960.0 : 560.0;
    return EdgeInsets.symmetric(
      horizontal: 20.0 + ((width - limit) / 2).clamp(0.0, double.infinity),
      vertical: 20,
    );
  }

  @override
  Widget build(BuildContext context) {
    if (readerRevision != null && !currentReader) {
      clearPrivate(sessionChanged: true);
    }
    return buildPage(context);
  }

  Future<void> open(Widget Function() screen, {bool reload = false}) async {
    await Navigator.push(
      context,
      MaterialPageRoute<void>(builder: (_) => screen()),
    );
    if (reload && mounted && api.authenticated) await perform(read);
  }

  Widget heading(String title) => Padding(
    padding: const EdgeInsets.only(top: 22, bottom: 6),
    child: Semantics(
      header: true,
      child: Text(
        title,
        style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900),
      ),
    ),
  );

  Widget buildPage(BuildContext context) {
    final signedIn = api.authenticated;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          !signedIn
              ? 'طيارك • المندوب'
              : const ['رحلتك', 'فلوسك', 'حسابك'][tab],
        ),
        actions: [
          if (signedIn)
            IconButton(
              tooltip: 'إشعارات الطلبات',
              onPressed: busy ? null : openNotifications,
              icon: const Icon(Icons.notifications_outlined),
            )
          else
            TextButton(
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute<void>(builder: (_) => const RiderDemo()),
              ),
              child: const Text('جرّب محاكاة'),
            ),
        ],
      ),
      bottomNavigationBar: signedIn
          ? NavigationBar(
              selectedIndex: tab,
              onDestinationSelected: (value) => setState(() => tab = value),
              backgroundColor: Colors.white,
              indicatorColor: const Color(0xFFFFE1DC),
              destinations: const [
                NavigationDestination(
                  icon: Icon(Icons.delivery_dining_outlined),
                  selectedIcon: Icon(Icons.delivery_dining, color: tayarakRed),
                  label: 'رحلتي',
                ),
                NavigationDestination(
                  icon: Icon(Icons.payments_outlined),
                  selectedIcon: Icon(Icons.payments, color: tayarakRed),
                  label: 'فلوسي',
                ),
                NavigationDestination(
                  icon: Icon(Icons.person_outline),
                  selectedIcon: Icon(Icons.person, color: tayarakRed),
                  label: 'حسابي',
                ),
              ],
            )
          : null,
      body: SafeArea(
        child: ListView(
          key: ValueKey(signedIn ? tab : -1),
          padding: responsiveBodyPadding(context),
          children: [
            if (busy)
              const LinearProgressIndicator(semanticsLabel: 'جاري التحديث'),
            if (error != null) Notice(error!),
            if (!signedIn)
              ...signIn()
            else
              ...switch (tab) {
                0 => journey(),
                1 => money(),
                _ => account(),
              },
          ],
        ),
      ),
    );
  }

  List<Widget> signIn() => [
    const SizedBox(height: 12),
    const Text(
      'أهلاً بيك يا كابتن',
      style: TextStyle(fontSize: 25, fontWeight: FontWeight.w900),
    ),
    const Text(
      'سجّل دخولك علشان تشوف رحلتك والعروض المتاحة.',
      style: TextStyle(color: tayarakMuted),
    ),
    const SizedBox(height: 12),
    SignInCard(api: api, role: 'RIDER', onSignedIn: () => perform(read)),
    const Text(
      'الحساب بتجهزه الإدارة. التطبيق مش بيطلب موقع جهازك في المرحلة دي.',
      style: TextStyle(fontSize: 13, color: tayarakMuted),
    ),
  ];

  List<Widget> journey() => [
    if (routeProblem != null)
      Notice(
        'المسار ماتحدثش: $routeProblem العروض شغالة عادي.',
        tone: Tone.warning,
      ),
    summary(),
    RiderRatingTile(api: api),
    ?resumeSharing(),
    if (rider?.offers.isNotEmpty == true) ...[
      heading('العروض المتاحة'),
      ...rider!.offers.map(offerCard),
    ],
    if (route != null) ...trip(),
    if (rider != null && rider!.offers.isEmpty)
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: Text(
          rider!.online ? 'مفيش عروض متاحة دلوقتي.' : 'اتصل علشان تستقبل عروض.',
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted),
        ),
      ),
  ];

  List<Widget> money() => [
    ...legalLinks(),
    LinkTile(
      icon: Icons.local_atm_outlined,
      title: 'الطلبات الحقيقية',
      subtitle: 'ادفع للمحل، وحصّل من العميل، وشوف عمولتك',
      onTap: busy ? null : () => open(() => RiderLiveScreen(api: api)),
    ),
    LinkTile(
      icon: Icons.payments_outlined,
      title: 'حسابي مع طيارك',
      subtitle: 'نصيبك من التوصيل، العمولة، والكشوف',
      onTap: busy ? null : () => open(() => SettlementsScreen(api: api)),
    ),
    LinkTile(
      icon: Icons.receipt_long_outlined,
      title: 'فلوس بضاعة طلباتك',
      subtitle: 'اللي دفعته للمحلات واستلمته من العملاء',
      onTap: busy ? null : () => open(() => RiderFundingScreen(api: api)),
    ),
    LinkTile(
      icon: Icons.account_balance_wallet_outlined,
      title: 'فلوس بضاعة راجعة لك من طيارك',
      onTap: busy
          ? null
          : () => open(() => BeneficiaryReceiptsScreen(api: api)),
    ),
    const Padding(
      padding: EdgeInsets.only(top: 16),
      child: Text(
        'نسخة تجريبية • التطبيق بيسجّل بس، ومش بيحوّل فلوس',
        textAlign: TextAlign.center,
        style: TextStyle(color: tayarakMuted, fontSize: 13),
      ),
    ),
  ];

  List<Widget> account() => [
    LinkTile(
      icon: Icons.manage_accounts_outlined,
      title: api.identity!.name,
      subtitle: 'الاسم والموبايل وكلمة المرور',
      onTap: busy ? null : () => open(() => AccountScreen(api: api)),
    ),
    LinkTile(
      icon: Icons.support_agent,
      title: 'المساعدة',
      subtitle: 'اكتب لطيارك وتابع الرد',
      onTap: busy ? null : () => open(() => SupportScreen(api: api)),
    ),
    RiderPerformanceTile(
      onTap: busy ? null : () => open(() => RiderPerformanceScreen(api: api)),
    ),
    LinkTile(
      icon: Icons.assignment_return_outlined,
      title: 'مرتجعات معاك',
      subtitle: 'بضاعة لازم ترجع للمحل بعد إلغاء الطلب',
      onTap: busy
          ? null
          : () => open(() => ReturnsScreen(api: api), reload: true),
    ),
    if (custody?.historyEnabled == true)
      LinkTile(
        icon: Icons.history,
        title: 'استلامات سابقة',
        onTap: busy
            ? null
            : () => open(() => RiderCustodyScreen(api: api, historyOnly: true)),
      ),
    DeliveryEntry(
      api: api,
      historyOnly: true,
      refreshToken: lastRead?.microsecondsSinceEpoch ?? 0,
    ),
    const SizedBox(height: 6),
    TextButton.icon(
      onPressed: busy
          ? null
          : () => perform(() async {
              await api.logout();
              tab = 0;
              clearPrivate(sessionChanged: true);
            }),
      icon: const Icon(Icons.logout),
      label: const Text('تسجيل الخروج'),
    ),
  ];

  Future<bool> agree(String title, String message, String yes) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(title),
          content: Text(message),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('رجوع'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(yes),
            ),
          ],
        ),
      ) ??
      false;
  Future<void> switchWork(bool online) async {
    if (!online) {
      final carrying = (rider?.activeOrders ?? 0) > 0;
      if (!await agree(
        'تقفل استقبال العروض؟',
        carrying
            ? 'الطلبات اللي معاك هتفضل معاك لحد ما تسلّمها. مش هتجيلك عروض جديدة.'
            : 'مش هتجيلك عروض لحد ما تتصل تاني.',
        'قفل الاستقبال',
      )) {
        return;
      }
      return perform(() async {
        await device.stop();
        await api.stopTracking(mutationKey());
        await read();
      });
    }
    if (!widget.simulatePosition) {
      // Prominent disclosure before Android's own permission prompt (Google Play policy).
      if (!await agree(
        'نشارك موقعك وانت بتستقبل عروض؟',
        'علشان نرشّحلك الطلبات القريبة ونحسب الطريق، طيارك هياخد موقع موبايلك الدقيق طول ما الاستقبال شغّال بس، '
            'وهتشوف إشعار طول الوقت ده. أول ما تقفل الاستقبال أو تخرج من حسابك، بنبطّل ناخد الموقع. '
            'مش بناخد موقعك وانت قافل الاستقبال، ولا بنبيعه لحد.',
        'موافق، اتصل',
      )) {
        return;
      }
      await perform(() async {
        await api.goOnline(mutationKey());
        String? problem;
        try {
          problem = await device.start();
        } on Object {
          problem = 'مش قادرين نوصل لموقع الموبايل. جرّب تاني.';
        }
        if (problem != null) {
          // Never online on the service without a position from this phone.
          await api.stopTracking(mutationKey());
          throw ApiException(0, problem);
        }
        await read();
      });
      return;
    }
    if (!await agree(
      'تستقبل عروض؟',
      'علشان نرشّحلك الطلبات القريبة، التطبيق هيبعت موقع تجريبي ثابت، مش موقع موبايلك. بيقف أول ما تقفل الاستقبال.',
      'موافق، اتصل',
    )) {
      return;
    }
    await perform(() async {
      await api.goOnline(mutationKey());
      await sendPosition();
      await read();
    });
  }

  /// A real build's position: Android GPS, only while online (roadmap F4c).
  late final DevicePosition device = DevicePosition((lat, lng) async {
    if (!api.authenticated || rider?.online != true) {
      await device.stop();
      return;
    }
    await api.sendPosition(Coordinate(lat, lng));
    positionSent = DateTime.now();
  });

  /// In the demo the Rider "stands" at the last stop they finished.
  Coordinate position = Coordinate(27, 31);
  DateTime? positionSent;
  Future<void> sendPosition() async {
    await api.sendPosition(position);
    positionSent = DateTime.now();
  }

  void openNotifications() => open(
    () => NotificationsScreen(
      api: api,
      onRoute: (context, id) async {
        await perform(read);
        if (context.mounted) Navigator.pop(context);
      },
    ),
  );

  /// Online on the service but not sharing a position here (for example after Android closed the app).
  Widget? resumeSharing() {
    if (widget.simulatePosition ||
        rider?.online != true ||
        device.running ||
        !DevicePosition.supported) {
      return null;
    }
    return Notice(
      'الاستقبال شغّال بس موقعك مش بيتبعت، فمش هتجيلك عروض.',
      tone: Tone.warning,
      action: TextButton(
        onPressed: busy
            ? null
            : () => perform(() async {
                final problem = await device.start();
                if (problem != null) throw ApiException(0, problem);
              }),
        child: const Text('ابعت موقعي'),
      ),
    );
  }

  Widget summary() {
    final online = rider?.online == true, count = rider?.activeOrders ?? 0;
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: tayarakInk,
        borderRadius: BorderRadius.circular(24),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'أهلاً ${api.identity!.name}',
            style: const TextStyle(
              color: Colors.white,
              fontSize: 21,
              fontWeight: FontWeight.w900,
            ),
          ),
          if (rider != null) ...[
            Text(
              count == 0 ? 'مفيش طلبات معاك' : 'طلبات معاك: $count',
              style: const TextStyle(color: Color(0xFFE9E1EE)),
            ),
            const SizedBox(height: 8),
            MergeSemantics(
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      online ? 'متصل وبتستقبل عروض' : 'مش متصل',
                      style: TextStyle(
                        color: online
                            ? const Color(0xFF8BE3B4)
                            : const Color(0xFFE9E1EE),
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  Switch(
                    value: online,
                    activeThumbColor: Colors.white,
                    activeTrackColor: const Color(0xFF1F9D61),
                    onChanged: busy || rider!.status != 'ACTIVE'
                        ? null
                        : switchWork,
                  ),
                ],
              ),
            ),
            if (rider!.status != 'ACTIVE')
              const Text(
                'الإدارة موقفة حسابك عن استقبال العروض. كلّمهم.',
                style: TextStyle(color: tayarakGold),
              ),
          ],
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: busy ? null : () => perform(read),
            icon: const Icon(Icons.refresh),
            label: const Text('تحديث الرحلة والعروض'),
          ),
        ],
      ),
    );
  }

  Widget fact(IconData icon, String label, String value) => Expanded(
    child: Column(
      children: [
        Icon(icon, color: tayarakRed, size: 22),
        Text(
          value,
          textAlign: TextAlign.center,
          style: const TextStyle(fontWeight: FontWeight.w900),
        ),
        Text(
          label,
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
        ),
      ],
    ),
  );

  Widget offerCard(RiderOffer offer) {
    final blocked = busy || offer.remainingSeconds == 0;
    return Card(
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: const BorderSide(color: tayarakGold, width: 2),
      ),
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
                  offer.shopCount > 1
                      ? 'طلب من ${offer.shopCount} محلات'
                      : 'عرض طلب جديد',
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                StatusChip(
                  offer.remainingSeconds > 0
                      ? 'متبقي ${offer.remainingSeconds} ثانية'
                      : 'العرض انتهى • حدّث القائمة',
                  tone: offer.remainingSeconds > 0
                      ? Tone.warning
                      : Tone.neutral,
                ),
              ],
            ),
            if (offer.shopCount > 0) ...[
              const SizedBox(height: 14),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  fact(
                    Icons.payments_outlined,
                    'نصيبك',
                    egp(offer.earningsPiasters),
                  ),
                  if (offer.routeMeters != null)
                    fact(
                      Icons.route_outlined,
                      'من أول محل للعميل',
                      '${(offer.routeMeters! / 1000).toStringAsFixed(1)} كم',
                    ),
                  fact(
                    Icons.account_balance_wallet_outlined,
                    'كاش تدفعه للمحلات',
                    offer.cashPiasters == 0 ? 'مفيش' : egp(offer.cashPiasters),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Text(
                'هتستلم من: ${offer.shops.join('، ')}${offer.shopCount > offer.shops.length ? ' وغيرهم' : ''}',
              ),
            ],
            const SizedBox(height: 6),
            const Text(
              'عنوان العميل بيظهر بعد القبول.',
              style: TextStyle(color: tayarakMuted, fontSize: 13.5),
            ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: blocked
                  ? null
                  : () => perform(() async {
                      try {
                        await api.acceptOffer(offer.id, mutationKey());
                      } on ApiException catch (e) {
                        // Show what is really open now, and still say why.
                        if (e.status == 409) await read();
                        rethrow;
                      }
                      await read();
                    }),
              child: const Text('قبول العرض'),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: blocked
                  ? null
                  : () => perform(() async {
                      await api.rejectOffer(
                        offer.id,
                        'Rider declined from app',
                        mutationKey(),
                      );
                      await read();
                    }),
              child: const Text('رفض العرض'),
            ),
          ],
        ),
      ),
    );
  }

  /// Roadmap F4f, off unless the build allows it (owner privacy decision): the stop's coordinates leave the app and
  /// go to whatever maps app the Rider has, so it is never automatic, and only the stop's point is sent.
  static const openInMapsAllowed = bool.fromEnvironment('ALLOW_OPEN_IN_MAPS');
  Future<void> openInMaps(Coordinate p, String? label) async {
    final at =
        '${p.latitude.toStringAsFixed(6)},${p.longitude.toStringAsFixed(6)}';
    final uri = Uri.parse('geo:$at?q=$at');
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication) &&
        mounted) {
      setState(() => error = 'مفيش تطبيق خرايط على الموبايل.');
    }
  }

  /// The next action comes first; the map and later stops support it.
  List<Widget> trip() {
    final stops = route!.stops, next = stops.firstOrNull;
    if (next == null) {
      return [
        EmptyState(
          icon: Icons.delivery_dining,
          title: routeState(route!.state),
          message: 'لما تقبل عرض، محطاتك هتظهر هنا بالترتيب.',
        ),
        if (custody?.historyEnabled == true)
          LinkTile(
            icon: Icons.fact_check_outlined,
            title: 'استلام البضاعة من المحل',
            onTap: busy
                ? null
                : () => open(() => RiderCustodyScreen(api: api), reload: true),
          ),
      ];
    }
    final pickup = next.kind == 'PICKUP';
    return [
      heading('الخطوة الجاية'),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    radius: 24,
                    backgroundColor: pickup ? tayarakGold : tayarakRed,
                    foregroundColor: pickup ? Colors.black : Colors.white,
                    child: Icon(
                      pickup ? Icons.storefront : Icons.home_outlined,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          pickup
                              ? 'استلم من ${next.title ?? 'المحل'}'
                              : 'سلّم للعميل',
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        if (next.address?.isNotEmpty == true)
                          Text(next.address!),
                        Text(switch (stops.length) {
                          1 => 'دي آخر محطة في الرحلة',
                          2 => 'باقي محطتين في الرحلة',
                          <= 10 => 'باقي ${stops.length} محطات في الرحلة',
                          _ => 'باقي ${stops.length} محطة في الرحلة',
                        }, style: const TextStyle(color: tayarakMuted)),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              if (openInMapsAllowed)
                OutlinedButton.icon(
                  onPressed: () => openInMaps(next.point, next.title),
                  icon: const Icon(Icons.directions_outlined),
                  label: const Text('افتح الطريق في تطبيق الخرايط'),
                ),
              if (!pickup)
                DeliveryEntry(
                  api: api,
                  orderId: next.orderId,
                  refreshToken: lastRead?.microsecondsSinceEpoch ?? 0,
                  onReturned: () => perform(read),
                ),
              if (pickup) ...[
                OutlinedButton.icon(
                  onPressed: busy
                      ? null
                      : () => open(
                          () => RiderFundingScreen(
                            api: api,
                            vendorOrderId: next.id,
                          ),
                          reload: true,
                        ),
                  icon: const Icon(Icons.payments_outlined),
                  label: const Text('دفع تمن البضاعة للمحل'),
                ),
                const SizedBox(height: 8),
              ],
              if (custody?.historyEnabled == true)
                custodyButton(pickup ? next.id : null),
            ],
          ),
        ),
      ),
      Notice(
        routeState(route!.state),
        tone: ['FROZEN', 'STALE', 'UNAVAILABLE'].contains(route!.state)
            ? Tone.warning
            : Tone.info,
      ),
      if (route!.sandbox)
        const Text(
          'طلبات تجريبية',
          style: TextStyle(color: tayarakDeepRed, fontWeight: FontWeight.w700),
        ),
      if (error != null && route!.id != null)
        const Text('آخر بيانات محفوظة • ممكن تكون قديمة'),
      const SizedBox(height: 12),
      SizedBox(
        key: mapKey,
        height: 360,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(20),
          // Locked by default, so scrolling the trip never gets stuck on it.
          child: IgnorePointer(
            ignoring: !panMap,
            child: FlutterMap(
              mapController: map,
              options: MapOptions(
                initialCenter: point(
                  route!.location ?? route!.stops.first.point,
                ),
                initialZoom: 14,
                initialCameraFit:
                    stops.map((s) => point(s.point)).toSet().length < 2
                    ? null
                    : CameraFit.bounds(
                        bounds: LatLngBounds.fromPoints([
                          ...stops.map((s) => point(s.point)),
                          if (route!.location != null) point(route!.location!),
                        ]),
                        padding: const EdgeInsets.all(45),
                        maxZoom: 17,
                      ),
              ),
              children: [
                const ColoredBox(
                  color: Color(0xFFF0EEE5),
                  child: SizedBox.expand(),
                ),
                ...basemap(),
                if (route!.geometry.isNotEmpty)
                  PolylineLayer(
                    polylines: [
                      Polyline(
                        points: route!.geometry.map(point).toList(),
                        color: error == null
                            ? const Color(0xFFE60012)
                            : Colors.grey,
                        strokeWidth: 5,
                      ),
                    ],
                  ),
                MarkerLayer(
                  markers: [
                    for (final entry in route!.stops.asMap().entries)
                      Marker(
                        point: point(entry.value.point),
                        width: 40,
                        height: 40,
                        child: Tooltip(
                          message: entry.value.kind == 'PICKUP'
                              ? 'استلام ${entry.key + 1}'
                              : 'تسليم ${entry.key + 1}',
                          child: CircleAvatar(
                            backgroundColor: entry.value.kind == 'PICKUP'
                                ? const Color(0xFFFFC845)
                                : const Color(0xFF2B2038),
                            child: Text(
                              '${entry.key + 1}',
                              style: TextStyle(
                                color: entry.value.kind == 'PICKUP'
                                    ? Colors.black
                                    : Colors.white,
                              ),
                            ),
                          ),
                        ),
                      ),
                    if (route!.location != null)
                      Marker(
                        point: point(route!.location!),
                        width: 44,
                        height: 44,
                        child: const CircleAvatar(
                          backgroundColor: Color(0xFFE60012),
                          child: Icon(
                            Icons.delivery_dining,
                            color: Colors.white,
                          ),
                        ),
                      ),
                  ],
                ),
                if (!basemapEnabled)
                  const Positioned(
                    left: 8,
                    bottom: 8,
                    right: 8,
                    child: Text(
                      'الخريطة من غير شوارع لحد ما خادم الخرايط يتفعّل',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 11,
                        backgroundColor: Colors.white,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
      const SizedBox(height: 10),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          OutlinedButton.icon(
            onPressed: fit,
            icon: const Icon(Icons.zoom_out_map),
            label: const Text('كل محطات المسار'),
          ),
          OutlinedButton.icon(
            onPressed: () => setState(() => panMap = !panMap),
            icon: Icon(panMap ? Icons.lock_outline : Icons.open_with),
            label: Text(panMap ? 'تثبيت الخريطة' : 'تحريك الخريطة'),
          ),
        ],
      ),
      if (route!.roadMeters != null)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text(
            'مسافة الطريق: ${route!.roadMeters} متر • زمن الحركة فقط: ${route!.roadSeconds} ثانية، من غير انتظار المحلات.',
          ),
        ),
      if (route!.mockGeometry) const Text('الخط تقريبي، مش طريق حقيقي'),
      heading('محطات الرحلة'),
      Card(
        child: Column(
          children: [
            for (final (index, stop) in stops.indexed)
              ListTile(
                leading: CircleAvatar(
                  radius: 17,
                  backgroundColor: stop.kind == 'PICKUP'
                      ? tayarakGold
                      : tayarakInk,
                  foregroundColor: stop.kind == 'PICKUP'
                      ? Colors.black
                      : Colors.white,
                  child: Text('${index + 1}'),
                ),
                title: Text(
                  '${stop.kind == 'PICKUP' ? 'استلام' : 'تسليم'} • ${stop.title ?? 'محطة ${index + 1}'}',
                ),
                subtitle: Text(
                  [
                    if (stop.address?.isNotEmpty == true) stop.address!,
                    'طلب رقم ${orderCode(stop.orderId)}',
                  ].join('\n'),
                ),
                trailing: Icon(
                  stop.kind == 'PICKUP'
                      ? Icons.storefront
                      : Icons.home_outlined,
                  color: tayarakMuted,
                ),
              ),
          ],
        ),
      ),
      if (route!.sandbox)
        for (final id in stops.map((stop) => stop.orderId).toSet()) ...[
          LinkTile(
            icon: Icons.chat_bubble_outline,
            title: 'محادثة العميل • طلب ${orderCode(id)}',
            onTap: () => open(
              () => ChatScreen(
                api: api,
                orderId: id,
                channel: 'rider',
                title: 'محادثة العميل • طلب ${orderCode(id)}',
              ),
            ),
          ),
          LinkTile(
            icon: Icons.support_agent,
            title: 'مشكلة في طلب ${orderCode(id)}؟ كلّم طيارك',
            onTap: () =>
                open(() => SupportRequestScreen(api: api, orderId: id)),
          ),
        ],
    ];
  }

  Widget custodyButton(String? vendor) => FilledButton.icon(
    onPressed: busy
        ? null
        : () => open(
            () => RiderCustodyScreen(
              api: api,
              preferredVendor: vendor,
              openPreferred: true,
            ),
            reload: true,
          ),
    icon: const Icon(Icons.fact_check_outlined),
    label: const Text('استلام البضاعة من المحل'),
  );
}
