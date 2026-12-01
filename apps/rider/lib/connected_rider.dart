import 'package:tayarak_api/delivery_screen.dart';
import 'package:tayarak_api/rider_funding_screen.dart';
import 'package:tayarak_api/beneficiary_receipts_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/rider_custody_screen.dart';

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
  RiderSelf? rider;
  RouteSnapshot? route;
  CustodyCapabilities? custody;
  bool busy = false, autoRefresh = false, foreground = true;
  String? error;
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
          if ([401, 403, 404, 409, 503].contains(e.status)) {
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
    final current = await api.riderRoute();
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
      setState(() {
        readerRevision = revision;
        readerActor = actor;
        rider = self;
        route = current;
        custody = available;
      });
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

  Widget buildPage(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('حساب المندوب والرحلة'),
      actions: [
        if (api.authenticated)
          IconButton(
            tooltip: 'تسجيل الخروج',
            onPressed: busy
                ? null
                : () => perform(() async {
                    await api.logout();
                    clearPrivate(sessionChanged: true);
                  }),
            icon: const Icon(Icons.logout),
          ),
      ],
    ),
    body: SafeArea(
      child: ListView(
        padding: responsiveBodyPadding(context),
        children: [
          const Text(
            'اتصال بحسابك على الخدمة • قبول العروض بيتراجع على الخادم. الطلب والدفع الحقيقي غير مفعّلين.',
            style: TextStyle(height: 1.8),
          ),
          if (busy) const LinearProgressIndicator(),
          if (error != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Text(
                error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ),
          if (!api.authenticated)
            Form(
              key: form,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(height: 20),
                  TextFormField(
                    controller: phone,
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.phone,
                    decoration: const InputDecoration(
                      labelText: 'رقم الموبايل بكود الدولة',
                      border: OutlineInputBorder(),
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
                    decoration: const InputDecoration(
                      labelText: 'كلمة المرور',
                      border: OutlineInputBorder(),
                    ),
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
                  const Text(
                    'الحساب بيجهزه مسؤول الخدمة. التطبيق مش بيطلب موقع جهازك أو بيشارك GPS في المرحلة دي.',
                    style: TextStyle(fontSize: 12),
                  ),
                ],
              ),
            )
          else ...[
            const SizedBox(height: 16),
            if (route?.stops.isNotEmpty == true &&
                route!.stops.first.kind == 'DROPOFF')
              DeliveryEntry(
                api: api,
                orderId: route!.stops.first.orderId,
                refreshToken: lastRead?.microsecondsSinceEpoch ?? 0,
                onReturned: () => perform(read),
              ),
            DeliveryEntry(
              api: api,
              historyOnly: true,
              refreshToken: lastRead?.microsecondsSinceEpoch ?? 0,
            ),
            if (custody?.historyEnabled == true)
              OutlinedButton.icon(
                onPressed: busy
                    ? null
                    : () async {
                        final stops = route?.stops;
                        await Navigator.push(
                          context,
                          MaterialPageRoute<void>(
                            builder: (_) => RiderCustodyScreen(
                              api: api,
                              preferredVendor:
                                  stops != null &&
                                      stops.isNotEmpty &&
                                      stops.first.kind == 'PICKUP'
                                  ? stops.first.id
                                  : null,
                            ),
                          ),
                        );
                        if (mounted && api.authenticated) {
                          await perform(read);
                        }
                      },
                icon: const Icon(Icons.fact_check_outlined),
                label: const Text('سجل استلام الفروع • تجريبي'),
              ),
            if (custody?.historyEnabled == true)
              OutlinedButton.icon(
                onPressed: busy
                    ? null
                    : () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) =>
                              RiderCustodyScreen(api: api, historyOnly: true),
                        ),
                      ),
                icon: const Icon(Icons.history),
                label: const Text('سجلات الاستلام السابقة • عرض فقط'),
              ),
            OutlinedButton.icon(
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => NotificationsScreen(
                    api: api,
                    onRoute: (context, id) async {
                      await perform(read);
                      if (context.mounted) {
                        Navigator.pop(context);
                      }
                    },
                  ),
                ),
              ),
              icon: const Icon(Icons.notifications_outlined),
              label: const Text('إشعارات الطلبات'),
            ),
            OutlinedButton.icon(
              onPressed: busy
                  ? null
                  : () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => RiderFundingScreen(api: api),
                      ),
                    ),
              icon: const Icon(Icons.receipt_long_outlined),
              label: const Text('بضاعة الطلبات المقبولة • تجريبي'),
            ),
            OutlinedButton.icon(
              onPressed: busy
                  ? null
                  : () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => BeneficiaryReceiptsScreen(api: api),
                      ),
                    ),
              icon: const Icon(Icons.account_balance_wallet_outlined),
              label: const Text('استلام مستحقات البضاعة • تجريبي'),
            ),
            Text(
              'أهلاً ${api.identity!.name}',
              style: const TextStyle(fontSize: 23, fontWeight: FontWeight.bold),
            ),
            Wrap(
              spacing: 8,
              children: [
                FilledButton.icon(
                  onPressed: busy ? null : () => perform(read),
                  icon: const Icon(Icons.refresh),
                  label: const Text('تحديث الرحلة والعروض'),
                ),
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
              ],
            ),
            SwitchListTile(
              value: autoRefresh,
              title: const Text('تحديث كل ١٥ ثانية أثناء فتح الشاشة'),
              subtitle: const Text(
                'من غير جمع موقع جهازك. التحديث بيتوقف في الخلفية.',
              ),
              onChanged: (value) => setState(() {
                autoRefresh = value;
              }),
            ),
            if (rider != null)
              Text(
                'طلبات نشطة: ${rider!.activeOrders} • ${rider!.online ? 'متصل بالخدمة' : 'غير متصل للعمل'}',
              ),
            const SizedBox(height: 16),
            if (route != null) ...[
              Text(
                routeState(route!.state),
                style: const TextStyle(fontWeight: FontWeight.bold),
              ),
              if (route!.sandbox)
                const Text(
                  'SANDBOX • بيانات طلبات تجريبية على الخادم',
                  style: TextStyle(color: Color(0xFFAA0010)),
                ),
              if (error != null && route!.id != null)
                const Text('آخر بيانات محفوظة • ممكن تكون قديمة'),
              if (route!.stops.isNotEmpty) ...[
                const SizedBox(height: 12),
                SizedBox(
                  height: 360,
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(20),
                    child: FlutterMap(
                      key: ValueKey(route!.id),
                      mapController: map,
                      options: MapOptions(
                        initialCenter: point(
                          route!.location ?? route!.stops.first.point,
                        ),
                        initialZoom: 14,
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
                                    backgroundColor:
                                        entry.value.kind == 'PICKUP'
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
                OutlinedButton(
                  onPressed: fit,
                  child: const Text('كل محطات المسار'),
                ),
                if (route!.roadMeters != null)
                  Text(
                    'مسافة الطريق: ${route!.roadMeters} متر • زمن الحركة فقط: ${route!.roadSeconds} ثانية، من غير انتظار المحلات.',
                  ),
                if (route!.mockGeometry)
                  const Text('خط طرق تجريبي • مش طريق فعلي'),
                if (route!.sandbox)
                  ...route!.stops
                      .map((stop) => stop.orderId)
                      .toSet()
                      .indexed
                      .map(
                        (entry) => TextButton(
                          onPressed: () => Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => ChatScreen(
                                api: api,
                                orderId: entry.$2,
                                channel: 'rider',
                                title: 'محادثة العميل • طلب ${entry.$1 + 1}',
                              ),
                            ),
                          ),
                          child: Text('محادثة العميل • طلب ${entry.$1 + 1}'),
                        ),
                      ),
                ...route!.stops.asMap().entries.map(
                  (entry) => ListTile(
                    leading: Icon(
                      entry.value.kind == 'PICKUP'
                          ? Icons.storefront
                          : Icons.home_outlined,
                    ),
                    title: Text(
                      '${entry.value.kind == 'PICKUP' ? 'استلام' : 'تسليم'} • محطة ${entry.key + 1}',
                    ),
                  ),
                ),
              ],
            ],
            const Divider(),
            const Text(
              'العروض المتاحة',
              style: TextStyle(fontSize: 21, fontWeight: FontWeight.bold),
            ),
            if (rider?.offers.isEmpty ?? true)
              const Padding(
                padding: EdgeInsets.all(16),
                child: Text('مفيش عروض متاحة دلوقتي.'),
              ),
            ...?rider?.offers.map(
              (offer) => Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Text('عرض طلب جديد'),
                      Text(
                        offer.remainingSeconds > 0
                            ? 'متبقي ${offer.remainingSeconds} ثانية'
                            : 'العرض انتهى • حدّث القائمة',
                      ),
                      const Text(
                        'القبول هيعيد فحص السعة والمسار والمتاح من النقد على الخادم. مفيش بيانات عميل قبل القبول.',
                      ),
                      FilledButton(
                        onPressed:
                            busy || error != null || offer.remainingSeconds == 0
                            ? null
                            : () => perform(() async {
                                await api.acceptOffer(offer.id, mutationKey());
                                await read();
                              }),
                        child: const Text('قبول العرض'),
                      ),
                      OutlinedButton(
                        onPressed:
                            busy || error != null || offer.remainingSeconds == 0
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
              ),
            ),
          ],
        ],
      ),
    ),
  );
}
