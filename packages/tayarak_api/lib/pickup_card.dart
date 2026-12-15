/// «استلام من المحل» (owner, 15 December 2026): what a pickup order tells the customer. No Rider and no delivery fee:
/// the customer comes to the shop when the shop says it is ready, and pays the shop there.
library;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// The one sentence for where a pickup order stands.
String pickupHeadline(LivePickup p, String orderStatus) {
  final place = isolate(p.place);
  if (orderStatus == 'DELIVERED' || orderStatus == 'DISPUTED') {
    return tr('استلمت طلبك من {shop}', {'shop': place});
  }
  if (['CANCELLED', 'CANCELLATION_REQUESTED'].contains(orderStatus)) {
    return tr('الطلب اتلغى');
  }
  if (p.status == 'READY') {
    return tr('طلبك جاهز، تعالى استلمه من {shop}', {'shop': place});
  }
  if (p.readyBy != null) {
    return tr('طلبك هيبقى جاهز الساعة {time}، تعالى استلمه من {shop}', {
      'time': pickupClock(p.readyBy!),
      'shop': place,
    });
  }
  return tr('المحل لسه هيأكد طلبك ويقولك هيبقى جاهز إمتى.');
}

/// The pickup block on an order: when, where (with the map), and that the shop is paid at the counter.
class PickupCard extends StatelessWidget {
  const PickupCard({
    super.key,
    required this.pickup,
    required this.orderStatus,
    required this.toPayPiasters,
    this.openMap,
  });
  final LivePickup pickup;
  final String orderStatus;
  final int toPayPiasters;

  /// Opens the shop's point in the phone's maps app; without it the address is shown alone.
  final void Function(Uri uri)? openMap;

  @override
  Widget build(BuildContext context) {
    final ended = [
      'DELIVERED',
      'DISPUTED',
      'CANCELLED',
      'CANCELLATION_REQUESTED',
    ].contains(orderStatus);
    final uri = pickup.mapUri;
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 6),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFFFFF4EF),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(Icons.storefront_outlined, color: tayarakDeepRed),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  tr('استلام من المحل'),
                  style: const TextStyle(
                    color: tayarakDeepRed,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            pickupHeadline(pickup, orderStatus),
            style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
          ),
          if (pickup.address.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(pickup.address, style: const TextStyle(color: tayarakMuted)),
          ],
          if (!ended) ...[
            const SizedBox(height: 4),
            Text(
              tr('هتدفع للمحل {amount} كاش لما تستلم.', {
                'amount': egp(toPayPiasters),
              }),
            ),
          ],
          if (!ended && uri != null && openMap != null)
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
                onPressed: () => openMap!(uri),
                icon: const Icon(Icons.map_outlined),
                label: Text(tr('افتح مكان المحل على الخريطة')),
              ),
            ),
        ],
      ),
    );
  }
}
