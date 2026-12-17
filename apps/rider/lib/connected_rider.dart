import 'package:tayarak_api/rider_statement_screen.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/rider_photo.dart';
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
import 'package:tayarak_api/rider_parcel_screen.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/session_store.dart';
import 'package:tayarak_api/settlements_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

import 'dart:async';

import 'package:url_launcher/url_launcher.dart';

import 'device_position.dart';
import 'legal_links.dart';
import 'rider_anything.dart';
import 'rider_design.dart';
import 'rider_earnings.dart';
import 'rider_profile.dart';
import 'rider_photo_screen.dart';
import 'map_tiles.dart';
import 'main.dart' show RiderDemo;
import 'rider_ride.dart';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart' show LocationPermission;
import 'package:latlong2/latlong.dart';
import 'package:tayarak_api/tayarak_api.dart';

class ConnectedRider extends StatefulWidget {
  const ConnectedRider({
    super.key,
    this.client,
    this.simulatePosition = const bool.fromEnvironment('SIMULATED_POSITION'),
    this.positionSource = const PositionSource(),
  });
  final TayarakApi? client;

  /// Android's GPS; tests pass a stand-in.
  final PositionSource positionSource;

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

  /// The real cash orders in hand, so the trip's one button pays the shop or hands over without another screen;
  /// null where the service has no real orders open (the button then opens the real-orders screen as before).
  List<LiveRiderOrder>? liveOrders;

  /// One key per pending step: a retry after an unknown result is the same request, never a second payment.
  final stepKeys = <String, String>{};

  /// Personal rides offered to this Rider and the ride in hand; null where the service does not answer for them.
  RiderRides? rides;

  /// Whether Android lets the app read the position, asked only while the Rider is offline; null where unknown.
  bool? locationAllowed;
  bool busy = false, foreground = true, panMap = false;

  /// The 15-second refresh while it runs. It never disables the Rider's buttons (a tap on "accept" during it was
  /// once ignored); a tap made meanwhile waits for it, then runs.
  Future<void>? background;

  /// Rebuilds the street layer once after a new route appears: a layer built in the same moment as the accepted
  /// offer could stay without streets until the map was rebuilt (seen on the emulator; its tiles are cached).
  int basemapEpoch = 0;
  final mapTimers = <Timer>[];
  int tab = 0;

