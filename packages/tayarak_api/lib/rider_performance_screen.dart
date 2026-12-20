/// tr("أدائي"): a Rider's own figures for the last 7 or 30 days, each with a plain explanation. Informational only.
library;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'rider_kit.dart';
import 'tayarak_api.dart';
import 'ui.dart';

String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// "50%" or "33.3%" from basis points.
String percentLabel(int bps) {
  final whole = bps % 100 == 0
      ? '${bps ~/ 100}'
      : (bps / 100).toStringAsFixed(1);
  return '$whole%';
}

/// "20 دقيقة" or "ساعة و5 دقايق", from whole seconds.
String durationLabel(int seconds) {
  final minutes = (seconds / 60).round();
  if (minutes < 1) return tr('أقل من دقيقة');
  if (minutes < 60) {
    return tr('{n} دقيقة', {'n': '$minutes'});
  }
  final hours = minutes ~/ 60, rest = minutes % 60;
  final h = hours == 1 ? tr('ساعة') : tr('{n} ساعات', {'n': '$hours'});
  return rest == 0
      ? h
      : tr('{hours} و{minutes} دقيقة', {'hours': h, 'minutes': '$rest'});
}

class RiderPerformanceScreen extends StatefulWidget {
  const RiderPerformanceScreen({super.key, required this.api, this.clock});
  final TayarakApi api;

  /// Only for tests: which instant counts as now.
  final DateTime Function()? clock;
  @override
  State<RiderPerformanceScreen> createState() => _RiderPerformanceScreenState();
}

