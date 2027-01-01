/// Following a personal ride (docs/production/PERSONAL_RIDE.md): the map on the whole screen and one sheet over its foot,
/// from the search for a Rider to the stars at the end. Every stage answers one question first, in the title of the
/// sheet: who is coming, when, and then how the trip was.
///
/// Everything is what the service said (`TayarakApi.ride`, read every few seconds). The time is an estimate and is said
/// to be one; an answer that grew old loses its time and its Rider turns grey. Only the road on the map has a call of its
/// own (`rideLine`), and the page is whole without it.
library;

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/road_ahead.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/ride_price.dart' show fareSteps;
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart'
    show FollowMap, FollowReads, OrderTrackingView, agoText;
import 'package:tayarak_api/ui.dart';

import 'customer_design.dart' show RoundIconButton;
import 'map_tiles.dart';
import 'ride_frame.dart';

/// Opens the page that asks for a ride in place of [page]: for the trip of [same], or for a new one.
typedef RideAgain = void Function(BuildContext page, {CustomerRide? same});

/// How far along its line the vehicle stands. The last two minutes have the last fifth of the line, so the part where the
/// customer gets up is easy to see. It never reaches the end by itself: only the Rider says that they are there.
double rideShare({required Duration gone, required Duration left}) {
  const close = Duration(minutes: 2);
  double part(Duration a, Duration b) =>
      b <= Duration.zero ? 0 : a.inMilliseconds / b.inMilliseconds;
  final all = gone + left;
  final share = left <= Duration.zero
      ? 1.0
      : all <= close
      ? part(gone, all)
      : left > close
      ? .8 * part(gone, all - close)
      : 1 - .2 * part(left, close);
  return share.clamp(.04, .96);
}

class CustomerRideScreen extends StatefulWidget {
  const CustomerRideScreen({
    super.key,
    required this.api,
    required this.rideId,
    this.showMap,
    this.fromHere = false,
    this.onAgain,
    this.clock = serviceNow,
  });
  final TayarakApi api;
  final String rideId;

  /// Whether to draw the map; by default only when the build has a basemap.
  final bool? showMap;

  /// The ride was asked for from where the phone was, so its start is called that and not "a place on the map".
  final bool fromHere;

  /// Without it the page has no button for another ride.
  final RideAgain? onAgain;

  /// The service's clock: the times in its answers are its own, and the phone's clock may be wrong.
  final DateTime Function() clock;
  @override
  State<CustomerRideScreen> createState() => _CustomerRideScreenState();
}

class _CustomerRideScreenState extends State<CustomerRideScreen> {
  CustomerRide? ride;

  /// What the service refused, or why there is no ride to show.
  String? error;

  /// The last read got no answer at all.
  bool lost = false;
  bool loading = false, working = false;
  late final FollowReads reads;
  String? cancelKey;

  /// One key for each price sent or taken, kept until the service answers.
  final keys = <String, String>{};
  late final String? actor = widget.api.identity?.id;
  late final int revision = widget.api.sessionRevision;

  /// When the service last answered, and when the Rider was last where the map showed them.
  DateTime? readAt, placeAt;

  /// The higher price the customer is looking at; nobody is told before they press the button under it.
  int? offer;

  /// How much of the sheet is open: 0 its title, 1 what the stage needs, 2 also the whole trip.
  int level = 1;

  /// Pressed again, the round button brings the map back once more.
  int centred = 0;

  /// The road on the map, the stage it is for, when it was asked for, and whether the service was asked at all.
  List<LatLng>? road;
  String? roadFor;
  DateTime? roadAt;
  bool roadAsked = false, drawing = false;

  /// How far the vehicle is on its line, and for which stage. A later estimate never moves it back.
  double share = .04;
  String? shareFor;

  bool get maps => widget.showMap ?? basemapEnabled;

  /// The last answer is too old to say where the Rider is or when they arrive.
  bool get old =>
      readAt != null &&
      widget.clock().difference(readAt!) >= OrderTrackingView.keepFor;

  bool get sameSession =>
      widget.api.authenticated &&
      widget.api.identity?.id == actor &&
      widget.api.sessionRevision == revision;

