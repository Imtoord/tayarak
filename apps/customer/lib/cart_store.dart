import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// One cart for the whole app, shared by every screen that shows it (the badge, the shop, the cart bar and the
/// cart screen), so a change on one screen shows on all of them at once.
///
/// - A tap shows its new quantity at once. The request then goes to the service, one at a time, in tap order.
/// - The service stays the only judge: if it refuses, the quantity goes back and the reason is reported on
///   [errors]. A stale cart (409) is never retried on its own; the cart is read again for the next tap.
/// - A reply that never arrived keeps its exact command. The next tap on that product sends the same command
///   again (same key, same body), so one tap can never add two.
/// - Each line has a key ([cartLineKey]): the product id alone, or the product with its chosen sizes and add-ons.
///   The same product with other choices is another line, as on the service.
class CartStore extends ChangeNotifier {
  CartStore._(this.api) : _revision = api.sessionRevision;
  static final _stores = Expando<CartStore>('cart');

  /// The store of this API client (one per signed-in session).
  static CartStore of(TayarakApi api) => _stores[api] ??= CartStore._(api);

  final TayarakApi api;
  Cart? _cart;
  int _revision;
  bool loading = false;

  /// Quantities shown before the service answered.
  final Map<String, int> _wanted = {};

  /// Unit prices of products not in the cart yet, so the total moves with the tap.
  final Map<String, int> _prices = {};
  final Map<String, ({int qty, int version, String key})> _lost = {};

  /// Products whose same quantity must still be sent (accepting a new price).
  final Set<String> _force = {};
  final _errors = StreamController<String>.broadcast();
  Future<void> _queue = Future.value();

  /// Grows with every unit added: the badge bounces when it changes.
  int bumps = 0;

  /// Messages for the screen on top to show (a refused or lost change).
  Stream<String> get errors => _errors.stream;

  /// A new sign-in starts with an empty store.
  void _sync() {
    if (_revision == api.sessionRevision) return;
    _revision = api.sessionRevision;
    _cart = null;
    _wanted.clear();
    _prices.clear();
    _lost.clear();
  }

  Cart? get cart {
    _sync();
    return _cart;
  }

  CartLine? line(String id) =>
      cart?.lines.where((line) => line.key == id).firstOrNull;

  /// What the customer sees for this product now, before or after the service answered.
  int qtyOf(String id) {
    _sync();
    return _wanted[id] ?? line(id)?.qty ?? 0;
  }

  Iterable<String> get _ids => {
    ...?cart?.lines.map((line) => line.key),
    ..._wanted.keys,
  };

  /// Units of one product over all its lines (every size and add-on choice).
  int productQty(String productId) => _ids
      .where((key) => splitCartLineKey(key).productId == productId)
      .fold(0, (sum, key) => sum + qtyOf(key));

  /// Units in the cart (the red counter).
  int get count => _ids.fold(0, (sum, id) => sum + qtyOf(id));

  /// The pharmacy's invoice lines, which the customer does not add or remove here: the pharmacy wrote them and the
  /// code put them in. They are part of the same basket and the same total.
  int get pharmacyTotal =>
      cart?.pharmacy.fold<int>(0, (sum, group) => sum + group.totalPiasters) ??
      0;

  /// The goods total as shown now. The service's total wins as soon as it answers.
  int get total =>
      _ids.fold(
        0,
        (sum, id) =>
            sum + qtyOf(id) * (line(id)?.observedPiasters ?? _prices[id] ?? 0),
      ) +
      pharmacyTotal;

  /// True while a change has not been answered yet.
  bool get settling => _wanted.isNotEmpty;

  /// Reads the cart from the service. Quiet: a failure goes to [errors].
  Future<void> load() async {
    _sync();
    if (!api.authenticated) return;
    loading = true;
    notifyListeners();
    try {
      _cart = await api.cart();
    } on ApiException catch (e) {
      _errors.add(e.message);
    } catch (_) {
      _errors.add(tr('حصلت مشكلة. حدّث البيانات وجرب تاني.'));
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// A screen that read or changed the cart itself hands the answer over.
  void replace(Cart value) {
    _sync();
    _cart = value;
    notifyListeners();
  }

  /// Sets one product's quantity (0 removes it). Returns false when the service refused or did not answer.
  Future<bool> setQty(
    String id,
    int qty, {
    int? unitPiasters,
    bool force = false,
  }) {
    _sync();
    if (qty < 0) return Future.value(false);
    if (force) _force.add(id);
    if (unitPiasters != null) _prices[id] = unitPiasters;
    if (qty > qtyOf(id)) bumps++;
    _wanted[id] = qty;
    notifyListeners();
    final done = Completer<bool>();
    _queue = _queue.then((_) async => done.complete(await _send(id)));
    return done.future;
  }

  Future<bool> _send(String id) async {
    final want = _wanted[id];
    if (want == null) return true;
    try {
      final lost = _lost[id];
      if (lost != null) {
        // The same command again: the service answers a repeated key without applying it twice.
        _cart = await _put(id, lost);
        if (lost.qty == want) return _settle(id, want);
      }
      _cart ??= await api.cart();
      final current = line(id);
      final forced = _force.remove(id);
      if (!forced && (current?.qty ?? 0) == want) return _settle(id, want);
      if (current != null && current.priceChanged && want > current.qty) {
        throw ApiException(
          409,
          tr('السعر اتغيّر. افتح السلة وراجع السعر الجديد الأول.'),
        );
      }
      _cart = await _put(id, (
        qty: want,
        version: _cart!.version,
        key: mutationKey(),
      ));
      return _settle(id, want);
    } on ApiException catch (e) {
      return _fail(id, e.message, stale: e.status == 409);
    } catch (_) {
      return _fail(id, tr('حصلت مشكلة. حدّث البيانات وجرب تاني.'));
    }
  }

  Future<Cart> _put(
    String id,
    ({int qty, int version, String key}) command,
  ) async {
    _lost[id] = command;
    try {
      final line = splitCartLineKey(id);
      final answer = await api.setLine(
        line.productId,
        command.qty,
        command.version,
        command.key,
        optionIds: line.optionIds,
      );
      _lost.remove(id);
      return answer;
    } on ApiException catch (e) {
      if ([400, 401, 403, 404, 409].contains(e.status)) _lost.remove(id);
      rethrow;
    }
  }

  bool _settle(String id, int want) {
    if (_wanted[id] == want) _wanted.remove(id);
    notifyListeners();
    return true;
  }

  Future<bool> _fail(String id, String message, {bool stale = false}) async {
    _wanted.remove(id);
    _errors.add(message);
    notifyListeners();
    if (stale && api.authenticated) {
      try {
        _cart = await api.cart();
        notifyListeners();
      } catch (_) {
        // The next tap reads it again.
      }
    }
    return false;
  }

  @override
  void dispose() {
    _errors.close();
    super.dispose();
  }
}
