import 'dart:async';
import 'dart:convert';

import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// The delivery area the customer chose, kept on this phone only (QA 1.0.0 B12).
///
/// The service keeps the area on the cart, and a placed order empties the cart, so after a restart the home page asked
/// for the area again. This remembers the region id for the account that chose it; another account's value is never
/// used, and signing out forgets it. Nothing here is sent anywhere: the cart is created again in that area only when
/// the customer has no cart. While the app is open it also knows the area itself ([region]), so a page that needs its
/// middle does not ask the service again.
class SavedArea {
  SavedArea(this.api, {RecentStorage? storage})
    : storage = storage ?? defaultStorage();

  static final _areas = Expando<SavedArea>('area');

  /// The memory of this API client (one per app); tests may [attach] their own first.
  static SavedArea of(TayarakApi api) => _areas[api] ??= SavedArea(api);
  static void attach(TayarakApi api, SavedArea area) => _areas[api] = area;

  static RecentStorage defaultStorage() =>
      RecentlyViewed.defaultStorage() is MemoryRecentStorage
      ? MemoryRecentStorage()
      : const KeystoreDeviceValue('tayarak.customer.area');

  final TayarakApi api;
  final RecentStorage storage;

  /// The regions as a page last read them, and the one this account is in. In memory only.
  List<Region> _regions = const [];
  ({String owner, String regionId})? _current;

  /// The signed-in customer's area, once a page of the app has read it.
  Region? get region {
    final current = _current;
    if (current == null || current.owner != api.identity?.id) return null;
    return _regions.where((r) => r.id == current.regionId).firstOrNull;
  }

  void _isIn(String regionId) {
    final me = api.identity?.id;
    _current = me == null ? null : (owner: me, regionId: regionId);
  }

  Future<void> remember(String regionId) async {
    final me = api.identity?.id;
    if (me == null) return;
    _isIn(regionId);
    await storage.write(jsonEncode({'owner': me, 'regionId': regionId}));
  }

  /// The remembered region id of the signed-in account, or null.
  Future<String?> recall() async {
    final me = api.identity?.id;
    final raw = await storage.read();
    if (raw == null || me == null) return null;
    try {
      final saved = jsonObject(jsonDecode(raw));
      if (saved['owner'] == me && saved['regionId'] is String) {
        return saved['regionId'] as String;
      }
    } on Object {
      /* Unreadable: dropped below. */
    }
    await storage.clear();
    return null;
  }

  Future<void> forget() {
    _current = null;
    return storage.clear();
  }

  /// The customer's area: the cart's, or else the remembered one while it is still a served region, or else the only
  /// region there is; the last two with a new empty cart there. Null when the customer has to choose.
  Future<String?> restore(Cart cart, List<Region> regions) async {
    _regions = regions;
    final current = cart.regionId;
    if (current != null) {
      _isIn(current);
      // Kept in the background: the shops never wait for the phone's storage.
      if (regions.any((r) => r.id == current)) unawaited(remember(current));
      return current;
    }
    final saved = await recall().timeout(
      const Duration(seconds: 2),
      onTimeout: () => null,
    );
    final area = regions.any((r) => r.id == saved)
        ? saved
        : regions.length == 1
        ? regions.single.id
        : null;
    if (area == null) return null;
    final created = (await api.createCart(area, mutationKey())).regionId;
    if (created != null) _isIn(created);
    return created;
  }
}
