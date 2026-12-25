import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';

import 'tayarak_api.dart';

/// What the open line said: something changed, or a Rider moved. [gone] is an offer that is over for everybody who saw
/// it. It never says what changed; the screens read that themselves.
class LiveSignal {
  const LiveSignal({this.position = false, this.gone});
  final bool position;
  final String? gone;
}

/// The open line from the service (docs/production/LIVE_SIGNALS.md): the apps hear at the moment something of theirs
/// changes, instead of asking every few seconds.
///
/// It is open only while the app is in front and somebody is signed in. When it breaks it opens again by itself, and
/// the screens ask as they did before until then ([connected] is false). A line that says nothing for 45 seconds
/// (the service sends a beat every 20) counts as broken: a phone that changed networks is not told.
class LiveSignals {
  LiveSignals(this.api) {
    _lifecycle = AppLifecycleListener(onStateChange: _seen);
    _sessions = api.sessionChanges.listen((_) => _sessionChanged());
    final state = WidgetsBinding.instance.lifecycleState;
    if (state != null) _front = _inFront(state);
    _next(Duration.zero);
  }

  final TayarakApi api;
  final _signals = StreamController<LiveSignal>.broadcast();

  /// Changes, and one more each time the line opens: what happened while it was closed is not told again.
  Stream<LiveSignal> get signals => _signals.stream;

  /// Whether the service would tell the app of a change now. Screens ask rarely while it is true.
  bool get connected => _connected;
  bool _connected = false;

  /// The one line of the running app, for the screens that refresh by it. None in tests and before the app starts it.
  static LiveSignals? current;

  static const silence = Duration(seconds: 45);
  static const _waits = [1, 2, 5, 10, 30];
  late final AppLifecycleListener _lifecycle;
  late final StreamSubscription<void> _sessions;
  StreamSubscription<String>? _line;
  Timer? _retry, _quiet;
  bool _front = true, _over = false, _opening = false;
  int _failures = 0, _session = -1;

  static bool _inFront(AppLifecycleState state) =>
      state == AppLifecycleState.resumed || state == AppLifecycleState.inactive;

  void _seen(AppLifecycleState state) {
    final front = _inFront(state);
    if (front == _front) return;
    _front = front;
    _failures = 0;
    _close();
    if (front) _next(Duration.zero);
  }

  /// Signed in or out, or as somebody else: the line belongs to the session that opened it.
  void _sessionChanged() {
    if (_session == api.sessionRevision && _line != null) return;
    _failures = 0;
    _close();
    _next(Duration.zero);
  }

  void _next(Duration wait) {
    _retry?.cancel();
    _retry = _over || !_front ? null : Timer(wait, () => unawaited(_open()));
  }

  Future<void> _open() async {
    if (_opening || _over || !_front) return;
    // Nobody is signed in: the next sign-in opens the line.
    if (!api.authenticated) return;
    _opening = true;
    final session = _session = api.sessionRevision;
    try {
      final lines = await api.liveSignals();
      if (_over || !_front || session != api.sessionRevision) {
        unawaited(lines.listen(null).cancel());
        return;
      }
      _hush();
      var kind = '';
      _line = lines.listen(
        (line) {
          _hush();
          if (line.startsWith('event: ')) kind = line.substring(7);
          if (line.startsWith('data: ')) _tell(kind, line.substring(6));
        },
        onError: (Object _) => _lost(),
        onDone: _lost,
        cancelOnError: true,
      );
    } on ApiException {
      _lost();
    } finally {
      _opening = false;
      // The app came back, or another person signed in, while this one was opening.
      if (!_over && _front && _line == null && _retry?.isActive != true) {
        _next(const Duration(seconds: 1));
      }
    }
  }

  void _tell(String kind, String data) {
    if (kind == 'ready') {
      _connected = true;
      _failures = 0;
    } else if (kind != 'change' && kind != 'position') {
      return;
    }
    String? gone;
    try {
      final value = jsonDecode(data);
      if (value is Map && value['gone'] is String) {
        gone = value['gone'] as String;
      }
    } on FormatException {
      return;
    }
    _signals.add(LiveSignal(position: kind == 'position', gone: gone));
  }

  void _hush() {
    _quiet?.cancel();
    _quiet = Timer(silence, _lost);
  }

  void _lost() {
    _close();
    final wait = _waits[_failures.clamp(0, _waits.length - 1)];
    _failures++;
    _next(Duration(seconds: wait));
  }

  void _close() {
    _connected = false;
    _quiet?.cancel();
    _retry?.cancel();
    unawaited(_line?.cancel());
    _line = null;
  }

  void dispose() {
    _over = true;
    _close();
    _lifecycle.dispose();
    unawaited(_sessions.cancel());
    unawaited(_signals.close());
    if (current == this) current = null;
  }
}
