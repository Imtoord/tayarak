/// The Rider app's own design v5 parts (docs/design/v5/rider-01…12.png); the shared ones are in
/// package:tayarak_api/rider_kit.dart, exported from here.
///
/// Presentation only. Every action and every figure still comes from ConnectedRider and the service; nothing here
/// invents a number the service did not send.
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'rider_earnings.dart' show earningsOf, riderDay;

export 'package:tayarak_api/rider_kit.dart';

/// Map art only: the Rider's own arrow on the trip map, blue so it never reads as a stop or the route.
const mapRiderBlue = Color(0xFF2563EB);

/// The top of «الطلبات» (design v5 ١): the Rider's photo, «أهلاً يا …», the receive-offers state in one line, and
/// the big switch. The words and the switch are one control, so a tap on either toggles it and a screen reader hears
/// one switch.
class RiderHeader extends StatelessWidget {
  const RiderHeader({
    super.key,
    required this.photo,
    required this.greeting,
    required this.status,
    required this.online,
    required this.onChanged,
    this.actions = const [],
  });
  final Widget photo;
  final String greeting, status;

  /// Null while the state is not known yet: no switch then.
  final bool? online;
  final ValueChanged<bool>? onChanged;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) {
    final on = online == true;
    final top = MediaQuery.paddingOf(context).top;
    return Material(
      color: tayarakSurface,
      child: Padding(
        padding: EdgeInsetsDirectional.fromSTEB(16, top + 4, 8, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    tr('طيارك'),
                    style: const TextStyle(
                      color: tayarakDeepRed,
                      fontSize: 20,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ),
                Flexible(
                  flex: 3,
                  child: Wrap(alignment: WrapAlignment.end, children: actions),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                Container(
                  width: 52,
                  height: 52,
                  decoration: const BoxDecoration(
                    color: infoSoft,
                    shape: BoxShape.circle,
                  ),
                  child: ClipOval(child: photo),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: MergeSemantics(
                    child: Material(
                      type: MaterialType.transparency,
                      child: InkWell(
                        borderRadius: BorderRadius.circular(16),
                        excludeFromSemantics: true,
                        onTap: onChanged == null || online == null
                            ? null
                            : () => onChanged!(!on),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 56),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      greeting,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 18,
                                        fontWeight: FontWeight.w800,
                                        height: 1.35,
                                      ),
                                    ),
                                    Text(
                                      status,
                                      style: TextStyle(
                                        color: on ? successInk : tayarakMuted,
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              if (online != null)
                                Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    start: 8,
                                    end: 6,
                                  ),
                                  child: Transform.scale(
                                    scale: 1.15,
                                    child: Switch(
                                      value: on,
                                      activeThumbColor: Colors.white,
                                      activeTrackColor: successInk,
                                      inactiveThumbColor: tayarakField,
                                      inactiveTrackColor: tayarakTint,
                                      trackOutlineColor:
                                          WidgetStateProperty.resolveWith(
                                            (states) =>
                                                states.contains(
                                                  WidgetState.selected,
                                                )
                                                ? successInk
                                                : tayarakField,
                                          ),
                                      onChanged: onChanged,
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
            ),
          ],
        ),
      ),
    );
  }
}

/// At a real order's door: the cash to take from the customer, from the same answer as «الطلبات الحقيقية». Shown only
/// when every shop's goods are with the Rider; when the service does not answer, the line is simply not there.
class NextStopCash extends StatefulWidget {
  const NextStopCash({super.key, required this.api, required this.orderId});
  final TayarakApi api;
  final String orderId;
  @override
  State<NextStopCash> createState() => _NextStopCashState();
}

class _NextStopCashState extends State<NextStopCash> {
  int? amount;
  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void didUpdateWidget(NextStopCash old) {
    super.didUpdateWidget(old);
    if (old.orderId != widget.orderId) {
      amount = null;
      load();
    }
  }

  Future<void> load() async {
    final id = widget.orderId;
    try {
      final orders = await widget.api.liveRiderOrders();
      final order = orders.where((o) => o.id == id).firstOrNull;
      if (!mounted || id != widget.orderId) return;
      setState(
        () => amount = order != null && order.readyToDeliver
            ? order.goodsToCollect + order.feePiasters
            : null,
      );
    } catch (_) {
      // Informational only.
    }
  }

  @override
  Widget build(BuildContext context) {
    final value = amount;
    if (value == null || value == 0) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: CashRow(label: tr('خُد من العميل كاش'), amount: egp(value)),
    );
  }
}

/// Today's three figures on «الطلبات» (design v5 ١): deliveries, what the Rider earned, and Tayarak's commission
/// still on them. Each tile comes from the service (the performance answer and the Rider's own statement); a tile
/// whose answer fails is not shown, and the row is not shown when none answered. The work screen never waits for it.
class RiderTodayFigures extends StatefulWidget {
  const RiderTodayFigures({super.key, required this.api, this.clock});
  final TayarakApi api;
  final DateTime Function()? clock;
  @override
  State<RiderTodayFigures> createState() => _RiderTodayFiguresState();
}

class _RiderTodayFiguresState extends State<RiderTodayFigures> {
  int? delivered, earned, commission;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    final now = cairoClock((widget.clock ?? DateTime.now)());
    final today = riderDay(now);
    await Future.wait([
      () async {
        try {
          final value = await widget.api.myPerformance(today, today);
          if (mounted) setState(() => delivered = value.completed);
        } catch (_) {
          // Informational only.
        }
      }(),
      () async {
        try {
          final statement = await widget.api.liveStatement(weekOf: today);
          final todays = earningsOf(statement)
              .where((e) => riderDay(cairoClock(e.at)) == today);
          if (!mounted) return;
          setState(() {
            earned = todays.fold<int>(0, (sum, e) => sum + e.piasters);
            commission = statement.commissionOutstanding;
          });
        } catch (_) {
          // Informational only.
        }
      }(),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final tiles = [
      if (delivered != null)
        StatTile(value: '$delivered', label: tr('طلبات النهارده')),
      if (earned != null) StatTile(value: egp(earned!), label: tr('مكسبك')),
      if (commission != null)
        StatTile(value: egp(commission!), label: tr('عمولة عليك')),
    ];
    if (tiles.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 4),
      child: TileRow(children: tiles),
    );
  }
}
