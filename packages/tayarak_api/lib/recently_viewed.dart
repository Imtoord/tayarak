import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'tayarak_api.dart';

/// Where the list is kept. Only on this device: nothing about what a customer opened is ever sent to the service.
abstract interface class RecentStorage {
  Future<String?> read();
  Future<void> write(String value);
  Future<void> clear();
}

/// Kept for the life of the app only: web builds, other platforms and tests.
class MemoryRecentStorage implements RecentStorage {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String value) async => this.value = value;
  @override
  Future<void> clear() async => value = null;
}

/// Android's Keystore-backed storage, like the session (session_store.dart): one value under [_key], on this phone
/// only. Also keeps the customer's delivery area (QA 1.0.0 B12).
class KeystoreDeviceValue implements RecentStorage {
  const KeystoreDeviceValue(this._key);
  static const _storage = FlutterSecureStorage();
  final String _key;
  @override
  Future<String?> read() async {
    try {
      return await _storage.read(key: _key);
    } on Exception {
      return null;
    }
  }

  @override
  Future<void> write(String value) async {
    try {
      await _storage.write(key: _key, value: value);
    } on Exception {
      /* Not kept: the row starts empty next time. */
    }
  }

  @override
  Future<void> clear() async {
    try {
      await _storage.delete(key: _key);
    } on Exception {
      /* Nothing more to do. */
    }
  }
}

/// One product the customer opened, with the shop it came from: just what the home row needs to show it and open
/// it again. The price is not kept, so a stale price is never shown; the shop's page shows the current one.
class RecentProduct {
  RecentProduct(this.product, this.branch);
  final Product product;
  final Branch branch;

  Json toJson() => {
    'product': {
      'id': product.id,
      'name': product.name,
      'pricePiasters': product.piasters,
      'imageId': product.imageId,
      'imageUrl': product.imageUrl,
      'thumbUrl': product.thumbUrl,
    },
    'branch': {
      'id': branch.id,
      'label': branch.label,
      'vendor': {'name': branch.vendorName, 'category': branch.category},
    },
  };
  static RecentProduct fromJson(Json value) => RecentProduct(
    Product.fromJson(jsonObject(value['product'])),
    Branch.fromJson(jsonObject(value['branch'])),
  );
}

/// The last [limit] products the customer opened, newest first (roadmap F10.1).
///
/// Privacy: the list stays on the phone and no request is made for it. It belongs to the account that made it: it is
/// cleared on sign-out, and a list left by another account is dropped when read.
class RecentlyViewed extends ChangeNotifier {
  RecentlyViewed(this.api, {RecentStorage? storage})
    : storage = storage ?? defaultStorage();
  static const limit = 10;
  static final _lists = Expando<RecentlyViewed>('recent');

  /// The list of this API client (one per app); tests may [attach] their own first.
  static RecentlyViewed of(TayarakApi api) =>
      _lists[api] ??= RecentlyViewed(api);
  static void attach(TayarakApi api, RecentlyViewed list) => _lists[api] = list;

  static RecentStorage defaultStorage() =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android
      ? const KeystoreDeviceValue('tayarak.customer.recent')
      : MemoryRecentStorage();

  final TayarakApi api;
  final RecentStorage storage;
  List<RecentProduct> _items = const [];
  bool _loaded = false;
  String? _owner;
  Future<void> _queue = Future.value();

  List<RecentProduct> get items {
    if (_owner != null && _owner != api.identity?.id) return const [];
    return _items;
  }

  Future<void> _turn(Future<void> Function() work) =>
      _queue = _queue.then((_) => work()).catchError((Object _) {});

  /// Reads the stored list once; a list of another account, or one that cannot be read, is dropped.
  Future<void> load() => _turn(() async {
    final me = api.identity?.id;
    if (_loaded && _owner == me) return;
    _loaded = true;
    _items = const [];
    _owner = me;
    final raw = await storage.read();
    if (raw == null || me == null) return notifyListeners();
    try {
      final saved = jsonObject(jsonDecode(raw));
      if (saved['owner'] != me) {
        await storage.clear();
      } else {
        _items = objects(saved['items'])
            .map(RecentProduct.fromJson)
            .take(limit)
            .toList();
      }
    } on Object {
      await storage.clear();
    }
    notifyListeners();
  });

  /// Puts [product] first; the oldest falls off after [limit].
  Future<void> add(Product product, Branch branch) async {
    await load();
    return _turn(() async {
      final me = api.identity?.id;
      if (me == null) return;
      _owner = me;
      _items = [
        RecentProduct(product, branch),
        ..._items.where((item) => item.product.id != product.id),
      ].take(limit).toList();
      notifyListeners();
      await storage.write(
        jsonEncode({
          'owner': me,
          'items': [for (final item in _items) item.toJson()],
        }),
      );
    });
  }

  /// Forgets the whole list, on the phone too (sign-out).
  Future<void> clear() => _turn(() async {
    _items = const [];
    _owner = null;
    _loaded = false;
    notifyListeners();
    await storage.clear();
  });
}