  @override
  void initState() {
    super.initState();
    reads = FollowReads(this, read);
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  @override
  void dispose() {
    reads.dispose();
    super.dispose();
  }

  // ---- Reading ----

  Future<void> load() => reads.now();

  Future<Duration?> read(bool _) async {
    if (!mounted) return null;
    if (!sameSession) {
      setState(() {
        ride = null;
        error = tr('الجلسة اتغيّرت. افتح المشوار تاني.');
      });
      return null;
    }
    setState(() => loading = true);
    try {
      final result = await widget.api.ride(widget.rideId);
      if (!mounted) return null;
      final was = ride;
      readAt = widget.clock();
      placeAt =
          result.riderPositionAt ??
          (was?.riderName == result.riderName ? placeAt : null);
      setState(() {
        ride = result;
        error = null;
        lost = false;
        if (result.stage != 'SEARCHING' ||
            (offer ?? 0) <= result.farePiasters ||
            (offer ?? 0) > (result.maxFarePiasters ?? 0)) {
          offer = null;
        }
        // Something to read or to answer: a sheet that was put away comes back.
        if (was?.stage != result.stage ||
            was!.prices.isEmpty && result.prices.isNotEmpty) {
          level = math.max(1, level);
        }
        move(result);
      });
      draw(result);
      if (was != null && was.stage != result.stage) {
        // A new stage is said aloud once and felt, so the customer need not stare at the screen.
        HapticFeedback.mediumImpact();
      }
      return result.open ? FollowReads.pace(result.pollAfter) : null;
    } catch (e) {
      if (!mounted) return null;
      final gone =
          e is ApiException && const [401, 403, 404].contains(e.status);
      setState(() {
        // An old position must not stay on screen as if it were still true.
        if (gone) ride = null;
        lost = e is! ApiException || e.status == 0;
        error = lost && ride != null
            ? null
            : e is ApiException
            ? e.message
            : tr('مفيش اتصال. هنحاول تاني لوحدنا.');
      });
      return gone || ride?.open == false ? null : FollowReads.after(e);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  void move(CustomerRide value) {
    if (shareFor != value.stage) {
      shareFor = value.stage;
      share = .04;
    }
    final since = value.stage == 'STARTED' ? value.startedAt : value.acceptedAt,
        arrival = value.etaAt;
    if (since == null || arrival == null) return;
    final now = widget.clock();
    share = math.max(
      share,
      rideShare(gone: now.difference(since), left: arrival.difference(now)),
    );
  }

  /// Asks for the road once for each stage, and again only when the Rider took another one. Never often: it may cost the
  /// service money.
  Future<void> draw(CustomerRide value) async {
    if (!maps) return;
    final stage = value.stage;
    if (roadFor != stage) {
      road = roadAt = null;
      roadAsked = false;
      roadFor = stage;
    }
    final at = _at(value.riderPosition);
    if (drawing ||
        !(stage == 'ASSIGNED' && at != null ||
            stage == 'STARTED' ||
            stage == 'COMPLETED')) {
      return;
    }
    if (road != null && (at == null || !roadAhead(road!, at).left)) return;
    final now = widget.clock();
    final again = Duration(seconds: road == null ? 60 : 20);
    if (roadAt != null && now.difference(roadAt!) < again) return;
    roadAt = now;
    drawing = true;
    final line = await widget.api.rideLine(value.id);
    drawing = false;
    if (!mounted || roadFor != stage) return;
    setState(() {
      roadAsked = true;
      road = line == null
          ? null
          : [for (final at in line) LatLng(at.latitude, at.longitude)];
    });
  }

  // ---- What the customer does ----

  /// Sends an answer about the price once, says what the service refused, and shows the ride as it is now.
  Future<void> settle(
    String step,
    Future<void> Function(String key) call,
  ) async {
    if (working) return;
    setState(() {
      working = true;
      error = null;
    });
    String? refused;
    try {
      await call(keys[step] ??= mutationKey());
      keys.remove(step);
    } on ApiException catch (e) {
      if (e.status >= 400 && e.status < 500) keys.remove(step);
      refused = e.message;
    } catch (_) {
      refused = tr('مفيش اتصال. جرّب تاني.');
    } finally {
      if (mounted) setState(() => working = false);
    }
    await load();
    // Reading the ride again clears the error line; the refusal is what the customer needs to see.
    if (mounted && refused != null) setState(() => error = refused);
  }

  Future<void> cancel() async {
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(tr('تلغي المشوار؟')),
        content: Text(
          ride?.stage == 'SEARCHING'
              ? tr('الإلغاء دلوقتي من غير أي رسوم.')
              : tr(
                  'المندوب في طريقه ليك. الإلغاء دلوقتي من غير رسوم، بس بلاش لو مش ضروري.',
                ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('خلّي المشوار')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('إلغاء المشوار')),
          ),
        ],
      ),
    );
    if (agreed != true || !mounted || working) return;
    String? refused;
    setState(() => working = true);
    try {
      await widget.api.cancelRide(widget.rideId, cancelKey ??= mutationKey());
    } on ApiException catch (e) {
      refused = e.status == 409
          ? tr('المشوار بدأ أو خلص خلاص، فمش هينفع يتلغي من هنا.')
          : e.message;
    } catch (_) {
      refused = tr('مفيش اتصال. جرّب تاني.');
    } finally {
      if (mounted) setState(() => working = false);
    }
    await load();
    if (mounted && refused != null) setState(() => error = refused);
  }

  Future<void> open(Widget page, {RouteSettings? settings}) =>
      Navigator.push<void>(
        context,
        MaterialPageRoute(settings: settings, builder: (_) => page),
      );

  void chat(CustomerRide value) => open(
    ChatScreen(
      api: widget.api,
      orderId: value.id,
      channel: 'rider',
      title: tr('المندوب'),
    ),
    settings: chatRouteSettings,
  );

  /// A pull down folds the sheet and a pull up opens more of it. Pressing the handle goes round.
  void pull(bool? down) => setState(
    () => level = switch (down) {
      true => math.max(0, level - 1),
      false => math.min(2, level + 1),
      null => (level + 1) % 3,
    },
  );

  // ---- The page ----

  @override
  Widget build(BuildContext context) => OwnsFoot(child: _page());

