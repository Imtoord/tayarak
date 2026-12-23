import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/basemap.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/streets.dart';

/// The streets on a phone network, against a real server on this machine: slow, cut, silent and refusing.
void main() {
  late HttpServer server;
  late Directory temp;

  /// Every request the server got, by path.
  late List<String> asked;

  /// What the server does with one request; the number counts from 0.
  late Future<void> Function(HttpRequest request, int number) answer;

  Future<void> good(HttpRequest request, [int _ = 0]) async {
    // An empty tile is a valid one: only the land colour.
    request.response.statusCode = 200;
    await request.response.close();
  }

  Future<void> cut(HttpRequest request) async =>
      (await request.response.detachSocket(writeHeaders: false)).destroy();

  setUp(() {
    HttpOverrides.global = null;
    PaintingBinding.instance.imageCache
      ..clear()
      ..clearLiveImages();
    temp = Directory.systemTemp.createTempSync('streets');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('plugins.flutter.io/path_provider'),
          (_) async => temp.path,
        );
    asked = [];
    answer = good;
  });

  Future<void> serve(WidgetTester tester) => tester.runAsync(() async {
    server = await HttpServer.bind('127.0.0.1', 0);
    server.listen((request) {
      final number = asked.length;
      asked.add(request.uri.path);
      unawaited(answer(request, number).catchError((Object _) {}));
    });
  });

  /// Real time and frames together, until [done] or [limit] (long: a busy computer draws slowly).
  Future<void> run(
    WidgetTester tester, {
    Duration limit = const Duration(seconds: 45),
    bool Function()? done,
  }) async {
    final clock = Stopwatch()..start();
    while (clock.elapsed < limit && !(done?.call() ?? false)) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 25)),
      );
      await tester.pump(const Duration(milliseconds: 25));
    }
  }

  Future<void> leave(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await run(tester, limit: const Duration(milliseconds: 200));
    await tester.runAsync(() => server.close(force: true));
    try {
      temp.deleteSync(recursive: true);
    } on FileSystemException {
      // Windows may still hold a file; it is the system's temporary folder.
    }
  }

  Iterable<RawImage> pictures(WidgetTester tester) =>
      tester.widgetList<RawImage>(find.byType(RawImage));
  bool complete(WidgetTester tester) =>
      pictures(tester).isNotEmpty &&
      pictures(tester).every((picture) => picture.image != null);

  Widget map({
    Key? layer,
    Duration patience = const Duration(seconds: 12),
    MapController? controller,
  }) => MaterialApp(
    home: FlutterMap(
      mapController: controller,
      options: const MapOptions(
        initialCenter: LatLng(27.5661, 30.8118),
        initialZoom: 14,
      ),
      children: [
        StreetLayer(
          key: layer,
          theme: protomapsTheme(AppLanguage.ar),
          source: 'protomaps',
          urlTemplate: protomapsTileUrl('http://127.0.0.1:${server.port}/api/'),
          maximumZoom: protomapsMaxZoom,
          patience: patience,
        ),
      ],
    ),
  );

  testWidgets('draws every tile, asking once for each', (tester) async {
    await serve(tester);
    await tester.pumpWidget(map());
    await run(tester, done: () => complete(tester));
    expect(complete(tester), isTrue);
    expect(asked.toSet().length, asked.length);
    await leave(tester);
  });

  testWidgets('a map rebuilt while its tiles load still draws them all', (
    tester,
  ) async {
    answer = (request, _) async {
      await Future<void>.delayed(const Duration(milliseconds: 500));
      await good(request);
    };
    await serve(tester);
    await tester.pumpWidget(map(layer: const ValueKey(1)));
    await run(tester, limit: const Duration(milliseconds: 300));
    await tester.pumpWidget(map(layer: const ValueKey(2)));
    await run(tester, done: () => complete(tester));
    expect(complete(tester), isTrue);
    await leave(tester);
  });

  testWidgets('a tile left and asked for again while it loads is drawn', (
    tester,
  ) async {
    answer = (request, _) async {
      await Future<void>.delayed(const Duration(milliseconds: 500));
      await good(request);
    };
    await serve(tester);
    final controller = MapController();
    await tester.pumpWidget(map(controller: controller));
    await run(tester, limit: const Duration(milliseconds: 150));
    controller.move(const LatLng(27.9, 30.2), 14);
    await run(tester, limit: const Duration(milliseconds: 150));
    controller.move(const LatLng(27.5661, 30.8118), 14);
    await run(tester, done: () => complete(tester));
    expect(complete(tester), isTrue);
    await leave(tester);
  });

  testWidgets('the streets come by themselves when the network is back', (
    tester,
  ) async {
    var away = true;
    answer = (request, _) => away ? cut(request) : good(request);
    await serve(tester);
    await tester.pumpWidget(map());
    await run(tester, limit: const Duration(milliseconds: 1500));
    expect(pictures(tester).every((picture) => picture.image == null), isTrue);
    away = false;
    await run(tester, done: () => complete(tester));
    expect(complete(tester), isTrue);
    await leave(tester);
  });

  testWidgets('silent requests are given up and asked again', (tester) async {
    // As many as the layer sends at a time, so without giving up nothing else would ever be asked.
    answer = (request, number) async => number < 8 ? null : await good(request);
    await serve(tester);
    await tester.pumpWidget(map(patience: const Duration(seconds: 1)));
    await run(tester, done: () => complete(tester));
    expect(complete(tester), isTrue);
    await leave(tester);
  });

  testWidgets('a slow tile that keeps coming is waited for', (tester) async {
    // A layer without shapes, ten bytes long: a tile may hold any number of them.
    const layer = [0x1A, 0x08, 0x78, 0x02, 0x0A, 0x01, 0x78, 0x28, 0x80, 0x20];
    answer = (request, _) async {
      request.response
        ..statusCode = 200
        ..contentLength = layer.length * 4
        ..bufferOutput = false;
      for (var part = 0; part < 4; part++) {
        request.response.add(layer);
        await request.response.flush();
        await Future<void>.delayed(const Duration(milliseconds: 600));
      }
      await request.response.close();
    };
    await serve(tester);
    await tester.pumpWidget(map(patience: const Duration(seconds: 2)));
    await run(tester, done: () => complete(tester));
    expect(complete(tester), isTrue);
    expect(asked.toSet().length, asked.length, reason: 'none asked twice');
    await leave(tester);
  });

  testWidgets('a clear refusal is not asked again, a busy server is', (
    tester,
  ) async {
    answer = (request, _) async {
      request.response.statusCode = 403;
      await request.response.close();
    };
    await serve(tester);
    await tester.pumpWidget(map());
    await run(tester, limit: const Duration(seconds: 3));
    expect(asked.toSet().length, asked.length);
    await tester.pumpWidget(const SizedBox());
    asked.clear();
    answer = (request, number) async {
      if (number >= 8) return good(request);
      request.response.statusCode = 503;
      await request.response.close();
    };
    await tester.pumpWidget(map());
    await run(tester, done: () => complete(tester));
    expect(complete(tester), isTrue);
    await leave(tester);
  });

  testWidgets('closer than the last drawn zoom the streets stay', (
    tester,
  ) async {
    await serve(tester);
    final controller = MapController();
    await tester.pumpWidget(map(controller: controller));
    controller.move(const LatLng(27.5661, 30.8118), 20);
    await run(tester, done: () => complete(tester));
    expect(complete(tester), isTrue);
    await leave(tester);
  });

  testWidgets('nothing is asked for once the map is gone', (tester) async {
    answer = (request, _) => cut(request);
    await serve(tester);
    await tester.pumpWidget(map());
    await run(tester, limit: const Duration(milliseconds: 500));
    await tester.pumpWidget(const SizedBox());
    await run(tester, limit: const Duration(milliseconds: 200));
    final before = asked.length;
    await run(tester, limit: const Duration(seconds: 3));
    expect(asked.length, before);
    await leave(tester);
  });

  test('each language keeps its own drawn tiles', () {
    expect(
      protomapsTheme(AppLanguage.ar).id,
      isNot(protomapsTheme(AppLanguage.en).id),
    );
  });
}
