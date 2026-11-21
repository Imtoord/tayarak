import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'connected_customer.dart';

const brandRed = Color(0xFFE60012);
const ink = Color(0xFF2B2038);

void main() => runApp(const TayarakCustomer());

class TayarakCustomer extends StatelessWidget {
  const TayarakCustomer({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    debugShowCheckedModeBanner: false,
    title: 'طيارك',
    locale: const Locale('ar'),
    supportedLocales: const [Locale('ar')],
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    theme: ThemeData(
      useMaterial3: true,
      fontFamily: 'Cairo',
      scaffoldBackgroundColor: const Color(0xFFFFFCFA),
      colorScheme: ColorScheme.fromSeed(seedColor: brandRed, primary: brandRed),
      textTheme: const TextTheme(bodyMedium: TextStyle(color: ink)),
    ),
    home: const CustomerHome(),
  );
}

// Runtime source rectangles retain the owner's actual art; all actionable UI
// and Arabic labels are native widgets with semantics, never screenshot buttons.
class ReferenceArt extends StatefulWidget {
  const ReferenceArt(this.source, this.rect, {super.key});
  final int source;
  final Rect rect;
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
              painter: _ArtPainter(snapshot.data!, widget.rect),
              size: Size.infinite,
            )
          : const SizedBox.expand(),
    ),
  );
}

class _ArtPainter extends CustomPainter {
  _ArtPainter(this.image, this.source);
  final ui.Image image;
  final Rect source;
  @override
  void paint(Canvas canvas, Size size) {
    final fitted = applyBoxFit(BoxFit.contain, source.size, size);
    canvas.drawImageRect(
      image,
      source,
      Alignment.center.inscribe(fitted.destination, Offset.zero & size),
      Paint()..filterQuality = FilterQuality.high,
    );
  }

  @override
  bool shouldRepaint(_ArtPainter oldDelegate) =>
      image != oldDelegate.image || source != oldDelegate.source;
}

const categories = [
  ('مخابز', Color(0xFFFFE5CE), Rect.fromLTWH(450, 686, 114, 92)),
  ('خضار وفاكهة', Color(0xFFFFE5D8), Rect.fromLTWH(310, 688, 115, 89)),
  ('سوبر ماركت', Color(0xFFF0F0ED), Rect.fromLTWH(169, 688, 113, 89)),
  ('توصيل طرود', Color(0xFFFFE3D2), Rect.fromLTWH(26, 688, 115, 91)),
  ('مطاعم', Color(0xFFFFDBD5), Rect.fromLTWH(311, 839, 113, 91)),
  ('محلات متنوعة', Color(0xFFFFE3A9), Rect.fromLTWH(169, 838, 112, 92)),
  ('صيدليات', Color(0xFFD9ECFF), Rect.fromLTWH(27, 838, 113, 91)),
  ('المزيد', Color(0xFFFFEBEE), Rect.fromLTWH(459, 846, 96, 75)),
];

class CustomerHome extends StatefulWidget {
  const CustomerHome({super.key});
  @override
  State<CustomerHome> createState() => _CustomerHomeState();
}

class _CustomerHomeState extends State<CustomerHome> {
  final api = TayarakApi.configured();
  @override
  void dispose() {
    api.close();
    super.dispose();
  }