  Widget _page() {
    final value = ride, title = tr('مشوارك');
    if (value == null) {
      return Scaffold(
        body: Column(
          children: [
            RideHeader(title),
            Expanded(
              child: error == null
                  ? const Center(child: CircularProgressIndicator())
                  : Align(
                      alignment: Alignment.topCenter,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: Notice(
                          error!,
                          tone: Tone.warning,
                          action: Align(
                            alignment: AlignmentDirectional.centerStart,
                            child: TextButton(
                              onPressed: loading ? null : load,
                              child: Text(tr('جرّب تاني')),
                            ),
                          ),
                        ),
                      ),
                    ),
            ),
          ],
        ),
      );
    }
    final warning = _warning(value);
    if (!maps) {
      return Scaffold(
        appBar: AppBar(
          title: Text(title),
          actions: [
            IconButton(
              tooltip: tr('تحديث'),
              onPressed: loading ? null : load,
              icon: const Icon(Icons.refresh),
            ),
          ],
        ),
        body: PageBody(
          onRefresh: load,
          children: [
            if (warning case (_, final words)?)
              Notice(words, tone: Tone.warning),
            _heading(value),
            const SizedBox(height: 10),
            ..._content(value, whole: true, small: false),
          ],
        ),
      );
    }
    // With a screen reader there is no pull, so nothing is put away.
    final shown = MediaQuery.accessibleNavigationOf(context) ? 2 : level;
    final searching = value.stage == 'SEARCHING' && value.prices.isEmpty;
    // A low screen or large text leaves the map too little room for more than itself.
    final small = _large || MediaQuery.sizeOf(context).height < 700;
    final over = !_large && MediaQuery.sizeOf(context).height >= 560;
    return Scaffold(
      body: RideOverMap(
        title: title,
        heading: _heading(value),
        folded: shown == 0,
        onPull: pull,
        notice: switch (warning) {
          (final icon, final words) when over => _MapNotice(icon, words),
          _ => null,
        },
        button: searching || _inHand(value)
            ? RoundIconButton(
                icon: Icons.my_location,
                tooltip: value.riderPosition == null
                    ? tr('رجّع الخريطة للمشوار كله')
                    : tr('رجّع الخريطة للمندوب'),
                onPicture: true,
                onPressed: () => setState(() => centred++),
              )
            : null,
        map: (covered) => _map(value, covered),
        children: [
          if (warning case (_, final words)? when !over)
            Notice(words, tone: Tone.warning),
          ..._content(value, whole: shown == 2, small: small),
        ],
      ),
    );
  }

  static bool _inHand(CustomerRide value) =>
      const ['ASSIGNED', 'ARRIVED', 'STARTED'].contains(value.stage);

  /// On the way to the destination, or there.
  static bool _leaving(CustomerRide value) =>
      value.stage == 'STARTED' || value.stage == 'COMPLETED';

  static LatLng? _at(Coordinate? place) =>
      place == null ? null : LatLng(place.latitude, place.longitude);

  static LatLng _spot(RidePoint point) =>
      LatLng(point.latitude, point.longitude);

  /// Why what the page shows of the Rider may not be true any more.
  (IconData, String)? _warning(CustomerRide value) {
    if (!value.open) return null;
    final missed = value.stage == 'ASSIGNED' || value.stage == 'STARTED';
    final ago = placeAt == null ? null : agoText(placeAt!, widget.clock());
    if (lost) {
      return (
        Icons.wifi_off,
        old && ago != null && missed
            ? tr('مفيش نت. ده آخر مكان للمندوب {ago}، وبنحاول نتصل تاني.', {
                'ago': ago,
              })
            : tr('مفيش نت. بنحاول نتصل تاني.'),
      );
    }
    // Without a map there is no place on the page to doubt.
    if (!maps || !missed || !old && value.riderPosition != null) return null;
    return (
      Icons.location_off_outlined,
      [
        tr('مكان المندوب مش متحدّث دلوقتي. المشوار لسه معاه.'),
        if (ago != null) tr('آخر مرة {ago}.', {'ago': ago}),
      ].join(' '),
    );
  }

  /// Minutes until the Rider arrives, at least one: a Rider who is a little late is still about to arrive.
  String? _minutes(CustomerRide value) {
    final arrival = old ? null : value.etaAt;
    if (arrival == null) return null;
    final seconds = arrival.difference(widget.clock()).inSeconds;
    return minutesText((seconds / 60).ceil().clamp(1, 9999));
  }

  /// What is happening now: one line to read at a glance, and one that says what to do or what to expect.
  (String, String) _words(CustomerRide value) {
    final minutes = _minutes(value), prices = value.prices.length;
    return switch (value.stage) {
      'SEARCHING' when prices > 0 => (
        counted(
          prices,
          one: tr('مندوب عرض سعر'),
          two: tr('مندوبين عرضوا سعر'),
          few: tr('{n} مناديب عرضوا سعر', {'n': prices}),
          many: tr('{n} مندوب عرضوا سعر', {'n': prices}),
        ),
        tr('اختار واحد، أو استنى حد يقبل سعرك.'),
      ),
      'SEARCHING' when value.searchSlow => (
        tr('لسه بندوّر لك'),
        _higher(value).isEmpty
            ? tr('البحث طوّل شوية، ولسه بنحاول.')
            : tr('البحث طوّل شوية. ممكن سعر أعلى يجيب مندوب أسرع.'),
      ),
      'SEARCHING' => (
        tr('بندوّر لك على مندوب'),
        tr('بنعرض طلبك على المناديب القريبين منك.'),
      ),
      'ASSIGNED' =>
        minutes == null
            ? (
                tr('المندوب جايلك'),
                lost
                    ? tr('المشوار لسه معاه. الوقت هيرجع مع النت.')
                    : tr('استناه عند نقطة الركوب. هنبعتلك إشعار أول ما يوصل.'),
              )
            : (
                tr('جايلك في {time}', {'time': minutes}),
                tr('الوقت تقريبي. هنبعتلك إشعار أول ما يوصل.'),
              ),
      'ARRIVED' => (
        tr('المندوب وصل ومستنيك'),
        tr('روح لنقطة الركوب، وهو هيبدأ المشوار لما تركب.'),
      ),
      'STARTED' =>
        minutes == null
            ? (
                tr('في الطريق للوجهة'),
                lost ? tr('الوقت هيرجع مع النت.') : tr('رحلة سعيدة.'),
              )
            : (
                tr('هتوصل في {time}', {'time': minutes}),
                tr('الوقت تقريبي حسب الطريق.'),
              ),
      'COMPLETED' => (tr('وصلت بالسلامة'), tr('شكرًا إنك اخترت طيارك.')),
      _ when value.cancelledBy == 'SYSTEM' => (
        tr('ملقيناش مندوب دلوقتي'),
        tr(
          'المشوار اتقفل ومدفعتش حاجة. جرّب تاني بسعر أعلى شوية، أو بوسيلة تانية.',
        ),
      ),
      _ => (
        tr('المشوار اتلغى'),
        switch (value.cancelledBy) {
          'CUSTOMER' => tr('إنت لغيت المشوار. مفيش أي رسوم.'),
          'RIDER' => tr('المندوب قفل المشوار لأنه ملقاكش عند نقطة الركوب.'),
          _ => tr('خدمة العملاء لغت المشوار. مفيش أي رسوم.'),
        },
      ),
    };
  }

  /// A screen reader says it again when it changes.
  Widget _heading(CustomerRide value) {
    final (title, about) = _words(value);
    final good = value.stage == 'ARRIVED' || value.stage == 'COMPLETED';
    return Semantics(
      container: true,
      liveRegion: true,
      child: SizedBox(
        width: double.infinity,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Semantics(
              header: true,
              child: Text(
                title,
                // Large already, so it grows less than the words under it.
                textScaler: MediaQuery.textScalerOf(context)
                    .clamp(maxScaleFactor: 1.4),
                style: TextStyle(
                  fontSize: 24,
                  height: 1.35,
                  fontWeight: FontWeight.w900,
                  color: good ? successInk : tayarakInk,
                ),
              ),
            ),
            Text(
              about,
              style: const TextStyle(
                fontSize: 14,
                height: 1.5,
                color: tayarakMuted,
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// The sheet under its title. [whole] adds the trip in full; a [small] phone leaves it out until it is asked for.
  List<Widget> _content(
    CustomerRide value, {
    required bool whole,
    required bool small,
  }) {
    final stage = value.stage, moving = _inHand(value);
    final done = stage == 'COMPLETED', again = widget.onAgain;
    final nobody = stage == 'CANCELLED' && value.cancelledBy == 'SYSTEM';
    const apart = SizedBox(height: 14);
    return [
      if (working) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
      if (error != null) Notice(error!, tone: Tone.warning),
      if (value.prices.isEmpty &&
          (stage == 'SEARCHING' || moving || done && !small))
        RideJourney(
          vehicle: value.riderVehicle ?? value.vehicleType,
          seeking: stage == 'SEARCHING',
          arrived: stage == 'ARRIVED' || done,
          toEnd: stage == 'STARTED' || done,
          share: share,
        ),
      for (final (index, price) in value.prices.indexed) ...[
        if (index > 0) const Divider(height: 1),
        RidePriceRow(
          key: ValueKey('price-${price.offerId}'),
          price: price,
          // Marked only where there is something to choose between, and only one of them.
          cheapest:
              value.prices.length > 1 && price == _least((p) => p.farePiasters),
          fastest:
              value.prices.length > 1 &&
              price == _least((p) => p.pickupSeconds),
          onChoose: working
              ? null
              : () => settle(
                  'choose:${price.offerId}:${price.farePiasters}',
                  (key) => widget.api.chooseRidePrice(value.id, price, key),
                ),
        ),
      ],
      if (stage == 'SEARCHING' && value.maxFarePiasters != null)
        ..._price(value),
      if (moving && value.riderName != null) ...[
        _who(value),
        const SizedBox(height: 12),
      ],
      if (done) ...[
        _paid(value),
        RideStars(
          key: const ValueKey('stars'),
          api: widget.api,
          rideId: value.id,
          name: _first(value.riderName),
        ),
      ],
      if (whole ||
          moving && !small ||
          stage == 'SEARCHING' && value.maxFarePiasters == null ||
          stage == 'CANCELLED' && !nobody) ...[
        if (stage == 'SEARCHING' || done) apart,
        _trip(value, whole: whole),
      ],
      if (whole && value.code.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text(
            [
              tr('مشوار {code}', {'code': isolate('#${value.code}')}),
              if (value.createdAt case final at?) cairoMoment(at),
            ].join(' • '),
            textAlign: TextAlign.center,
            style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
          ),
        ),
      if (value.canCancel)
        _quiet(
          strong: tr('إلغاء المشوار'),
          after: tr('من غير رسوم'),
          onPressed: working ? null : cancel,
        ),
      if (stage == 'STARTED')
        _quiet(
          before: tr('في مشكلة؟'),
          strong: tr('كلّم الدعم'),
          onPressed: () => open(
            SupportRequestScreen(
              api: widget.api,
              orderId: value.id,
              initialTopic: 'OTHER',
            ),
          ),
        ),
      if (!value.open && again != null) ...[
        apart,
        nobody
            ? FilledButton(
                onPressed: () => again(context, same: value),
                child: Text(tr('جرّب تاني')),
              )
            : OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: tayarakInk,
                  side: const BorderSide(color: tayarakField),
                ),
                onPressed: () => again(context),
                child: Text(tr('اطلب مشوار تاني')),
              ),
      ],
    ];
  }

  RidePrice _least(int Function(RidePrice) of) =>
      ride!.prices.reduce((a, b) => of(b) < of(a) ? b : a);

  static String _first(String? name) =>
      (name ?? '').trim().split(RegExp(r'\s+')).first;

  bool get _large => MediaQuery.textScalerOf(context).scale(10) > 13;

  List<int> _higher(CustomerRide value) => value.maxFarePiasters == null
      ? const []
      : fareSteps(
          min: value.farePiasters + 1,
          max: value.maxFarePiasters!,
          also: value.farePiasters,
        );

  /// The customer's own price while nobody took it. «+» only shows a higher one; the button under it sends it.
  List<Widget> _price(CustomerRide value) {
    final higher = _higher(value), shown = offer ?? value.farePiasters;
    final moved = shown != value.farePiasters;
    final about = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          tr('سعرك'),
          style: const TextStyle(
            fontSize: 15.5,
            height: 1.4,
            fontWeight: FontWeight.w800,
          ),
        ),
        Text(
          moved
              ? tr('كان {fare}', {'fare': ridePounds(value.farePiasters)})
              : higher.isEmpty
              ? tr('ده أعلى سعر للمشوار')
              : value.prices.isEmpty
              ? tr('زوّده لو مستعجل')
              : tr('لسه بنعرضه'),
          style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
        ),
      ],
    );
    final stepper = RideFareStepper(
      fares: [
        value.farePiasters,
        ...higher.where((f) => f > value.farePiasters),
      ],
      value: shown,
      onChanged: working
          ? null
          : (next) => setState(
              () => offer = next == value.farePiasters ? null : next,
            ),
    );
    return [
      const SizedBox(height: 4),
      DecoratedBox(
        decoration: BoxDecoration(
          color: tayarakRedSoft,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 8, 6, 8),
          child: _large
              ? Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  children: [about, stepper],
                )
              : Row(
                  children: [
                    Expanded(child: about),
                    const SizedBox(width: 8),
                    stepper,
                  ],
                ),
        ),
      ),
      if (moved) ...[
        const SizedBox(height: 12),
        FilledButton(
          onPressed: working
              ? null
              : () => settle(
                  'raise:$shown',
                  (key) => widget.api.raiseRideFare(value.id, shown, key),
                ),
          child: Text(tr('اعرض {fare}', {'fare': ridePounds(shown)})),
        ),
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text(
            tr('هيوصل لكل المناديب القريبين، ومش هينفع تقلله بعدها.'),
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
          ),
        ),
      ],
    ];
  }

  Widget _who(CustomerRide value) {
    final name = value.riderName!, here = value.stage == 'ARRIVED';
    final about = Row(
      children: [
        RideLetter(name),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                isolate(name),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 16,
                  height: 1.4,
                  fontWeight: FontWeight.w800,
                ),
              ),
              Text(
                tr('مندوب، {vehicle}', {
                  'vehicle': rideVehicleLabel(
                    value.riderVehicle ?? value.vehicleType,
                  ),
                }),
                style: const TextStyle(fontSize: 13, color: tayarakMuted),
              ),
            ],
          ),
        ),
      ],
    );
    if (!value.chatAvailable) return about;
    final talk = Tooltip(
      message: tr('كلّم المندوب'),
      child: FilledButton.icon(
        // The one thing to do while they look for each other.
        style: _pill(strong: here),
        onPressed: () => chat(value),
        icon: const Icon(Icons.chat_bubble_outline, size: 20),
        label: Text(tr('كلّمه')),
      ),
    );
    return _large
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [about, const SizedBox(height: 8), talk],
          )
        : Row(
            children: [
              Expanded(child: about),
              const SizedBox(width: 10),
              talk,
            ],
          );
  }

  String _place(RidePoint point, {required bool whole}) =>
      point.text != RidePoint.pinOnly
      ? whole
            ? point.text
            : placeWords(point.text).$1
      // Two places that were only marked are told apart by what they are.
      : point == ride!.pickup
      // Once they ride they are somewhere else.
      ? widget.fromHere && !_leaving(ride!)
            ? tr('مكانك الحالي')
            : tr('نقطة الركوب')
      : tr('الوجهة');

  Widget _trip(CustomerRide value, {required bool whole}) {
    Widget place(String label, RidePoint point, Color color, double radius) {
      final name = _place(point, whole: whole);
      return Semantics(
        label: '$label: $name',
        excludeSemantics: true,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: EdgeInsets.only(
                top: MediaQuery.textScalerOf(context).scale(14) * .75 - 6,
              ),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: color,
                  borderRadius: BorderRadius.circular(radius),
                ),
                child: const SizedBox.square(dimension: 12),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                isolate(name),
                maxLines: whole ? 4 : 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 14,
                  height: 1.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
        ),
      );
    }

    final places = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        place(tr('من فين؟'), value.pickup, rideStart, 6),
        const Padding(
          padding: EdgeInsetsDirectional.only(start: 5),
          child: Align(
            alignment: AlignmentDirectional.centerStart,
            child: _Dots(),
          ),
        ),
        place(tr('على فين؟'), value.destination, rideEnd, 4),
      ],
    );
    // One amount at a time: while it can be raised, and once it is paid, it stands in a box of its own.
    final apart =
        value.stage == 'COMPLETED' ||
        value.stage == 'SEARCHING' && value.maxFarePiasters != null;
    final cash = MergeSemantics(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          FittedBox(fit: BoxFit.scaleDown, child: RideFare(value.farePiasters)),
          Text(
            switch (value.stage) {
              'CANCELLED' => tr('ما اتدفعش'),
              _ => tr('كاش في الآخر'),
            },
            style: const TextStyle(
              fontSize: 12,
              height: 1.4,
              color: tayarakMuted,
            ),
          ),
        ],
      ),
    );
    return DecoratedBox(
      decoration: BoxDecoration(
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        child: apart
            ? places
            : _large
            ? Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [places, const Divider(height: 20), cash],
              )
            : Row(
                children: [
                  Expanded(child: places),
                  const SizedBox(width: 12),
                  DecoratedBox(
                    decoration: const BoxDecoration(
                      border: BorderDirectional(
                        start: BorderSide(color: tayarakLine, width: 1.5),
                      ),
                    ),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 124),
                      child: Padding(
                        padding: const EdgeInsetsDirectional.only(start: 14),
                        child: cash,
                      ),
                    ),
                  ),
                ],
              ),
      ),
    );
  }

  Widget _paid(CustomerRide value) => MergeSemantics(
    child: DecoratedBox(
      decoration: BoxDecoration(
        color: successSoft,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 12,
          children: [
            Text(
              tr('دفعت كاش للمندوب'),
              style: const TextStyle(
                color: successInk,
                fontWeight: FontWeight.w700,
              ),
            ),
            RideFare(value.farePiasters, color: successInk),
          ],
        ),
      ),
    ),
  );

  /// A way out that is there without asking for attention.
  Widget _quiet({
    String? before,
    required String strong,
    String? after,
    required VoidCallback? onPressed,
  }) {
    const soft = TextStyle(color: tayarakMuted);
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: TextButton(
        onPressed: onPressed,
        style: TextButton.styleFrom(
          minimumSize: const Size(0, 48),
          foregroundColor: tayarakInk,
        ),
        child: Text.rich(
          TextSpan(
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
            children: [
              if (before != null) TextSpan(text: '$before ', style: soft),
              TextSpan(text: strong),
              if (after != null) TextSpan(text: ' $after', style: soft),
            ],
          ),
          textAlign: TextAlign.center,
        ),
      ),
    );
  }

  // ---- The map ----

  Widget _map(CustomerRide value, EdgeInsets covered) {
    final from = _spot(value.pickup), to = _spot(value.destination);
    final rider = _inHand(value) ? _at(value.riderPosition) : null;
    final stage = value.stage, size = MediaQuery.sizeOf(context);
    final leaving = _leaving(value);
    // The place that matters now has its name beside it, on the side away from what else is on the map.
    final named = leaving ? to : from;
    final other = rider ?? (leaving ? from : null);
    final above = other == null || named.latitude >= other.latitude;
    final names = size.height - covered.vertical >= 180;
    final place = leaving ? value.destination : value.pickup;
    return FollowMap(
      rider: rider,
      vehicle: value.riderVehicle ?? value.vehicleType,
      stale: old,
      stage: (stage, from, to, centred),
      ahead: [if (leaving && rider == null) from, named],
      road: road,
      // The whole way, until the last two minutes: then the map comes close to where they meet.
      behind: share < .8,
      dashed: roadAsked && road == null,
      controls: false,
      covered: covered,
      // The name stands over its place or under it, and the round button in the corner hides nothing.
      room: EdgeInsetsDirectional.only(
        top: names && above ? 40 : 0,
        bottom: names && !above ? 30 : 0,
        end: _inHand(value) ? 36 : 0,
      ).resolve(Directionality.of(context)),
      pins: [
        if (stage == 'SEARCHING')
          Marker(
            point: from,
            width: _Radar.size,
            height: _Radar.size,
            child: const IgnorePointer(child: _Radar()),
          ),
        rideDot(from, rideStart),
        if (leaving) rideDot(to, rideEnd),
        if (names)
          rideName(
            named,
            above: above,
            // Side by side there is room on neither side.
            side: other == null || stage == 'ARRIVED'
                ? 0
                : (named.longitude <= other.longitude ? 1 : -1),
            width: size.width,
            icon: leaving ? Icons.outlined_flag : Icons.person_outline,
            color: leaving ? rideEnd : rideStart,
            label: switch (stage) {
              'STARTED' => tr('رايح'),
              'COMPLETED' => tr('وصلت هنا'),
              'CANCELLED' => tr('كنت هتركب من'),
              _ => tr('هتركب من'),
            },
            name: place.text != RidePoint.pinOnly
                ? place.text
                : !leaving && widget.fromHere
                ? tr('مكانك الحالي')
                : tr('المكان اللي حددته'),
            onTap: null,
          ),
      ],
    );
  }
}

