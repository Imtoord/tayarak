import 'dart:async';

import 'package:flutter/widgets.dart';

import 'live_signals.dart';

/// Reads a screen again every [every] while it is the one on screen, and at once when the person comes back to it:
/// the app returns to the front (QA 1.0.0 B10: an order screen left in the background showed an old status until pulled
/// down), or the page that covered it closes.
///
/// With [live] it also reads at the moment the service says that something changed ([LiveSignals]), and then asks by
/// itself only every [whileLive]: a safety net, not the way the screen hears of changes.
///
/// [refresh] must be quiet: no spinner and no error that replaces what is shown. Call [dispose] from the state's
/// own `dispose`.
class KeepFresh {
  KeepFresh(
    this.state,
    this.refresh, {
    this.every = const Duration(seconds: 15),
    this.next,
    this.idle,
    this.live = false,
    this.positions = false,
  }) {
    _wait();
    if (live) _signals = LiveSignals.current?.signals.listen(_hear);
    _lifecycle = AppLifecycleListener(onResume: _run);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_timer == null || !state.mounted) return;
      _covered = ModalRoute.of(state.context)?.secondaryAnimation
        ?..addStatusListener(_uncovered);
    });
  }

  final State state;
  final Future<void> Function() refresh;
  final Duration every;

  /// The wait before the next read, asked anew each time; [every] without it.
  final Duration Function()? next;

  /// False while the screen's own action runs; that action reloads by itself.
  final bool Function()? idle;

  /// Read again when the service says so; with [positions] also each time a Rider this person follows moved.
  final bool live, positions;
  static const whileLive = Duration(minutes: 2);
  StreamSubscription<LiveSignal>? _signals;
  var _waited = Duration.zero;
  Timer? _timer;
  AppLifecycleListener? _lifecycle;

  /// Runs forward while another page slides over this one, and back when it closes.
  Animation<double>? _covered;
  bool _running = false, _again = false;

  void _wait() {
    final wait = next?.call() ?? every;
    _timer = Timer(wait, () {
      _waited += wait;
      if (!_told || _again || _waited >= whileLive) _run();
      _wait();
    });
  }

  /// The service tells this screen of changes now, so asking by itself is only the safety net.
  bool get _told => live && (LiveSignals.current?.connected ?? false);

  void _hear(LiveSignal signal) {
    if (signal.position && !positions) return;
    // What changed while a read was on its way may not be in its answer, and under a dialog or during the screen's own
    // action nothing is read: the next tick does it.
    if (_running || !_showing) _again = true;
    _run();
  }

  /// Starts the wait again: [next] has become shorter.
  void restart() {
    if (_timer == null) return;
    _timer!.cancel();
    _wait();
  }

  void _uncovered(AnimationStatus status) {
    if (status == AnimationStatus.dismissed) _run();
  }

  bool get _showing {
    if (!state.mounted || !(idle?.call() ?? true)) return false;
    return ModalRoute.of(state.context)?.isCurrent ?? true;
  }

  Future<void> _run() async {
    if (_running || !_showing) return;
    _running = true;
    _again = false;
    _waited = Duration.zero;
    try {
      await refresh();
    } on Object {
      // Quiet: the next tick or a pull to refresh tries again.
    } finally {
      _running = false;
    }
    if (_again) await _run();
  }

  void dispose() {
    _timer?.cancel();
    unawaited(_signals?.cancel());
    _lifecycle?.dispose();
    _covered?.removeStatusListener(_uncovered);
    _timer = null;
    _lifecycle = null;
    _covered = null;
  }
}
