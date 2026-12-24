import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// The shared part of a real order's page, read as the customer's app reads it: at the start and after each step. The
/// page around it (the map, the steps, the refreshes) is the app's own, apps/customer/lib/order_tracking.dart, and is
/// tested there.
class OrderPage extends StatefulWidget {
  const OrderPage({
    super.key,
    required this.api,
    this.openMap,
    this.onlyOrderId,
  });
  final TayarakApi api;
  final void Function(Uri uri)? openMap;

  /// One order of the answer; every order one under the other without it.
  final String? onlyOrderId;
  @override
  State<OrderPage> createState() => _OrderPageState();
}

class _OrderPageState extends State<OrderPage> {
  List<LiveCustomerOrder> orders = const [];
  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  Future<void> load() async {
    final rows = await widget.api.liveCustomerOrders();
    if (mounted) setState(() => orders = rows);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final order in orders)
              if (widget.onlyOrderId == null ||
                  widget.onlyOrderId == order.id) ...[
                Text(customerOrderState(order)),
                LiveOrderDetails(
                  key: ValueKey(order.id),
                  api: widget.api,
                  order: order,
                  onChanged: load,
                  openMap: widget.openMap,
                ),
              ],
          ],
        ),
      ),
    ),
  );
}