ButtonStyle _pill({bool strong = false, double side = 16}) =>
    FilledButton.styleFrom(
      minimumSize: const Size(0, 48),
      padding: EdgeInsets.symmetric(horizontal: side),
      backgroundColor: strong ? tayarakRed : tayarakRedSoft,
      foregroundColor: strong ? Colors.white : tayarakDeepRed,
      shape: const StadiumBorder(),
    );

/// A word about the map, lying on it.
class _MapNotice extends StatelessWidget {
  const _MapNotice(this.icon, this.words);
  final IconData icon;
  final String words;
  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    container: true,
    child: Material(
      color: warningSoft,
      elevation: 3,
      shadowColor: const Color(0x66000000),
      borderRadius: BorderRadius.circular(16),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Row(
          children: [
            Icon(icon, size: 22, color: warningInk),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                words,
                style: const TextStyle(
                  color: warningInk,
                  fontSize: 13.5,
                  height: 1.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// The three dots between the two places of a trip.
class _Dots extends StatelessWidget {
  const _Dots();
  static const _dot = Padding(
    padding: EdgeInsets.symmetric(vertical: 1),
    child: DecoratedBox(
      decoration: BoxDecoration(color: tayarakField, shape: BoxShape.circle),
      child: SizedBox.square(dimension: 2),
    ),
  );
  @override
  Widget build(BuildContext context) =>
      const Column(children: [_dot, _dot, _dot]);
}

/// Someone without a picture: the first letter of their name.
class RideLetter extends StatelessWidget {
  const RideLetter(this.name, {super.key, this.size = 48});
  final String name;
  final double size;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: CircleAvatar(
      radius: size / 2,
      backgroundColor: tayarakTint,
      child: name.trim().isEmpty
          ? Icon(Icons.person_outline, size: size * .5, color: tayarakInk)
          : Text(
              name.trim().characters.first.toUpperCase(),
              textScaler: TextScaler.noScaling,
              style: TextStyle(
                fontSize: size * .42,
                fontWeight: FontWeight.w800,
                color: tayarakInk,
              ),
            ),
    ),
  );
}

/// One Rider's price for the ride, in one row: who, how good, how soon and how much. The button is the agreement.
class RidePriceRow extends StatelessWidget {
  const RidePriceRow({
    super.key,
    required this.price,
    required this.cheapest,
    required this.fastest,
    required this.onChoose,
  });
  final RidePrice price;
  final bool cheapest, fastest;
  final VoidCallback? onChoose;
  @override
  Widget build(BuildContext context) {
    final large = MediaQuery.textScalerOf(context).scale(10) > 12;
    final narrow = MediaQuery.sizeOf(context).width < 340;
    final time = tr('يوصلك في {time}', {
      'time': minutesText((price.pickupSeconds / 60).ceil().clamp(1, 9999)),
    });
    final fare = ridePounds(price.farePiasters);
    final who = Row(
      children: [
        // On the narrowest phones the name needs the room more than its first letter does.
        if (!narrow) ...[
          RideLetter(price.riderName, size: 42),
          const SizedBox(width: 10),
        ],
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Flexible(
                    child: Text(
                      isolate(price.riderName),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 15.5,
                        height: 1.4,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  if (price.rating case final stars?) ...[
                    const SizedBox(width: 6),
                    const Star(size: 14),
                    const SizedBox(width: 2),
                    Text(
                      stars.toStringAsFixed(1),
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ],
              ),
              Text.rich(
                TextSpan(
                  children: [
                    if (fastest)
                      const WidgetSpan(
                        alignment: PlaceholderAlignment.middle,
                        child: Icon(Icons.bolt, size: 16, color: successInk),
                      ),
                    TextSpan(text: time),
                  ],
                ),
                style: TextStyle(
                  fontSize: 13,
                  height: 1.5,
                  color: fastest ? successInk : tayarakMuted,
                  fontWeight: fastest ? FontWeight.w700 : null,
                ),
              ),
            ],
          ),
        ),
      ],
    );
    final cost = Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        RideFare(price.farePiasters, color: cheapest ? successInk : tayarakInk),
        if (cheapest)
          Text(
            tr('الأرخص'),
            style: const TextStyle(
              fontSize: 12,
              height: 1.3,
              color: successInk,
              fontWeight: FontWeight.w700,
            ),
          ),
      ],
    );
    final about = Semantics(
      container: true,
      label: [
        price.riderName,
        price.rating == null
            ? tr('لسه من غير تقييم')
            : tr('تقييمه {stars} من 5', {'stars': price.rating}),
        time,
        fare,
        if (fastest) tr('الأسرع'),
        if (cheapest) tr('الأرخص'),
      ].join(', '),
      excludeSemantics: true,
      child: Row(
        children: [
          Expanded(child: who),
          const SizedBox(width: 8),
          if (!large)
            ConstrainedBox(
              constraints: const BoxConstraints(minWidth: 62, maxWidth: 92),
              child: FittedBox(fit: BoxFit.scaleDown, child: cost),
            ),
        ],
      ),
    );
    final choose = Semantics(
      container: true,
      label: tr('وافق على {fare} من {name}', {
        'fare': fare,
        'name': price.riderName,
      }),
      button: true,
      enabled: onChoose != null,
      excludeSemantics: true,
      onTap: onChoose,
      child: FilledButton(
        style: _pill(side: narrow ? 10 : 16),
        onPressed: onChoose,
        child: Text(large ? tr('وافق على {fare}', {'fare': fare}) : tr('وافق')),
      ),
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: large
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [about, const SizedBox(height: 8), choose],
            )
          : Row(
              children: [
                Expanded(child: about),
                const SizedBox(width: 8),
                choose,
              ],
            ),
    );
  }
}

