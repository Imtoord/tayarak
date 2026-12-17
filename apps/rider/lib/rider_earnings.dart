/// «أرباحي» (owner, 17 December 2026): the Rider's earnings and nothing else. Every figure comes from the Rider's own
/// statement (GET live/rider/statement): for each delivery, the delivery fee the Rider collected less the commission
/// recorded on it. Rows that were reversed are already left out by the service. Cash, shops and commission dues live
/// in «حسابي».
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'rider_design.dart';

/// One delivery's earning.
class Earning {
  const Earning(this.orderId, this.at, this.piasters);
  final String orderId;
  final DateTime at;
  final int piasters;
}

/// Groups a statement's rows into one earning per delivery: its fee less its commission, at the fee's time.
List<Earning> earningsOf(LiveStatement statement) {
  final fee = <String, int>{}, commission = <String, int>{};
  final at = <String, DateTime>{};
  for (final row in statement.rows) {
    final id = row.orderId;
    if (id == null || row.reversed) continue;
    if (row.kind == 'CUSTOMER_FEE_COLLECTION') {
      fee[id] = (fee[id] ?? 0) + row.amountPiasters;
      final when = row.recordedAt;
      if (when != null && (at[id] == null || when.isAfter(at[id]!))) {
        at[id] = when;
      }
    } else if (row.kind == 'RIDER_COMMISSION_ACCRUAL') {
      commission[id] = (commission[id] ?? 0) + row.amountPiasters;
    }
  }
  return [
    for (final id in fee.keys)
      if (at[id] != null)
        Earning(id, at[id]!, fee[id]! - (commission[id] ?? 0)),
  ]..sort((a, b) => b.at.compareTo(a.at));
}

String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

class RiderEarningsPage extends StatefulWidget {
  const RiderEarningsPage({super.key, required this.api, this.clock});
  final TayarakApi api;
  final DateTime Function()? clock;
  @override
  State<RiderEarningsPage> createState() => _RiderEarningsPageState();
}

class _RiderEarningsPageState extends State<RiderEarningsPage> {
  /// 0 today, 1 this week, 2 this month.
  int period = 0;
  List<Earning>? week, month;
  bool failed = false;

  DateTime get now => cairoClock((widget.clock ?? DateTime.now)());

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    final today = now;
    try {
      final answers = await Future.wait([
        widget.api.liveStatement(weekOf: _day(today)),
        widget.api.liveStatement(monthOf: _day(today).substring(0, 7)),
      ]);
      if (!mounted) return;
      setState(() {
        week = earningsOf(answers[0]);
        month = earningsOf(answers[1]);
        failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => failed = true);
    }
  }

  List<Earning> get todays {
    final today = _day(now);
    return (week ?? const <Earning>[])
        .where((e) => _day(cairoClock(e.at)) == today)
        .toList();
  }

  int total(List<Earning> list) => list.fold(0, (sum, e) => sum + e.piasters);

  String clock(DateTime at) {
    final l = cairoClock(at);
    final hour = l.hour % 12 == 0 ? 12 : l.hour % 12;
    return tr('{time} {half}', {
      'time': '$hour:${l.minute.toString().padLeft(2, '0')}',
      'half': l.hour < 12 ? tr('ص') : tr('م'),
    });
  }

  String dayLabel(DateTime at) {
    final l = cairoClock(at);
    return '${l.day}/${l.month}';
  }

