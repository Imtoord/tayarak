import 'dart:async';

import 'package:flutter/widgets.dart';

/// Reads a screen again every [every] while it is the one on screen, and at once when the person comes back to it:
/// the app returns to the front (QA 1.0.0 B10: an order screen left in the background showed an old status until pulled
/// down), or the page that covered it closes.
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
  }) {
    _wait();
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
  Timer? _timer;
  AppLifecycleListener? _lifecycle;

  /// Runs forward while another page slides over this one, and back when it closes.
  Animation<double>? _covered;
  bool _running = false;

  void _wait() => _timer = Timer(next?.call() ?? every, () {
    _run();
    _wait();
  });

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
    try {
      await refresh();
    } on Object {
      // Quiet: the next tick or a pull to refresh tries again.
    } finally {
      _running = false;
    }
  }

  void dispose() {
    _timer?.cancel();
    _lifecycle?.dispose();
    _covered?.removeStatusListener(_uncovered);
    _timer = null;
    _lifecycle = null;
    _covered = null;
  }
}