// ---- The line of the ride -------------------------------------------------------------------------------------

/// The whole ride on one line: its vehicle, how far it is, and where it is going. To the customer while the Rider comes,
/// to the flag once they are on the way, green when it is there. The title says the same in words.
class RideJourney extends StatelessWidget {
  const RideJourney({
    super.key,
    required this.vehicle,
    required this.share,
    this.seeking = false,
    this.arrived = false,
    this.toEnd = false,
  });
  final String vehicle;

  /// From 0 to 1, see [rideShare].
  final double share;

  /// No Rider yet: a shadow of the vehicle, and a light that goes out from the customer.
  final bool seeking;
  final bool arrived;

  /// It leads to the destination, not to the customer.
  final bool toEnd;

  static const _high = 62.0, _wide = 72.0;
  static const _grey = ColorFilter.matrix([
    .2126, .7152, .0722, 0, 0, //
    .2126, .7152, .0722, 0, 0, //
    .2126, .7152, .0722, 0, 0, //
    0, 0, 0, 1, 0, //
  ]);

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.disableAnimationsOf(context);
    return ExcludeSemantics(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(2, 4, 2, 14),
        child: SizedBox(
          height: _high,
          child: LayoutBuilder(
            builder: (context, size) => TweenAnimationBuilder<double>(
              tween: Tween(end: seeking ? 0 : (arrived ? 1 : share)),
              duration: still
                  ? Duration.zero
                  : const Duration(milliseconds: 900),
              curve: Curves.easeInOut,
              builder: (context, at, _) => _line(context, size.maxWidth, at),
            ),
          ),
        ),
      ),
    );
  }

  Widget _line(BuildContext context, double width, double at) {
    // The pictures look to the left, which is forward where the page is read from the right.
    final back = Directionality.of(context) == TextDirection.ltr;
    Widget rail(double start, double length, Decoration fill) =>
        PositionedDirectional(
          start: start,
          bottom: 13,
          width: math.max(0, length),
          height: 6,
          child: DecoratedBox(decoration: fill),
        );
    final round = BorderRadius.circular(3);
    Widget picture = Transform.flip(
      flipX: back,
      child: RideVehicle(vehicle, width: _wide, height: 44),
    );
    if (seeking) {
      picture = Opacity(
        opacity: .28,
        child: ColorFiltered(colorFilter: _grey, child: picture),
      );
    }
    return Stack(
      clipBehavior: Clip.none,
      children: [
        rail(
          16,
          width - 32,
          BoxDecoration(color: tayarakLine, borderRadius: round),
        ),
        if (seeking)
          Positioned.fill(
            child: _Breath(
              over: const Duration(milliseconds: 1700),
              reverse: true,
              builder: (_, t) {
                final length = (width - 32) * (.4 + .35 * t);
                return Stack(
                  children: [
                    rail(
                      width - 16 - length,
                      length,
                      BoxDecoration(
                        borderRadius: round,
                        gradient: LinearGradient(
                          begin: AlignmentDirectional.centerEnd,
                          end: AlignmentDirectional.centerStart,
                          colors: [rideStart, rideStart.withValues(alpha: 0)],
                        ),
                      ),
                    ),
                  ],
                );
              },
            ),
          )
        else
          rail(
            16,
            arrived ? width - 32 : 20 + at * (width - 80),
            BoxDecoration(
              color: arrived ? rideStart : tayarakInk,
              borderRadius: round,
            ),
          ),
        if (toEnd)
          PositionedDirectional(
            start: 6,
            bottom: 6,
            child: Container(
              width: 20,
              height: 20,
              padding: const EdgeInsets.all(3),
              decoration: const BoxDecoration(
                color: tayarakSurface,
                shape: BoxShape.circle,
              ),
              child: const DecoratedBox(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.fromBorderSide(
                    BorderSide(color: rideStart, width: 4),
                  ),
                ),
              ),
            ),
          ),
        PositionedDirectional(
          end: -4,
          bottom: -4,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: tayarakSurface,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Padding(
              padding: const EdgeInsets.all(4),
              child: toEnd
                  ? const RideMark(Icons.outlined_flag, rideEnd, size: 32)
                  : const RideMark(Icons.person_outline, rideStart, size: 32),
            ),
          ),
        ),
        PositionedDirectional(
          start: at * (width - 112),
          bottom: 13,
          child: picture,
        ),
      ],
    );
  }
}

