import 'package:tayarak_api/rider_statement_screen.dart';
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
import 'package:tayarak_api/keep_fresh.dart' show KeepFresh;
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/live_signals.dart';
import 'package:tayarak_api/map/moving_marker.dart';
import 'package:tayarak_api/map/road_ahead.dart';
import 'package:tayarak_api/rider_parcel_screen.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/session_store.dart';
import 'package:tayarak_api/settlements_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

import 'dart:async';
import 'dart:math' show max, min;

import 'package:url_launcher/url_launcher.dart';

import 'device_position.dart';
import 'legal_links.dart';
import 'rider_anything.dart';
import 'rider_design.dart';
import 'rider_earnings.dart';
import 'rider_home.dart';
import 'rider_map.dart';
import 'rider_profile.dart';
import 'rider_photo_screen.dart';
import 'map_tiles.dart';
import 'main.dart' show RiderDemo;
import 'rider_ride.dart';

import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/services.dart'
    show MethodChannel, MissingPluginException, PlatformException;
import 'package:material_ui/material_ui.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart'
    show Geolocator, LocationPermission, Position;
import 'package:latlong2/latlong.dart';
import 'package:tayarak_api/tayarak_api.dart';

class ConnectedRider extends StatefulWidget {
  const ConnectedRider({
    super.key,
    this.client,
    this.simulatePosition = const bool.fromEnvironment('SIMULATED_POSITION'),
    this.positionSource = const PositionSource(),
    this.directions = const bool.fromEnvironment('ALLOW_OPEN_IN_MAPS'),
    this.clock = DateTime.now,
  });
  final TayarakApi? client;

  /// «وجّهني» on the trip's map. Off unless the build allows it (owner privacy decision): the stop's point leaves the
  /// app for the maps app the Rider has, only on a tap and without a name or an address.
  final bool directions;

  /// Android's GPS; tests pass a stand-in.
  final PositionSource positionSource;

  /// When the page last read the service, and whether it is time again; tests move it on.
  final DateTime Function() clock;

  /// Set only by the offline demo build. A normal build never sends a position.
  final bool simulatePosition;

  /// The Rider who switched the reception off since the app was opened. It outlives the page, which a change of the
  /// language builds anew.
  static String? offFor;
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

  /// One key per pending step or answer to an offer: a retry after an unknown result is the same request, never a
  /// second payment.
  final stepKeys = <String, String>{};

  /// Personal rides offered to this Rider and the ride in hand; null where the service does not answer for them.
  RiderRides? rides;

  /// «اطلب أي حاجة»: the requests offered to this Rider and the one they hold; null where the service has none.
  AnythingBoard? anything;

  /// Whether Android lets the app read the precise place, asked only while the Rider is offline; null where unknown.
  bool? locationAllowed;
  bool busy = false, foreground = true;

  /// The 15-second refresh while it runs. It never disables the Rider's buttons (a tap on "accept" during it was
  /// once ignored); a tap made meanwhile waits for it, then runs.
  Future<void>? background;

  /// 0 «الطلبات», 1 «فلوسي», 2 «حسابي».
  int tab = 0;

  /// On «الطلبات» with a trip in hand: the full-screen map instead of the list of offers.
  bool tripOpen = false;

  /// The map alone on the whole screen, without the sheet and the tabs.
  bool mapFull = false;

  /// The sheet under the trip's map; closed, it keeps where to go and the map gets the room.
  bool sheetOpen = true;

  /// What the trip's map shows, and whether the Rider's fingers chose how close it is with the whole way in view.
  var mapMode = MapMode.whole;
  bool mapZoomed = false;

  /// The way ahead is up instead of north, while the map goes with the Rider.
  bool headingUp = false;

  /// The trip opened before anybody knew where the Rider is: the map goes with them from their first place on.
  bool followSoon = false;

  /// The stop the sheet already opened by itself for.
  String? reached;

  /// The road of this trip as last drawn, and the stops it goes to.
  List<LatLng> road = const [];
  List<String> roadStops = const [];

  /// The part of the road ahead as last drawn; it stays while a Rider who left the road waits for the new one.
  List<LatLng> lastAhead = const [];

  /// Pulling «فلوسي» down builds it again, so it reads the statement again, and so does a job that ended; the same for
  /// the card on «حسابي», which also reads again after a screen that may have changed it.
  int earningsEpoch = 0, profileEpoch = 0;

  /// How many seconds an offer that can run out had left when this screen first saw it, for its time bar.
  final offerSeen = <String, int>{};
  String? error, routeProblem;

  /// The last read did not reach the service. The phone's network comes back by itself, so the next read is not held
  /// back as it is for a service that answered with an error.
  bool unreachable = false;

  /// The last read lost a part of the page, which still shows what it had: ask again soon.
  bool partial = false;

  /// The last read by itself brought the page.
  bool readWell = false;
  DateTime? lastRead;

  /// When an action failed. Its reason stays long enough to be read: the service tells of that same action, and the
  /// read that follows knows nothing of the reason.
  DateTime? failedAt;
  static const reasonFor = Duration(seconds: 15);
  bool get reasonStays =>
      failedAt != null && widget.clock().difference(failedAt!) < reasonFor;
  Timer? timer;

  /// The open line from the service: an offer that another Rider took leaves this screen at once, and a new one comes
  /// without waiting for the next read. None in tests, which set [LiveSignals.current].
  LiveSignals? line;
  StreamSubscription<LiveSignal>? signals;

  /// Something changed during a read or an action: read once more after it.
  bool readAgain = false;

  /// Offers the service said are over, and when: an answer that was asked for before that may still hold them.
  final over = <String, DateTime>{};

  /// A Rider who opens the app comes to work, so the app takes them online by itself. False once they said no or
  /// switched the reception off: then it stays off until the app is opened again or they start it.
  bool get working => _working;
  set working(bool on) {
    _working = on;
    ConnectedRider.offFor = on ? null : api.identity?.id;
  }