  @override
  Widget build(BuildContext context) {
    if (week == null || month == null) {
      return failed
          ? EmptyState(
              icon: Icons.payments_outlined,
              title: tr('الأرباح مش متاحة دلوقتي'),
              message: tr(
                'أرباحك بتظهر هنا بعد أول توصيلة. اسحب الصفحة لتحت علشان تحدّثها.',
              ),
            )
          : const Padding(
              padding: EdgeInsets.all(40),
              child: Center(child: CircularProgressIndicator()),
            );
    }
    final shown = [todays, week!, month!][period];
    final sum = total(shown);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PeriodTabs(
          selected: period,
          labels: [tr('النهارده'), tr('الأسبوع'), tr('الشهر')],
          onChanged: (value) => setState(() => period = value),
        ),
        const SizedBox(height: 12),
        EarningsHero(
          title: [
            tr('أرباحك النهارده'),
            tr('أرباحك الأسبوع ده'),
            tr('أرباحك الشهر ده'),
          ][period],
          amount: egp(sum),
          count: shown.length,
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            FigureBox(value: egp(total(week!)), label: tr('الأسبوع ده')),
            FigureBox(value: egp(total(month!)), label: tr('الشهر ده')),
            FigureBox(
              value: shown.isEmpty ? '—' : egp(sum ~/ shown.length),
              label: tr('متوسط التوصيلة'),
            ),
          ],
        ),
        SectionTitle(
          tr('كل توصيلة كسبت منها كام'),
          note: shown.isEmpty ? null : tr('الأحدث الأول'),
        ),
        if (shown.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 18),
            child: Text(
              [
                tr('مفيش توصيلات النهارده لسه.'),
                tr('مفيش توصيلات الأسبوع ده لسه.'),
                tr('مفيش توصيلات الشهر ده لسه.'),
              ][period],
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted),
            ),
          )
        else
          Card(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Column(
                children: [
                  for (final (index, e) in shown.indexed) ...[
                    if (index > 0)
                      const Divider(height: 1, color: Color(0xFFF3ECEE)),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      child: Row(
                        children: [
                          const IconBadge(Icons.delivery_dining, size: 36),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  tr('طلب {code}', {
                                    'code': orderCode(e.orderId),
                                  }),
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                Text(
                                  period == 0
                                      ? clock(e.at)
                                      : '${dayLabel(e.at)} • ${clock(e.at)}',
                                  style: const TextStyle(
                                    color: tayarakMuted,
                                    fontSize: 12.5,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          Flexible(
                            child: Text(
                              egp(e.piasters),
                              style: const TextStyle(
                                color: riderGreen,
                                fontSize: 15.5,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
      ],
    );
  }
}

/// Three periods in a soft grey bar; the chosen one is a white pill that slides to it.
class PeriodTabs extends StatelessWidget {
  const PeriodTabs({
    super.key,
    required this.selected,
    required this.labels,
    required this.onChanged,
  });
  final int selected;
  final List<String> labels;
  final ValueChanged<int> onChanged;
  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: const Color(0xFFF3ECEE),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Stack(
        children: [
          Positioned.fill(
            child: AnimatedAlign(
              duration: still
                  ? Duration.zero
                  : const Duration(milliseconds: 280),
              curve: Curves.easeOutCubic,
              alignment: AlignmentDirectional(
                -1 + 2 * selected / (labels.length - 1),
                0,
              ),
              child: FractionallySizedBox(
                widthFactor: 1 / labels.length,
                child: Container(
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(10),
                    boxShadow: const [
                      BoxShadow(color: Color(0x14000000), blurRadius: 4),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Row(
            children: [
              for (final (index, label) in labels.indexed)
                Expanded(
                  child: Semantics(
                    selected: index == selected,
                    button: true,
                    child: InkWell(
                      borderRadius: BorderRadius.circular(10),
                      onTap: () => onChanged(index),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 48),
                        child: Center(
                          child: Text(
                            label,
                            style: TextStyle(
                              color: index == selected
                                  ? tayarakDeepRed
                                  : tayarakMuted,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// The small red card: the period's total and how many deliveries made it.
class EarningsHero extends StatelessWidget {
  const EarningsHero({
    super.key,
    required this.title,
    required this.amount,
    required this.count,
  });
  final String title, amount;
  final int count;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(22),
      gradient: const LinearGradient(
        begin: AlignmentDirectional.topStart,
        end: AlignmentDirectional.bottomEnd,
        colors: [tayarakRed, tayarakDeepRed],
      ),
    ),
    child: Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
              FittedBox(
                fit: BoxFit.scaleDown,
                alignment: AlignmentDirectional.centerStart,
                child: Text(
                  amount,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 30,
                    fontWeight: FontWeight.w900,
                    height: 1.25,
                  ),
                ),
              ),
            ],
          ),
        ),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(
            color: const Color(0x2EFFFFFF),
            borderRadius: BorderRadius.circular(14),
          ),
          child: Column(
            children: [
              Text(
                '$count',
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 20,
                  fontWeight: FontWeight.w900,
                ),
              ),
              Text(
                tr('توصيلات'),
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}
