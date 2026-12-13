import 'package:flutter/foundation.dart';

import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/connection_gate.dart';
import 'package:tayarak_api/crash_reports.dart';
import 'package:tayarak_api/splash.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

import 'simulation.dart';
import 'l10n_en.dart';
import 'connected_rider.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  addEnglish(riderEnglish);
  await LanguageStore.load();
  // Off unless the build sets CRASH_REPORTS=true (roadmap F6e).
  // A build whose API address is refused (plain HTTP in a release build, for one) must not die here and leave a
  // blank screen: the connection gate says what is wrong, so crash reporting simply stays off.
  try {
    installCrashReports(
      base: TayarakApi.configured().base,
      app: 'rider',
      version: const String.fromEnvironment('APP_VERSION', defaultValue: 'dev'),
    );
  } on Object {
    // No crash reporting without a usable address.
  }
  runApp(const RiderApp());
}

class RiderApp extends StatelessWidget {
  const RiderApp({super.key});
  @override
  Widget build(BuildContext context) => LanguageScope(
    builder: (context, language) => MaterialApp(
      debugShowCheckedModeBanner: false,
      title: tr('طيارك • المندوب'),
      locale: appLocale,
      supportedLocales: supportedAppLocales,
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      theme: tayarakTheme(),
      home: TayarakSplash(
        colors: SplashColors.rider,
        tagline: tr('كل مشوار، في أمان'),
        child: ConnectionGate(
          enabled: !kDebugMode,
          child: const ConnectedRider(),
        ),
      ),
    ),
  );
}

class RiderDemo extends StatefulWidget {
  const RiderDemo({super.key});
  @override
  State<RiderDemo> createState() => _RiderDemoState();
}

