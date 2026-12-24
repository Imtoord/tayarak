import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/basemap.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/streets.dart';
import 'package:vector_tile_renderer/vector_tile_renderer.dart' as vtr;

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
    double zoom = 14,
    vtr.Theme? theme,
  }) => MaterialApp(
    home: FlutterMap(
      mapController: controller,
      options: MapOptions(
        initialCenter: const LatLng(27.5661, 30.8118),
        initialZoom: zoom,
      ),
      children: [
        StreetLayer(
          key: layer,
          theme: theme ?? protomapsTheme(AppLanguage.ar),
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

  testWidgets('moved in its first frame, the map draws the new place', (
    tester,
  ) async {
    await serve(tester);
    final controller = MapController();
    // A screen that shows the whole way as soon as its map stands there.
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => controller.move(const LatLng(27.5661, 30.8118), 16),
    );
    await tester.pumpWidget(map(controller: controller));
    bool sharp() =>
        complete(tester) &&
        find
            .byType(RawImage)
            .evaluate()
            .every((picture) => picture.size!.width.round() == 256);
    await run(tester, limit: const Duration(seconds: 15), done: sharp);
    expect(sharp(), isTrue);
    await leave(tester);
  });

  testWidgets('a street keeps its width from one tile to the next', (
    tester,
  ) async {
    final tile = _streetTile();
    answer = (request, _) async {
      request.response.add(tile);
      await request.response.close();
    };
    await serve(tester);
    var edges = 0;
    // The server's last zoom, then every closer zoom cut out of it.
    for (final zoom in [15, 16, 17, 18]) {
      await tester.pumpWidget(
        KeyedSubtree(
          key: ValueKey(zoom),
          child: map(zoom: zoom.toDouble(), theme: _onlyStreets),
        ),
      );
      await run(tester, done: () => complete(tester));
      expect(complete(tester), isTrue);
      for (final picture in pictures(tester)) {
        final image = picture.image!;
        final pixels = (await tester.runAsync(
          () => image.toByteData(format: ui.ImageByteFormat.rawStraightRgba),
        ))!;
        // How much of one row or column is street.
        int street({int? x, int? y}) {
          var found = 0;
          for (var i = 0; i < (x == null ? image.width : image.height); i++) {
            final at = ((y ?? i) * image.width + (x ?? i)) * 4;
            if (pixels.getUint8(at) > 128 && pixels.getUint8(at + 1) < 128) {
              found++;
            }
          }
          return found;
        }

        final last = image.width - 1;
        for (final (edge, inside) in [
          (street(x: 0), street(x: 24)),
          (street(x: last), street(x: last - 24)),
          (street(y: 0), street(y: 24)),
          (street(y: last), street(y: last - 24)),
        ]) {
          if (edge == 0 || inside == 0) continue; // It does not cross here.
          edges++;
          expect(edge, closeTo(inside, 3), reason: 'zoom $zoom');
        }
      }
    }
    expect(edges, greaterThan(8));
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

/// Only streets, 20 wide at every zoom, on white.
final _onlyStreets = vtr.ThemeReader().read({
  'id': 'only-streets',
  'metadata': {'version': 1},
  'version': 8,
  'sources': {
    'protomaps': {'type': 'vector'},
  },
  'layers': [
    {
      'id': 'land',
      'type': 'background',
      'paint': {'background-color': '#ffffff'},
    },
    {
      'id': 'streets',
      'type': 'line',
      'source': 'protomaps',
      'source-layer': 'roads',
      'paint': {'line-color': '#ff0000', 'line-width': 20},
    },
  ],
});

/// A vector tile with one slanting street that goes on past both sides, as the map's own tiles do.
List<int> _streetTile() {
  List<int> number(int value) => [
    for (; value > 127; value >>= 7) (value & 127) | 128,
    value,
  ];
  int step(int value) => value < 0 ? -value * 2 - 1 : value * 2;
  List<int> field(int id, List<int> bytes) => [
    ...number(id << 3 | 2),
    ...number(bytes.length),
    ...bytes,
  ];
  const x = -400, y = 100, dx = 4900, dy = 2450;
  final feature = [
    ...field(2, [0, 0]), // kind = road
    ...number(3 << 3), 2, // a line
    ...field(4, [
      ...[9, ...number(step(x)), ...number(step(y))], // move to
      ...[10, ...number(step(dx)), ...number(step(dy))], // line to
    ]),
  ];
  return field(3, [
    ...number(15 << 3), 2, // version 2
    ...field(1, utf8.encode('roads')),
    ...field(2, feature),
    ...field(3, utf8.encode('kind')),
    ...field(4, field(1, utf8.encode('road'))),
    ...number(5 << 3), ...number(4096),
  ]);
}
