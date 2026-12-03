import 'package:tayarak_api/delivery_screen.dart';
import 'package:tayarak_api/rider_funding_screen.dart';
import 'package:tayarak_api/beneficiary_receipts_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/rider_custody_screen.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/settlements_screen.dart';
import 'package:tayarak_api/ui.dart';

import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:tayarak_api/tayarak_api.dart';

class ConnectedRider extends StatefulWidget {
  const ConnectedRider({super.key, this.client});
  final TayarakApi? client;
  @override
  State<ConnectedRider> createState() => _ConnectedRiderState();
}

class _ConnectedRiderState extends State<ConnectedRider>
    with WidgetsBindingObserver {
  late final api = widget.client ?? TayarakApi.configured();
  final phone = TextEditingController(), password = TextEditingController();
  final form = GlobalKey<FormState>();
  final map = MapController();

  /// Offers above the map come and go. The key moves the same map down the
  /// page instead of building a second one on the same controller.
  final mapKey = GlobalKey();
  RiderSelf? rider;
  RouteSnapshot? route;
  CustodyCapabilities? custody;
  bool busy = false, autoRefresh = false, foreground = true, panMap = false;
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
    rider = null;
    route = null;
    routeProblem = null;
    custody = null;
    readerRevision = null;
    readerActor = null;
    if (sessionChanged) {
      lastRead = null;
      autoRefresh = false;
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      if (readerRevision != null && !currentReader) {
        setState(() => clearPrivate(sessionChanged: true));
      }
      if (!api.authenticated || !foreground) {
        return;
      }
      setState(() {});
      if (autoRefresh &&
          !busy &&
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
    timer?.cancel();
    clearPrivate(sessionChanged: true);
    WidgetsBinding.instance.removeObserver(this);
    phone.dispose();
    password.dispose();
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

  Widget buildPage(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('رحلتك'),
      actions: [
        if (api.authenticated) ...[
          IconButton(
            tooltip: 'إشعارات الطلبات',
            onPressed: busy ? null : openNotifications,
            icon: const Icon(Icons.notifications_outlined),
          ),
          IconButton(
            tooltip: 'تسجيل الخروج',
            onPressed: busy
                ? null
                : () => perform(() async {
                    await api.logout();
                    phone.clear();
                    clearPrivate(sessionChanged: true);
                  }),
            icon: const Icon(Icons.logout),
          ),
        ],
      ],
    ),
    body: SafeArea(
      child: ListView(
        padding: responsiveBodyPadding(context),
        children: [
          if (busy)
            const LinearProgressIndicator(semanticsLabel: 'جاري التحديث'),
          if (error != null) Notice(error!),
          if (routeProblem != null && api.authenticated)
            Notice(
              'المسار ماتحدثش: $routeProblem العروض شغالة عادي.',
              tone: Tone.warning,
            ),
          if (!api.authenticated)
            Form(
              key: form,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(height: 12),
                  const Text(
                    'أهلاً بيك يا كابتن',
                    style: TextStyle(fontSize: 25, fontWeight: FontWeight.w900),
                  ),
                  const Text(
                    'سجّل دخولك علشان تشوف رحلتك والعروض المتاحة.',
                    style: TextStyle(color: tayarakMuted),
                  ),
                  const SizedBox(height: 20),
                  TextFormField(
                    controller: phone,
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.phone,
                    decoration: const InputDecoration(
                      labelText: 'رقم الموبايل بكود الدولة',
                    ),
                    validator: (value) =>
                        RegExp(r'^\+[1-9]\d{7,14}$').hasMatch(value ?? '')
                        ? null
                        : 'اكتب رقم صحيح بكود الدولة',
                  ),
                  const SizedBox(height: 14),
                  TextFormField(
                    controller: password,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                    decoration: const InputDecoration(labelText: 'كلمة المرور'),
                    validator: (value) => (value?.length ?? 0) >= 15
                        ? null
                        : 'كلمة المرور لازم تكون ١٥ حرف على الأقل',
                  ),
                  const SizedBox(height: 18),
                  FilledButton(
                    onPressed: busy
                        ? null
                        : () {
                            if (form.currentState!.validate()) {
                              perform(() async {
                                await api.login(
                                  phone.text.trim(),
                                  password.text,
                                  requiredRole: 'RIDER',
                                );
                                password.clear();
                                await read();
                              });
                            }
                          },
                    child: const Text('تسجيل الدخول'),
                  ),
                  const SizedBox(height: 14),
                  const Text(
                    'الحساب بيجهزه مسؤول الخدمة. التطبيق مش بيطلب موقع جهازك أو بيشارك GPS في المرحلة دي.',
                    style: TextStyle(fontSize: 13, color: tayarakMuted),
                  ),
                ],
              ),
            )
          else ...[
            summary(),
            if (rider?.offers.isNotEmpty == true) ...[
              heading('العروض المتاحة'),
              ...rider!.offers.map(offerCard),
            ],
            if (route != null) ...trip(),
            if (rider != null && rider!.offers.isEmpty)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 14),
                child: Text(
                  'مفيش عروض متاحة دلوقتي.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: tayarakMuted),
                ),
              ),
            heading('حسابي'),
            LinkTile(
              icon: Icons.payments_outlined,
              title: 'حسابي مع طيارك',
              subtitle: 'نصيبك من التوصيل، العمولة، والكشوف',
              onTap: busy
                  ? null
                  : () => open(() => SettlementsScreen(api: api)),
            ),
            heading('البضاعة والمستحقات'),
            LinkTile(
              icon: Icons.assignment_return_outlined,
              title: 'مرتجعات معاك',
              subtitle: 'بضاعة لازم ترجع للمحل بعد إلغاء الطلب',
              onTap: busy
                  ? null
                  : () => open(() => ReturnsScreen(api: api), reload: true),
            ),
            LinkTile(
              icon: Icons.receipt_long_outlined,
              title: 'بضاعة الطلبات المقبولة • تجريبي',
              onTap: busy
                  ? null
                  : () => open(() => RiderFundingScreen(api: api)),
            ),
            LinkTile(
              icon: Icons.account_balance_wallet_outlined,
              title: 'استلام مستحقات البضاعة • تجريبي',
              onTap: busy
                  ? null
                  : () => open(() => BeneficiaryReceiptsScreen(api: api)),
            ),
            if (custody?.historyEnabled == true)
              LinkTile(
                icon: Icons.history,
                title: 'سجلات الاستلام السابقة • عرض فقط',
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
            heading('إعدادات الشغل'),
            Card(
              clipBehavior: Clip.antiAlias,
              child: SwitchListTile(
                value: autoRefresh,
                title: const Text('تحديث كل ١٥ ثانية أثناء فتح الشاشة'),
                subtitle: const Text(
                  'من غير جمع موقع جهازك. التحديث بيتوقف في الخلفية.',
                ),
                onChanged: (value) => setState(() => autoRefresh = value),
              ),
            ),
            const SizedBox(height: 6),
            OutlinedButton(
              onPressed: busy
                  ? null
                  : () => perform(() async {
                      await api.stopTracking(mutationKey());
                      autoRefresh = false;
                      await read();
                    }),
              child: const Text('وقف مشاركة الموقع والخروج من العمل'),
            ),
            const SizedBox(height: 16),
            const Text(
              'قبول العروض بيتراجع على الخادم. الطلب والدفع الحقيقي غير مفعّلين.',
              textAlign: TextAlign.center,
              style: TextStyle(color: tayarakMuted, fontSize: 13),
            ),
          ],
        ],
      ),
    ),
  );

  void openNotifications() => open(
    () => NotificationsScreen(
      api: api,
      onRoute: (context, id) async {
        await perform(read);
        if (context.mounted) Navigator.pop(context);
      },
    ),
  );

  Widget summary() => Container(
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
        if (rider != null)
          Text(
            'طلبات نشطة: ${rider!.activeOrders} • ${rider!.online ? 'متصل بالخدمة' : 'غير متصل للعمل'}',
            style: const TextStyle(color: Color(0xFFE9E1EE)),
          ),
        const SizedBox(height: 14),
        FilledButton.icon(
          onPressed: busy ? null : () => perform(read),
          icon: const Icon(Icons.refresh),
          label: const Text('تحديث الرحلة والعروض'),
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
                const Text(
                  'عرض طلب جديد',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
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
            const SizedBox(height: 6),
            const Text(
              'القبول هيعيد فحص السعة والمسار والمتاح من النقد على الخادم. مفيش بيانات عميل قبل القبول.',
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
            title: 'سجل استلام الفروع • تجريبي',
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
                          pickup ? 'استلم من المحل' : 'سلّم للعميل',
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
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
              if (!pickup)
                DeliveryEntry(
                  api: api,
                  orderId: next.orderId,
                  refreshToken: lastRead?.microsecondsSinceEpoch ?? 0,
                  onReturned: () => perform(read),
                ),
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
          'SANDBOX • بيانات طلبات تجريبية على الخادم',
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
                const Positioned(
                  left: 8,
                  bottom: 8,
                  right: 8,
                  child: Text(
                    'طبقة الشوارع مش معدّة • العلامات من الخدمة فقط',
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
      if (route!.mockGeometry) const Text('خط طرق تجريبي • مش طريق فعلي'),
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
                  '${stop.kind == 'PICKUP' ? 'استلام' : 'تسليم'} • محطة ${index + 1}',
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
        for (final (index, id)
            in stops.map((stop) => stop.orderId).toSet().indexed)
          LinkTile(
            icon: Icons.chat_bubble_outline,
            title: 'محادثة العميل • طلب ${index + 1}',
            onTap: () => open(
              () => ChatScreen(
                api: api,
                orderId: id,
                channel: 'rider',
                title: 'محادثة العميل • طلب ${index + 1}',
              ),
            ),
          ),
    ];
  }

  Widget custodyButton(String? vendor) => FilledButton.icon(
    onPressed: busy
        ? null
        : () => open(
            () => RiderCustodyScreen(api: api, preferredVendor: vendor),
            reload: true,
          ),
    icon: const Icon(Icons.fact_check_outlined),
    label: const Text('سجل استلام الفروع • تجريبي'),
  );
}
