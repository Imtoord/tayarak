part of 'tayarak_api.dart';

// Order funnel (roadmap F13.13, docs/production/METRICS.md "Order funnel"). The customer app tells the service that a
// shop was opened, a product was added to the cart or checkout was opened. The service keeps only a count per region
// and day; nothing here names a device or a session, and nothing is stored or queued on the phone.

/// The three steps the app reports.
enum FunnelStep {
  shopViewed('SHOP_VIEWED'),
  cartAdded('CART_ADDED'),
  checkoutOpened('CHECKOUT_OPENED');

  const FunnelStep(this.wire);
  final String wire;
}

extension FunnelCalls on TayarakApi {
  /// Reports [step] in the background and returns at once. Never throws, never blocks the screen, sends nothing while
  /// signed out or for staff, and each step (per shop) at most once while the app runs. A failed send (offline, or the
  /// service refused it) is dropped, not queued; the step may be sent again the next time it happens.
  /// Returns the pending send so tests can wait for it; screens ignore it.
  Future<void> funnelEvent(FunnelStep step, {String? branchId}) {
    final who = identity;
    if (who == null || who.role != 'CUSTOMER' || !authenticated) {
      return Future.value();
    }
    final once = '${who.id}:${step.wire}:${branchId ?? ''}';
    if (!_funnelSent.add(once)) return Future.value();
    return _request(
      'POST',
      'funnel/events',
      body: {'step': step.wire, 'branchId': ?branchId},
    ).then<void>((_) {}, onError: (Object _) => _funnelSent.remove(once));
  }
}
