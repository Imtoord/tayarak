import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_rider/simulation.dart';

void main() {
  late DispatchSimulation model;
  setUp(() {
    model = DispatchSimulation(
      jsonDecode(File('assets/dispatch.json').readAsStringSync()),
    );
  });
  tearDown(() {
    model.dispose();
  });
  test('acceptance is explicit, adds complete stops once and preserves initial orders', () {
    expect(model.route.length, 9);
    expect(model.accept(), isTrue);
    expect(model.accept(), isFalse);
    expect(model.route.length, 12);
    expect(model.fixture['stops'].length, 4);
  });
  test('offline and stale freeze movement and reject acceptance', () {
    model.toggleRun();
    model.step();
    final tick = model.tick;
    model.toggleOffline();
    model.step();
    expect(model.tick, tick);
    expect(model.accept(), isFalse);
    model.toggleOffline();
    model.toggleStale();
    model.step();
    expect(model.tick, tick);
    expect(model.accept(), isFalse);
    model.toggleStale();
    model.step();
    expect(model.tick, tick + 1);
  });
  test(
    'expiry cannot revive, cancellation retains route and requires reset',
    () {
      for (var i = 0; i < 45; i++) {
        model.step();
      }
      expect(model.accept(), isFalse);
      model.reset();
      expect(model.accept(), isTrue);
      model.freeze();
      model.toggleRun();
      model.step();
      expect(model.tick, 0);
      expect(model.route.length, 12);
      expect(model.accept(), isFalse);
    },
  );
  test('motion interpolates and stops at the last route coordinate', () {
    model.toggleRun();
    for (var i = 0; i < 500; i++) {
      model.step();
    }
    expect(model.position, model.route.last);
    expect(model.tick, 160);
  });
}