class _RiderPerformanceScreenState extends State<RiderPerformanceScreen> {
  int days = 7, token = 0;
  RiderPerformance? data;
  String? error;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() async {
    final mine = ++token;
    final today = cairoClock((widget.clock ?? DateTime.now)());
    final to = DateTime.utc(today.year, today.month, today.day);
    final from = to.subtract(Duration(days: days - 1));
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final result = await widget.api.myPerformance(_day(from), _day(to));
      if (mounted && mine == token) setState(() => data = result);
    } on ApiException catch (e) {
      if (mounted && mine == token) setState(() => error = e.message);
    } catch (_) {
      if (mounted && mine == token) {
        setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
      }
    } finally {
      if (mounted && mine == token) setState(() => busy = false);
    }
  }

  void pick(int value) {
    if (value == days) return;
    setState(() {
      days = value;
      data = null;
    });
    load();
  }

  /// One figure as a tile (design v5 ٣١): an icon, the number big, its name, and how it is counted. No charts.
  Widget figure(
    IconData icon,
    String title,
    String value,
    String explanation, {
    String? reason,
  }) => Semantics(
    container: true,
    label: '$title: $value. $explanation',
    excludeSemantics: true,
    child: Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: tayarakSurface,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, color: tayarakInk, size: 22),
          ),
          const SizedBox(height: 8),
          Text(
            value,
            style: const TextStyle(
              fontSize: 26,
              fontWeight: FontWeight.w900,
              height: 1.25,
            ),
          ),
          Text(
            title,
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
          ),
          Text(
            reason == null ? explanation : '$explanation\n$reason',
            style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
          ),
        ],
      ),
    ),
  );

  /// Tiles two by two on a phone, one by one when the text is very large.
  Widget grid(List<Widget> tiles) => LayoutBuilder(
    builder: (context, box) {
      final two =
          box.maxWidth >= 320 &&
          MediaQuery.textScalerOf(context).scale(10) <= 15;
      final width = two ? (box.maxWidth - 12) / 2 : box.maxWidth;
      return Wrap(
        spacing: 12,
        runSpacing: 12,
        children: [
          for (final tile in tiles) SizedBox(width: width, child: tile),
        ],
      );
    },
  );

  List<Widget> figures(RiderPerformance d) {
    String n(int v) => '$v';
    final acceptance = d.acceptanceRateBps;
    final onTime = d.onTimeRateBps;
    final avg = d.averageSeconds;
    return [
      figure(
        Icons.check_circle_outline,
        tr('طلبات اتسلّمت'),
        n(d.completed),
        tr('عدد الطلبات الحقيقية اللي سلّمتها للعميل في الفترة دي.'),
      ),
      figure(
        Icons.notifications_active_outlined,
        tr('العروض اللي جاتلك'),
        n(d.received),
        tr(
          'اتقبل {accepted} • اترفض {rejected} • خلص وقتها {expired}. اتلغى من النظام {revoked} (زي لما مندوب تاني يقبل الطلب).',
          {
            'accepted': n(d.accepted),
            'rejected': n(d.rejected),
            'expired': n(d.expired),
            'revoked': n(d.revoked),
          },
        ),
      ),
      figure(
        Icons.thumb_up_alt_outlined,
        tr('نسبة قبول العروض'),
        acceptance == null ? tr('مش متاح') : percentLabel(acceptance),
        tr(
          'العروض المقبولة ÷ (المقبولة + المرفوضة + اللي خلص وقتها). العروض اللي النظام لغاها مش محسوبة.',
        ),
        reason: d.acceptanceReason == null
            ? null
            : tr('مفيش عروض اتردّ عليها في الفترة دي.'),
      ),
      figure(
        Icons.schedule,
        tr('التسليم في الميعاد'),
        onTime == null ? tr('مش متاح') : percentLabel(onTime),
        tr(
          'الطلبات اللي اتسلّمت في ميعاد التسليم اللي اتعرض على العميل أو قبله. محسوبة على الطلبات اللي ليها ميعاد بس.',
        ),
        reason: d.onTimeReason == null
            ? null
            : tr('مفيش طلب في الفترة دي ليه ميعاد تسليم متسجّل.'),
      ),
      figure(
        Icons.timer_outlined,
        tr('متوسط وقت التوصيل'),
        avg == null ? tr('مش متاح') : durationLabel(avg),
        tr(
          'من آخر استلام من المحل لحد تسليم العميل، على الطلبات اللي الوقتين متسجّلين فيها.',
        ),
        reason: d.durationReason == null
            ? null
            : tr('مفيش طلب في الفترة دي وقت الاستلام والتسليم متسجّلين فيه.'),
      ),
      figure(
        Icons.report_gmailerrorred_outlined,
        tr('التسليمات الفاشلة'),
        tr('مش متاح'),
        tr(
          'النظام مش بيسجّل التسليم الفاشل، فمفيش نسبة. إلغاء الطلب غالبًا من العميل أو المحل، ومش بيتحسب عليك.',
        ),
      ),
      figure(
        Icons.star_rounded,
        tr('تقييمك'),
        d.rating.count == 0
            ? tr('مش متاح')
            : d.rating.average!.toStringAsFixed(1),
        d.rating.count == 0
            ? tr('لسه مفيش تقييمات. بتظهر بعد ما العملاء يقيّموا.')
            : tr(
                'متوسط {count} تقييم من العملاء على كل الفترات، مش الفترة دي بس.',
                {'count': n(d.rating.count)},
              ),
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final d = data;
    return Scaffold(
      appBar: riderBar(context, tr('أدائي')),
      body: KitPage(
        onRefresh: load,
        children: [
          Notice(
            tr(
              'الأرقام دي للعلم بس. مش بتغيّر العروض اللي بتوصلك ولا فلوسك ولا حسابك، ومش بتتقارن بمناديب تانيين.',
            ),
            tone: Tone.info,
          ),
          const SizedBox(height: 4),
          KitSegments(
            labels: [tr('آخر 7 أيام'), tr('آخر 30 يوم')],
            selected: days == 7 ? 0 : 1,
            onChanged: (i) => pick(i == 0 ? 7 : 30),
          ),
          const SizedBox(height: 10),
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحميل')),
          if (error != null)
            Notice(
              error!,
              action: TextButton(
                onPressed: busy ? null : load,
                child: Text(tr('جرّب تاني')),
              ),
            ),
          if (d != null) ...[
            Text(
              tr('من {from} إلى {to} (بتوقيت القاهرة)', {
                'from': cairoDay(DateTime.parse('${d.from}T12:00:00Z')),
                'to': cairoDay(DateTime.parse('${d.to}T12:00:00Z')),
              }),
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            if (d.completed == 0 && d.received == 0)
              EmptyState(
                icon: Icons.insights_outlined,
                title: tr('مفيش نشاط في الفترة دي'),
                message: tr(
                  'أول ما تستلم عروض وتسلّم طلبات هتلاقي أرقامك هنا.',
                ),
              ),
            const SizedBox(height: 10),
            grid(figures(d)),
          ],
        ],
      ),
    );
  }
}

/// A row on the Rider's home screen that opens the performance page.
class RiderPerformanceTile extends StatelessWidget {
  const RiderPerformanceTile({super.key, required this.onTap});
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => LinkTile(
    icon: Icons.insights_outlined,
    title: tr('أدائي'),
    subtitle: tr('طلباتك وعروضك وتقييمك في آخر أيام'),
    onTap: onTap,
  );
}