  int tab = 2;
  String query = '';
  String region = 'اختار منطقة التوصيل';
  void details(String title, [String? message]) => showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (context) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              title,
              style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900),
            ),
            const SizedBox(height: 12),
            Text(
              message ?? 'دي معاينة للتصميم. الخدمة لسه مش متاحة للطلب، ومفيش دفع أو شراء حقيقي.',
              style: const TextStyle(height: 1.9),
            ),
            const SizedBox(height: 20),
            FilledButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('تمام'),
            ),
          ],
        ),
      ),
    ),
  );
  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      bottom: false,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: tab == 2 ? home() : destination(),
        ),
      ),
    ),
    bottomNavigationBar: SafeArea(
      child: Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          boxShadow: [BoxShadow(color: Color(0x0F38202A), blurRadius: 24)],
        ),
        child: Row(
          children: List.generate(5, (index) {
            const labels = ['الأقسام', 'الدعم', 'الرئيسية', 'طلباتي', 'حسابي'];
            const icons = [
              Icons.grid_view_rounded,
              Icons.headset_mic_outlined,
              Icons.home_rounded,
              Icons.receipt_long_outlined,
              Icons.person_outline_rounded,
            ];
            final selected = tab == index;
            return Expanded(
              child: Semantics(
                selected: selected,
                child: InkWell(
                  onTap: () => setState(() {
                    tab = index;
                  }),
                  borderRadius: BorderRadius.circular(30),
                  child: Container(
                    constraints: const BoxConstraints(minHeight: 72),
                    margin: const EdgeInsets.symmetric(
                      vertical: 7,
                      horizontal: 2,
                    ),
                    decoration: selected
                        ? BoxDecoration(
                            color: brandRed,
                            borderRadius: BorderRadius.circular(32),
                            boxShadow: const [
                              BoxShadow(
                                color: Color(0x30E60012),
                                blurRadius: 12,
                                offset: Offset(0, 4),
                              ),
                            ],
                          )
                        : null,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          icons[index],
                          color: selected
                              ? Colors.white
                              : const Color(0xFF777080),
                          size: index == 2 ? 32 : 25,
                        ),
                        Text(
                          labels[index],
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w800,
                            color: selected ? Colors.white : ink,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            );
          }),
        ),
      ),
    ),
  );

  Widget home() {
    final visible = categories
        .where((c) => c.$1.contains(query.trim()))
        .toList();
    return CustomScrollView(
      slivers: [
        SliverToBoxAdapter(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                height: 175,
                decoration: const BoxDecoration(
                  gradient: LinearGradient(
                    colors: [Color(0xFFB60010), brandRed],
                  ),
                  borderRadius: BorderRadius.vertical(
                    bottom: Radius.elliptical(300, 28),
                  ),
                ),
                child: Stack(
                  children: [
                    const Positioned(
                      right: 50,
                      left: 50,
                      top: 21,
                      height: 119,
                      child: ReferenceArt(2, Rect.fromLTWH(55, 66, 513, 197)),
                    ),
                    Positioned(
                      left: 6,
                      top: 12,
                      child: IconButton(
                        tooltip: 'الإشعارات',
                        onPressed: () => details(
                          'الإشعارات',
                          'مفيش إشعارات في المعاينة. الإشعارات الحقيقية هتظهر بعد ربط الحساب.',
                        ),
                        icon: const Icon(
                          Icons.notifications_none_rounded,
                          color: Colors.white,
                        ),
                      ),
                    ),
                    const Positioned(
                      bottom: 10,
                      left: 0,
                      right: 0,
                      child: Text(
                        'معاينة تجريبية • الطلب والدفع غير مفعّلين',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: Colors.white, fontSize: 10),
                      ),
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    OutlinedButton(
                      onPressed: () async {
                        if (api.authenticated) {
                          await Navigator.push(
                            context,
                            MaterialPageRoute<void>(
                              builder: (_) => CustomerMarket(
                                api: api,
                                onRegionSelected: (name) {
                                  if (mounted) {
                                    setState(() {
                                      region = name;
                                    });
                                  }
                                },
                              ),
                            ),
                          );
                          return;
                        }
                        final selected = await showModalBottomSheet<String>(
                          context: context,
                          showDragHandle: true,
                          builder: (context) => SafeArea(
                            child: Padding(
                              padding: const EdgeInsets.all(24),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Text(
                                    'منطقة التوصيل',
                                    style: TextStyle(
                                      fontSize: 22,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),
                                  const Text(
                                    'مناطق الخدمة الفعلية هتظهر بعد ربط الحساب.',
                                  ),
                                  ListTile(
                                    leading: const Icon(Icons.science_outlined),
                                    title: const Text('منطقة تجريبية'),
                                    subtitle: const Text(
                                      'للمعاينة فقط • مش نطاق خدمة حقيقي',
                                    ),
                                    onTap: () =>
                                        Navigator.pop(context, 'منطقة تجريبية'),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                        if (selected != null && mounted) {
                          setState(() {
                            region = selected;
                          });
                        }
                      },
                      style: OutlinedButton.styleFrom(
                        backgroundColor: Colors.white,
                        side: const BorderSide(color: Color(0xFFE5DFE4)),
                        padding: const EdgeInsets.all(12),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(22),
                        ),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.location_on_rounded, size: 28),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              region,
                              style: const TextStyle(
                                color: ink,
                                fontSize: 14,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                          ),
                          const Icon(Icons.expand_more),
                          const SizedBox(width: 18),
                          const Icon(
                            Icons.my_location,
                            color: Color(0xFF6A5E74),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      onChanged: (value) => setState(() {
                        query = value;
                      }),
                      decoration: InputDecoration(
                        hintText: 'بتدور على إيه النهارده؟',
                        prefixIcon: const Icon(Icons.search_rounded),
                        filled: true,
                        fillColor: const Color(0xFFF2EFF5),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(22),
                          borderSide: BorderSide.none,
                        ),
                        contentPadding: const EdgeInsets.all(14),
                      ),
                    ),
                    const SizedBox(height: 18),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(22),
                      child: const AspectRatio(
                        aspectRatio: 555 / 291,
                        child: ReferenceArt(
                          1,
                          Rect.fromLTWH(20, 364, 555, 291),
                        ),
                      ),
                    ),
                    const SizedBox(height: 22),
                    const Row(
                      children: [
                        Expanded(
                          child: Text(
                            'يومك أسهل مع طيارك',
                            style: TextStyle(
                              fontSize: 19,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                        ),
                        SizedBox(width: 8),
                        Text(
                          'خدماتنا',
                          style: TextStyle(color: brandRed, fontSize: 11),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    LayoutBuilder(
                      builder: (context, constraints) => Wrap(
                        spacing: 10,
                        runSpacing: 10,
                        children: [
                          service(
                            'طلبات المطاعم',
                            const Rect.fromLTWH(332, 475, 217, 164),
                            'أكلك المفضل لحد بابك',
                            constraints.maxWidth,
                          ),
                          service(
                            'توصيل طرود',
                            const Rect.fromLTWH(39, 485, 222, 158),
                            'من مكان لمكان، بكل عناية',
                            constraints.maxWidth,
                          ),
                          service(
                            'اطلب أي حاجة',
                            const Rect.fromLTWH(44, 768, 216, 181),
                            'احتياجاتك في مكان واحد',
                            constraints.maxWidth,
                          ),
                          service(
                            'مشوار شخصي',
                            const Rect.fromLTWH(330, 766, 220, 185),
                            'قريبًا • غير متاح حاليًا',
                            constraints.maxWidth,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 24),
                    const Text(
                      'كل اللي محتاجه',
                      style: TextStyle(
                        fontSize: 19,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 10),
                    if (visible.isEmpty)
                      Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text(
                          'مفيش أقسام باسم «$query». جرّب كلمة تانية.',
                        ),
                      ),
                    LayoutBuilder(
                      builder: (context, constraints) {
                        final columns = constraints.maxWidth < 340 ? 3 : 4;
                        final width =
                            (constraints.maxWidth - (columns - 1) * 9) /
                            columns;
                        return Wrap(
                          spacing: 9,
                          runSpacing: 10,
                          children: visible
                              .map(
                                (c) => SizedBox(
                                  width: width,
                                  child: Material(
                                    color: c.$2,
                                    borderRadius: BorderRadius.circular(19),
                                    clipBehavior: Clip.antiAlias,
                                    child: InkWell(
                                      onTap: () => details(
                                        c.$1,
                                        c.$1 == 'صيدليات'
                                            ? 'شراء الأدوية غير مفعّل. لازم مراجعة صيدلي مرخّص والموافقات القانونية قبل إتاحته.'
                                            : null,
                                      ),
                                      child: Padding(
                                        padding: const EdgeInsets.fromLTRB(
                                          5,
                                          7,
                                          5,
                                          10,
                                        ),
                                        child: Column(
                                          children: [
                                            SizedBox(
                                              height: width * .77,
                                              child: ReferenceArt(1, c.$3),
                                            ),
                                            const SizedBox(height: 5),
                                            Text(
                                              c.$1,
                                              textAlign: TextAlign.center,
                                              style: const TextStyle(
                                                fontSize: 11,
                                                fontWeight: FontWeight.w900,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              )
                              .toList(),
                        );
                      },
                    ),
                    const SizedBox(height: 22),
                    Container(
                      padding: const EdgeInsets.all(18),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFECE7),
                        borderRadius: BorderRadius.circular(21),
                      ),
                      child: const Row(
                        children: [
                          Icon(Icons.timer_outlined, color: brandRed, size: 38),
                          SizedBox(width: 14),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'طلباتك، بكل عناية',
                                  style: TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.w900,
                                  ),
                                ),
                                Text(
                                  'السعر ووقت الوصول هيظهروا قبل تأكيد الطلب.',
                                  style: TextStyle(fontSize: 11),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 20),
                      child: Text(
                        'تصميم تجريبي • مفيش محلات أو أسعار حقيقية',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 10,
                          color: Color(0xFF6D6273),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget service(String title, Rect artwork, String subtitle, double width) =>
      SizedBox(
        width: (width - 10) / 2,
        child: Material(
          color: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(19),
            side: const BorderSide(color: Color(0xFFF1DCD9)),
          ),
          child: InkWell(
            borderRadius: BorderRadius.circular(19),
            onTap: () => details(title),
            child: Padding(
              padding: const EdgeInsets.all(13),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    height: 85,
                    width: double.infinity,
                    child: ReferenceArt(2, artwork),
                  ),
                  const SizedBox(height: 9),
                  Text(
                    title,
                    style: const TextStyle(
                      fontWeight: FontWeight.w900,
                      fontSize: 14,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    subtitle,
                    style: const TextStyle(
                      color: Color(0xFF796B7B),
                      fontSize: 10,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );

  Widget destination() {
    if (tab == 4) {
      return CustomerAccount(
        api: api,
        onRegionSelected: (name) {
          if (mounted) {
            setState(() {
              region = name;
            });
          }
        },
      );
    }
    if (tab == 3 && api.authenticated) {
      return CustomerOrders(api: api);
    }
    const titles = ['الأقسام', 'الدعم', '', 'طلباتي', 'حسابي'];
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        Text(
          titles[tab],
          style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900),
        ),
        const SizedBox(height: 24),
        if (tab == 0)
          ...categories.map(
            (c) => ListTile(
              title: Text(c.$1),
              trailing: const Icon(Icons.chevron_left),
              onTap: () => details(c.$1),
            ),
          )
        else ...[
          const Icon(Icons.hourglass_empty_rounded, color: brandRed, size: 64),
          const SizedBox(height: 20),
          Text(
            tab == 3
                ? 'لسه مفيش طلبات'
                : tab == 4
                ? 'أهلاً بيك في طيارك'
                : 'إحنا هنا علشانك',
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 21, fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 12),
          const Text(
            'دي معاينة. تسجيل الدخول والدعم والطلبات الفعلية هيتاحوا بعد ربط الخدمة.',
            textAlign: TextAlign.center,
          ),
        ],
      ],
    );
  }
}