class _RiderDemoState extends State<RiderDemo> {
  final controller = MapController();
  DispatchSimulation? simulation;
  Timer? timer;
  String? error;
  bool follow = false;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final data = jsonDecode(
        await rootBundle.loadString('assets/dispatch.json'),
      ) as Map<String, dynamic>;
      if (!mounted) {
        return;
      }
      final model = DispatchSimulation(data);
      model.addListener(refresh);
      setState(() {
        simulation = model;
      });
      timer = Timer.periodic(const Duration(seconds: 1), (_) {
        model.step();
        if (follow &&
            model.running &&
            !model.offline &&
            !model.stale &&
            !model.frozen) {
          controller.move(point(model.position), controller.camera.zoom);
        }
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          error = tr('تعذّر تحميل السيناريو. اقفل وافتح المعاينة.');
        });
      }
    }
  }

  void refresh() {
    if (mounted) {
      setState(() {});
    }
  }

  LatLng point(dynamic p) =>
      LatLng((p[1] as num).toDouble(), (p[0] as num).toDouble());
  @override
  void dispose() {
    timer?.cancel();
    simulation?.removeListener(refresh);
    simulation?.dispose();
    controller.dispose();
    super.dispose();
  }

  void fit() => controller.fitCamera(
    CameraFit.bounds(
      bounds: LatLngBounds.fromPoints(simulation!.route.map(point).toList()),
      padding: const EdgeInsets.all(45),
    ),
  );
  @override
  Widget build(BuildContext context) {
    final model = simulation;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('طيارك • رحلة تجريبية')),
        actions: [
          IconButton(
            tooltip: tr('إعادة التجربة'),
            onPressed: model?.reset,
            icon: const Icon(Icons.restart_alt),
          ),
        ],
      ),
      body: model == null
          ? Center(
              child: error != null
                  ? Text(error!)
                  : const CircularProgressIndicator(),
            )
          : SafeArea(
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  Text(
                    tr('DEMO • محاكاة فقط — مفيش تتبع GPS أو طلبات حقيقية'),
                    style: const TextStyle(
                      color: Color(0xFFB30010),
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    tr('{count} طلبات تجريبية • دراجة نارية • بدون أموال', {
                      'count': '\u2066${model.accepted ? 3 : 2} / 3\u2069',
                    }),
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    height: MediaQuery.sizeOf(context).height * .48,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(22),
                      child: FlutterMap(
                        mapController: controller,
                        options: MapOptions(
                          initialCenter: const LatLng(27.006, 31.005),
                          initialZoom: 14.8,
                          minZoom: 12,
                          maxZoom: 19,
                          onPositionChanged: (_, hasGesture) {
                            if (hasGesture && follow) {
                              setState(() {
                                follow = false;
                              });
                            }
                          },
                        ),
                        children: [
                          const ColoredBox(
                            color: Color(0xFFF0EEE5),
                            child: SizedBox.expand(),
                          ),
                          PolylineLayer(
                            polylines: (model.fixture['roads'] as List)
                                .map(
                                  (road) => Polyline(
                                    points: (road as List).map(point).toList(),
                                    color: Colors.white,
                                    strokeWidth: 12,
                                  ),
                                )
                                .toList(),
                          ),
                          PolylineLayer(
                            polylines: [
                              Polyline(
                                points: model.route.map(point).toList(),
                                color: model.frozen
                                    ? Colors.grey
                                    : const Color(0xFFE60012),
                                strokeWidth: 5,
                              ),
                            ],
                          ),
                          MarkerLayer(
                            markers: [
                              ...(model.fixture['stops'] as List)
                                  .asMap()
                                  .entries
                                  .map(
                                    (entry) => Marker(
                                      point: point(entry.value['point']),
                                      width: 40,
                                      height: 40,
                                      child: Tooltip(
                                        message: entry.value['label'],
                                        child: CircleAvatar(
                                          backgroundColor:
                                              entry.value['kind'] == 'pickup'
                                              ? const Color(0xFFFFC845)
                                              : const Color(0xFF2B2038),
                                          child: Text(
                                            '${entry.key + 1}',
                                            style: TextStyle(
                                              color:
                                                  entry.value['kind'] ==
                                                      'pickup'
                                                  ? Colors.black
                                                  : Colors.white,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                              if (model.accepted) ...[
                                Marker(
                                  point: point(
                                    model.fixture['offer']['pickup'],
                                  ),
                                  child: const CircleAvatar(
                                    backgroundColor: Color(0xFFFFC845),
                                    child: Text('5'),
                                  ),
                                ),
                                Marker(
                                  point: point(
                                    model.fixture['offer']['dropoff'],
                                  ),
                                  child: const CircleAvatar(
                                    backgroundColor: Color(0xFF2B2038),
                                    child: Text(
                                      '6',
                                      style: TextStyle(color: Colors.white),
                                    ),
                                  ),
                                ),
                              ],
                              Marker(
                                point: point(model.position),
                                width: 44,
                                height: 44,
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    color: model.stale || model.offline
                                        ? Colors.grey
                                        : const Color(0xFFE60012),
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: Colors.white,
                                      width: 3,
                                    ),
                                  ),
                                  child: const Icon(
                                    Icons.delivery_dining,
                                    color: Colors.white,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          PositionedDirectional(
                            bottom: 6,
                            start: 8,
                            child: Text(
                              tr(
                                'Tayarak synthetic map • CC0 • ليست طرقًا حقيقية',
                              ),
                              style: const TextStyle(
                                fontSize: 10,
                                backgroundColor: Colors.white,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    model.frozen
                        ? tr(
                            'المسار متوقف للمراجعة بعد طلب الإلغاء • باقي الطلبات محفوظة',
                          )
                        : model.offline
                        ? tr('غير متصل • آخر موقع تجريبي من {seconds} ث', {
                            'seconds': model.ageSeconds,
                          })
                        : model.stale
                        ? tr('الموقع قديم • الحركة متوقفة ({seconds} ث)', {
                            'seconds': model.ageSeconds,
                          })
                        : tr('موقع تجريبي • لا يتم جمع موقع جهازك'),
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      FilledButton.icon(
                        onPressed: model.frozen ? null : model.toggleRun,
                        icon: Icon(
                          model.running ? Icons.pause : Icons.play_arrow,
                        ),
                        label: Text(
                          model.running
                              ? tr('إيقاف الحركة')
                              : tr('تشغيل المحاكاة'),
                        ),
                      ),
                      OutlinedButton(
                        onPressed: () {
                          setState(() {
                            follow = !follow;
                          });
                          controller.move(point(model.position), 16);
                        },
                        child: Text(
                          follow ? tr('إيقاف المتابعة') : tr('تابع المندوب'),
                        ),
                      ),
                      OutlinedButton(
                        onPressed: fit,
                        child: Text(tr('كل المحطات')),
                      ),
                    ],
                  ),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            tr('عرض طلب إضافي • DEMO-C'),
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                          Text(
                            tr(
                              'قبول محلي للتجربة فقط. فحص السعة والمسار والنقد الفعلي مسؤولية الخادم.',
                            ),
                          ),
                          FilledButton(
                            onPressed: model.canAccept
                                ? () {
                                    model.accept();
                                    fit();
                                  }
                                : null,
                            child: Text(
                              model.accepted
                                  ? tr('تم القبول التجريبي وإضافة المحطات')
                                  : model.offerSeconds == 0
                                  ? tr('انتهى العرض • أعد التجربة')
                                  : tr('قبول صريح ({seconds} ث)', {
                                      'seconds': model.offerSeconds,
                                    }),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  ExpansionTile(
                    title: Text(tr('محطات الرحلة')),
                    children: [
                      for (final stop in model.fixture['stops'] as List)
                        ListTile(
                          leading: Icon(
                            stop['kind'] == 'pickup'
                                ? Icons.storefront
                                : Icons.home_outlined,
                          ),
                          title: Text(stop['label']),
                          subtitle: Text(stop['order']),
                        ),
                      if (model.accepted)
                        ListTile(title: Text(tr('استلام وتسليم • DEMO-C'))),
                    ],
                  ),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      OutlinedButton(
                        onPressed: model.toggleOffline,
                        child: Text(
                          model.offline
                              ? tr('استعادة الاتصال')
                              : tr('اختبار انقطاع الاتصال'),
                        ),
                      ),
                      OutlinedButton(
                        onPressed: model.toggleStale,
                        child: Text(
                          model.stale
                              ? tr('تحديث الموقع التجريبي')
                              : tr('اختبار موقع قديم'),
                        ),
                      ),
                      OutlinedButton(
                        onPressed: model.frozen ? null : model.freeze,
                        child: Text(tr('محاكاة طلب إلغاء أ')),
                      ),
                    ],
                  ),
                  Text(
                    tr(
                      'لا سعر أو ETA حقيقي. الخط مسار مخترع داخل شبكة مخترعة، وليس ناتج مزوّد طرق. المتبقي هو خطوات محاكاة فقط.',
                    ),
                    style: const TextStyle(fontSize: 12),
                  ),
                ],
              ),
            ),
    );
  }
}
