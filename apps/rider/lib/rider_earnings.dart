/// «فلوسي» (design v5 ٣, owner 19 December 2026): one big number, what the Rider earned, then Tayarak's commission
/// still on the Rider, then each delivery. Every figure comes from the Rider's own statement (GET live/rider/statement):
/// for each delivery, the delivery fee the Rider collected less the commission recorded on it, both shown apart. Rows
/// that were reversed are left out. Goods money (paid to shops, taken from customers) is never mixed in here; it lives
/// on «فلوس بضاعة طلباتك» in «حسابي».
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'rider_design.dart';

/// One delivery's earning: the fee collected less the commission recorded on it ([piasters]), with both parts.
class Earning {
  const Earning(
    this.orderId,
    this.at,
    this.piasters, {
    this.fee = 0,
    this.commission = 0,
  });
  final String orderId;
  final DateTime at;
  final int piasters, fee, commission;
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
        Earning(
          id,
          at[id]!,
          fee[id]! - (commission[id] ?? 0),
          fee: fee[id]!,
          commission: commission[id] ?? 0,
        ),
  ]..sort((a, b) => b.at.compareTo(a.at));
}

/// A Cairo day as the service's statement takes it, «2026-12-19».
String riderDay(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

class RiderEarningsPage extends StatefulWidget {
  const RiderEarningsPage({
    super.key,
    required this.api,
    this.clock,
    this.onStatement,
    this.accounts = const [],
  });
  final TayarakApi api;
  final DateTime Function()? clock;

  /// «حساباتك»: the rows that open the Rider's other money screens.
  final List<Widget> accounts;

  /// Opens the Rider's statement, where the commission and how to settle it are in full.
  final VoidCallback? onStatement;
  @override
  State<RiderEarningsPage> createState() => _RiderEarningsPageState();
}

class _RiderEarningsPageState extends State<RiderEarningsPage> {
  /// 0 today, 1 this week, 2 this month.
  int period = 0;
  List<Earning>? week, month;
  LiveStatement? statement;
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
        widget.api.liveStatement(weekOf: riderDay(today)),
        widget.api.liveStatement(monthOf: riderDay(today).substring(0, 7)),
      ]);
      if (!mounted) return;
      setState(() {
        statement = answers[0];
        week = earningsOf(answers[0]);
        month = earningsOf(answers[1]);
        failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => failed = true);
    }
  }

  List<Earning> get todays {
    final today = riderDay(now);
    return (week ?? const <Earning>[])
        .where((e) => riderDay(cairoClock(e.at)) == today)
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
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (week == null || month == null)
        failed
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
              )
      else
        earnings(),
      if (widget.accounts.isNotEmpty) ...[
        SectionTitle(tr('حساباتك')),
        KitList(children: widget.accounts),
      ],
    ],
  );

  Widget earnings() {
    final shown = [todays, week!, month!][period];
    final sum = total(shown);
    final owed = statement?.commissionOutstanding ?? 0;
    final charges = statement?.chargesOutstanding ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PeriodTabs(
          selected: period,
          labels: [tr('النهارده'), tr('الأسبوع'), tr('الشهر')],
          onChanged: (value) => setState(() => period = value),
        ),
        const SizedBox(height: 12),
        DarkCard(
          title: [
            tr('أرباحك النهارده'),
            tr('أرباحك الأسبوع ده'),
            tr('أرباحك الشهر ده'),
          ][period],
          amount: egp(sum),
          children: [
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DarkFigure(value: '${shown.length}', label: tr('توصيلات')),
                  if (shown.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    DarkFigure(
                      value: egp(sum ~/ shown.length),
                      label: tr('متوسط التوصيلة'),
                    ),
                  ],
                  const SizedBox(width: 8),
                  DarkFigure(value: egp(owed), label: tr('عمولة عليك')),
                ],
              ),
            ),
          ],
        ),
        if (owed > 0 || charges > 0 || statement?.commissionOverdue == true)
          CommissionDueCard(
            amount: egp(owed),
            charges: charges > 0 ? egp(charges) : null,
            overdue: statement?.commissionOverdue == true,
            dueDays: statement?.commissionDueDays,
            dueBy: statement?.commissionDueBy == null
                ? null
                : dayLabel(statement!.commissionDueBy!),
            onOpen: widget.onStatement,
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
          for (final (index, e) in shown.indexed) ...[
            if (index > 0) const Divider(height: 1, color: tayarakDivider),
            EarningRow(
              title: tr('طلب {code}', {'code': orderCode(e.orderId)}),
              when: period == 0
                  ? clock(e.at)
                  : '${dayLabel(e.at)} • ${clock(e.at)}',
              amount: tr('+ {amount}', {'amount': egp(e.piasters)}),
              commission: e.commission > 0
                  ? tr('عمولة {amount}', {'amount': egp(e.commission)})
                  : null,
            ),
          ],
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
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Stack(
        children: [
          Positioned.fill(
            child: AnimatedAlign(
              duration: still
                  ? Duration.zero
                  : const Duration(milliseconds: 250),
              curve: Curves.easeOutCubic,
              alignment: AlignmentDirectional(
                -1 + 2 * selected / (labels.length - 1),
                0,
              ),
              child: FractionallySizedBox(
                widthFactor: 1 / labels.length,
                child: Container(
                  decoration: BoxDecoration(
                    color: tayarakSurface,
                    borderRadius: BorderRadius.circular(10),
                    boxShadow: const [
                      BoxShadow(color: Color(0x1A000000), blurRadius: 4),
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
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              color: index == selected
                                  ? tayarakInk
                                  : tayarakMuted,
                              fontWeight: index == selected
                                  ? FontWeight.w800
                                  : FontWeight.w600,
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

/// Tayarak's commission still on the Rider (design v5 ٣), apart from the earnings: the amount, when it falls due, and
/// the statement, which says how to settle it with finance. Nothing is paid in the app.
class CommissionDueCard extends StatelessWidget {
  const CommissionDueCard({
    super.key,
    required this.amount,
    required this.overdue,
    required this.onOpen,
    this.dueDays,
    this.dueBy,
    this.charges,
  });
  final String amount;

  /// Fault charges owed apart from commission, when there are any.
  final String? charges;
  final bool overdue;
  final int? dueDays;

  /// The day the oldest unpaid commission falls due, as «19/12», when the service says.
  final String? dueBy;
  final VoidCallback? onOpen;
  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(top: 12),
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: tayarakGoldSoft,
      borderRadius: BorderRadius.circular(18),
      border: Border.all(color: overdue ? errorBorder : warningBorder),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Padding(
              padding: EdgeInsets.only(top: 2),
              child: Icon(
                Icons.account_balance_outlined,
                color: warningInk,
                size: 26,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    tr('عليك عمولة {amount}', {'amount': amount}),
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  if (charges != null)
                    Text(
                      tr('ورسوم مخالفات: {amount}', {'amount': charges}),
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  Text(
                    overdue
                        ? tr(
                            'عدّى ميعادها • مش هتجيلك عروض جديدة لحد ما تسدّدها للمالية',
                          )
                        : dueBy != null
                        ? tr('سدّدها للمالية قبل {date}', {'date': dueBy})
                        : dueDays != null
                        ? tr('سدّدها للمالية خلال {time} من التوصيلة', {
                            'time': daysText(dueDays!),
                          })
                        : tr('بتسدّدها للمالية، مش من التطبيق'),
                    style: TextStyle(
                      color: overdue ? errorInk : warningInk,
                      fontSize: 13.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        if (onOpen != null) ...[
          const SizedBox(height: 10),
          FilledButton.icon(
            key: const ValueKey('commission-statement'),
            style: FilledButton.styleFrom(
              backgroundColor: tayarakInk,
              foregroundColor: Colors.white,
              minimumSize: const Size.fromHeight(48),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
              ),
            ),
            onPressed: onOpen,
            icon: const Icon(Icons.receipt_long_outlined, size: 20),
            label: Text(tr('كشف الحساب')),
          ),
        ],
      ],
    ),
  );
}

/// One delivery in «فلوسي»: what it was, when, what the Rider earned on it and the commission on it, apart.
class EarningRow extends StatelessWidget {
  const EarningRow({
    super.key,
    required this.title,
    required this.when,
    required this.amount,
    this.commission,
  });
  final String title, when, amount;
  final String? commission;
  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Row(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: tayarakCanvas,
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Icon(Icons.delivery_dining, color: tayarakInk),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 15.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                Text(
                  when,
                  style: const TextStyle(color: tayarakMuted, fontSize: 13),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width * 0.45,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  amount,
                  textAlign: TextAlign.end,
                  style: const TextStyle(
                    color: successInk,
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (commission != null)
                  Text(
                    commission!,
                    textAlign: TextAlign.end,
                    style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                  ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}
