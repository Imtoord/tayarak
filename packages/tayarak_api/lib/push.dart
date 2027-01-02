import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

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
    final booking = data['doctorBookingId'];
    final id = data['orderId'] ?? anything ?? pharmacy ?? booking;
    if (kind is! String || id is! String) return null;
    return PushTarget(
      kind: kind,
      id: id,
      channel: anything is String
          ? anythingChatChannel
          : pharmacy is String
          ? pharmacyChatChannel
          : booking is String
          ? doctorBookingChannel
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

  /// About a doctor's turn: [id] is the booking.
  bool get isDoctorBooking => channel == doctorBookingChannel;
}

/// Firebase's side of push on this phone. Tests hand in their own.
abstract class PushMessages {
  /// Starts Firebase. The others need it.
  Future<void> start();

  /// Android 13 and later and the iPhone ask the person once; before Android 13 this returns at once.
  Future<void> askPermission();

  /// This phone's address for pushes, null while it has none, and each new one that Firebase gives it.
  Future<String?> address();
  Stream<String> get newAddresses;

  /// The push that opened the closed app, and those tapped later.
  Future<RemoteMessage?> first();
  Stream<RemoteMessage> get opened;

  /// The pushes that arrive while the app is in front.
  Stream<RemoteMessage> get arrived;
}

class _FirebaseMessages implements PushMessages {
  Future<void>? _started;

  @override
  Future<void> start() async {
    try {
      await (_started ??= Firebase.initializeApp(
        options: const FirebaseOptions(
          apiKey: PushNotices._apiKey,
          appId: PushNotices._appId,
          messagingSenderId: PushNotices._senderId,
          projectId: PushNotices._projectId,
        ),
      ));
    } on Object {
      _started = null; // The next try starts it again.
      rethrow;
    }
  }

  @override
  Future<void> askPermission() async {
    await FirebaseMessaging.instance.requestPermission();
  }

  // firebase_messaging 17 marks getToken and onTokenRefresh deprecated in favour of register() and onRegistered.
  // Those return a Firebase Installation ID for FCM direct-send, a different target from the registration token
  // the server sends to (`message.token`, FCM HTTP v1). Moving needs the server sender changed with it.
  @override
  Future<String?> address() async {
    // On an iPhone Firebase has no address before Apple gave the phone its own, which takes a moment after the start.
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      for (var i = 0; i < 20; i++) {
        if (await FirebaseMessaging.instance.getAPNSToken() != null) break;
        await Future<void>.delayed(const Duration(milliseconds: 500));
      }
    }
    // ignore: deprecated_member_use
    return FirebaseMessaging.instance.getToken();
  }

  @override
  Stream<String> get newAddresses =>
      // ignore: deprecated_member_use
      FirebaseMessaging.instance.onTokenRefresh;

  @override
  Future<RemoteMessage?> first() =>
      FirebaseMessaging.instance.getInitialMessage();

  @override
  Stream<RemoteMessage> get opened => FirebaseMessaging.onMessageOpenedApp;

  @override
  Stream<RemoteMessage> get arrived => FirebaseMessaging.onMessage;
}

/// Push notifications on Android and the iPhone (docs/production/PUSH.md, owner decision D9), with firebase_core 5.2.0 and
/// firebase_messaging 17.1.0 (BSD-3-Clause).
///
/// A push only tells a closed app that an order notice is waiting; the in-app notices stay the source of truth.
/// Tapping one opens what it is about (a message opens its conversation) over the app's notices list.
/// Firebase shows nothing while the app is in front, so the same notice is shown here through MainActivity.kt (on the
/// iPhone AppDelegate.swift), except for the conversation already on the screen.
///
/// A registration can fail on a weak network. It is then repeated, and neither a tap nor a shown notice waits for it.
///
/// The Firebase settings come from the build (`--dart-define=FIREBASE_*`, see docs/production/PUSH.md), never from a
/// file in Git. Without them, on the web and in tests, push is off and the app polls while open, as before.
class PushNotices {
  PushNotices._();

  static const _apiKey = String.fromEnvironment('FIREBASE_API_KEY');
  static const _appId = String.fromEnvironment('FIREBASE_APP_ID');
  static const _senderId = String.fromEnvironment('FIREBASE_SENDER_ID');
  static const _projectId = String.fromEnvironment('FIREBASE_PROJECT_ID');

