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

export 'package:tayarak_api/rider_kit.dart';

/// Map art only: the Rider's own arrow on the trip map, blue so it never reads as a stop or the route.
const mapRiderBlue = Color(0xFF2563EB);

/// «استقبال الطلبات»: the receive-offers state and its switch in one wide bar, green while it is on. The whole bar is one
/// control, so a tap anywhere on it toggles it and a screen reader hears one switch.
class WorkSwitch extends StatelessWidget {
  const WorkSwitch({
    super.key,
    required this.status,
    required this.online,
    required this.onChanged,
  });
  final String status;
  final bool online;
  final ValueChanged<bool>? onChanged;
  @override
  Widget build(BuildContext context) {
    final on = online;
    return MergeSemantics(
      child: Material(
        color: on ? successSoft : tayarakCanvas,
        borderRadius: BorderRadius.circular(16),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          excludeFromSemantics: true,
          onTap: onChanged == null ? null : () => onChanged!(!on),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 56),
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(16, 4, 14, 4),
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
                  Switch(
                    value: on,
                    activeThumbColor: Colors.white,
                    activeTrackColor: successInk,
                    inactiveThumbColor: tayarakField,
                    inactiveTrackColor: tayarakSurface,
                    trackOutlineColor: WidgetStateProperty.resolveWith(
                      (states) => states.contains(WidgetState.selected)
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