  bool _working = true;
  int? readerRevision;
  String? readerActor;
  bool get currentReader =>
      api.authenticated &&
      api.identity?.role == 'RIDER' &&
      api.identity?.id == readerActor &&
      api.sessionRevision == readerRevision;
  void clearPrivate({bool sessionChanged = false}) {
    if (sessionChanged) {
      unawaited(device.stop());
      drawn = turnedAt = null;
      startDue = startAsk = false;
      stopKey = null;
      partial = false;
    }
    rider = null;
    route = null;
    road = const [];
    roadStops = const [];
    lastAhead = const [];
    routeProblem = null;
    custody = null;
    liveOrders = null;
    stepKeys.clear();
    offerSeen.clear();
    offerCards.clear();
    rides = null;
    anything = null;
    over.clear();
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
    if (widget.client == null) line = LiveSignals.current = LiveSignals(api);
    signals = LiveSignals.current?.signals.listen(hear);
    if (widget.client == null) {
      // Off unless the build carries the Firebase settings (docs/production/PUSH.md).
      PushNotices.attach(
        api,
        onOpen: (target) {
          if (mounted && api.authenticated) openNotifications(target);
        },
      );
    }
    // On Android the Rider stays signed in when the system closes the app mid-delivery (roadmap F5d): [SessionStart]
    // opens the kept session.
    unawaited(
      api.findSession().then((_) {
        if (mounted && api.sessionWaiting) setState(() {});
      }),
    );
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      if (readerRevision != null && !currentReader) {
        setState(() => clearPrivate(sessionChanged: true));
      }
      if (!api.authenticated || !foreground) {
        return;
      }
      keepPlace();
      setState(() {});
      if (!busy &&
          background == null &&
          (lastRead == null ||
              widget.clock().difference(lastRead!) >= readEvery)) {
        unawaited(readAndWork());
      }
    });
  }

  /// How long after the last read the page asks by itself: rarely while the service would tell it of a change.
  Duration get readEvery => error != null && !unreachable
      ? const Duration(minutes: 1)
      : error == null && !partial && (LiveSignals.current?.connected ?? false)
      ? KeepFresh.whileLive
      : const Duration(seconds: 15);

  /// The service said that something of this Rider's changed, or that an offer they saw is over.
  void hear(LiveSignal signal) {
    if (signal.position || !mounted || !api.authenticated) return;
    if (signal.gone case final id?) {
      over[id] = widget.clock();
      setState(() => takeAway(id));
    }
    readSoon();
  }

  void takeAway(String id) {
    rider?.offers.removeWhere((offer) => offer.id == id);
    rides?.offers.removeWhere((offer) => offer.id == id);
    anything?.open.removeWhere((request) => request.id == id);
  }

  /// Reads again at once, or right after the read or the action under way.
  void readSoon() {
    if (busy || background != null) {
      readAgain = true;
      return;
    }
    readAgain = false;
    unawaited(readAndWork());
  }

  void afterWork() {
    if (readAgain && mounted && api.authenticated) scheduleMicrotask(readSoon);
  }

  /// The service answered for the session this phone keeps.
  Future<void> sessionStarted(Identity? me) async {
    setState(() {});
    if (me == null) return;
    await openForWork();
  }

  /// The app opened, or its Rider signed in: reads the page and takes them online.
  Future<void> openForWork() async {
    working = ConnectedRider.offFor != api.identity?.id;
    startDue = startAsk = true;
    await perform(read);
    // Android closed the app while online: share again without a prompt when the permission is there (B3).
    await keepSharing();
    await startWork();
  }

  /// The read by itself, then what the Rider's own work needs after it.
  Future<void> readAndWork({bool now = false}) async {
    await refreshQuietly();
    await keepSharing(now: now);
    if (readWell) await startWork();
  }

  /// The app still has to take the Rider online: since it opened, came back to the front or the account was approved,
  /// until that worked or was refused. A phone without a network tries again after its next good read.
  bool startDue = false;

  /// Android's permission may be asked for: once after the app opened or a sign-in, not each time it comes back.
  bool startAsk = false;
  bool starting = false;

  /// Takes a Rider who opened the app online, when that is still to be done.
  Future<void> startWork() async {
    if (!startDue || starting) return;
    starting = true;
    try {
      if (await started()) startDue = startAsk = false;
    } finally {
      starting = false;
    }
  }

  /// True when nothing is left to do: the Rider is online, they said no, or the phone or the service refused. Android's
  /// permission is asked for only after our own words about it and only with [startAsk]; without it nothing is asked,
  /// and the card on «الطلبات» says what is missing.
  Future<bool> started() async {
    bool ready() =>
        mounted && !busy && currentReader && rider?.status == 'ACTIVE';
    if (!working) return true;
    if (!ready()) return false;
    if (rider!.online && (widget.simulatePosition || device.running)) {
      return true;
    }
    if (!widget.simulatePosition) {
      if (!DevicePosition.supported) return true;
      await checkLocation();
      if (!ready()) return false;
      if (locationAllowed != true || !await device.ready()) {
        if (!startAsk) return true;
        // Not over another page: when the Rider is back here.
        if (!mounted || ModalRoute.of(context)?.isCurrent == false) {
          return false;
        }
        if (locationAllowed != true && !await agreeLocation()) {
          working = false;
          return true;
        }
      }
      if (!ready()) return false;
    }
    // Online on the service already: only this phone's place is missing.
    await (rider!.online ? perform(share) : goOnline());
    return failedAt == null || sharingProblem != null || !unreachable;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final back = state == AppLifecycleState.resumed && !foreground;
    foreground = state == AppLifecycleState.resumed;
    if (back && mounted && api.authenticated) {
      // Back in front: read at once (an order may have been cancelled meanwhile, B10), then make sure the position
      // is flowing again and send one now (B3).
      sharingRetried = false;
      startDue = true;
      unawaited(readAndWork(now: true));
    }
  }

  /// Whether this visit already tried to restart sharing by itself; a refusal is then left to «ابعت موقعي».
  bool sharingRetried = false;

  /// Why sharing did not start; [resumeSharing] says it beside «ابعت موقعي».
  String? sharingProblem;

  /// Starts sharing this phone's place and gives the reason when it cannot.
  Future<String?> share({bool ask = true}) async {
    String? problem;
    try {
      problem = await device.start(ask: ask);
    } on Object {
      problem = tr('مش قادرين نوصل لموقع الموبايل. جرّب تاني.');
    }
    if (mounted) setState(() => sharingProblem = problem);
    return problem;
  }

  /// Online on the service: keep this phone's position flowing. Restarts sharing once per visit without Android's
  /// prompt (the Rider agreed when going online), and with [now] sends one position at once.
  Future<void> keepSharing({bool now = false}) async {
    if (!mounted || busy || rider?.online != true || !currentReader) return;
    if (!working) return finishStop();
    if (widget.simulatePosition || !DevicePosition.supported) return;
    if (device.running) {
      if (now) await device.sendNow();
      return;
    }
    if (sharingRetried) return;
    sharingRetried = true;
    await share(ask: false);
  }

  /// The Rider switched the reception off and the service has not heard it: tell it again, and share nothing.
  Future<void> finishStop() async {
    await device.stop();
    // They started again meanwhile.
    if (working) return;
    try {
      await api.stopTracking(stopKey ??= mutationKey());
      stopKey = null;
      await refreshQuietly();
    } on ApiException catch (_) {
      // After the next read.
    }
  }

  String? stopKey;

  @override
  void dispose() {
    unawaited(device.stop());
    profileFacts.dispose();
    timer?.cancel();
    unawaited(signals?.cancel());
    line?.dispose();
    keepLit(false);
    clearPrivate(sessionChanged: true);
    WidgetsBinding.instance.removeObserver(this);
    map.dispose();
    homeScroll.dispose();
    sheetScroll.dispose();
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
      error = failedAt = null;
    });
    try {
      final waiting = background;
      if (waiting != null) {
        await waiting;
        // What went wrong there is not about this action.
        if (mounted) setState(() => error = null);
      }
      await action();
    } on ApiException catch (e) {
      // A refused action never hides the trip or the offers; only [read] may.
      unreachable = e.status == 0;
      fail(e.message);
    } catch (_) {
      fail(tr('تعذّر تحديث الرحلة. البيانات الظاهرة ممكن تكون قديمة.'));
    } finally {
      lastRead = widget.clock();
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
      afterWork();
    }
  }

  Future<void> refreshQuietly() {
    final running = background;
    if (busy || running != null) return running ?? Future.value();
    final run = () async {
      void say(String? reason) {
        if (!mounted || error == reason || reasonStays) return;
        setState(() {
          error = reason;
          failedAt = null;
        });
      }

      readWell = false;
      try {
        await read();
        readWell = true;
        say(null);
      } on ApiException catch (e) {
        unreachable = e.status == 0;
        say(e.message);
      } catch (_) {
        say(tr('تعذّر تحديث الرحلة. البيانات الظاهرة ممكن تكون قديمة.'));
      } finally {
        lastRead = widget.clock();
        background = null;
        afterWork();
      }
    }();
    background = run;
    return run;
  }

  /// The map was last fitted with the Rider's own place in it.
  bool fittedAround = false;

  /// The Rider has left what the map shows: to them, at the zoom it has. Their first place after the map opened
  /// without one shows the whole way instead: the stops and the Rider together.
  void backToRider() {
    final at = ownPlace;
    if (at == null) return;
    if (!fittedAround && !mapZoomed) return fit();
    final now = map.camera;
    map.move(
      at,
      now.zoom,
      offset: RiderMap.middle(fitPadding(now.nonRotatedSize)),
    );
  }

  /// Every stop of the trip in view again, whatever the Rider did with the map before.
  void wholeWay() {
    mapMode = MapMode.whole;
    mapZoomed = followSoon = false;
  }

  /// The map goes with the Rider; until their place is known it shows the whole way.
  void follow() {
    wholeWay();
    if (ownPlace == null) {
      followSoon = true;
    } else {
      mapMode = MapMode.near;
    }
  }

  /// Reads the whole page. Only this read takes the private page down, and only when the account may not see it any
  /// more or the session changed: a service that does not answer leaves the trip where it is.
  Future<void> read() async {
    try {
      await readPage();
    } on ApiException catch (e) {
      final changed = readerRevision != null && !currentReader;
      if (mounted && (changed || e.status == 401 || e.status == 403)) {
        setState(() => clearPrivate(sessionChanged: changed));
      }
      rethrow;
    }
  }

  Future<void> readPage() async {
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
    // All asked for together, so the page is as fresh as its slowest part; each answer is then taken in turn.
    final asked = widget.clock();
    Future<T> started<T>(Future<T> answer) => answer..ignore();
    final custodyAnswer = started(api.custodyCapabilities()),
        selfAnswer = started(api.riderSelf()),
        ridesAnswer = started(api.riderRides()),
        routeAnswer = started(api.riderRoute()),
        anythingAnswer = started(api.anythingBoard());
    var missed = false;
    CustodyCapabilities? available;
    try {
      available = await custodyAnswer;
    } on ApiException catch (e) {
      if (![404, 503].contains(e.status)) {
        rethrow;
      }
    }
    final self = await selfAnswer;
    RiderRides? ridesNow;
    try {
      ridesNow = await ridesAnswer;
    } on ApiException catch (e) {
      // Rides are a part of the page; a failure here never hides the shop orders.
      if (![0, 404, 429, 502, 503].contains(e.status)) rethrow;
      // Nor the ride in hand: without it, its route would read as a shop trip.
      if (e.status != 404) {
        ridesNow = rides;
        missed = true;
      }
    }
    AnythingBoard? board;
    try {
      board = await anythingAnswer;
      if (board.reason == 'CLOSED') board = null;
    } on ApiException catch (e) {
      // The same for these requests: what showed stays, and a service without them has none.
      if (e.status == 401 || e.status == 403) rethrow;
      if (e.status != 404) {
        board = anything;
        missed = true;
      }
    }
    RouteSnapshot? current;
    ApiException? routeError;
    try {
      current = await routeAnswer;
    } on ApiException catch (e) {
      // Offers do not depend on the map. Keep them usable when only it fails.
      if (![0, 409, 429, 500, 502, 503, 504].contains(e.status)) rethrow;
      routeError = e;
      missed = true;
    }
    // The road server did not answer: the stops are there, their road is not.
    if (current?.state == 'UNAVAILABLE') missed = true;
    List<LiveRiderOrder>? live;
    if ((current ?? route)?.sandbox == false &&
        (current ?? route)!.stops.isNotEmpty) {
      try {
        live = await api.liveRiderOrders();
      } on ApiException catch (e) {
        // Real orders closed here: the trip still shows, with the real-orders screen behind its button.
        if (![0, 404, 429, 502, 503].contains(e.status)) rethrow;
        if (e.status != 404) missed = true;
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
      // A new route, or the first one: fit the map to it once it is laid out.
      final moved =
          current != null &&
          current.stops.isNotEmpty &&
          (route == null || current.id != route!.id);
      final done = route?.stops.firstOrNull;
      if (done != null &&
          current != null &&
          !current.stops.any((stop) => stop.id == done.id)) {
        standAt(done);
      }
      setState(() {
        readerRevision = revision;
        readerActor = actor;
        // A job that ended, on whichever screen, changes the money tab.
        if (self.activeOrders < (rider?.activeOrders ?? 0)) earningsEpoch++;
        // Just approved, with the app open: to work.
        if (self.status == 'ACTIVE' &&
            (rider?.status ?? 'ACTIVE') != 'ACTIVE') {
          startDue = true;
        }
        partial = missed;
        rider = self;
        route = current ?? route;
        if (current != null) keepRoad(current);
        routeProblem = routeError?.message;
        custody = available;
        // The ride is over, whoever ended it: back to «الطلبات» for the next offer.
        if (rides?.ride != null && ridesNow?.ride == null) tripOpen = false;
        rides = ridesNow;
        anything = board;
        // An offer that ended after these answers were asked for may still be in them.
        over.removeWhere((_, at) => at.isBefore(asked));
        over.keys.forEach(takeAway);
        liveOrders = live;
        // Recorded, so its key is spent: if staff undo that payment, paying again is a new request.
        for (final order in live ?? const <LiveRiderOrder>[]) {
          for (final shop in order.shops) {
            if (order.paymentFor(shop.id) != null) {
              stepKeys.remove('pay:${shop.id}');
            }
          }
        }
        if (moved) follow();
        // A trip just accepted, or open when the app starts: straight to its map, unless offers wait on «الطلبات» for
        // a Rider who can take them: not one with a passenger's ride.
        if (moved && (offersWaiting == 0 || rides?.ride != null)) openTrip();
      });
      if (!self.online &&
          DevicePosition.supported &&
          !widget.simulatePosition) {
        unawaited(checkLocation());
      }
      if (moved) refitSoon();
    }
  }

  Future<void> checkLocation() async {
    try {
      final source = widget.positionSource;
      final allowed =
          [
            LocationPermission.whileInUse,
            LocationPermission.always,
          ].contains(await source.checkPermission()) &&
          !await source.onlyApproximate();
      if (mounted) setState(() => locationAllowed = allowed);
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
    if (map.camera.rotation != 0) map.rotate(0);
    final points = route!.stops.map((s) => point(s.point)).toList();
    if (ownPlace case final at?) points.add(at);
    // One distinct point has no area to fit (the zoom would be infinite): centre on it instead.
    if (points.toSet().length == 1) {
      map.move(points.first, 16);
    } else if (points.isNotEmpty) {
      final size = map.camera.nonRotatedSize;
      if (size == MapCamera.kImpossibleSize) return; // Not laid out yet.
      map.fitCamera(
        CameraFit.bounds(
          bounds: LatLngBounds.fromPoints(points),
          padding: fitPadding(size),
          maxZoom: 17,
        ),
      );
    }
    fittedAround = ownPlace != null;
  }

  /// The card on top of the trip's map, with the offers waiting under it.
  final tripCardKey = GlobalKey();

  /// Room around the stops for the pins, the card on top and the round buttons at the side. On a map only a strip high
  /// (a phone held sideways) it shrinks, so the stops keep a part of the map: a fixed room larger than the map itself
  /// showed the whole world.
  EdgeInsets fitPadding(Size size) {
    const end = 45.0;
    final card = switch (tripCardKey.currentContext?.findRenderObject()) {
      final RenderBox box when box.hasSize => box.size.height,
      _ => 110.0,
    };
    final top = card + 42;
    final side = min(40.0, size.width * 0.12);
    final buttons = min(92.0, size.width * 0.25);
    final share = min(1.0, size.height * 0.7 / (top + end));
    return EdgeInsetsDirectional.fromSTEB(
      side,
      top * share,
      buttons,
      end * share,
    ).resolve(Directionality.of(context));
  }

  /// Where the Rider is on their own map: this phone's reading, or the last place the service has.
  /// The service's place came from a phone too, so it is never newer than a reading this one had.
  LatLng? get ownPlace => switch (drawn) {
    final here? => LatLng(here.latitude, here.longitude),
    null => route?.location == null ? null : point(route!.location!),
  };

  /// The reading the map shows. A phone standing still reads a little here and there: that is no move.
  Position? drawn;

  /// This phone read its place.
  void placed() {
    final here = device.last;
    if (here == null) return;
    final before = drawn;
    if (before == null ||
        here.speed > 1.5 ||
        Geolocator.distanceBetween(
              before.latitude,
              before.longitude,
              here.latitude,
              here.longitude,
            ) >
            max(RiderMap.stillWithin, here.accuracy / 2)) {
      drawn = here;
      turnArrow(here);
    }
    if (mounted && showTrip) setState(() {});
  }

  /// The arrow stands on an older place: this phone finds no good one now.
  bool get placeOld => switch (device.age) {
    final age? => age.inSeconds > 15,
    null => drawn != null,
  };

  /// The service may have no road to draw for a while (no place from this phone, the road server away). The last one
  /// still goes to the same stops, so it stays; a route that changed or was stopped loses it.
  void keepRoad(RouteSnapshot current) {
    final stops = [for (final stop in current.stops) stop.id];
    if (current.geometry.isNotEmpty) {
      road = current.geometry.map(point).toList();
      lastAhead = const [];
      roadStops = stops;
      return;
    }
    final done = roadStops.length - stops.length;
    if (!['STALE', 'UNAVAILABLE'].contains(current.state) ||
        done < 0 ||
        !listEquals(roadStops.sublist(done), stops)) {
      road = lastAhead = const [];
      roadStops = const [];
    }
  }

  /// The road from the Rider's own place to the stops left; null without one.
  RoadAhead? get ahead => road.isEmpty || route?.stops.isNotEmpty != true
      ? null
      : switch (ownPlace) {
          final at? => roadAhead(
            road,
            at,
            until: point(route!.stops.first.point),
          ),
          null => RoadAhead(road, 0),
        };

  /// The service has a newer place of the Rider than the one it drew the road from, and it matters: they are on a street
  /// the drawn road does not take, or the last place was too old to draw any.
  bool get needsRoad => switch (route?.state) {
    'AVAILABLE' => ahead?.left ?? false,
    'STALE' => true,
    _ => false,
  };

  /// How far the Rider's arrow is turned, in whole turns. Standing still it keeps the last direction.
  double arrowTurns = 0;
  Position? turnedAt;

  /// Turns the arrow where the phone goes: the direction it reads on the move, or the way between two readings that are
  /// further apart than either of them may be wrong.
  void turnArrow(Position here) {
    final from = turnedAt ??= here;
    if (here.speed > 1.5 && here.heading > 0) {
      arrowTurns = turnTo(arrowTurns, here.heading);
    } else if (Geolocator.distanceBetween(
          from.latitude,
          from.longitude,
          here.latitude,
          here.longitude,
        ) >=
        max(15, max(from.accuracy, here.accuracy))) {
      arrowTurns = turnTo(
        arrowTurns,
        Geolocator.bearingBetween(
          from.latitude,
          from.longitude,
          here.latitude,
          here.longitude,
        ),
      );
    } else {
      return;
    }
    turnedAt = here;
  }

  /// By this phone's own reading the Rider is at the next stop, or can see it.
  bool get atStop => switch (device.here) {
    final here? =>
      metersBetween(
            LatLng(here.latitude, here.longitude),
            point(route!.stops.first.point),
          ) <
          120,
    null => false,
  };

  /// The trip's map is on screen: read the phone's place often, so the Rider's own arrow keeps up with them.
  void keepPlace() {
    if (!showTrip) return;
    if (followSoon && ownPlace != null) follow();
    // At the door the step's button is needed: the sheet comes back by itself, once for each stop.
    if ((mapFull || !sheetOpen) && atStop && reached != route!.stops.first.id) {
      reached = route!.stops.first.id;
      sheetOpen = true;
      mapFull = false;
      refitSoon();
    }
    // Every other second: a reading takes a moment, and [RiderMap.pace] is the way between two of them.
    final now = DateTime.now();
    if (placeRead != null &&
        now.difference(placeRead!) < const Duration(milliseconds: 1900)) {
      return;
    }
    placeRead = now;
    unawaited(device.refresh());
  }

  DateTime? placeRead;

  /// The trip's map stays lit on the handlebar; everywhere else the phone goes dark as its owner set it.
  bool lit = false;
  void keepLit(bool on) {
    if (lit == on) return;
    lit = on;
    unawaited(
      const MethodChannel('tayarak/notices')
          .invokeMethod<void>('keepScreenOn', on)
          .onError<MissingPluginException>((_, _) {})
          .onError<PlatformException>((_, _) {}),
    );
  }

  String routeState(String state) => switch (state) {
    'NO_ROUTE' => tr('مفيش رحلة مقبولة حاليًا'),
    'FROZEN' => tr('المسار متوقف للمراجعة • متبدأش استلام جديد'),
    'STALE' => tr('مستنيين موقعك علشان نرسم الطريق'),
    'DISABLED' => tr('عرض خط الطرق لسه غير مفعّل'),
    'UNAVAILABLE' => tr('خط الطريق مش متاح دلوقتي • المحطات على الخريطة صح'),
    _ => tr('خط الطرق من الخدمة • السعر الأصلي محفوظ'),
  };
  EdgeInsets responsiveBodyPadding(BuildContext context) {
    final width =
        MediaQuery.sizeOf(context).width -
        MediaQuery.paddingOf(context).horizontal;
    final limit = api.authenticated ? 720.0 : 560.0;
    return EdgeInsets.fromLTRB(
      16.0 + ((width - limit) / 2).clamp(0.0, double.infinity),
      8,
      16.0 + ((width - limit) / 2).clamp(0.0, double.infinity),
      24,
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
    if (!reload || !mounted || !api.authenticated) return;
    profileEpoch++;
    await perform(read);
  }

  /// Signed out: the language and, in a demo build, the simulation.
  List<Widget> signedOutActions() => [
    const LanguageSwitch(),
    if (TayarakApi.showDemoNotes)
      TextButton(
        onPressed: () => Navigator.push(
          context,
          MaterialPageRoute<void>(builder: (_) => const RiderDemo()),
        ),
        child: Text(tr('جرّب محاكاة')),
      ),
  ];

  /// Everything that waits for this Rider's answer: shop orders, parcels, rides and «اطلب أي حاجة».
  int get offersWaiting =>
      (rider?.offers.length ?? 0) +
      (rides?.offers.length ?? 0) +
      (anything?.open.length ?? 0);

  /// The first of them on the list.
  String? get firstOffer =>
      rides?.offers.firstOrNull?.id ??
      rider?.offers.firstOrNull?.id ??
      anything?.open.firstOrNull?.id;

  /// Work in hand with a way to show: shop orders, parcels or a personal ride.
  bool get hasTrip => route?.stops.isNotEmpty == true;

  /// «الطلبات» shows the trip's full-screen map.
  bool get showTrip => tab == 0 && tripOpen && hasTrip;

  /// The scroll of «الطلبات», and of the sheet under the trip's map.
  final homeScroll = ScrollController(), sheetScroll = ScrollController();

  /// The cards of the offers on «الطلبات», by the offer's id.
  final offerCards = <String, GlobalKey>{};

  /// To the list of «الطلبات»: at the card of [offer] while it still waits, otherwise at the top.
  void openList([String? offer]) {
    setState(() {
      tab = 0;
      tripOpen = false;
    });
    toTop();
    if (offer != null) toOffer(offer);
  }

  /// The card's top comes to the top of the list, so its button shows wherever the phone has room for both. The list
  /// builds only what is near the screen: it moves down until the card is there.
  void toOffer(String id) => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (!mounted || !homeScroll.hasClients) return;
    final list = homeScroll.position, card = offerCards[id]?.currentContext;
    if (card != null) {
      Scrollable.ensureVisible(card);
      list.jumpTo(max(0, list.pixels - 10)); // A little air above it.
    } else if (list.pixels < list.maxScrollExtent) {
      list.jumpTo(
        min(list.pixels + list.viewportDimension, list.maxScrollExtent),
      );
      toOffer(id);
    }
  });

  /// To the top of the list and of the trip's sheet, and once more after the frame: when something new is above, the
  /// list first stops at what was on top before.
  void toTop([Duration? drawn]) {
    if (!mounted) return;
    for (final scroll in [homeScroll, sheetScroll]) {
      if (scroll.hasClients) scroll.jumpTo(0);
    }
    if (drawn == null) WidgetsBinding.instance.addPostFrameCallback(toTop);
  }

  /// An action did not go through. The reason is at the top, wherever the button was.
  void fail(String reason) {
    if (!mounted) return;
    setState(() {
      error = reason;
      failedAt = widget.clock();
    });
    toTop();
  }

  /// To the trip's map, going with the Rider (call inside setState).
  void openTrip() {
    tab = 0;
    tripOpen = sheetOpen = true;
    mapFull = false;
    follow();
    refitSoon();
  }

  Widget buildPage(BuildContext context) {
    final signedIn = api.authenticated;
    keepLit(signedIn && showTrip);
    if (!signedIn) {
      return Scaffold(
        appBar: AppBar(
          title: Text(tr('طيارك • المندوب')),
          titleTextStyle: const TextStyle(
            fontFamily: 'Cairo',
            color: tayarakMuted,
            fontSize: 15,
            fontWeight: FontWeight.w700,
          ),
          actions: signedOutActions(),
        ),
        body: SafeArea(
          child: api.sessionWaiting
              ? SessionStart(api: api, role: 'RIDER', onDone: sessionStarted)
              : ListView(
                  key: const ValueKey(-1),
                  padding: responsiveBodyPadding(context),
                  children: [
                    if (busy)
                      LinearProgressIndicator(
                        semanticsLabel: tr('جاري التحديث'),
                      ),
                    if (error != null) Notice(error!),
                    ...signIn(),
                  ],
                ),
        ),
      );
    }
    final page = RefreshIndicator(
      onRefresh: () async {
        if (tab == 1) setState(() => earningsEpoch++);
        if (tab == 2) setState(() => profileEpoch++);
        await perform(read);
      },
      child: ListView(
        key: ValueKey(tab),
        controller: tab == 0 ? homeScroll : null,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: responsiveBodyPadding(context),
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
          if (error != null) Notice(error!),
          ...switch (tab) {
            0 => homeTab(),
            1 => [
              RiderEarningsPage(
                api: api,
                key: ValueKey('earnings-$earningsEpoch'),
                onStatement: busy
                    ? null
                    : () => open(() => RiderStatementScreen(api: api)),
                accounts: practiceMoney ? moneyLinks() : const [],
              ),
            ],
            _ => account(),
          },
        ],
      ),
    );
    final Widget body = switch (tab) {
      0 when showTrip => SafeArea(bottom: false, child: tripView()),
      0 => SafeArea(bottom: false, child: page),
      1 => Column(
        children: [
          RiderPageBar(title: tr('فلوسي')),
          Expanded(child: page),
        ],
      ),
      _ => Column(
        children: [
          RiderPageBar(title: tr('حسابي')),
          Expanded(child: page),
        ],
      ),
    };
    // The phone's back button: from another tab to «الطلبات», from the full map to its step, from the map to the
    // offers, and only then out.
    return PopScope(
      canPop: tab == 0 && !showTrip,
      onPopInvokedWithResult: (left, _) {
        if (left) return;
        setState(() {
          if (showTrip && mapFull) {
            mapFull = false;
          } else if (showTrip) {
            tripOpen = false;
          }
          tab = 0;
        });
        refitSoon();
      },
      child: Scaffold(
        bottomNavigationBar: showTrip && mapFull
            ? null
            : RiderNavBar(
                selected: tab,
                onSelected: (value) => setState(() {
                  // «الطلبات» again while its map shows: back to the offers.
                  if (value == 0 && showTrip) tripOpen = false;
                  tab = value;
                }),
                items: [
                  NavItem(
                    Icons.delivery_dining_outlined,
                    Icons.delivery_dining,
                    tr('الطلبات'),
                  ),
                  NavItem(
                    Icons.account_balance_wallet_outlined,
                    Icons.account_balance_wallet,
                    tr('فلوسي'),
                  ),
                  NavItem(Icons.person_outline, Icons.person, tr('حسابي')),
                ],
              ),
        body: body,
      ),
    );
  }

  /// «استقبال الطلبات» on «حسابي». It is on while the app is open; here a Rider who stops for the day switches it off.
  Widget workSwitch() {
    final me = rider!, online = me.online;
    final carrying = me.activeOrders == 0
        ? null
        : tr('طلبات معاك: {count}', {'count': me.activeOrders});
    return WorkSwitch(
      online: online,
      status: [
        online
            ? (carrying == null ? tr('متصل • مستني طلبات') : tr('متصل'))
            : tr('مش متصل'),
        ?carrying,
      ].join(' • '),
      onChanged: busy ? null : switchWork,
    );
  }

  /// Sign-in (design v5 ١): the mark, one card for the number or email and the password, and the new-account way in
  /// that the card already has.
  List<Widget> signIn() => [
    const SizedBox(height: 4),
    Center(
      child: Container(
        width: 104,
        height: 104,
        decoration: BoxDecoration(
          color: tayarakRedSoft,
          borderRadius: BorderRadius.circular(28),
        ),
        child: const Icon(Icons.delivery_dining, size: 60, color: tayarakRed),
      ),
    ),
    const SizedBox(height: 12),
    Text(
      tr('طيارك'),
      textAlign: TextAlign.center,
      style: const TextStyle(
        color: tayarakDeepRed,
        fontSize: 34,
        fontWeight: FontWeight.w900,
        height: 1.2,
      ),
    ),
    Text(
      tr('أهلاً بيك يا كابتن'),
      textAlign: TextAlign.center,
      style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
    ),
    Text(
      tr('وصّل طلبات واكسب كل يوم'),
      textAlign: TextAlign.center,
      style: const TextStyle(color: tayarakMuted, fontSize: 15),
    ),
    const SizedBox(height: 16),
    SignInCard(
      api: api,
      role: 'RIDER',
      onSignedIn: () {
        // What is known about the Rider before belongs to them.
        profileFacts.value = ProfileFacts();
        ConnectedRider.offFor = null;
        return openForWork();
      },
    ),
    const SizedBox(height: 8),
    Text(
      tr(
        'الإدارة بتراجع كل حساب قبل ما يستقبل طلبات. موقعك بيتبعت بس وانت متصل.',
      ),
      textAlign: TextAlign.center,
      style: const TextStyle(fontSize: 13, color: tayarakMuted),
    ),
  ];

  List<Widget> homeTab() {
    final offers = rider?.offers ?? const <RiderOffer>[];
    final next = rides?.ride == null ? route?.stops.firstOrNull : null;
    final me = rider;
    final active = me != null && me.status == 'ACTIVE';
    final held = anything?.mine ?? const <AnythingOrder>[];
    final idle =
        active &&
        offersWaiting == 0 &&
        rides?.ride == null &&
        held.isEmpty &&
        next == null;
    void openPhoto() => open(() => RiderPhotoScreen(api: api), reload: true);
    return [
      ?routeNote(),
      if (me != null && me.status != 'ACTIVE' && !me.awaitingApproval)
        Notice(
          tr('الإدارة موقفة حسابك عن استقبال العروض. كلّمهم.'),
          tone: Tone.warning,
        ),
      ?resumeSharing(),
      if (me != null && me.awaitingApproval)
        ApprovalSteps(
          api: api,
          facts: profileFacts,
          onPhoto: busy ? null : openPhoto,
          onSupport: busy ? null : () => open(() => SupportScreen(api: api)),
        ),
      if (me == null && error == null)
        const Padding(
          padding: EdgeInsets.all(48),
          child: Center(child: CircularProgressIndicator()),
        ),
      if (active && !me.online && !idle)
        Notice(
          tr('انت مش متصل دلوقتي، فمش هتجيلك عروض جديدة.'),
          tone: Tone.warning,
          action: TextButton(
            onPressed: busy ? null : () => switchWork(true),
            child: Text(tr('ابدأ الشغل')),
          ),
        ),
      if (rides?.ride != null) ...[
        SectionTitle(tr('المشوار اللي معاك')),
        RiderRideCard(
          // The progress bar and the notices come and go above it.
          key: ValueKey('ride-${rides!.ride!.id}'),
          api: api,
          ride: rides!.ride!,
          busy: busy,
          keys: stepKeys,
          step: perform,
          reload: read,
          onMap: hasTrip ? () => setState(openTrip) : null,
        ),
      ],
      // The work in hand comes first; the offers that still wait are under it.
      if (next != null) ...[
        SectionTitle(
          tr('الرحلة الشغالة'),
          note: tr('طلبات معاك: {count}', {'count': rider?.activeOrders ?? 1}),
        ),
        RiderPanel(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              StepChips(
                pickup: next.kind == 'PICKUP',
                left: route!.stops.length,
                parcel: next.parcel,
                returning: next.returning,
                onStops: showStops,
              ),
              const SizedBox(height: 8),
              stepPanel(next),
              const SizedBox(height: 8),
              plainButton(
                tr('افتح الخريطة'),
                icon: Icons.map_outlined,
                onPressed: () => setState(openTrip),
              ),
            ],
          ),
        ),
      ],
      if (held.isNotEmpty) ...[
        SectionTitle(tr('طلب «اطلب أي حاجة» اللي معاك')),
        for (final order in held)
          AnythingInHandCard(
            order: order,
            onOpen: busy ? null : () => openAnything(order),
          ),
      ],
      // Every kind of work in one list, each with its two answers on its own card.
      if (offersWaiting > 0) ...[
        SectionTitle(tr('العروض المتاحة'), note: offersText(offersWaiting)),
        for (final offer in rides?.offers ?? const <RideOffer>[])
          rideOfferCard(offer),
        ...offers.map(offerCard),
        for (final order in anything?.open ?? const <AnythingOrder>[])
          anythingOfferCard(order),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Text(
            tr('لو مش هتقدر، دوس «مش هقدر» علشان العرض يروح لطيار تاني.'),
            textAlign: TextAlign.center,
            style: const TextStyle(color: tayarakMuted, fontSize: 13),
          ),
        ),
      ],
      if (idle && me.online)
        SearchingCard(
          sentSecondsAgo: switch (device.lastSent ?? positionSent) {
            final sent? => DateTime.now().difference(sent).inSeconds,
            null => null,
          },
        ),
      if (idle && !me.online) ...[
        OfflineHero(
          label: widget.simulatePosition || locationAllowed == true
              ? tr('ابدأ الشغل')
              : tr('ابدأ الشغل واسمح بالموقع'),
          onStart: busy ? null : () => switchWork(true),
        ),
        AccountChecks(
          api: api,
          facts: profileFacts,
          rider: me,
          location: widget.simulatePosition ? true : locationAllowed,
          onPhoto: busy ? null : openPhoto,
        ),
      ],
    ];
  }

  /// The practice service is on. A real server never runs it, and the screens that read it would only say so.
  bool get practiceMoney => custody?.historyEnabled == true;

  /// «حساباتك» on «فلوسي» (design v5 ١١): the Rider's account with Tayarak, the goods money of their orders, and goods
  /// money owed back to them. Each one apart, on its own screen; all of them practice money ([practiceMoney]).
  List<Widget> moneyLinks() => [
    KitRow(
      icon: Icons.receipt_long_outlined,
      title: tr('حسابي مع طيارك'),
      subtitle: tr('الباقي عليك والكشوف المقفولة'),
      onTap: busy ? null : () => open(() => SettlementsScreen(api: api)),
    ),
    KitRow(
      icon: Icons.storefront_outlined,
      title: tr('فلوس بضاعة طلباتك'),
      subtitle: tr('اللي دفعته للمحلات واستلمته من العملاء'),
      onTap: busy ? null : () => open(() => RiderFundingScreen(api: api)),
    ),
    KitRow(
      icon: Icons.account_balance_wallet_outlined,
      title: tr('فلوس بضاعة راجعة لك من طيارك'),
      subtitle: tr('اللي هترجعلك وتأكد إنك استلمتها'),
      onTap: busy
          ? null
          : () => open(() => BeneficiaryReceiptsScreen(api: api)),
    ),
  ];

  /// Shared by the cards that show the Rider's photo, number and figures, and kept while the network is away.
  final profileFacts = ValueNotifier(ProfileFacts());

  /// «حسابي» (design v5 ١٣): the Rider's photo, rating and acceptance on top, then one clean list.
  List<Widget> account() {
    final waiting = rider?.awaitingApproval == true;
    void openPhoto() => open(() => RiderPhotoScreen(api: api), reload: true);
    return [
      RiderProfileTop(
        // The progress bar and the notices come and go above it.
        key: ValueKey('profile-$profileEpoch'),
        api: api,
        rider: rider,
        photo: RiderFace(api: api, facts: profileFacts),
        facts: profileFacts,
        onAccount: busy ? null : () => open(() => AccountScreen(api: api)),
        onPhoto: busy ? null : openPhoto,
        onSupport: busy ? null : () => open(() => SupportScreen(api: api)),
        onStatement: busy
            ? null
            : () => open(() => RiderStatementScreen(api: api)),
      ),
      if (rider?.status == 'ACTIVE')
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 12),
          child: workSwitch(),
        ),
      const KitBand(),
      FlatGroup(
        children: [
          ValueListenableBuilder<ProfileFacts>(
            valueListenable: profileFacts,
            builder: (context, facts, _) => KitRow(
              icon: Icons.account_circle_outlined,
              title: tr('صورتي'),
              subtitle: photoLine(facts.photo),
              trailing: facts.photo == null ? null : photoChip(facts.photo!),
              onTap: busy ? null : openPhoto,
            ),
          ),
          KitRow(
            icon: Icons.badge_outlined,
            title: tr('بيانات حسابي'),
            subtitle: tr('الاسم والموبايل وكلمة المرور'),
            onTap: busy ? null : () => open(() => AccountScreen(api: api)),
          ),
          if (!waiting)
            KitRow(
              icon: Icons.receipt_long_outlined,
              title: tr('كشف حسابي'),
              onTap: busy
                  ? null
                  : () => open(() => RiderStatementScreen(api: api)),
            ),
          if (!waiting)
            KitRow(
              icon: Icons.insights_outlined,
              title: tr('أدائي'),
              subtitle: tr('طلباتك وعروضك وتقييمك في آخر أيام'),
              onTap: busy
                  ? null
                  : () => open(() => RiderPerformanceScreen(api: api)),
            ),
          KitRow(
            icon: Icons.notifications_outlined,
            title: tr('الإشعارات'),
            onTap: busy ? null : openNotifications,
          ),
          KitRow(
            icon: Icons.forum_outlined,
            title: tr('محادثاتي'),
            onTap: busy ? null : () => open(() => ChatInboxScreen(api: api)),
          ),
        ],
      ),
      const KitBand(),
      FlatGroup(
        title: tr('شغلي'),
        children: [
          if (!waiting) ...[
            KitRow(
              icon: Icons.local_atm_outlined,
              title: tr('طلباتي الشغالة'),
              subtitle: tr('ادفع للمحل، وحصّل من العميل، وشوف عمولتك'),
              onTap: busy ? null : () => open(() => RiderLiveScreen(api: api)),
            ),
            KitRow(
              icon: Icons.local_shipping_outlined,
              title: tr('الطرود'),
              subtitle: tr('استلم من الراسل، وسلّم بكود المستلم'),
              onTap: busy ? null : () => open(parcels),
            ),
            KitRow(
              icon: Icons.hail,
              title: tr('مشاويري'),
              subtitle: tr('المشاوير الشخصية اللي خلّصتها'),
              onTap: busy ? null : () => open(() => RiderRideHistory(api: api)),
            ),
          ],
          if (practiceMoney)
            KitRow(
              icon: Icons.assignment_return_outlined,
              title: tr('مرتجعات معاك'),
              subtitle: tr('بضاعة لازم ترجع للمحل بعد إلغاء الطلب'),
              onTap: busy || waiting
                  ? null
                  : () => open(() => ReturnsScreen(api: api), reload: true),
            ),
          if (practiceMoney && !hasTrip)
            KitRow(
              icon: Icons.fact_check_outlined,
              title: tr('استلام البضاعة من المحل'),
              onTap: busy
                  ? null
                  : () =>
                        open(() => RiderCustodyScreen(api: api), reload: true),
            ),
          if (practiceMoney)
            KitRow(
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
          RiderRatingTile(api: api),
        ],
      ),
      const KitBand(),
      FlatGroup(
        children: [
          KitRow(
            icon: Icons.headset_mic_outlined,
            title: tr('كلّم المساعدة'),
            subtitle: tr('اكتب لطيارك وتابع الرد'),
            onTap: busy ? null : () => open(() => SupportScreen(api: api)),
          ),
          // The whole row answers, like the rows around it and like the customer app's.
          KitRow(
            key: const ValueKey('language-switch'),
            icon: Icons.language,
            title: tr('اللغة'),
            onTap: () => LanguageStore.choose(
              isEnglish ? AppLanguage.ar : AppLanguage.en,
            ),
            trailing: Text(
              isEnglish ? 'English' : keepArabic('العربية'),
              style: const TextStyle(
                color: tayarakMuted,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          ...legalLinks(),
        ],
      ),
      const SizedBox(height: 16),
      OutlinedButton.icon(
        style: OutlinedButton.styleFrom(
          foregroundColor: tayarakDeepRed,
          minimumSize: const Size.fromHeight(56),
          side: const BorderSide(color: tayarakLine),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
        ),
        onPressed: busy
            ? null
            : () => perform(() async {
                await api.logout();
                tab = 0;
                tripOpen = false;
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

  /// Our own words before Android's permission prompt (Google Play asks for them).
  Future<bool> agreeLocation() => agree(
    tr('نشارك موقعك وانت بتستقبل عروض؟'),
    tr(
      'علشان نرشّحلك الطلبات القريبة ونحسب الطريق، طيارك هياخد موقع موبايلك الدقيق طول ما الاستقبال شغّال بس، وهتشوف إشعار طول الوقت ده. الاستقبال بيشتغل لوحده لما تفتح التطبيق، وتقدر تقفله من «حسابي». أول ما تقفله أو تخرج من حسابك بنبطّل ناخد الموقع، ومش بنبيعه لحد.',
    ),
    tr('موافق، اتصل'),
  );

  Future<void> switchWork(bool online) async {
    if (!online) {
      final carrying = (rider?.activeOrders ?? 0) > 0;
      if (!await agree(
        tr('تقفل استقبال العروض؟'),
        carrying
            ? tr(
                'الطلبات اللي معاك هتفضل معاك لحد ما تسلّمها. مش هتجيلك عروض جديدة، ومكانك مش هيبان للعميل ولا على الخريطة.',
              )
            : tr('مش هتجيلك عروض لحد ما تتصل تاني.'),
        tr('قفل الاستقبال'),
      )) {
        return;
      }
      working = false;
      return perform(() async {
        await device.stop();
        await api.stopTracking(stopKey = mutationKey());
        stopKey = null;
        await read();
      });
    }
    working = true;
    if (!widget.simulatePosition) {
      await checkLocation();
      if (!mounted || locationAllowed != true && !await agreeLocation()) return;
    }
    await goOnline();
  }

  Future<void> goOnline() async {
    if (widget.simulatePosition) {
      return perform(() async {
        await api.goOnline(mutationKey());
        await sendPosition();
        await read();
      });
    }
    sharingRetried = false;
    sharingProblem = null;
    await perform(() async {
      await api.goOnline(mutationKey());
      // Read the new state first: the first fix is sent only while this screen knows the Rider is online, and it
      // can arrive before a later read (the first go-online used to stop its own sharing at once).
      await read();
      final problem = await share();
      if (problem != null) {
        // Never online on the service without a position from this phone.
        await api.stopTracking(mutationKey());
        await read();
        throw ApiException(0, problem);
      }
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
      // The first place of this sharing may bring offers, and the road of a trip in hand.
      final first = sharedSince != device.since;
      sharedSince = device.since;
      if (mounted && (first || showTrip && needsRoad)) readSoon();
    },
    source: widget.positionSource,
    clock: widget.clock,
    onPlace: placed,
    awaited: () => hasTrip || anything?.mine.isNotEmpty == true,
    // The GPS was switched off or failed: show the "position not sent" notice at once.
    onLost: () {
      if (mounted) setState(() {});
    },
  );

  /// In the demo the Rider "stands" at the last stop they finished.
  Coordinate position = Coordinate(demoOrigin[0], demoOrigin[1]);
  DateTime? positionSent, sharedSince;
  void standAt(RouteStop stop) {
    if (!widget.simulatePosition) return;
    position = stop.point;
    positionSent = null;
  }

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
        if (!mounted) return;
        // An order already in the trip opens its map; an offer opens the list at its card.
        if (inTrip(id)) {
          setState(openTrip);
        } else {
          openList(rider?.offers.where((o) => o.orderId == id).firstOrNull?.id);
        }
        // A push may have come over another screen: that one would hide what it is about.
        if (context.mounted) Navigator.popUntil(context, (r) => r.isFirst);
      },
      onRide: (context, id) async {
        await perform(read);
        if (!mounted) return;
        if (rides?.ride?.id == id && hasTrip) {
          setState(openTrip);
        } else {
          openList(rides?.offers.where((o) => o.rideId == id).firstOrNull?.id);
        }
        if (context.mounted) Navigator.popUntil(context, (r) => r.isFirst);
      },
      // The request itself once it is this Rider's; an offer is on the list with the others.
      onAnything: (context, id) async {
        AnythingOrder? order;
        try {
          order = await api.anythingOrder(id);
        } on ApiException catch (_) {}
        if (!context.mounted) return;
        if (order != null && order.status != 'OPEN') {
          final held = order;
          await Navigator.push<void>(
            context,
            MaterialPageRoute(
              builder: (_) => RiderAnythingOrderScreen(api: api, order: held),
            ),
          );
          return;
        }
        await perform(read);
        if (!mounted) return;
        openList(anything?.open.where((o) => o.id == id).firstOrNull?.id);
        if (context.mounted) Navigator.popUntil(context, (r) => r.isFirst);
      },
    ),
  );

  /// Online on the service but not sharing a position here (for example after Android closed the app): on the list and
  /// on the trip's map, whose arrow then says nothing.
  Widget? resumeSharing() {
    if (widget.simulatePosition ||
        rider?.online != true ||
        !DevicePosition.supported) {
      return null;
    }
    if (device.running) {
      final stale = staleSharingNote(
        positionSent,
        DateTime.now(),
        since: device.since,
        faked: device.faked,
      );
      return stale == null ? null : Notice(stale, tone: Tone.warning);
    }
    return Notice(
      [
        tr('الاستقبال شغّال بس موقعك مش بيتبعت، فمش هتجيلك عروض.'),
        ?sharingProblem,
      ].join('\n'),
      tone: Tone.warning,
      action: TextButton(
        onPressed: busy
            ? null
            : () {
                // Whoever sends their place wants to work, also after they switched off.
                working = startDue = true;
                perform(share);
              },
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

  bool inTrip(String orderId) =>
      route?.stops.any((stop) => stop.orderId == orderId) == true;

  /// Sends one step or one answer to an offer. Its key stays until the service gives a definite answer, so a second
  /// tap after a lost one is the same request. After a refusal the page shows what is true now, and still says why.
  Future<void> send(String step, Future<void> Function(String key) call) async {
    try {
      await call(stepKeys[step] ??= mutationKey());
      stepKeys.remove(step);
    } on ApiException catch (e) {
      if (e.status >= 400 && e.status < 500) stepKeys.remove(step);
      if (e.status != 0) {
        try {
          await read();
        } on ApiException catch (_) {
          // The refusal is what the Rider needs to read.
        }
      }
      rethrow;
    }
  }

  /// Accepts an offer. The service may say "taken" about an order that is already this Rider's (an earlier answer got
  /// lost): once [mine] says it is in hand, that is a success.
  Future<void> accept(
    String step,
    Future<void> Function(String key) call,
    bool Function() mine,
  ) async {
    try {
      await send(step, call);
    } on ApiException {
      if (!mine()) rethrow;
      return;
    }
    await read();
  }

  Widget rideOfferCard(RideOffer offer) => RideOfferCard(
    key: offerCards[offer.id] ??= GlobalKey(),
    offer: offer,
    busy: busy,
    at: ownPlace,
    onAccept: () => perform(() async {
      await accept(
        'accept-ride:${offer.id}',
        (key) => api.acceptRideOffer(offer.id, key),
        () => rides?.ride?.id == offer.rideId,
      );
      if (mounted && rides?.ride != null && hasTrip) setState(openTrip);
    }),
    onPropose: (fare) => perform(() async {
      await send(
        'price-ride:${offer.id}:$fare',
        (key) => api.proposeRidePrice(offer.id, fare, key),
      );
      await read();
    }),
    onReject: () => perform(() async {
      await send(
        'reject-ride:${offer.id}',
        (key) => api.rejectRideOffer(offer.id, key),
      );
      await read();
    }),
  );

  Widget anythingOfferCard(AnythingOrder order) => AnythingOfferCard(
    key: offerCards[order.id] ??= GlobalKey(),
    order: order,
    busy: busy,
    onAccept: () async {
      AnythingOrder? held() =>
          anything?.mine.where((mine) => mine.id == order.id).firstOrNull;
      await perform(
        () => accept(
          'accept-anything:${order.id}',
          (key) => api.anythingAccept(order, key),
          () => held() != null,
        ),
      );
      if (held() case final mine? when mounted) await openAnything(mine);
    },
    onReject: () => perform(() async {
      await send(
        'reject-anything:${order.id}',
        (key) => api.anythingDecline(order.id, key),
      );
      await read();
    }),
  );

  Future<void> openAnything(AnythingOrder order) => open(
    () => RiderAnythingOrderScreen(api: api, order: order),
    reload: true,
  );

  /// An offer (design v5 ٤): where from and to, what the Rider earns and pays, and the two answers. Most offers stay
  /// until a Rider accepts them (owner, 15 December 2026) and say «مستني ردك»; only an offer staff sent to one chosen
  /// Rider can run out, and only that one shows its time and the bar that empties.
  Widget offerCard(RiderOffer offer) {
    final left = offer.remainingSeconds;
    final ended = left == 0;
    final timed = !offer.untilAnswered && !ended;
    final first = offerSeen[offer.id] ??= left < 1 ? 1 : left;
    final blocked = busy || ended;
    final parcel = offer.kind == 'PARCEL';
    return RiderPanel(
      key: offerCards[offer.id] ??= GlobalKey(),
      accent: !ended,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 8,
            runSpacing: 6,
            children: [
              SoftTag(
                parcel
                    ? tr('عرض طرد {size}', {
                        'size':
                            parcelSizeLabels[offer.parcelSize] ?? tr('جديد'),
                      })
                    : offer.shopCount > 1
                    ? tr('طلب من {shops}', {
                        'shops': shopsText(offer.shopCount),
                      })
                    : tr('طلب من محل'),
              ),
              if (offer.untilAnswered)
                StatusChip(tr('مستني ردك'), tone: Tone.info)
              else if (ended)
                StatusChip(tr('العرض انتهى • حدّث القائمة'))
              else
                OfferCountdown(seconds: left),
            ],
          ),
          if (timed) ...[
            const SizedBox(height: 10),
            TimeBar(fraction: left / (first < left ? left : first)),
          ],
          const SizedBox(height: 14),
          if (parcel)
            LegLine(
              title: tr('الراسل والمستلم'),
              subtitle: tr('عنوان الاستلام والتسليم بيظهروا بعد القبول.'),
            )
          else ...[
            for (final shop in offer.shops)
              LegLine(title: shop, subtitle: tr('استلام'), line: true),
            if (offer.shopCount > offer.shops.length)
              Padding(
                padding: const EdgeInsetsDirectional.only(start: 28, bottom: 8),
                child: Text(
                  tr('ولسه {shops}', {
                    'shops': shopsText(offer.shopCount - offer.shops.length),
                  }),
                  style: const TextStyle(color: tayarakMuted),
                ),
              ),
            LegLine(
              drop: true,
              title: tr('العميل'),
              subtitle: tr('عنوان العميل بيظهر بعد القبول.'),
            ),
          ],
          const SizedBox(height: 14),
          TileRow(
            children: [
              StatTile(
                value: egp(offer.earningsPiasters),
                label: tr('هتكسب'),
                good: true,
              ),
              StatTile(
                value: parcel || offer.cashPiasters == 0
                    ? tr('مفيش')
                    : egp(offer.cashPiasters),
                label: parcel
                    ? tr('كاش تدفعه')
                    : offer.shopCount > 1
                    ? tr('ادفع للمحلات')
                    : tr('ادفع للمحل'),
              ),
              if (offer.customerCashPiasters != null)
                StatTile(
                  value: egp(offer.customerCashPiasters!),
                  label: tr('خُد من العميل'),
                )
              else if (offer.routeMeters != null)
                StatTile(
                  value: distanceText(offer.routeMeters!),
                  label: parcel
                      ? tr('من الراسل للمستلم')
                      : tr('من أول محل للعميل'),
                ),
            ],
          ),
          const SizedBox(height: 14),
          bigButton(
            tr('اقبل الطلب'),
            onPressed: blocked
                ? null
                : () => perform(() async {
                    await accept(
                      'accept:${offer.id}',
                      (key) => api.acceptOffer(offer.id, key),
                      () => inTrip(offer.orderId),
                    );
                    if (!mounted || route?.stops.isNotEmpty != true) return;
                    if (offersWaiting == 0) {
                      setState(openTrip);
                    } else {
                      toTop(); // The order just accepted is there.
                    }
                  }),
          ),
          const SizedBox(height: 4),
          quietButton(
            tr('مش هقدر'),
            onPressed: blocked
                ? null
                : () => perform(() async {
                    await send(
                      'reject:${offer.id}',
                      (key) => api.rejectOffer(
                        offer.id,
                        'Rider declined from app',
                        key,
                      ),
                    );
                    await read();
                  }),
          ),
        ],
      ),
    );
  }

  /// The way to a stop in the phone's own maps app: turn by turn in Google Maps, or its point in any other one.
  Future<void> showDirections(Coordinate p) async {
    final at =
        '${p.latitude.toStringAsFixed(6)},${p.longitude.toStringAsFixed(6)}';
    for (final link in ['google.navigation:q=$at', 'geo:$at?q=$at']) {
      try {
        if (await launchUrl(
          Uri.parse(link),
          mode: LaunchMode.externalApplication,
        )) {
          return;
        }
      } on PlatformException {
        /* This phone has no app for it: the next link, then the note. */
      }
    }
    fail(tr('مفيش تطبيق خرايط على الموبايل.'));
  }

  /// The next stop's own buttons when the service has no real order behind it: parcels, a synthetic trip, or real
  /// orders the service did not list.
  Widget nextStepCard(RouteStop next) {
    final pickup = next.kind == 'PICKUP';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        stopHeader(next),
        if (!route!.sandbox && !pickup && !next.parcel)
          NextStopCash(api: api, orderId: next.orderId),
        const SizedBox(height: 12),
        // A real cash order: paying the shop and handing over with the cash happen on the real-orders
        // screen. The sandbox delivery, funding and custody entries below are for synthetic trips only.
        if (!route!.sandbox && next.parcel)
          bigButton(
            pickup
                ? tr('استلم الطرد من الراسل')
                : next.returning
                ? tr('رجّع الطرد بالكود')
                : tr('سلّم الطرد بالكود'),
            icon: pickup ? Icons.inventory_2_outlined : Icons.task_alt,
            onPressed: busy ? null : () => open(parcels, reload: true),
          )
        else if (!route!.sandbox)
          bigButton(
            pickup ? tr('ادفع واستلم من المحل') : tr('سلّم الطلب وحصّل الفلوس'),
            icon: pickup ? Icons.payments_outlined : Icons.task_alt_outlined,
            onPressed: busy
                ? null
                : () => open(() => RiderLiveScreen(api: api), reload: true),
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
          plainButton(
            tr('دفع تمن البضاعة للمحل'),
            icon: Icons.payments_outlined,
            onPressed: busy
                ? null
                : () => open(
                    () => RiderFundingScreen(api: api, vendorOrderId: next.id),
                    reload: true,
                  ),
          ),
          const SizedBox(height: 8),
        ],
        // Collecting from the shop belongs to a pickup stop; at the customer's door it only distracted.
        if (route!.sandbox && pickup && practiceMoney) custodyButton(next.id),
        if (!route!.sandbox) problemLink(next.orderId, stopTitle(next.title)),
      ],
    );
  }

  /// «فيه مشكلة في الطلب؟» under the step's button.
  Widget problemLink(String orderId, String? place) => Padding(
    padding: const EdgeInsets.only(top: 4),
    child: quietButton(
      tr('فيه مشكلة في الطلب؟'),
      onPressed: () => showProblems(orderId, place),
    ),
  );

  /// The problem sheet (design v5 ٨): the topics the service knows, each opening a request about this order, and
  /// «كلّم الدعم». Nothing is cancelled or paid from here.
  Future<void> showProblems(String orderId, String? place) =>
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (sheet) => ProblemSheet(
          code: orderCode(orderId),
          place: place,
          onTopic: (topic) {
            Navigator.pop(sheet);
            open(
              () => SupportRequestScreen(
                api: api,
                orderId: orderId,
                initialTopic: topic,
              ),
            );
          },
          onSupport: () {
            Navigator.pop(sheet);
            open(() => SupportScreen(api: api));
          },
        ),
      );

  /// The stops could not be read, so what shows may be old.
  Widget? routeNote() => routeProblem == null
      ? null
      : Notice(
          tr('المسار ماتحدثش: {problem} العروض شغالة عادي.', {
            'problem': routeProblem,
          }),
          tone: Tone.warning,
        );

  /// «الطلبات» with a trip in hand (design v5 ٥ and ٦): the map fills the screen, a white card on top says where to
  /// go, and the sheet under it has one step at a time with one big button, done here without another screen.
  Widget tripView() {
    final stops = route!.stops, next = stops.first, ride = rides?.ride;
    final pickup = next.kind == 'PICKUP', cancelled = cancelledAt(next);
    final warning =
        route!.state == 'FROZEN' ||
        (road.isEmpty && ['STALE', 'UNAVAILABLE'].contains(route!.state));
    final waiting = offersWaiting;
    // At the last stop's door there is no way left to speak of.
    final meters = route!.mockGeometry ? 0 : route!.roadMeters ?? 0;
    final length = meters < 30
        ? null
        : tr('المسار كله {km}', {'km': distanceText(meters)});
    return Column(
      children: [
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        Expanded(
          child: Stack(
            children: [
              Positioned.fill(key: mapKey, child: routeMap()),
              Positioned.fill(
                left: 12,
                top: 10,
                right: 12,
                bottom:
                    14 + (mapFull ? MediaQuery.paddingOf(context).bottom : 0),
                child: CustomMultiChildLayout(
                  delegate: OverMap(Directionality.of(context)),
                  children: [
                    LayoutId(
                      id: OverMap.card,
                      child: KeyedSubtree(
                        key: tripCardKey,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Material(
                              color: tayarakSurface,
                              elevation: 4,
                              shadowColor: const Color(0x55000000),
                              borderRadius: BorderRadius.circular(18),
                              child: Padding(
                                padding: const EdgeInsetsDirectional.fromSTEB(
                                  12,
                                  10,
                                  8,
                                  10,
                                ),
                                child: Row(
                                  children: [
                                    Container(
                                      width: 48,
                                      height: 48,
                                      decoration: BoxDecoration(
                                        color: tayarakRedSoft,
                                        borderRadius: BorderRadius.circular(14),
                                      ),
                                      child: Icon(
                                        ride != null
                                            ? (pickup
                                                  ? ridePickupIcon
                                                  : rideEndIcon)
                                            : cancelled
                                            ? Icons.info_outline
                                            : next.returning
                                            ? Icons.assignment_return_outlined
                                            : !pickup
                                            ? Icons.home_outlined
                                            : next.parcel
                                            ? Icons.inventory_2_outlined
                                            : Icons.storefront_outlined,
                                        color: tayarakDeepRed,
                                        size: 28,
                                      ),
                                    ),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            ride != null
                                                ? switch (ride.stage) {
                                                    'ASSIGNED' => tr(
                                                      'رايح لنقطة الركوب',
                                                    ),
                                                    'ARRIVED' => tr(
                                                      'عند نقطة الركوب',
                                                    ),
                                                    _ => tr('رايح للوجهة'),
                                                  }
                                                : cancelled
                                                ? tr('الطلب اتلغى')
                                                : next.returning
                                                ? tr('راجع للراسل')
                                                : next.parcel
                                                ? pickup
                                                      ? tr('رايح للراسل')
                                                      : tr('رايح للمستلم')
                                                : pickup
                                                ? tr('رايح للمحل')
                                                : tr('رايح للعميل'),
                                            style: const TextStyle(
                                              fontSize: 17,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                          if (length != null)
                                            Text(
                                              length,
                                              style: const TextStyle(
                                                color: tayarakMuted,
                                                fontSize: 13,
                                              ),
                                            ),
                                        ],
                                      ),
                                    ),
                                    if (widget.directions &&
                                        !cancelled &&
                                        ride?.stage != 'ARRIVED') ...[
                                      RoundAction(
                                        icon: Icons.directions,
                                        tooltip: tr('وجّهني بتطبيق الخرايط'),
                                        size: 48,
                                        color: Colors.white,
                                        background: tayarakRed,
                                        onPressed: () =>
                                            showDirections(next.point),
                                      ),
                                      const SizedBox(width: 8),
                                    ],
                                    RoundAction(
                                      icon: Icons.format_list_bulleted,
                                      tooltip: tr('الطلبات والعروض'),
                                      size: 48,
                                      onPressed: () =>
                                          setState(() => tripOpen = false),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                            if (waiting > 0) ...[
                              const SizedBox(height: 8),
                              Align(
                                alignment: AlignmentDirectional.centerStart,
                                child: Material(
                                  color: tayarakRed,
                                  borderRadius: BorderRadius.circular(24),
                                  elevation: 3,
                                  child: InkWell(
                                    borderRadius: BorderRadius.circular(24),
                                    onTap: () => openList(firstOffer),
                                    child: ConstrainedBox(
                                      constraints: const BoxConstraints(
                                        minHeight: 48,
                                      ),
                                      child: Padding(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 16,
                                          vertical: 8,
                                        ),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            const Icon(
                                              Icons
                                                  .notifications_active_outlined,
                                              color: Colors.white,
                                              size: 20,
                                            ),
                                            const SizedBox(width: 6),
                                            Flexible(
                                              child: Text(
                                                waitingOffersText(waiting),
                                                style: const TextStyle(
                                                  color: Colors.white,
                                                  fontWeight: FontWeight.w800,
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
                            if (placeOld) ...[
                              const SizedBox(height: 8),
                              Align(
                                alignment: AlignmentDirectional.centerStart,
                                child: Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    end: 68,
                                  ),
                                  child: StatusChip(
                                    rider?.online == false
                                        ? tr('انت مش متصل • ده آخر مكان ليك')
                                        : tr(
                                            'إشارة الـ GPS ضعيفة • ده آخر مكان ليك',
                                          ),
                                    tone: Tone.warning,
                                  ),
                                ),
                              ),
                            ],
                            // The sheet that says these is away.
                            if (mapFull) ...[
                              if (error != null) Notice(error!),
                              ?resumeSharing(),
                            ],
                          ],
                        ),
                      ),
                    ),
                    LayoutId(
                      id: OverMap.buttons,
                      // On a map only a strip high the buttons stand side by side.
                      child: Wrap(
                        direction: Axis.vertical,
                        alignment: WrapAlignment.end,
                        verticalDirection: VerticalDirection.down,
                        spacing: 10,
                        runSpacing: 10,
                        children: [
                          RoundAction(
                            icon: mapFull
                                ? Icons.fullscreen_exit
                                : Icons.fullscreen,
                            tooltip: mapFull
                                ? tr('رجّع تفاصيل الخطوة')
                                : tr('الخريطة على الشاشة كلها'),
                            background: tayarakSurface,
                            shadow: true,
                            onPressed: () {
                              setState(() => mapFull = !mapFull);
                              refitSoon();
                            },
                          ),
                          RoundAction(
                            icon: headingUp ? Icons.navigation : Icons.explore,
                            tooltip: headingUp
                                ? tr('خلّي الشمال فوق')
                                : tr('خلّي اتجاهك فوق'),
                            color: headingUp ? tayarakRed : tayarakInk,
                            background: tayarakSurface,
                            shadow: true,
                            // The map turns with the Rider only while it goes with them.
                            onPressed: () => setState(() {
                              headingUp = !headingUp;
                              if (headingUp) follow();
                            }),
                          ),
                          if (mapMode == MapMode.near || ownPlace == null)
                            RoundAction(
                              icon: Icons.route,
                              tooltip: tr('كل محطات المسار'),
                              background: tayarakSurface,
                              shadow: true,
                              onPressed: () {
                                setState(wholeWay);
                                fit();
                              },
                            )
                          else
                            RoundAction(
                              icon: Icons.my_location,
                              tooltip: tr('قرّب الخريطة على مكانك'),
                              background: tayarakSurface,
                              shadow: true,
                              onPressed: () =>
                                  setState(() => mapMode = MapMode.near),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        if (!mapFull)
          Material(
            color: tayarakSurface,
            elevation: 12,
            shadowColor: const Color(0x55000000),
            borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
            child: AnimatedSize(
              // Without animations the next frame: with no time at all it would end while it is being laid out.
              duration: Duration(
                milliseconds: MediaQuery.disableAnimationsOf(context) ? 1 : 220,
              ),
              curve: Curves.easeOut,
              alignment: Alignment.topCenter,
              onEnd: refitSoon,
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  maxHeight: MediaQuery.sizeOf(context).height * 0.5,
                ),
                child: SingleChildScrollView(
                  controller: sheetScroll,
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Semantics(
                        button: true,
                        label: sheetOpen
                            ? tr('كبّر الخريطة')
                            : tr('اعرض الخطوة كلها'),
                        explicitChildNodes: true,
                        onTap: turnSheet,
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          excludeFromSemantics: true,
                          onTap: turnSheet,
                          onVerticalDragEnd: (drag) {
                            final speed = drag.primaryVelocity ?? 0;
                            if (speed != 0 && (speed < 0) != sheetOpen) {
                              turnSheet();
                            }
                          },
                          child: Column(
                            children: [
                              Container(
                                width: 40,
                                height: 4,
                                decoration: BoxDecoration(
                                  color: tayarakLine,
                                  borderRadius: BorderRadius.circular(2),
                                ),
                              ),
                              const SizedBox(height: 6),
                              if (ride != null)
                                RideSteps(stage: ride.stage)
                              else
                                StepChips(
                                  pickup: pickup,
                                  left: stops.length,
                                  parcel: next.parcel,
                                  returning: next.returning,
                                  onStops: showStops,
                                ),
                            ],
                          ),
                        ),
                      ),
                      if (error != null) Notice(error!),
                      ?routeNote(),
                      ?resumeSharing(),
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
                      const SizedBox(height: 6),
                      if (ride != null)
                        RiderRideCard(
                          key: ValueKey('ride-${ride.id}'),
                          api: api,
                          ride: ride,
                          busy: busy,
                          keys: stepKeys,
                          step: perform,
                          reload: read,
                          inSheet: true,
                          short: !sheetOpen,
                        )
                      else
                        stepPanel(next, short: !sheetOpen),
                      if (route!.sandbox && sheetOpen) ...sandboxLinks(stops),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }

  void turnSheet() => setState(() {
    sheetOpen = !sheetOpen;
    // Closed at the door on purpose: it stays closed for this stop.
    if (!sheetOpen && atStop) reached = route!.stops.first.id;
  });

  /// The map opened or its room changed: every stop in it again, unless the Rider moved or zoomed it.
  void refitSoon() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (mounted &&
        mapMode == MapMode.whole &&
        !mapZoomed &&
        showTrip &&
        mapKey.currentContext != null &&
        currentReader) {
      fit();
    }
  });

  /// Every stop of the trip, on demand: the sheet shows only the next one.
  Future<void> showStops() => showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (context) => SafeArea(
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        children: [
          Text(
            tr('محطات الرحلة'),
            style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 10),
          for (final (index, stop) in route!.stops.indexed)
            LegLine(
              drop: stop.kind != 'PICKUP',
              line: index < route!.stops.length - 1,
              // A parcel's title already says what happens there.
              title: stop.parcel && stop.title != null
                  ? stopTitle(stop.title)!
                  : tr('{kind} • {title}', {
                      'kind': stop.kind == 'PICKUP'
                          ? tr('استلام')
                          : tr('تسليم'),
                      'title':
                          stopTitle(stop.title) ??
                          tr('محطة {number}', {'number': index + 1}),
                    }),
              subtitle: [
                if (stop.address?.isNotEmpty == true) stop.address!,
                tr('طلب رقم {code}', {'code': orderCode(stop.orderId)}),
              ].join(' • '),
            ),
        ],
      ),
    ),
  );

  /// The real order and shop behind a stop, when the service gave them.
  (LiveRiderOrder, LiveShop?)? liveFor(RouteStop stop) {
    final order = route!.sandbox || stop.parcel
        ? null
        : liveOrders?.where((o) => o.id == stop.orderId).firstOrNull;
    if (order == null) return null;
    return (
      order,
      stop.kind == 'PICKUP'
          ? order.shops.where((s) => s.id == stop.id).firstOrNull
          : null,
    );
  }

  /// The order behind a stop was cancelled, or this shop is no longer in it: nothing to pick up or to hand over there.
  bool cancelledAt(RouteStop stop) => switch (liveFor(stop)) {
    (final order, final shop) =>
      ['CANCELLATION_REQUESTED', 'CANCELLED'].contains(order.status) ||
          (stop.kind == 'PICKUP' && shop == null),
    null => false,
  };

  /// One confirmed step of a real order at [stop], then the trip again. A delivery that went through shows what it made
  /// ([delivered]) before the next offer.
  Future<void> step(
    RouteStop stop,
    String key,
    String title,
    String body,
    Future<void> Function(String key) call, {
    Delivered? delivered,
  }) async {
    if (!await agree(title, body, tr('أيوه'))) return;
    var sent = false;
    await perform(() async {
      await send(key, call);
      sent = true;
      // The service took it, so this stop is over here too, even when the next route read fails. The next one that
      // answers brings the service's own stops, whatever they are by then.
      if (mounted) {
        standAt(stop);
        setState(() {
          route?.stops.removeWhere((s) => s.id == stop.id);
          // They still say that this step is open; the next read brings the new ones.
          liveOrders = null;
        });
      }
      await read();
    });
    // Delivered and nothing left: back to «الطلبات» for the next offer.
    if (mounted && route?.stops.isEmpty == true) {
      setState(() {
        tab = 0;
        tripOpen = false;
      });
    } else if (mounted && route?.stops.isNotEmpty == true) {
      // Picked up: the map shows the way to the customer at once.
      setState(openTrip);
    }
    if (sent && delivered != null && mounted) {
      await open(
        () => DeliveredScreen(
          api: api,
          delivered: delivered,
          onStatement: () => open(() => RiderStatementScreen(api: api)),
        ),
      );
    }
  }

  /// Where to go and the one button for it (design v5 ٥ and ٦). A real cash order pays the shop or hands over right
  /// here; parcels, synthetic trips and a service without real orders keep their own buttons.
  /// [short] leaves only where to go and whom to talk to; a cancelled order keeps the way to what comes next.
  Widget stepPanel(RouteStop next, {bool short = false}) {
    final live = liveFor(next);
    if (live == null) return short ? stopHeader(next) : nextStepCard(next);
    final (order, shop) = live;
    final pickup = next.kind == 'PICKUP';
    final cancelled = cancelledAt(next);
    final paid = shop == null ? null : order.paymentFor(shop.id);
    final total = order.goodsToCollect + order.feePiasters;
    Widget primary;
    if (cancelled) {
      primary = bigButton(
        tr('الطلب اتلغى • شوف تعمل إيه'),
        icon: Icons.info_outline,
        onPressed: busy
            ? null
            : () => open(() => RiderLiveScreen(api: api), reload: true),
      );
    } else if (pickup && paid == null && shop!.status == 'READY') {
      primary = bigButton(
        tr('دفعت واستلمت الطلب'),
        icon: Icons.check_circle_outline,
        onPressed: busy
            ? null
            : () => step(
                next,
                'pay:${shop.id}',
                tr('دفعت {amount} واستلمت الطلب؟', {
                  'amount': egp(shop.goodsPiasters),
                }),
                tr(
                  'سجّل بس بعد ما تدفع والطلب يبقى في إيدك. المحل هيوصله إشعار.',
                ),
                (key) => api.livePayShop(shop.id, shop.goodsPiasters, key: key),
              ),
      );
    } else if (pickup) {
      primary = bigButton(
        paid != null
            ? tr('سجّلت إنك دفعت • المحل هيسلّمك')
            : tr('المحل لسه بيجهّز الطلب'),
        icon: Icons.hourglass_top,
      );
    } else if (order.readyToDeliver) {
      final paidShops = order.open.fold<int>(
        0,
        (sum, s) => sum + (order.paymentFor(s.id)?.amountPiasters ?? 0),
      );
      primary = bigButton(
        tr('سلّمت وحصّلت {amount}', {'amount': egp(total)}),
        icon: Icons.check_circle_outline,
        onPressed: busy
            ? null
            : () => step(
                next,
                'deliver:${order.id}',
                tr('سلّمت الطلب وحصّلت {amount}؟', {'amount': egp(total)}),
                tr('سجّل بس بعد ما العميل يستلم ويدفع فعلًا.'),
                (key) => api.liveDeliver(
                  order.id,
                  goodsPiasters: order.goodsToCollect,
                  feePiasters: order.feePiasters,
                  key: key,
                ),
                delivered: Delivered(
                  orderId: order.id,
                  feePiasters: order.feePiasters,
                  paidShopsPiasters: paidShops,
                  collectedPiasters: total,
                ),
              ),
      );
    } else {
      // A shop is unpaid but the route has no stop for it (staff undid its payment): it is paid on the orders' screen.
      primary = bigButton(
        tr('استلم من كل المحلات الأول'),
        icon: Icons.storefront,
        onPressed: busy
            ? null
            : () => open(() => RiderLiveScreen(api: api), reload: true),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        stopHeader(
          next,
          lines: shop?.lines.length,
          actions: [
            if (order.chatAvailable && shop != null)
              RoundAction(
                icon: Icons.chat_bubble_outline,
                tooltip: tr('كلّم المحل'),
                onPressed: () => open(
                  () => ChatScreen(
                    api: api,
                    orderId: order.id,
                    channel: 'rs-${shop.id}',
                    title: tr('كلّم المحل'),
                  ),
                ),
              ),
            if (order.chatAvailable && !pickup)
              RoundAction(
                icon: Icons.chat_bubble_outline,
                tooltip: tr('كلّم العميل'),
                onPressed: () => open(
                  () => ChatScreen(
                    api: api,
                    orderId: order.id,
                    channel: 'rider',
                    title: tr('كلّم العميل'),
                    quickReplies: riderToCustomerReplies(),
                  ),
                ),
              ),
            RoundAction(
              icon: Icons.receipt_long_outlined,
              tooltip: tr('تفاصيل الطلب'),
              onPressed: busy
                  ? null
                  : () => open(() => RiderLiveScreen(api: api), reload: true),
            ),
          ],
        ),
        if (!short || cancelled) ...[
          const SizedBox(height: 12),
          if (!cancelled && pickup && paid == null && shop != null)
            CashRow(
              label: tr('ادفع للمحل كاش'),
              amount: egp(shop.goodsPiasters),
            ),
          if (!cancelled && !pickup && order.readyToDeliver)
            CashRow(label: tr('خُد من العميل كاش'), amount: egp(total)),
          const SizedBox(height: 12),
          primary,
          problemLink(order.id, shop?.name),
        ],
      ],
    );
  }

  /// The next stop: the shop's name or the customer, where, the order, and the round buttons. A cancelled order has no
  /// place to go to.
  Widget stopHeader(
    RouteStop next, {
    List<Widget> actions = const [],
    int? lines,
  }) {
    final pickup = next.kind == 'PICKUP', cancelled = cancelledAt(next);
    return Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                cancelled
                    ? tr('الطلب اتلغى')
                    : next.parcel
                    ? pickup
                          ? tr('استلم من الراسل')
                          : stopTitle(next.title) ?? tr('رايح للمستلم')
                    : pickup
                    ? tr('استلم من {shop}', {'shop': next.title ?? tr('المحل')})
                    : tr('سلّم للعميل'),
                style: const TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w900,
                  height: 1.35,
                ),
              ),
              Text(
                [
                  if (!cancelled && next.address?.isNotEmpty == true)
                    next.address!,
                  tr('طلب {code}', {'code': isolate(orderCode(next.orderId))}),
                  if (lines != null && lines > 0) productsText(lines),
                ].join(' • '),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
              ),
            ],
          ),
        ),
        for (final action in actions) ...[const SizedBox(width: 8), action],
      ],
    );
  }

  /// A synthetic trip's chats and support, under its step.
  List<Widget> sandboxLinks(List<RouteStop> stops) => [
    const SizedBox(height: 8),
    KitList(
      children: [
        for (final id in stops.map((stop) => stop.orderId).toSet()) ...[
          KitRow(
            icon: Icons.chat_bubble_outline,
            title: tr('محادثة العميل • طلب {code}', {'code': orderCode(id)}),
            onTap: () => open(
              () => ChatScreen(
                api: api,
                orderId: id,
                channel: 'rider',
                title: tr('محادثة العميل • طلب {code}', {
                  'code': orderCode(id),
                }),
                quickReplies: riderToCustomerReplies(),
              ),
            ),
          ),
          KitRow(
            icon: Icons.storefront_outlined,
            title: tr('كلّم المحل • طلب {code}', {'code': orderCode(id)}),
            onTap: () => open(() => ChatInboxScreen(api: api, orderId: id)),
          ),
          KitRow(
            icon: Icons.support_agent,
            title: tr('مشكلة في طلب {code}؟ كلّم طيارك', {
              'code': orderCode(id),
            }),
            onTap: () => showProblems(id, null),
          ),
        ],
      ],
    ),
  ];

  /// The trip's map: free to move (the screen around it does not scroll). [RiderMap] tells how it goes with the Rider.
  Widget routeMap() {
    final stops = route!.stops;
    Widget pin(Color color, IconData icon, double size) => Container(
      decoration: BoxDecoration(
        color: color,
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white, width: 3),
        boxShadow: const [
          BoxShadow(
            color: Color(0x44000000),
            blurRadius: 8,
            offset: Offset(0, 3),
          ),
        ],
      ),
      child: Icon(icon, color: Colors.white, size: size * 0.45),
    );
    return LayoutBuilder(
      builder: (context, box) => tripMap(stops, pin, box.biggest),
    );
  }

  Widget tripMap(
    List<RouteStop> stops,
    Widget Function(Color color, IconData icon, double size) pin,
    Size size,
  ) {
    final road = ahead, here = road?.at ?? ownPlace;
    if (road != null && !road.left) lastAhead = road.points;
    final room = fitPadding(size), riding = rides?.ride != null;
    return RiderMap(
      map: map,
      at: here,
      mode: mapMode,
      heading: headingUp ? arrowTurns : null,
      room: room,
      start: here ?? point(stops.first.point),
      fit:
          mapMode != MapMode.whole ||
              mapZoomed ||
              stops.map((s) => point(s.point)).toSet().length < 2
          ? null
          : CameraFit.bounds(
              bounds: LatLngBounds.fromPoints([
                ...stops.map((s) => point(s.point)),
                ?here,
              ]),
              padding: room,
              maxZoom: 17,
            ),
      onDrag: () {
        followSoon = false;
        if (mapMode != MapMode.put) setState(() => mapMode = MapMode.put);
      },
      onZoom: () => mapZoomed = true,
      onLeft: backToRider,
      children: [
        const ColoredBox(color: Color(0xFFEEF2EE), child: SizedBox.expand()),
        ...basemap(),
        if (road != null)
          PolylineLayer(
            polylines: [
              Polyline(
                // Off the road the way they had stays, grey, until the new one comes; not the part already ridden.
                points: road.left && lastAhead.isNotEmpty
                    ? lastAhead
                    : road.points,
                color: error == null && !road.left ? tayarakRed : tayarakField,
                strokeWidth: 6,
                borderColor: Colors.white,
                borderStrokeWidth: 2,
              ),
            ],
          ),
        MarkerLayer(
          markers: [
            for (final entry in route!.stops.asMap().entries.toList().reversed)
              Marker(
                point: point(entry.value.point),
                width: entry.key == 0 ? 46 : 38,
                height: entry.key == 0 ? 46 : 38,
                rotate: true,
                child: Tooltip(
                  message: switch (entry.value.kind) {
                    'PICKUP' when riding => tr('نقطة الركوب'),
                    'PICKUP' => tr('استلام {number}', {
                      'number': entry.key + 1,
                    }),
                    _ when riding => tr('الوجهة'),
                    _ => tr('تسليم {number}', {'number': entry.key + 1}),
                  },
                  child: entry.value.kind == 'PICKUP'
                      ? pin(
                          tayarakInk,
                          riding
                              ? ridePickupIcon
                              : entry.value.parcel
                              ? Icons.inventory_2
                              : Icons.storefront,
                          entry.key == 0 ? 46 : 38,
                        )
                      : pin(
                          successInk,
                          riding
                              ? rideEndIcon
                              : entry.value.returning
                              ? Icons.assignment_return
                              : Icons.home,
                          entry.key == 0 ? 46 : 38,
                        ),
                ),
              ),
          ],
        ),
        if (here != null)
          MovingMarker(
            at: here,
            size: 48,
            // [placed] already says what is a move.
            stillWithin: RiderMap.samePlace,
            over: RiderMap.pace,
            child: AnimatedRotation(
              turns: arrowTurns,
              duration: MediaQuery.disableAnimationsOf(context)
                  ? Duration.zero
                  : const Duration(milliseconds: 400),
              child: pin(
                placeOld ? tayarakField : mapRiderBlue,
                Icons.navigation,
                48,
              ),
            ),
          ),
        if (!basemapEnabled)
          Positioned(
            left: 72,
            bottom: 8,
            right: 72,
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

  Widget custodyButton(String? vendor) => bigButton(
    tr('استلام البضاعة من المحل'),
    icon: Icons.fact_check_outlined,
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
  );
}

/// What a Rider often needs to tell a customer beyond the package's own replies.
List<String> riderToCustomerReplies() => [tr('مش لاقي العنوان')];

/// What lies on the trip's map: the card on top, as high as it needs, and the round buttons in what is left under it at
/// the end side, so they never cover the card's own buttons.
class OverMap extends MultiChildLayoutDelegate {
  OverMap(this.direction);
  static const card = 'card', buttons = 'buttons';
  final TextDirection direction;
  @override
  void performLayout(Size size) {
    final top = layoutChild(card, BoxConstraints.tightFor(width: size.width));
    positionChild(card, Offset.zero);
    final own = layoutChild(
      buttons,
      BoxConstraints(
        maxWidth: size.width,
        // One button's height at the least.
        maxHeight: max(52, size.height - top.height - 8),
      ),
    );
    positionChild(
      buttons,
      Offset(
        direction == TextDirection.rtl ? 0 : size.width - own.width,
        size.height - own.height,
      ),
    );
  }

  @override
  bool shouldRelayout(OverMap old) => direction != old.direction;
}
