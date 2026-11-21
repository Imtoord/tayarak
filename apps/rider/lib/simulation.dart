import 'package:flutter/foundation.dart';

/// An isolated UI simulator. Never calls the API, requests GPS or bills a route.
class DispatchSimulation extends ChangeNotifier {
  DispatchSimulation(this.fixture);
  final Map<String, dynamic> fixture;
  bool running = false;
  bool stale = false;
  bool offline = false;
  bool frozen = false;
  bool accepted = false;
  int tick = 0;
  int ageSeconds = 0;
  int offerSeconds = 45;
  List<List<double>> get route => [
    ..._points(fixture['route']),
    if (accepted) ..._points(fixture['offer']['routeExtension']),
  ];
  List<List<double>> _points(dynamic raw) => (raw as List)
      .map((p) => (p as List).map((n) => (n as num).toDouble()).toList())
      .toList();
  List<double> get position {
    final path = route;
    final segment = (tick ~/ 20).clamp(0, path.length - 2);
    final progress = tick >= (path.length - 1) * 20 ? 1.0 : (tick % 20) / 20;
    return List.generate(
      2,
      (axis) =>
          path[segment][axis] +
          (path[segment + 1][axis] - path[segment][axis]) * progress,
    );
  }

  bool get canAccept =>
      !accepted && !frozen && !offline && !stale && offerSeconds > 0;
  bool accept() {
    if (!canAccept) {
      return false;
    }
    accepted = true;
    notifyListeners();
    return true;
  }

  void step() {
    if (offerSeconds > 0 && !accepted) {
      offerSeconds--;
    }
    if (offline || stale) {
      ageSeconds++;
    }
    if (running &&
        !offline &&
        !stale &&
        !frozen &&
        tick < (route.length - 1) * 20) {
      tick++;
    }
    notifyListeners();
  }

  void toggleRun() {
    running = !running;
    notifyListeners();
  }

  void toggleOffline() {
    offline = !offline;
    if (!offline) {
      ageSeconds = 0;
    }
    notifyListeners();
  }

  void toggleStale() {
    stale = !stale;
    if (!stale) {
      ageSeconds = 0;
    }
    notifyListeners();
  }

  void freeze() {
    frozen = true;
    running = false;
    notifyListeners();
  }

  void reset() {
    running = false;
    stale = false;
    offline = false;
    frozen = false;
    accepted = false;
    tick = 0;
    ageSeconds = 0;
    offerSeconds = 45;
    notifyListeners();
  }
}
