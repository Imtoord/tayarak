import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'chat_screen.dart';
import 'tayarak_api.dart';

/// What a tapped push is about: the notice to open and, for a message, its conversation.
class PushTarget {
  const PushTarget({
    required this.kind,
    required this.id,
    this.channel,
    this.noticeId,
  });

  /// Null when the push carries no known order, for example one from a newer service.
  static PushTarget? from(Map<String, dynamic> data) {
    final kind = data['kind'], anything = data['anythingOrderId'];
    final pharmacy = data['pharmacyChatId'];
    final id = data['orderId'] ?? anything ?? pharmacy;
    if (kind is! String || id is! String) return null;
    return PushTarget(
      kind: kind,
      id: id,
      channel: anything is String
          ? anythingChatChannel
          : pharmacy is String
          ? pharmacyChatChannel
          : data['channel'] as String?,
      noticeId: data['noticeId'] as String?,
    );
  }

  final String kind, id;
  final String? channel, noticeId;

  bool get isChat =>
      channel != null &&
      (kind == 'CHAT_MESSAGE' ||
          kind == 'ANYTHING_CHAT_MESSAGE' ||
          kind == 'PHARMACY_CHAT_MESSAGE');

  /// About an «اطلب أي حاجة» request itself, not a message in it.
  bool get isAnything => channel == anythingChatChannel && !isChat;
}

/// Push notifications on Android (docs/production/PUSH.md, owner decision D9), with firebase_core 5.2.0 and
/// firebase_messaging 17.1.0 (BSD-3-Clause).
///
/// A push only tells a closed app that an order notice is waiting; the in-app notices stay the source of truth.
/// Tapping one opens what it is about (a message opens its conversation) over the app's notices list.
/// Firebase shows nothing while the app is in front, so the same notice is shown here through MainActivity.kt, except
/// for the conversation already on the screen.
///
/// The Firebase settings come from the build (`--dart-define=FIREBASE_*`, see docs/production/PUSH.md), never from a
/// file in Git. Without them, on the web and in tests, push is off and the app polls while open, as before.
class PushNotices {
  PushNotices._();

  static const _apiKey = String.fromEnvironment('FIREBASE_API_KEY');
  static const _appId = String.fromEnvironment('FIREBASE_APP_ID');
  static const _senderId = String.fromEnvironment('FIREBASE_SENDER_ID');
  static const _projectId = String.fromEnvironment('FIREBASE_PROJECT_ID');

  /// True when this build carries the Firebase settings and runs on Android.
  static bool get configured =>
      !kIsWeb &&
      defaultTargetPlatform == TargetPlatform.android &&
      _apiKey.isNotEmpty &&
      _appId.isNotEmpty &&
      _senderId.isNotEmpty &&
      _projectId.isNotEmpty;

  static Future<void>? _initialized;
  static String? _token;
  static StreamSubscription<String>? _refresh;
  static StreamSubscription<RemoteMessage>? _opened, _arrived;
  static const _phone = MethodChannel('tayarak/notices');

  /// Whether Android lets this app show notices. True where push is off, so nothing asks the person to change it.
  static Future<bool> allowed() async {
    if (!configured) return true;
    try {
      return await _phone.invokeMethod<bool>('enabled') ?? true;
    } on Exception {
      return true;
    }
  }

  /// Opens this app's notice settings in Android.
  static Future<void> openSettings() =>
      _phone.invokeMethod<void>('openSettings');

  /// Whether a push that arrives while the app is in front is shown: always, except for the open conversation.
  static bool showsInFront(PushTarget? target) =>
      target == null ||
      !target.isChat ||
      !ChatScreen.isOpen(target.id, target.channel!);

  static Future<void> _show(RemoteMessage message) async {
    final title = message.notification?.title;
    if (title == null || !showsInFront(PushTarget.from(message.data))) return;
    try {
      await _phone.invokeMethod<void>('show', {
        'title': title,
        'channel': message.notification?.android?.channelId ?? 'tayarak_orders',
        'tag': message.notification?.android?.tag ?? message.messageId ?? '',
        'messageId': message.messageId,
      });
    } on Exception {
      /* The in-app notice stays. */
    }
  }

  /// Connects [api]'s sign-in and sign-out to push registration. [onOpen] runs when the person taps a push; it
  /// should open the notices list, with the push's target first.
  static void attach(
    TayarakApi api, {
    required void Function(PushTarget?) onOpen,
  }) {
    if (!configured) return;
    api.onSignedIn = () => _start(api, onOpen);
    api.onSigningOut = () => _stop(api);
  }

  static Future<void> _start(
    TayarakApi api,
    void Function(PushTarget?) onOpen,
  ) async {
    _initialized ??= Firebase.initializeApp(
      options: const FirebaseOptions(
        apiKey: _apiKey,
        appId: _appId,
        messagingSenderId: _senderId,
        projectId: _projectId,
      ),
    ).then((_) {});
    await _initialized;
    final messaging = FirebaseMessaging.instance;
    // Android 13 and later ask the person once; before 13 this returns "authorized" at once.
    // The phone registers either way: notices then work at once if the person allows them later in the settings.
    await messaging.requestPermission();
    // firebase_messaging 17 marks getToken and onTokenRefresh deprecated in favour of register() and onRegistered.
    // Those return a Firebase Installation ID for FCM direct-send, a different target from the registration token
    // the server sends to (`message.token`, FCM HTTP v1). Moving needs the server sender changed with it.
    // ignore: deprecated_member_use
    final token = await messaging.getToken();
    if (token == null || !api.authenticated) return;
    await api.registerDevice(token);
    _token = token;
    await _refresh?.cancel();
    // ignore: deprecated_member_use
    _refresh = messaging.onTokenRefresh.listen((next) async {
      if (!api.authenticated) return;
      try {
        await api.registerDevice(next);
        _token = next;
      } on Object {
        /* Registered again at the next start. */
      }
    });
    await _opened?.cancel();
    _opened = FirebaseMessaging.onMessageOpenedApp.listen(
      (message) => onOpen(PushTarget.from(message.data)),
    );
    await _arrived?.cancel();
    _arrived = FirebaseMessaging.onMessage.listen(
      (message) => unawaited(_show(message)),
    );
    // The app was closed and the person opened it from a push.
    final first = await messaging.getInitialMessage();
    if (first != null) onOpen(PushTarget.from(first.data));
  }

  static Future<void> _stop(TayarakApi api) async {
    await _refresh?.cancel();
    _refresh = null;
    await _opened?.cancel();
    _opened = null;
    await _arrived?.cancel();
    _arrived = null;
    final token = _token;
    _token = null;
    if (token != null) await api.removeDevice(token);
  }
}