/// Something that goes on for as long as the search does. Where the phone asks for no movement it stands still.
class _Breath extends StatefulWidget {
  const _Breath({
    required this.over,
    required this.builder,
    this.reverse = false,
  });
  final Duration over;
  final bool reverse;
  final Widget Function(BuildContext context, double t) builder;
  @override
  State<_Breath> createState() => _BreathState();
}

class _BreathState extends State<_Breath> with SingleTickerProviderStateMixin {
  late final clock = AnimationController(vsync: this, duration: widget.over);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      clock.value = .6;
    } else if (!clock.isAnimating) {
      clock.repeat(reverse: widget.reverse);
    }
  }

  @override
  void dispose() {
    clock.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: clock,
    builder: (context, _) => widget.builder(context, clock.value),
  );
}

/// Rings that leave the customer's place, one after the other: the request is on its way to more Riders. They are not a
/// distance, so none of them has a number.
class _Radar extends StatelessWidget {
  const _Radar();
  static const size = 420.0;
  @override
  Widget build(BuildContext context) => RepaintBoundary(
    child: _Breath(
      over: const Duration(milliseconds: 2600),
      builder: (_, t) => CustomPaint(painter: _RadarPainter(t)),
    ),
  );
}

class _RadarPainter extends CustomPainter {
  const _RadarPainter(this.t);
  final double t;
  static const rings = 4;
  @override
  void paint(Canvas canvas, Size size) {
    final middle = size.center(Offset.zero), widest = size.width / 2;
    for (var i = 0; i < rings; i++) {
      final way = (i + t) / rings;
      // It comes up softly and is gone when it is widest.
      final seen = math.min(way * 6, 1) * (1 - way);
      final radius = 14 + (widest - 14) * way;
      canvas
        ..drawCircle(
          middle,
          radius,
          Paint()..color = rideStart.withValues(alpha: .2 * seen),
        )
        ..drawCircle(
          middle,
          radius,
          Paint()
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1.5
            ..color = rideStart.withValues(alpha: .6 * seen),
        );
    }
  }