  /// Pulling «أرباحي» down builds it again, so it reads the statement again.
  int earningsEpoch = 0;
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
    liveOrders = null;
    stepKeys.clear();
    rides = null;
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
      // Off unless the build carries the Firebase settings (docs/production/PUSH.md).
      PushNotices.attach(
        api,
        onOpen: (target) {
          if (mounted && api.authenticated) openNotifications(target);
        },
      );
      unawaited(
        api.restore(requiredRole: 'RIDER').then((me) async {
          if (me != null && mounted) {
            await perform(read);
            // Android closed the app while online: share again without a prompt when the permission is there (B3).
            await keepSharing();
          }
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
          background == null &&
          (lastRead == null ||
              DateTime.now().difference(lastRead!).inSeconds >=
                  (error == null ? 15 : 60))) {
        unawaited(refreshQuietly().then((_) => keepSharing()));
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final back = state == AppLifecycleState.resumed && !foreground;
    foreground = state == AppLifecycleState.resumed;
    if (back && mounted && api.authenticated) {
      // Back in front: read at once (an order may have been cancelled meanwhile, B10), then make sure the position
      // is flowing again and send one now (B3).
      sharingRetried = false;
      unawaited(refreshQuietly().then((_) => keepSharing(now: true)));
    }
  }

  /// Whether this visit already tried to restart sharing by itself; a refusal is then left to «ابعت موقعي».
  bool sharingRetried = false;

  /// Online on the service: keep this phone's position flowing. Restarts sharing once per visit without Android's
  /// prompt (the Rider agreed when going online), and with [now] sends one position at once.
  Future<void> keepSharing({bool now = false}) async {
    if (!mounted ||
        busy ||
        widget.simulatePosition ||
        !DevicePosition.supported ||
        rider?.online != true ||
        !currentReader) {
      return;
    }
    if (device.running) {
      if (now) await device.sendNow();
      return;
    }
    if (sharingRetried) return;
    sharingRetried = true;
    try {
      await device.start(ask: false);
    } on Object {
      /* The notice stays, with «ابعت موقعي». */
    }
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    unawaited(device.stop());
    profileFacts.dispose();
    timer?.cancel();
    for (final pending in mapTimers) {
      pending.cancel();
    }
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
      final waiting = background;
      if (waiting != null) await waiting;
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
          error = tr('تعذّر تحديث الرحلة. البيانات الظاهرة ممكن تكون قديمة.');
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

  Future<void> refreshQuietly() {
    final running = background;
    if (busy || running != null) return running ?? Future.value();
    final run = () async {
      try {
        await read();
        if (mounted && error != null) setState(() => error = null);
      } on ApiException catch (e) {
        if (mounted) {
          setState(() {
            error = e.message;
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
            error = tr('تعذّر تحديث الرحلة. البيانات الظاهرة ممكن تكون قديمة.');
          });
        }
      } finally {
        lastRead = DateTime.now();
        background = null;
      }
    }();
    background = run;
    return run;
  }

  /// Moves the map only when the Rider has left what it shows, keeping the zoom the Rider chose.
  void followRider(Coordinate? at) {
    if (at == null || panMap) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      try {
        final camera = map.camera;
        if (camera.nonRotatedSize == MapCamera.kImpossibleSize) return;
        if (!camera.visibleBounds.contains(point(at))) {
          map.move(point(at), camera.zoom);
        }
      } catch (_) {
        // The map is not on screen yet.
      }
    });
  }

  Future<void> read() async {
    // Dispatch forgets a Rider whose position is older than a few minutes.
    // Local demo video: an outside script drives the synthetic position, so this build does not send its own.
    if (widget.simulatePosition &&
        !const bool.fromEnvironment('DEMO_EXTERNAL_POSITION') &&
        rider?.online == true &&
        currentReader &&
        (positionSent == null ||
            DateTime.now().difference(positionSent!).inSeconds >= 60)) {
      await sendPosition();
    }
    if (!api.authenticated || api.identity?.role != 'RIDER') {
      clearPrivate(sessionChanged: true);
      throw ApiException(401, tr('سجّل الدخول بحساب المندوب الحالي.'));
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
    RiderRides? ridesNow;
    try {
      ridesNow = await api.riderRides();
    } on ApiException catch (e) {
      // Rides are a part of the page; a failure here never hides the shop orders.
      if (![0, 404, 429, 502, 503].contains(e.status)) rethrow;
    }
    RouteSnapshot? current;
    ApiException? routeError;
    try {
      current = await api.riderRoute();
    } on ApiException catch (e) {
      // Offers do not depend on the map. Keep them usable when only it fails.
      if (![0, 409, 429, 502].contains(e.status)) rethrow;
      routeError = e;
    }
    List<LiveRiderOrder>? live;
    if ((current ?? route)?.sandbox == false &&
        (current ?? route)!.stops.isNotEmpty) {
      try {
        live = await api.liveRiderOrders();
      } on ApiException catch (e) {
        // Real orders closed here: the trip still shows, with the real-orders screen behind its button.
        if (![0, 404, 429, 502, 503].contains(e.status)) rethrow;
      }
    }
    if (!mounted ||
        !api.authenticated ||
        api.identity?.role != 'RIDER' ||
        api.identity?.id != actor ||
        api.sessionRevision != revision) {
      clearPrivate(sessionChanged: true);
      throw ApiException(401, tr('جلسة المندوب اتغيّرت. حدّث الرحلة من جديد.'));
    }
    if (mounted) {
      // A new route, or the first one: fit the map to it once it is laid out (again a moment later, because a map
      // built in the same frame as the accepted offer could stay without tiles until its camera moved).
      final moved =
          current != null &&
          current.stops.isNotEmpty &&
          (route == null || current.id != route!.id);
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
        rides = ridesNow;
        liveOrders = live;
        // A trip just accepted, or open when the app starts: straight to its map, unless offers wait on «الرئيسية».
        if (moved && ridesNow?.ride == null && self.offers.isEmpty) tab = 1;
      });
      followRider(current?.location);
      if (!self.online &&
          DevicePosition.supported &&
          !widget.simulatePosition) {
        unawaited(checkLocation());
      }
      if (moved) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && mapKey.currentContext != null && currentReader) fit();
        });
        mapTimers
          ..add(
            Timer(const Duration(milliseconds: 600), () {
              if (mounted && mapKey.currentContext != null && currentReader) {
                fit();
              }
            }),
          )
          ..add(
            Timer(const Duration(milliseconds: 1500), () {
              if (mounted) setState(() => basemapEpoch++);
            }),
          );
      }
    }
  }

  Future<void> checkLocation() async {
    try {
      final permission = await widget.positionSource.checkPermission();
      if (mounted) {
        setState(
          () => locationAllowed = [
            LocationPermission.whileInUse,
            LocationPermission.always,
          ].contains(permission),
        );
      }
    } catch (_) {
      // Unknown: the row says it will be asked.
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
    // One distinct point has no area to fit (the zoom would be infinite): centre on it instead.
    if (points.toSet().length == 1) {
      map.move(points.first, 16);
    } else if (points.isNotEmpty) {
      map.fitCamera(
        CameraFit.bounds(
          bounds: LatLngBounds.fromPoints(points),
          padding: const EdgeInsets.fromLTRB(45, 110, 45, 45),
          maxZoom: 17,
        ),
      );
    }
  }

  String routeState(String state) => switch (state) {
    'NO_ROUTE' => tr('مفيش رحلة مقبولة حاليًا'),
    'FROZEN' => tr('المسار متوقف للمراجعة • متبدأش استلام جديد'),
    'STALE' => tr('الموقع أو خطة المسار قديمة • محتاجة تحديث من الخدمة'),
    'DISABLED' => tr('عرض خط الطرق لسه غير مفعّل'),
    'UNAVAILABLE' => tr('مزوّد الطرق مش متاح • مفيش مسافة أو وقت تقديري بديل'),
    _ => tr('خط الطرق من الخدمة • السعر الأصلي محفوظ'),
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

  /// The buttons at the top: language, chats, notices and a refresh (a pull on the page refreshes too).
  List<Widget> topActions(bool signedIn, {bool refresh = false}) => [
    const LanguageSwitch(),
    if (signedIn) ...[
      IconButton(
        tooltip: tr('محادثاتي'),
        onPressed: busy ? null : () => open(() => ChatInboxScreen(api: api)),
        icon: const Icon(Icons.forum_outlined),
      ),
      IconButton(
        tooltip: tr('إشعارات الطلبات'),
        onPressed: busy ? null : openNotifications,
        icon: const Icon(Icons.notifications_outlined),
      ),
      if (refresh)
        IconButton(
          tooltip: tr('تحديث الرحلة والعروض'),
          onPressed: busy ? null : () => perform(read),
          icon: const Icon(Icons.refresh),
        ),
    ] else if (TayarakApi.showDemoNotes)
      TextButton(
        onPressed: () => Navigator.push(
          context,
          MaterialPageRoute<void>(builder: (_) => const RiderDemo()),
        ),
        child: Text(tr('جرّب محاكاة')),
      ),
  ];

  /// A trip of shop orders or parcels in hand (a personal ride has its own card on «الرئيسية»).
  bool get hasTrip => rides?.ride == null && route?.stops.isNotEmpty == true;

  Widget buildPage(BuildContext context) {
    final signedIn = api.authenticated, home = signedIn && tab == 0;
    final page = RefreshIndicator(
      onRefresh: () async {
        if (signedIn && tab == 2) setState(() => earningsEpoch++);
        if (signedIn) await perform(read);
      },
      child: ListView(
        key: ValueKey(signedIn ? tab : -1),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: responsiveBodyPadding(context),
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
          if (error != null) Notice(error!),
          if (!signedIn)
            ...signIn()
          else
            ...switch (tab) {
              0 => homeTab(),
              1 => tripsTab(),
              2 => [
                RiderEarningsPage(
                  api: api,
                  key: ValueKey('earnings-$earningsEpoch'),
                ),
              ],
              _ => account(),
            },
        ],
      ),
    );
    return Scaffold(
      appBar: home || (signedIn && tab == 2)
          ? null
          : AppBar(
              title: Text(
                !signedIn
                    ? tr('طيارك • المندوب')
                    : tab == 1
                    ? tr('رحلتك')
                    : tr('حسابك'),
              ),
              actions: topActions(signedIn),
            ),
      bottomNavigationBar: signedIn
          ? RiderNavBar(
              selected: tab,
              onSelected: (value) => setState(() => tab = value),
              items: [
                NavItem(Icons.home_outlined, Icons.home, tr('الرئيسية')),
                NavItem(Icons.route_outlined, Icons.route, tr('الرحلات')),
                NavItem(
                  Icons.account_balance_wallet_outlined,
                  Icons.account_balance_wallet,
                  tr('أرباحي'),
                ),
                NavItem(Icons.person_outline, Icons.person, tr('حسابي')),
              ],
            )
          : null,
      body: home
          ? Column(
              children: [
                topBar(),
                Expanded(child: page),
              ],
            )
          : signedIn && tab == 1 && hasTrip
          ? SafeArea(child: tripView())
          : SafeArea(child: page),
    );
  }

  /// The red bar of «الرئيسية»: the receive-offers switch lives in it.
  Widget topBar() {
    final me = rider, online = me?.online == true;
    return RiderTopBar(
      photo: OwnRiderPhoto(api: api, fallback: Icons.person),
      name: api.identity!.name,
      online: me == null ? null : online,
      status: me == null
          ? tr('جاري التحميل')
          : online
          ? tr('متصل وبتستقبل عروض')
          : me.status != 'ACTIVE'
          ? me.awaitingApproval
                ? tr('مستني موافقة الإدارة')
                : tr('موقوف عن العروض')
          : tr('مش متصل'),
      onChanged: !busy && me?.status == 'ACTIVE' ? switchWork : null,
      actions: topActions(true, refresh: true),
      orders: me == null || me.activeOrders == 0
          ? null
          : tr('طلبات معاك: {count}', {'count': me.activeOrders}),
    );
  }

  List<Widget> signIn() => [
    const SizedBox(height: 12),
    Text(
      tr('أهلاً بيك يا كابتن'),
      style: const TextStyle(fontSize: 25, fontWeight: FontWeight.w900),
    ),
    Text(
      tr('سجّل دخولك علشان تشوف رحلتك والعروض المتاحة.'),
      style: const TextStyle(color: tayarakMuted),
    ),
    const SizedBox(height: 12),
    SignInCard(api: api, role: 'RIDER', onSignedIn: () => perform(read)),
    Text(
      tr(
        'الإدارة بتراجع كل حساب قبل ما يستقبل طلبات. موقعك بيتبعت بس وانت مشغّل «الاستقبال».',
      ),
      style: const TextStyle(fontSize: 13, color: tayarakMuted),
    ),
  ];

  List<Widget> homeTab() {
    final offers = rider?.offers ?? const <RiderOffer>[];
    final next = rides?.ride == null ? route?.stops.firstOrNull : null;
    return [
      if (routeProblem != null)
        Notice(
          tr('المسار ماتحدثش: {problem} العروض شغالة عادي.', {
            'problem': routeProblem,
          }),
          tone: Tone.warning,
        ),
      if (rider != null && rider!.status != 'ACTIVE')
        rider!.awaitingApproval
            ? Notice(
                tr(
                  'حسابك اتعمل ومستني موافقة الإدارة. هيكلموك على رقمك، وهيوصلك إيميل لما يتفعّل.',
                ),
                tone: Tone.info,
              )
            : Notice(
                tr('الإدارة موقفة حسابك عن استقبال العروض. كلّمهم.'),
                tone: Tone.warning,
              ),
      ?resumeSharing(),
      if (rides?.ride != null) ...[
        SectionTitle(tr('المشوار اللي معاك')),
        RiderRideCard(
          api: api,
          ride: rides!.ride!,
          busy: busy,
          step: perform,
          reload: read,
        ),
      ],
      if (rides?.offers.isNotEmpty == true) ...[
        SectionTitle(tr('مشاوير متاحة')),
        for (final offer in rides!.offers) rideOfferCard(offer),
      ],
      if (offers.isNotEmpty) ...[
        SectionTitle(
          offers.length == 1 ? tr('عرض جديد') : tr('العروض المتاحة'),
          note: offers.length == 1
              ? null
              : tr('{count} عروض', {'count': offers.length}),
        ),
        ...offers.map(offerCard),
      ],
      if (next != null) ...[
        SectionTitle(
          tr('الرحلة الشغالة'),
          note: tr('طلبات معاك: {count}', {'count': rider?.activeOrders ?? 1}),
        ),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                stepPanel(next),
                const SizedBox(height: 4),
                TextButton.icon(
                  onPressed: () => setState(() => tab = 1),
                  icon: const Icon(Icons.map_outlined),
                  label: Text(tr('افتح الخريطة')),
                ),
              ],
            ),
          ),
        ),
      ],
      if (rider != null &&
          rider!.status == 'ACTIVE' &&
          offers.isEmpty &&
          (rides?.offers.isEmpty ?? true) &&
          rides?.ride == null &&
          next == null)
        rider!.online ? waitingCard() : offlineCard(),
      if (rider != null) RiderTodayStats(api: api),
      const SizedBox(height: 8),
      RiderAnythingTile(api: api),
      RiderRatingTile(api: api),
    ];
  }

  /// Offline, as in the owner's design: what is missing for offers to come, and one button that fixes it.
  Widget offlineCard() {
    final location = locationAllowed;
    return Card(
      margin: const EdgeInsets.only(top: 16),
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Center(
              child: IconBadge(Icons.location_off_outlined, size: 52),
            ),
            const SizedBox(height: 10),
            Text(
              tr('مفيش عروض هتوصلك كده'),
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900),
            ),
            Text(
              tr(
                'علشان يوصلك طلب، لازم الاستقبال يكون شغّال والتطبيق يعرف مكانك.',
              ),
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted),
            ),
            const SizedBox(height: 12),
            CheckRow(label: tr('الاستقبال'), value: tr('مقفول'), ok: false),
            if (!widget.simulatePosition)
              CheckRow(
                label: tr('الموقع'),
                value: location == null
                    ? tr('هنطلبه لما تشغّل الاستقبال')
                    : location
                    ? tr('مسموح')
                    : tr('مش مسموح للتطبيق'),
                ok: location,
              ),
            const SizedBox(height: 12),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: tayarakDeepRed,
                minimumSize: const Size.fromHeight(52),
              ),
              onPressed: busy ? null : () => switchWork(true),
              child: Text(
                widget.simulatePosition || location == true
                    ? tr('شغّل الاستقبال')
                    : tr('شغّل الاستقبال واسمح بالموقع'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Online with nothing in hand: waiting, and whether this phone's position is reaching the service.
  Widget waitingCard() {
    final sent = device.lastSent ?? positionSent;
    final seconds = sent == null
        ? null
        : DateTime.now().difference(sent).inSeconds;
    return Card(
      margin: const EdgeInsets.only(top: 16),
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Center(
              child: IconBadge(
                Icons.notifications_active_outlined,
                size: 52,
                color: riderGreen,
                background: riderGreenSoft,
              ),
            ),
            const SizedBox(height: 10),
            Text(
              tr('مستني طلب'),
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900),
            ),
            Text(
              tr('إنت متصل، أول ما يجي عرض هيظهر هنا على طول.'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted),
            ),
            if (seconds != null) ...[
              const SizedBox(height: 10),
              Text(
                seconds < 60
                    ? tr('الموقع بيتبعت • آخر تحديث من {n} ثانية', {
                        'n': seconds,
                      })
                    : tr('الموقع بيتبعت • آخر تحديث من {n} دقيقة', {
                        'n': seconds ~/ 60,
                      }),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: riderGreen,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
            const SizedBox(height: 4),
            Text(
              tr('لو النت قطع، العروض هتظهر أول ما يرجع.'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
          ],
        ),
      ),
    );
  }

  /// «الرحلات»: the trip in hand, map first.
  List<Widget> tripsTab() {
    if (rides?.ride != null) {
      return [
        EmptyState(
          icon: Icons.hail,
          title: tr('المشوار اللي معاك في الرئيسية'),
          message: tr('خطوات المشوار وزرايره في أول تاب.'),
        ),
      ];
    }
    // With stops the map fills the screen (tripView); here only the empty trip.
    return [
      EmptyState(
        icon: Icons.delivery_dining,
        title: route == null
            ? tr('مفيش رحلة مقبولة حاليًا')
            : routeState(route!.state),
        message: tr('لما تقبل عرض، محطاتك هتظهر هنا بالترتيب.'),
      ),
      if (route != null && custody?.historyEnabled == true)
        LinkTile(
          icon: Icons.fact_check_outlined,
          title: tr('استلام البضاعة من المحل'),
          onTap: busy
              ? null
              : () => open(() => RiderCustodyScreen(api: api), reload: true),
        ),
    ];
  }

  /// What used to be «فلوسي», other than earnings: the statement, real orders, cash for goods and the legal pages.
  List<Widget> moneyLinks() => [
    LinkTile(
      icon: Icons.receipt_long_outlined,
      title: tr('حسابي مع طيارك'),
      subtitle: tr('نصيبك من التوصيل، العمولة، والكشوف'),
      onTap: busy ? null : () => open(() => SettlementsScreen(api: api)),
    ),
    LinkTile(
      icon: Icons.local_atm_outlined,
      title: tr('الطلبات الحقيقية'),
      subtitle: tr('ادفع للمحل، وحصّل من العميل، وشوف عمولتك'),
      onTap: busy ? null : () => open(() => RiderLiveScreen(api: api)),
    ),
    LinkTile(
      icon: Icons.local_shipping_outlined,
      title: tr('الطرود'),
      subtitle: tr('استلم من الراسل، وسلّم بكود المستلم'),
      onTap: busy ? null : () => open(parcels),
    ),
    LinkTile(
      icon: Icons.hail,
      title: tr('مشاويري'),
      subtitle: tr('المشاوير الشخصية اللي خلّصتها ونصيبك منها'),
      onTap: busy ? null : () => open(() => RiderRideHistory(api: api)),
    ),
    LinkTile(
      icon: Icons.receipt_long_outlined,
      title: tr('فلوس بضاعة طلباتك'),
      subtitle: tr('اللي دفعته للمحلات واستلمته من العملاء'),
      onTap: busy ? null : () => open(() => RiderFundingScreen(api: api)),
    ),
    LinkTile(
      icon: Icons.account_balance_wallet_outlined,
      title: tr('فلوس بضاعة راجعة لك من طيارك'),
      onTap: busy
          ? null
          : () => open(() => BeneficiaryReceiptsScreen(api: api)),
    ),
  ];

  /// Shared by the card's notice and the «صورتي» line on «حسابي».
  final profileFacts = ValueNotifier(ProfileFacts());

  List<Widget> account() {
    final waiting = rider?.awaitingApproval == true;
    void openPhoto() => open(() => RiderPhotoScreen(api: api), reload: true);
    return [
      RiderProfileTop(
        api: api,
        rider: rider,
        photo: OwnRiderPhoto(api: api, fallback: Icons.person),
        facts: profileFacts,
        onAccount: busy ? null : () => open(() => AccountScreen(api: api)),
        onPhoto: busy ? null : openPhoto,
        onSupport: busy ? null : () => open(() => SupportScreen(api: api)),
        onStatement: busy
            ? null
            : () => open(() => RiderStatementScreen(api: api)),
      ),
      TileGroup(
        title: tr('بياناتي'),
        children: [
          LinkTile(
            icon: Icons.person_outline,
            title: tr('الاسم والموبايل وكلمة المرور'),
            onTap: busy ? null : () => open(() => AccountScreen(api: api)),
          ),
          ValueListenableBuilder<ProfileFacts>(
            valueListenable: profileFacts,
            builder: (context, facts, _) => LinkTile(
              icon: Icons.photo_camera_front_outlined,
              title: tr('صورتي'),
              subtitle: photoLine(facts.photo),
              onTap: busy ? null : openPhoto,
            ),
          ),
        ],
      ),
      TileGroup(
        title: tr('شغلي'),
        children: [
          RiderPerformanceTile(
            onTap: busy || waiting
                ? null
                : () => open(() => RiderPerformanceScreen(api: api)),
          ),
          LinkTile(
            icon: Icons.assignment_return_outlined,
            title: tr('مرتجعات معاك'),
            subtitle: tr('بضاعة لازم ترجع للمحل بعد إلغاء الطلب'),
            onTap: busy || waiting
                ? null
                : () => open(() => ReturnsScreen(api: api), reload: true),
          ),
          if (custody?.historyEnabled == true)
            LinkTile(
              icon: Icons.history,
              title: tr('استلامات سابقة'),
              onTap: busy
                  ? null
                  : () => open(
                      () => RiderCustodyScreen(api: api, historyOnly: true),
                    ),
            ),
          DeliveryEntry(
            api: api,
            historyOnly: true,
            refreshToken: lastRead?.microsecondsSinceEpoch ?? 0,
          ),
        ],
      ),
      // A Rider who waits for approval has no money yet.
      if (!waiting)
        TileGroup(title: tr('الفلوس والكشوف'), children: moneyLinks()),
      TileGroup(
        title: tr('مساعدة'),
        children: [
          LinkTile(
            icon: Icons.support_agent,
            title: tr('المساعدة'),
            subtitle: tr('اكتب لطيارك وتابع الرد'),
            onTap: busy ? null : () => open(() => SupportScreen(api: api)),
          ),
          ...legalLinks(),
        ],
      ),
      const SizedBox(height: 10),
      TextButton.icon(
        style: TextButton.styleFrom(foregroundColor: tayarakDeepRed),
        onPressed: busy
            ? null
            : () => perform(() async {
                await api.logout();
                tab = 0;
                clearPrivate(sessionChanged: true);
              }),
        icon: const Icon(Icons.logout),
        label: Text(tr('تسجيل الخروج')),
      ),
      if (TayarakApi.showDemoNotes)
        Padding(
          padding: const EdgeInsets.only(top: 16),
          child: Text(
            tr('نسخة تجريبية • التطبيق بيسجّل بس، ومش بيحوّل فلوس'),
            textAlign: TextAlign.center,
            style: const TextStyle(color: tayarakMuted, fontSize: 13),
          ),
        ),
    ];
  }

  Future<bool> agree(String title, String message, String yes) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(title),
          content: Text(message),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(tr('رجوع')),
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
        tr('تقفل استقبال العروض؟'),
        carrying
            ? tr(
                'الطلبات اللي معاك هتفضل معاك لحد ما تسلّمها. مش هتجيلك عروض جديدة.',
              )
            : tr('مش هتجيلك عروض لحد ما تتصل تاني.'),
        tr('قفل الاستقبال'),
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
        tr('نشارك موقعك وانت بتستقبل عروض؟'),
        tr(
          'علشان نرشّحلك الطلبات القريبة ونحسب الطريق، طيارك هياخد موقع موبايلك الدقيق طول ما الاستقبال شغّال بس، وهتشوف إشعار طول الوقت ده. أول ما تقفل الاستقبال أو تخرج من حسابك، بنبطّل ناخد الموقع. مش بناخد موقعك وانت قافل الاستقبال، ولا بنبيعه لحد.',
        ),
        tr('موافق، اتصل'),
      )) {
        return;
      }
      sharingRetried = false;
      await perform(() async {
        await api.goOnline(mutationKey());
        // Read the new state first: the first fix is sent only while this screen knows the Rider is online, and it
        // can arrive before a later read (the first go-online used to stop its own sharing at once).
        await read();
        String? problem;
        try {
          problem = await device.start();
        } on Object {
          problem = tr('مش قادرين نوصل لموقع الموبايل. جرّب تاني.');
        }
        if (problem != null) {
          // Never online on the service without a position from this phone.
          await api.stopTracking(mutationKey());
          await read();
          throw ApiException(0, problem);
        }
        await read();
      });
      return;
    }
    if (!await agree(
      tr('تستقبل عروض؟'),
      tr(
        'علشان نرشّحلك الطلبات القريبة، التطبيق هيبعت موقع تجريبي ثابت، مش موقع موبايلك. بيقف أول ما تقفل الاستقبال.',
      ),
      tr('موافق، اتصل'),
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
  late final DevicePosition device = DevicePosition(
    (lat, lng) async {
      if (!api.authenticated || rider?.online != true) {
        await device.stop();
        return;
      }
      await api.sendPosition(Coordinate(lat, lng));
      positionSent = DateTime.now();
    },
    source: widget.positionSource,
    // The GPS was switched off or failed: show the "position not sent" notice at once.
    onLost: () {
      if (mounted) setState(() {});
    },
  );

  /// In the demo the Rider "stands" at the last stop they finished.
  Coordinate position = Coordinate(demoOrigin[0], demoOrigin[1]);
  DateTime? positionSent;
  Future<void> sendPosition() async {
    await api.sendPosition(position);
    positionSent = DateTime.now();
  }

  void openNotifications([PushTarget? first]) => open(
    () => NotificationsScreen(
      api: api,
      first: first,
      onRoute: (context, id) async {
        await perform(read);
        if (context.mounted) Navigator.pop(context);
      },
      onRide: (context, id) async {
        setState(() => tab = 0);
        await perform(read);
        if (context.mounted) Navigator.pop(context);
      },
    ),
  );

  /// Online on the service but not sharing a position here (for example after Android closed the app).
  Widget? resumeSharing() {
    if (widget.simulatePosition ||
        rider?.online != true ||
        !DevicePosition.supported) {
      return null;
    }
    if (device.running) {
      final stale = staleSharingNote(positionSent, DateTime.now());
      return stale == null ? null : Notice(stale, tone: Tone.warning);
    }
    return Notice(
      tr('الاستقبال شغّال بس موقعك مش بيتبعت، فمش هتجيلك عروض.'),
      tone: Tone.warning,
      action: TextButton(
        onPressed: busy
            ? null
            : () => perform(() async {
                final problem = await device.start();
                if (problem != null) throw ApiException(0, problem);
              }),
        child: Text(tr('ابعت موقعي')),
      ),
    );
  }

  /// The Rider's parcels, with the phone's dialer for the sender and the recipient.
  Widget parcels() => RiderParcelsScreen(
    api: api,
    takePhoto: cameraPhoto,
    call: (phone) async {
      if (!await launchUrl(Uri(scheme: 'tel', path: phone)) && mounted) {
        setState(() => error = tr('مقدرناش نفتح الاتصال على الموبايل ده.'));
      }
    },
  );

  Widget rideOfferCard(RideOffer offer) => RideOfferCard(
    offer: offer,
    busy: busy,
    onAccept: () => perform(() async {
      try {
        await api.acceptRideOffer(offer.id, mutationKey());
      } on ApiException catch (e) {
        // Taken by someone else or expired: show what is open now, and still say why.
        if (e.status == 409) await read();
        rethrow;
      }
      await read();
    }),
    onReject: () => perform(() async {
      await api.rejectRideOffer(offer.id, mutationKey());
      await read();
    }),
  );

  /// An offer, as in the owner's design: who it is from, where it goes, three figures and the two buttons. No
  /// countdown: an offer stays until a Rider accepts it (owner, 15 December 2026). Only an offer staff sent to one
  /// chosen Rider can still run out, and then it says so and its buttons rest.
  Widget offerCard(RiderOffer offer) {
    final ended = offer.remainingSeconds == 0;
    final blocked = busy || ended;
    final parcel = offer.kind == 'PARCEL';
    String km(int meters) =>
        tr('{km} كم', {'km': (meters / 1000).toStringAsFixed(1)});
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      color: tayarakCanvas,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(22),
        side: const BorderSide(color: tayarakGold, width: 1.5),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: 8,
              runSpacing: 4,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  parcel
                      ? tr('عرض طرد {size}', {
                          'size':
                              parcelSizeLabels[offer.parcelSize] ?? tr('جديد'),
                        })
                      : offer.shopCount > 1
                      ? tr('طلب من {count} محلات', {'count': offer.shopCount})
                      : tr('عرض طلب جديد'),
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                // Open until answered (radius dispatch): no countdown, only that it waits for the Rider.
                if (offer.untilAnswered)
                  StatusChip(tr('مستني ردك'), tone: Tone.info)
                else if (ended)
                  StatusChip(tr('العرض انتهى • حدّث القائمة')),
              ],
            ),
            const SizedBox(height: 6),
            if (parcel)
              PlaceLine(
                icon: Icons.inventory_2_outlined,
                title: tr('الراسل والمستلم'),
                subtitle: tr('عنوان الاستلام والتسليم بيظهروا بعد القبول.'),
              )
            else ...[
              for (final shop in offer.shops)
                PlaceLine(icon: Icons.storefront_outlined, title: shop),
              if (offer.shopCount > offer.shops.length)
                Text(
                  tr('و{count} محلات تانية', {
                    'count': offer.shopCount - offer.shops.length,
                  }),
                  style: const TextStyle(color: tayarakMuted),
                ),
              PlaceLine(
                icon: Icons.location_on_outlined,
                color: riderGreen,
                background: riderGreenSoft,
                title: tr('العميل'),
                subtitle: tr('عنوان العميل بيظهر بعد القبول.'),
              ),
            ],
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (offer.routeMeters != null)
                  FigureBox(
                    value: km(offer.routeMeters!),
                    label: parcel
                        ? tr('من الراسل للمستلم')
                        : tr('من أول محل للعميل'),
                  ),
                FigureBox(
                  value: parcel || offer.cashPiasters == 0
                      ? tr('مفيش')
                      : egp(offer.cashPiasters),
                  label: parcel ? tr('كاش تدفعه') : tr('كاش تدفعه للمحلات'),
                ),
                FigureBox(
                  value: egp(offer.earningsPiasters),
                  label: tr('نصيبك'),
                  strong: true,
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  flex: 2,
                  child: FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: tayarakDeepRed,
                      minimumSize: const Size.fromHeight(52),
                    ),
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
                            if (mounted &&
                                route?.stops.isNotEmpty == true &&
                                rider?.offers.isEmpty == true) {
                              setState(() => tab = 1);
                            }
                          }),
                    child: Text(tr('اقبل العرض')),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size.fromHeight(52),
                    ),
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
                    child: Text(tr('تجاهل')),
                  ),
                ),
              ],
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
      setState(() => error = tr('مفيش تطبيق خرايط على الموبايل.'));
    }
  }

  String remaining(int count) => switch (count) {
    1 => tr('دي آخر محطة في الرحلة'),
    2 => tr('باقي محطتين في الرحلة'),
    <= 10 => tr('باقي {count} محطات في الرحلة', {'count': count}),
    _ => tr('باقي {count} محطة في الرحلة', {'count': count}),
  };

  /// The next stop and what to do there. [compact] is the card on «الرئيسية»: the same words and buttons, with a
  /// way to the map on «الرحلات».
  Widget nextStepCard(RouteStop next, {bool flat = false}) {
    final stops = route!.stops;
    final pickup = next.kind == 'PICKUP';
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            CircleAvatar(
              radius: 24,
              backgroundColor: pickup ? tayarakGold : tayarakRed,
              foregroundColor: pickup ? Colors.black : Colors.white,
              child: Icon(pickup ? Icons.storefront : Icons.home_outlined),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    pickup
                        ? tr('استلم من {shop}', {
                            'shop': next.title ?? tr('المحل'),
                          })
                        : tr('سلّم للعميل'),
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  if (next.address?.isNotEmpty == true) Text(next.address!),
                  Text(
                    remaining(stops.length),
                    style: const TextStyle(color: tayarakMuted),
                  ),
                ],
              ),
            ),
          ],
        ),
        if (!route!.sandbox && !pickup && !next.parcel)
          NextStopCash(api: api, orderId: next.orderId),
        const SizedBox(height: 12),
        if (openInMapsAllowed)
          OutlinedButton.icon(
            onPressed: () => openInMaps(next.point, next.title),
            icon: const Icon(Icons.directions_outlined),
            label: Text(tr('افتح الطريق في تطبيق الخرايط')),
          ),
        // A real cash order: paying the shop and handing over with the cash happen on the real-orders
        // screen. The sandbox delivery, funding and custody entries below are for synthetic trips only.
        if (!route!.sandbox && next.parcel)
          FilledButton.icon(
            onPressed: busy ? null : () => open(parcels, reload: true),
            icon: Icon(pickup ? Icons.inventory_2_outlined : Icons.task_alt),
            label: Text(
              pickup ? tr('استلم الطرد من الراسل') : tr('سلّم الطرد بالكود'),
            ),
          )
        else if (!route!.sandbox)
          FilledButton.icon(
            onPressed: busy
                ? null
                : () => open(() => RiderLiveScreen(api: api), reload: true),
            icon: Icon(
              pickup ? Icons.payments_outlined : Icons.task_alt_outlined,
            ),
            label: Text(
              pickup
                  ? tr('ادفع واستلم من المحل')
                  : tr('سلّم الطلب وحصّل الفلوس'),
            ),
          ),
        if (route!.sandbox && !pickup)
          DeliveryEntry(
            api: api,
            orderId: next.orderId,
            refreshToken: lastRead?.microsecondsSinceEpoch ?? 0,
            onReturned: () => perform(read),
            primary: true,
          ),
        if (route!.sandbox && pickup) ...[
          OutlinedButton.icon(
            onPressed: busy
                ? null
                : () => open(
                    () => RiderFundingScreen(api: api, vendorOrderId: next.id),
                    reload: true,
                  ),
            icon: const Icon(Icons.payments_outlined),
            label: Text(tr('دفع تمن البضاعة للمحل')),
          ),
          const SizedBox(height: 8),
        ],
        // Collecting from the shop belongs to a pickup stop; at the customer's door it only distracted.
        if (route!.sandbox && pickup && custody?.historyEnabled == true)
          custodyButton(next.id),
      ],
    );
    return flat
        ? body
        : Card(
            child: Padding(padding: const EdgeInsets.all(16), child: body),
          );
  }

  /// «الرحلات» with a trip in hand (owner, 2026-12-17: fewer steps, the map big): the map fills the screen and one
  /// card under it says where to go and has the one button for the step, done here without another screen.
  Widget tripView() {
    final stops = route!.stops, next = stops.first;
    final warning = ['FROZEN', 'STALE', 'UNAVAILABLE'].contains(route!.state);
    return Column(
      children: [
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        Expanded(
          child: Stack(
            children: [
              Positioned.fill(key: mapKey, child: routeMap()),
              PositionedDirectional(
                top: 10,
                start: 10,
                child: mapChip(
                  remaining(stops.length),
                  onTap: () => showStops(),
                ),
              ),
              PositionedDirectional(
                top: 10,
                end: 10,
                child: Material(
                  color: Colors.white,
                  shape: const CircleBorder(),
                  elevation: 3,
                  child: IconButton(
                    tooltip: tr('كل محطات المسار'),
                    onPressed: () {
                      setState(() => panMap = false);
                      fit();
                    },
                    icon: const Icon(Icons.my_location),
                  ),
                ),
              ),
            ],
          ),
        ),
        Material(
          elevation: 8,
          color: Theme.of(context).colorScheme.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(context).height * 0.45,
            ),
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (error != null) Notice(error!),
                  if (warning)
                    Notice(routeState(route!.state), tone: Tone.warning),
                  if (route!.sandbox)
                    Text(
                      tr('طلبات تجريبية'),
                      style: const TextStyle(
                        color: tayarakDeepRed,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  stepPanel(next),
                  if (route!.sandbox) ...sandboxLinks(stops),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget mapChip(String text, {VoidCallback? onTap}) => Material(
    color: Colors.white,
    elevation: 3,
    borderRadius: BorderRadius.circular(14),
    child: InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14),
        child: SizedBox(
          height: 48,
          child: Center(
            widthFactor: 1,
            child: Text(
              text,
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
          ),
        ),
      ),
    ),
  );

  /// Every stop of the trip, on demand: the card shows only the next one.
  Future<void> showStops() => showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (context) => SafeArea(
      child: ListView(
        shrinkWrap: true,
        children: [
          for (final (index, stop) in route!.stops.indexed)
            ListTile(
              leading: CircleAvatar(
                radius: 16,
                backgroundColor: index == 0
                    ? tayarakRed
                    : stop.kind == 'PICKUP'
                    ? tayarakGold
                    : tayarakInk,
                foregroundColor: stop.kind == 'PICKUP' && index != 0
                    ? Colors.black
                    : Colors.white,
                child: Text('${index + 1}'),
              ),
              title: Text(
                tr('{kind} • {title}', {
                  'kind': stop.kind == 'PICKUP' ? tr('استلام') : tr('تسليم'),
                  'title':
                      stop.title ?? tr('محطة {number}', {'number': index + 1}),
                }),
              ),
              subtitle: Text(
                [
                  if (stop.address?.isNotEmpty == true) stop.address!,
                  tr('طلب رقم {code}', {'code': orderCode(stop.orderId)}),
                ].join('\n'),
              ),
            ),
        ],
      ),
    ),
  );

  /// The real order and shop behind a stop, when the service gave them.
  (LiveRiderOrder, LiveShop?)? liveFor(RouteStop stop) {
    final order = liveOrders?.where((o) => o.id == stop.orderId).firstOrNull;
    if (order == null) return null;
    return (
      order,
      stop.kind == 'PICKUP'
          ? order.shops.where((s) => s.id == stop.id).firstOrNull
          : null,
    );
  }

  /// One confirmed step of a real order, then the trip again; a failure keeps its key for the retry.
  Future<void> step(
    String key,
    String title,
    String body,
    Future<void> Function(String key) call,
  ) async {
    if (!await agree(title, body, tr('أيوه'))) return;
    await perform(() async {
      await call(stepKeys[key] ??= mutationKey());
      stepKeys.remove(key);
      await read();
    });
    // Delivered and nothing left: back to «الرئيسية» for the next offer.
    if (mounted && route?.stops.isEmpty == true && error == null) {
      setState(() => tab = 0);
      return;
    }
    // Picked up: the map shows the way to the customer at once.
    if (mounted && route?.stops.isNotEmpty == true) {
      setState(() {
        tab = 1;
        panMap = false;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && mapKey.currentContext != null && currentReader) fit();
      });
    }
  }

  /// Where to go and the one button for it. A real cash order pays the shop or hands over right here; parcels,
  /// synthetic trips and a service without real orders keep their own buttons.
  Widget stepPanel(RouteStop next) {
    final live = route!.sandbox || next.parcel ? null : liveFor(next);
    if (live == null) return nextStepCard(next, flat: true);
    final (order, shop) = live;
    final pickup = next.kind == 'PICKUP';
    final cancelling = order.status == 'CANCELLATION_REQUESTED';
    final paid = shop == null ? null : order.paymentFor(shop.id);
    final total = order.goodsToCollect + order.feePiasters;
    Widget primary;
    if (cancelling || order.status == 'CANCELLED' || (pickup && shop == null)) {
      primary = FilledButton.tonal(
        onPressed: busy
            ? null
            : () => open(() => RiderLiveScreen(api: api), reload: true),
        child: Text(tr('الطلب اتلغى • شوف تعمل إيه')),
      );
    } else if (pickup && paid == null && shop!.status == 'READY') {
      primary = bigButton(
        tr('دفعت {amount} واستلمت', {'amount': egp(shop.goodsPiasters)}),
        Icons.payments_outlined,
        () => step(
          'pay:${shop.id}',
          tr('دفعت {amount} واستلمت الطلب؟', {
            'amount': egp(shop.goodsPiasters),
          }),
          tr('سجّل بس بعد ما تدفع والطلب يبقى في إيدك. المحل هيوصله إشعار.'),
          (key) => api.livePayShop(shop.id, shop.goodsPiasters, key: key),
        ),
      );
    } else if (pickup) {
      primary = bigButton(
        paid != null
            ? tr('سجّلت إنك دفعت • المحل هيسلّمك')
            : tr('المحل لسه بيجهّز الطلب'),
        Icons.hourglass_top,
        null,
      );
    } else if (order.readyToDeliver) {
      primary = bigButton(
        tr('سلّمت وحصّلت {amount}', {'amount': egp(total)}),
        Icons.task_alt,
        () => step(
          'deliver:${order.id}',
          tr('سلّمت الطلب وحصّلت {amount}؟', {'amount': egp(total)}),
          tr('سجّل بس بعد ما العميل يستلم ويدفع فعلًا.'),
          (key) => api.liveDeliver(
            order.id,
            goodsPiasters: order.goodsToCollect,
            feePiasters: order.feePiasters,
            key: key,
          ),
        ),
      );
    } else {
      primary = bigButton(
        tr('استلم من كل المحلات الأول'),
        Icons.storefront,
        null,
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        stopHeader(next),
        const SizedBox(height: 10),
        if (!pickup && order.readyToDeliver)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(
              tr('حصّل من العميل {amount}', {'amount': egp(total)}),
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
            ),
          ),
        primary,
        const SizedBox(height: 8),
        Row(
          children: [
            if (order.chatAvailable && shop != null) ...[
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => open(
                    () => ChatScreen(
                      api: api,
                      orderId: order.id,
                      channel: 'rs-${shop.id}',
                      title: tr('كلّم المحل'),
                    ),
                  ),
                  icon: const Icon(Icons.storefront_outlined, size: 18),
                  label: Text(tr('كلّم المحل')),
                ),
              ),
              const SizedBox(width: 8),
            ],
            if (order.chatAvailable && !pickup) ...[
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => open(
                    () => ChatScreen(
                      api: api,
                      orderId: order.id,
                      channel: 'rider',
                      title: tr('كلّم العميل'),
                    ),
                  ),
                  icon: const Icon(Icons.chat_bubble_outline, size: 18),
                  label: Text(tr('كلّم العميل')),
                ),
              ),
              const SizedBox(width: 8),
            ],
            Expanded(
              child: OutlinedButton.icon(
                onPressed: busy
                    ? null
                    : () => open(() => RiderLiveScreen(api: api), reload: true),
                icon: const Icon(Icons.more_horiz, size: 18),
                label: Text(tr('التفاصيل')),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget bigButton(String text, IconData icon, VoidCallback? onPressed) =>
      FilledButton.icon(
        style: FilledButton.styleFrom(
          backgroundColor: tayarakDeepRed,
          minimumSize: const Size.fromHeight(56),
          textStyle: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
        ),
        onPressed: busy ? null : onPressed,
        icon: Icon(icon),
        label: Text(text),
      );

  /// The next stop in one line: where, and what to do there.
  Widget stopHeader(RouteStop next) {
    final pickup = next.kind == 'PICKUP';
    return Row(
      children: [
        CircleAvatar(
          radius: 22,
          backgroundColor: pickup ? tayarakGold : tayarakRed,
          foregroundColor: pickup ? Colors.black : Colors.white,
          child: Icon(pickup ? Icons.storefront : Icons.home_outlined),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                pickup
                    ? tr('استلم من {shop}', {'shop': next.title ?? tr('المحل')})
                    : tr('سلّم للعميل'),
                style: const TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w900,
                ),
              ),
              if (next.address?.isNotEmpty == true)
                Text(
                  next.address!,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
            ],
          ),
        ),
        if (openInMapsAllowed)
          IconButton.filledTonal(
            tooltip: tr('افتح الطريق في تطبيق الخرايط'),
            onPressed: () => openInMaps(next.point, next.title),
            icon: const Icon(Icons.directions_outlined),
          ),
      ],
    );
  }

  /// A synthetic trip's chats and support, under its card.
  List<Widget> sandboxLinks(List<RouteStop> stops) => [
    for (final id in stops.map((stop) => stop.orderId).toSet()) ...[
      LinkTile(
        icon: Icons.chat_bubble_outline,
        title: tr('محادثة العميل • طلب {code}', {'code': orderCode(id)}),
        onTap: () => open(
          () => ChatScreen(
            api: api,
            orderId: id,
            channel: 'rider',
            title: tr('محادثة العميل • طلب {code}', {'code': orderCode(id)}),
          ),
        ),
      ),
      LinkTile(
        icon: Icons.storefront_outlined,
        title: tr('كلّم المحل • طلب {code}', {'code': orderCode(id)}),
        onTap: () => open(() => ChatInboxScreen(api: api, orderId: id)),
      ),
      LinkTile(
        icon: Icons.support_agent,
        title: tr('مشكلة في طلب {code}؟ كلّم طيارك', {'code': orderCode(id)}),
        onTap: () => open(() => SupportRequestScreen(api: api, orderId: id)),
      ),
    ],
  ];

  /// The trip's map: free to move (the screen around it does not scroll); a move by hand stops it following the
  /// Rider until «كل محطات المسار».
  Widget routeMap() {
    final stops = route!.stops;
    return FlutterMap(
      mapController: map,
      options: MapOptions(
        initialCenter: point(route!.location ?? route!.stops.first.point),
        initialZoom: 14,
        onPositionChanged: (camera, gesture) {
          if (gesture && !panMap) setState(() => panMap = true);
        },
        initialCameraFit: stops.map((s) => point(s.point)).toSet().length < 2
            ? null
            : CameraFit.bounds(
                bounds: LatLngBounds.fromPoints([
                  ...stops.map((s) => point(s.point)),
                  if (route!.location != null) point(route!.location!),
                ]),
                padding: const EdgeInsets.fromLTRB(45, 110, 45, 45),
                maxZoom: 17,
              ),
      ),
      children: [
        const ColoredBox(color: Color(0xFFF0EEE5), child: SizedBox.expand()),
        for (final (index, layer) in basemap().indexed)
          KeyedSubtree(
            key: ValueKey('basemap-$basemapEpoch-$index'),
            child: layer,
          ),
        if (route!.geometry.isNotEmpty)
          PolylineLayer(
            polylines: [
              Polyline(
                points: route!.geometry.map(point).toList(),
                color: error == null ? tayarakRed : Colors.grey,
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
                      ? tr('استلام {number}', {'number': entry.key + 1})
                      : tr('تسليم {number}', {'number': entry.key + 1}),
                  child: CircleAvatar(
                    backgroundColor: entry.value.kind == 'PICKUP'
                        ? tayarakGold
                        : tayarakInk,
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
          ],
        ),
        // The Rider glides to each new reading (about every 15 s) instead of jumping.
        if (route!.location != null)
          TweenAnimationBuilder<LatLng>(
            tween: _LatLngTween(point(route!.location!)),
            duration: MediaQuery.maybeDisableAnimationsOf(context) ?? false
                ? Duration.zero
                : const Duration(seconds: 12),
            builder: (context, at, _) => MarkerLayer(
              markers: [
                Marker(
                  point: at,
                  width: 44,
                  height: 44,
                  child: const CircleAvatar(
                    backgroundColor: tayarakRed,
                    child: Icon(Icons.delivery_dining, color: Colors.white),
                  ),
                ),
              ],
            ),
          ),
        if (!basemapEnabled)
          Positioned(
            left: 8,
            bottom: 8,
            right: 8,
            child: Text(
              tr('الخريطة من غير شوارع لحد ما خادم الخرايط يتفعّل'),
              textAlign: TextAlign.center,
              style: const TextStyle(
                fontSize: 11,
                backgroundColor: Colors.white,
              ),
            ),
          ),
      ],
    );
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
    label: Text(tr('استلام البضاعة من المحل')),
  );
}

class _LatLngTween extends Tween<LatLng> {
  _LatLngTween(LatLng at) : super(begin: at, end: at);
  @override
  LatLng lerp(double t) => LatLng(
    begin!.latitude + (end!.latitude - begin!.latitude) * t,
    begin!.longitude + (end!.longitude - begin!.longitude) * t,
  );
}
