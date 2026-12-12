import 'dart:async';

import 'package:flutter/widgets.dart';

/// Reads a screen again every [every] while it is the one on screen, and at once when the app comes back to the
/// front (QA 1.0.0 B10: an order screen left in the background showed an old status until pulled down).
///
/// [refresh] must be quiet: no spinner and no error that replaces what is shown. Call [dispose] from the state's
/// own `dispose`.
class KeepFresh {
  KeepFresh(
    this.state,
    this.refresh, {
    Duration every = const Duration(seconds: 15),
    this.idle,
  }) {
    _timer = Timer.periodic(every, (_) => _run());
    _lifecycle = AppLifecycleListener(onResume: _run);
  }

  final State state;
  final Future<void> Function() refresh;

  /// False while the screen's own action runs; that action reloads by itself.
  final bool Function()? idle;
  Timer? _timer;
  AppLifecycleListener? _lifecycle;
  bool _running = false;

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
    _timer = null;
    _lifecycle = null;
  }
}