  @override
  bool shouldRepaint(_RadarPainter old) => old.t != t;
}

// ---- After the ride -------------------------------------------------------------------------------------------

/// «كان عامل إيه؟»: one press on a star is the whole rating. Words, or another number, are in the page of ratings, which
/// the service allows once more.
class RideStars extends StatefulWidget {
  const RideStars({
    super.key,
    required this.api,
    required this.rideId,
    required this.name,
  });
  final TayarakApi api;
  final String rideId;

  /// The Rider's first name; empty when the service did not say.
  final String name;
  @override
  State<RideStars> createState() => _RideStarsState();
}

class _RideStarsState extends State<RideStars> {
  OrderReviews? reviews;
  bool failed = false, busy = false, thanks = false;
  int chosen = 0;
  String? error;

  /// The same stars keep their key, so a second press after a lost answer never writes twice.
  String? key;
  int keyFor = 0;

  ReviewTarget? get target =>
      reviews?.items.where((one) => one.isRider).firstOrNull;

  @override
  void initState() {
    super.initState();
    read();
  }

  Future<void> read() async {
    try {
      final next = await widget.api.orderReviews(widget.rideId);
      if (mounted) {
        setState(() {
          reviews = next;
          failed = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => failed = true);
    }
  }

  Future<void> rate(int stars) async {
    final to = target;
    if (busy || to == null) return;
    HapticFeedback.selectionClick();
    setState(() {
      chosen = stars;
      busy = true;
      error = null;
    });
    if (keyFor != stars) key = null;
    keyFor = stars;
    String? problem;
    try {
      await widget.api.rate(
        widget.rideId,
        to,
        stars,
        '',
        key ??= mutationKey(),
      );
      thanks = true;
      await read();
    } on ApiException catch (e) {
      problem = e.message;
    } catch (_) {
      problem = tr('مفيش اتصال. جرّب تاني.');
    }
    if (!mounted) return;
    setState(() {
      busy = false;
      error = problem;
      if (problem != null) chosen = 0;
    });
  }

  Future<void> more() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) =>
            ReviewOrderScreen(api: widget.api, orderId: widget.rideId),
      ),
    );
    if (mounted) await read();
  }

  @override
  Widget build(BuildContext context) {
    final to = target, open = reviews?.open ?? false;
    if (failed && reviews == null) {
      // The page of ratings says what is wrong and tries again.
      return Padding(
        padding: const EdgeInsets.only(top: 12),
        child: OutlinedButton(onPressed: more, child: Text(tr('قيّم المندوب'))),
      );
    }
    if (to == null || to.rating == null && !(open && to.canReview)) {
      return const SizedBox.shrink();
    }
    final rated = to.rating, name = isolate(widget.name);
    final ask = widget.name.isEmpty
        ? tr('المشوار كان عامل إيه؟')
        : tr('المشوار مع {name} كان عامل إيه؟', {'name': name});
    final shown = rated ?? chosen;
    return Padding(
      padding: const EdgeInsets.only(top: 14),
      child: Column(
        children: [
          Text(
            rated == null
                ? ask
                : thanks
                ? tr('التقييم اتسجل. شكرًا ليك.')
                : tr('تقييمك للمندوب'),
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 2),
          FittedBox(
            fit: BoxFit.scaleDown,
            child: StarRating(
              value: shown,
              size: rated == null ? 44 : 30,
              label: tr('تقييم {title}: {stars}', {
                'title': tr('المندوب'),
                'stars': shown == 0
                    ? tr('لسه')
                    : tr('{stars} من 5', {'stars': shown}),
              }),
              onChanged: rated == null && !busy ? rate : null,
            ),
          ),
          if (error != null) Notice(error!),
          if (rated != null && open && to.canReview)
            TextButton(onPressed: more, child: Text(tr('زوّد تعليق أو عدّل'))),
        ],
      ),
    );
  }
}
