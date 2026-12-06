import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'tayarak_api.dart';

/// Keeps a phone app's refresh token in Android's Keystore-backed storage (flutter_secure_storage 11.2.0,
/// BSD-3-Clause; the default options wrap an AES-GCM key with a Keystore RSA key). Roadmap F5d.
///
/// Android only. On the web the token would sit in browser storage, so web builds and other platforms keep nothing
/// and sign out when closed, as before.
class KeystoreSessionStore implements SessionStore {
  KeystoreSessionStore._(this._key);
  final String _key;
  static const _storage = FlutterSecureStorage();

  /// The store for [app] (`customer` or `rider`) on this device, or null where tokens are not kept.
  static SessionStore? forThisDevice(String app) =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android
      ? KeystoreSessionStore._('tayarak.$app.refresh')
      : null;

  @override
  Future<String?> read() async {
    try {
      return await _storage.read(key: _key);
    } on Exception {
      return null; // An unreadable store (for example after a restore to a new phone) means: sign in again.
    }
  }

  @override
  Future<void> write(String refreshToken) async {
    try {
      await _storage.write(key: _key, value: refreshToken);
    } on Exception {
      /* Not kept: the app signs in again next time. */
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