  /// True when this build carries the Firebase settings and runs on Android or an iPhone.
  static bool get configured =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.android ||
          defaultTargetPlatform == TargetPlatform.iOS) &&
      _apiKey.isNotEmpty &&
      _appId.isNotEmpty &&
      _senderId.isNotEmpty &&
      _projectId.isNotEmpty;

  static final PushMessages _firebase = _FirebaseMessages();
  static const _phone = MethodChannel('tayarak/notices');

  /// Whether the phone lets this app show notices. True where push is off, so nothing asks the person to change it.
  static Future<bool> allowed() async {
    if (!configured) return true;
    try {
      return await _phone.invokeMethod<bool>('enabled') ?? true;
    } on Exception {
      return true;
    }
  }

  /// Opens this app's notice settings in the phone.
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
  /// should open the notices list, with the push's target first. Without [messages] it is this phone's Firebase.
  static void attach(
    TayarakApi api, {
    required void Function(PushTarget?) onOpen,
    @visibleForTesting PushMessages? messages,
  }) {
    if (messages == null && !configured) return;
    _Registration? now;
    api.onSignedIn = () async {
      now?.end();
      now = _Registration(api, messages ?? _firebase, onOpen);
    };
    api.onSigningOut = () async => now?.signOut();
  }
}

/// This phone's pushes for one signed-in person, from the sign-in to the sign-out.
class _Registration {
  _Registration(this.api, this.messages, this.onOpen)
    : session = api.sessionRevision {
    _front = AppLifecycleListener(onResume: register);
    unawaited(register());
  }

  final TayarakApi api;
  final PushMessages messages;
  final void Function(PushTarget?) onOpen;
  final int session;

  static const _shortest = Duration(seconds: 30);
  static const _longest = Duration(minutes: 10);

  late final AppLifecycleListener _front;
  final _listeners = <StreamSubscription<Object?>>[];

  /// This phone's address, and the one the service confirmed.
  String? _address, _confirmed;

  /// Every address that went out: the service may hold one whose answer was lost.
  final _sent = <String>{};
  Future<void>? _sending;
  Duration _pause = _shortest;
  Timer? _next;
  bool _trying = false, _over = false;

  /// The same person is still signed in.
  bool get _current =>
      !_over && api.authenticated && api.sessionRevision == session;
  bool get _registered => _address != null && _address == _confirmed;

  /// One try at a time. After a failed one the next comes when the app returns to the front, and otherwise by itself
  /// after a pause that grows.
  Future<void> register() async {
    if (!_current) return end();
    if (_trying || _registered) return;
    _trying = true;
    _next?.cancel();
    try {
      await _try();
    } on Object {
      /* Not registered yet: the next try is set below. */
    }
    _trying = false;
    if (!_current) return end();
    if (_registered) {
      _pause = _shortest;
    } else {
      _next = Timer(_pause, register);
      _pause = _pause * 2 > _longest ? _longest : _pause * 2;
    }
  }

  Future<void> _try() async {
    await messages.start();
    if (!_current) return;
    if (_listeners.isEmpty) await _listen();
    if (_current && _address == null) {
      final address = await messages.address();
      _address ??= address; // One that came meanwhile is newer.
    }
    while (_current && _address != _confirmed) {
      final address = _address!;
      _sent.add(address);
      await (_sending = api.registerDevice(address));
      _confirmed = address;
    }
  }

  /// What works without the service, so it comes before the registration.
  Future<void> _listen() async {
    _listeners.addAll([
      messages.newAddresses.listen((address) {
        _address = address;
        unawaited(register());
      }),
      messages.opened.listen(_open),
      messages.arrived.listen((message) {
        if (_current) unawaited(PushNotices._show(message));
      }),
    ]);
    // The phone registers whatever the answer is: notices then work at once if the person allows them later in the
    // settings.
    unawaited(messages.askPermission().catchError((Object _) {}));
    // The app was closed and the person opened it from a push.
    final first = await messages.first();
    if (first != null) _open(first);
  }

  void _open(RemoteMessage message) {
    if (_current) onOpen(PushTarget.from(message.data));
  }

  /// Nothing more is sent, opened or shown for this person.
  void end() {
    if (_over) return;
    _over = true;
    _next?.cancel();
    _front.dispose();
    for (final listener in _listeners) {
      unawaited(listener.cancel());
    }
  }

  /// An address still on its way arrives first, then the service forgets every one it was given. The client gives this
  /// a few seconds; a request that is later than that is refused, because its session is over.
  Future<void> signOut() async {
    end();
    try {
      await _sending;
    } on Object {
      /* It may have arrived all the same. */
    }
    if (api.sessionRevision == session) {
      await Future.wait(_sent.map(api.removeDevice));
    }
  }
}
