/// "أدائي": a Rider's own figures for the last 7 or 30 days, each with a plain explanation. Informational only.
library;

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';

String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// "٥٠٪" or "٣٣٫٣٪" from basis points.
String percentLabel(int bps) {
  final whole = bps % 100 == 0
      ? '${bps ~/ 100}'
      : (bps / 100).toStringAsFixed(1).replaceAll('.', '٫');
  return '${arabicDigits(whole)}٪';
}

/// "٢٠ دقيقة" or "ساعة و٥ دقايق", from whole seconds.
String durationLabel(int seconds) {
  final minutes = (seconds / 60).round();
  if (minutes < 1) return 'أقل من دقيقة';
  if (minutes < 60) return '${arabicDigits('$minutes')} دقيقة';
  final hours = minutes ~/ 60, rest = minutes % 60;
  final h = hours == 1 ? 'ساعة' : '${arabicDigits('$hours')} ساعات';
  return rest == 0 ? h : '$h و${arabicDigits('$rest')} دقيقة';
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
        setState(() => error = 'حصلت مشكلة. جرّب تاني.');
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
    child: Card(
      child: ListTile(
        leading: Icon(icon),
        title: Text(title),
        subtitle: Text(reason == null ? explanation : '$explanation\n$reason'),
        trailing: Text(
          value,
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        isThreeLine: true,
      ),
    ),
  );

  List<Widget> figures(RiderPerformance d) {
    String n(int v) => arabicDigits('$v');
    final acceptance = d.acceptanceRateBps;
    final onTime = d.onTimeRateBps;
    final avg = d.averageSeconds;
    return [
      figure(
        Icons.check_circle_outline,
        'طلبات اتسلّمت',
        n(d.completed),
        'عدد الطلبات الحقيقية اللي سلّمتها للعميل في الفترة دي.',
      ),
      figure(
        Icons.notifications_active_outlined,
        'العروض اللي جاتلك',
        n(d.received),
        'اتقبل ${n(d.accepted)} • اترفض ${n(d.rejected)} • خلص وقتها ${n(d.expired)}. اتلغى من النظام ${n(d.revoked)} (زي لما مندوب تاني يقبل الطلب).',
      ),
      figure(
        Icons.thumb_up_alt_outlined,
        'نسبة قبول العروض',
        acceptance == null ? 'مش متاح' : percentLabel(acceptance),
        'العروض المقبولة ÷ (المقبولة + المرفوضة + اللي خلص وقتها). العروض اللي النظام لغاها مش محسوبة.',
        reason: d.acceptanceReason == null
            ? null
            : 'مفيش عروض اتردّ عليها في الفترة دي.',
      ),
      figure(
        Icons.schedule,
        'التسليم في الميعاد',
        onTime == null ? 'مش متاح' : percentLabel(onTime),
        'الطلبات اللي اتسلّمت في ميعاد التسليم اللي اتعرض على العميل أو قبله. محسوبة على الطلبات اللي ليها ميعاد بس.',
        reason: d.onTimeReason == null
            ? null
            : 'مفيش طلب في الفترة دي ليه ميعاد تسليم متسجّل.',
      ),
      figure(
        Icons.timer_outlined,
        'متوسط وقت التوصيل',
        avg == null ? 'مش متاح' : durationLabel(avg),
        'من آخر استلام من المحل لحد تسليم العميل، على الطلبات اللي الوقتين متسجّلين فيها.',
        reason: d.durationReason == null
            ? null
            : 'مفيش طلب في الفترة دي وقت الاستلام والتسليم متسجّلين فيه.',
      ),
      figure(
        Icons.report_gmailerrorred_outlined,
        'التسليمات الفاشلة',
        'مش متاح',
        'النظام مش بيسجّل التسليم الفاشل، فمفيش نسبة. إلغاء الطلب غالبًا من العميل أو المحل، ومش بيتحسب عليك.',
      ),
      figure(
        Icons.star_rounded,
        'تقييمك',
        d.rating.count == 0
            ? 'مش متاح'
            : arabicDigits(
                d.rating.average!.toStringAsFixed(1).replaceAll('.', '٫'),
              ),
        d.rating.count == 0
            ? 'لسه مفيش تقييمات. بتظهر بعد ما العملاء يقيّموا.'
            : 'متوسط ${n(d.rating.count)} تقييم من العملاء على كل الفترات، مش الفترة دي بس.',
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final d = data;
    return Scaffold(
      appBar: AppBar(title: const Text('أدائي')),
      body: PageBody(
        onRefresh: load,
        children: [
          const Notice(
            'الأرقام دي للعلم بس. مش بتغيّر العروض اللي بتوصلك ولا فلوسك ولا حسابك، ومش بتتقارن بمناديب تانيين.',
            tone: Tone.info,
          ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: SegmentedButton<int>(
              segments: const [
                ButtonSegment(value: 7, label: Text('آخر ٧ أيام')),
                ButtonSegment(value: 30, label: Text('آخر ٣٠ يوم')),
              ],
              selected: {days},
              onSelectionChanged: (s) => pick(s.first),
            ),
          ),
          if (busy)
            const LinearProgressIndicator(semanticsLabel: 'جاري التحميل'),
          if (error != null)
            Notice(
              error!,
              action: TextButton(
                onPressed: busy ? null : load,
                child: const Text('جرّب تاني'),
              ),
            ),
          if (d != null) ...[
            Text(
              'من ${cairoDay(DateTime.parse('${d.from}T12:00:00Z'))} إلى ${cairoDay(DateTime.parse('${d.to}T12:00:00Z'))} (بتوقيت القاهرة)',
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            if (d.completed == 0 && d.received == 0)
              const EmptyState(
                icon: Icons.insights_outlined,
                title: 'مفيش نشاط في الفترة دي',
                message: 'أول ما تستلم عروض وتسلّم طلبات هتلاقي أرقامك هنا.',
              ),
            ...figures(d),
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
    title: 'أدائي',
    subtitle: 'طلباتك وعروضك وتقييمك في آخر أيام',
    onTap: onTap,
  );
}
