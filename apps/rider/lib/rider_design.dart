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

/// The top of «الطلبات»: the Rider's photo and «أهلاً يا …» with the page's buttons, and under them one wide bar with
/// the receive-offers state and its switch — the control a Rider uses most, green while it is on. The whole bar is one
/// control, so a tap anywhere on it toggles it and a screen reader hears one switch.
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
        padding: EdgeInsetsDirectional.fromSTEB(16, top + 6, 10, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Container(
                  width: 48,
                  height: 48,
                  decoration: const BoxDecoration(
                    color: infoSoft,
                    shape: BoxShape.circle,
                  ),
                  child: ClipOval(child: photo),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        tr('طيارك'),
                        style: const TextStyle(
                          color: tayarakDeepRed,
                          fontSize: 13,
                          height: 1.4,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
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
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                ...actions,
              ],
            ),
            const SizedBox(height: 10),
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 6),
              child: MergeSemantics(
                child: Material(
                  color: on ? successSoft : tayarakCanvas,
                  borderRadius: BorderRadius.circular(16),
                  clipBehavior: Clip.antiAlias,
                  child: InkWell(
                    excludeFromSemantics: true,
                    onTap: onChanged == null || online == null
                        ? null
                        : () => onChanged!(!on),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 56),
                      child: Padding(
                        padding: const EdgeInsetsDirectional.fromSTEB(
                          16,
                          4,
                          14,
                          4,
                        ),
                        child: Row(
                          children: [
                            ExcludeSemantics(
                              child: Container(
                                width: 10,
                                height: 10,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: on ? successInk : tayarakField,
                                ),
                              ),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                status,
                                style: TextStyle(
                                  color: on ? successInk : tayarakInk,
                                  fontSize: 15,
                                  height: 1.4,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                            if (online != null)
                              Switch(
                                value: on,
                                activeThumbColor: Colors.white,
                                activeTrackColor: successInk,
                                inactiveThumbColor: tayarakField,
                                inactiveTrackColor: tayarakSurface,
                                trackOutlineColor:
                                    WidgetStateProperty.resolveWith(
                                      (states) =>
                                          states.contains(WidgetState.selected)
                                          ? successInk
                                          : tayarakField,
                                    ),
                                onChanged: onChanged,
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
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

/// Today's three figures on «الطلبات» (design v5 ١): the jobs done (orders, parcels and rides), what the Rider earned
/// on them, and Tayarak's commission still on them. All three come from the Rider's own statement, as «فلوسي» does, so
/// the two never disagree. Nothing is shown when it does not answer: the work screen never waits for it.
class RiderTodayFigures extends StatefulWidget {
  const RiderTodayFigures({super.key, required this.api, this.clock});
  final TayarakApi api;
  final DateTime Function()? clock;
  @override
  State<RiderTodayFigures> createState() => _RiderTodayFiguresState();
}

class _RiderTodayFiguresState extends State<RiderTodayFigures> {
  ({int jobs, int earned, int commission})? figures;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    final today = riderDay(cairoClock((widget.clock ?? DateTime.now)()));
    try {
      final statement = await widget.api.liveStatement(weekOf: today);
      final todays = [
        for (final earning in earningsOf(statement))
          if (riderDay(cairoClock(earning.at)) == today) earning.piasters,
      ];
      if (!mounted) return;
      setState(
        () => figures = (
          jobs: todays.length,
          earned: todays.fold(0, (sum, piasters) => sum + piasters),
          commission: statement.commissionOutstanding,
        ),
      );
    } catch (_) {
      // Informational only.
    }
  }

  @override
  Widget build(BuildContext context) {
    final today = figures;
    if (today == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 4),
      child: TileRow(
        children: [
          StatTile(value: '${today.jobs}', label: tr('طلبات النهارده')),
          StatTile(value: egp(today.earned), label: tr('مكسبك')),
          StatTile(value: egp(today.commission), label: tr('عمولة عليك')),
        ],
      ),
    );
  }
}
