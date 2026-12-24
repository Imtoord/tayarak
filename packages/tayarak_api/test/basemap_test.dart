import 'dart:convert';

import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/basemap.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/protomaps_style.g.dart';
import 'package:tayarak_api/map/streets.dart';
import 'package:vector_tile_renderer/vector_tile_renderer.dart' as vtr;

class _Warnings implements vtr.Logger {
  final messages = <String>[];
  @override
  void log(vtr.MessageFunction message) {}
  @override
  void warn(vtr.MessageFunction message) => messages.add(message());
}

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  test(
    'chooses Protomaps only when asked, then a raster server, then none',
    () {
      expect(
        basemapKind(provider: 'protomaps', rasterUrl: ''),
        BasemapKind.protomaps,
      );
      expect(
        basemapKind(
          provider: '',
          rasterUrl: 'https://t.example/{z}/{x}/{y}.png',
        ),
        BasemapKind.raster,
      );
      expect(
        basemapKind(
          provider: '',
          rasterUrl: 'http://t.example/{z}/{x}/{y}.png',
        ),
        BasemapKind.none,
      );
      expect(basemapKind(provider: 'other', rasterUrl: ''), BasemapKind.none);
    },
  );

  test('asks the Tayarak API for tiles, never Protomaps or a key', () {
    expect(
      protomapsTileUrl('https://api.example/api/'),
      'https://api.example/api/map/tiles/{z}/{x}/{y}.mvt',
    );
    expect(
      protomapsTileUrl('http://10.0.2.2:3003/api'),
      'http://10.0.2.2:3003/api/map/tiles/{z}/{x}/{y}.mvt',
    );
    for (final style in [protomapsLightArabic, protomapsLightEnglish]) {
      expect(style, isNot(contains('key=')));
      expect(style, isNot(contains('protomaps.com')));
    }
  });

  test('reads every layer of the style in both languages', () {
    for (final language in AppLanguage.values) {
      final warnings = _Warnings();
      final theme = protomapsTheme(language, logger: warnings);
      final layers = jsonDecode(
        language == AppLanguage.en
            ? protomapsLightEnglish
            : protomapsLightArabic,
      ) as List;
      expect(theme.layers.length, greaterThan(40));
      expect(
        theme.layers.length,
        layers.length,
        reason: 'unsupported layers: ${warnings.messages.take(5)}',
      );
    }
  });

  test('labels prefer the name in the app language', () {
    expect(protomapsLightArabic, contains('"name:ar"'));
    expect(protomapsLightEnglish, contains('"name:en"'));
  });

  testWidgets('draws the vector layer with the attribution, in each language', (
    tester,
  ) async {
    for (final language in AppLanguage.values) {
      appLanguage.value = language;
      await tester.pumpWidget(
        MaterialApp(
          home: FlutterMap(
            options: const MapOptions(
              initialCenter: LatLng(30.0444, 31.2357),
              initialZoom: 14,
            ),
            children: basemap(
              provider: 'protomaps',
              apiBase: 'http://127.0.0.1:9/api/',
            ),
          ),
        ),
      );
      final layer = tester.widget<StreetLayer>(find.byType(StreetLayer));
      expect(layer.key, ValueKey('protomaps-${language.name}'));
      expect(find.text(protomapsAttribution), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      // The layer's delayed tile loading ends once it is gone.
      await tester.pump(const Duration(seconds: 5));
    }
  });

  testWidgets('the credit stays above a page that lies over the map’s foot', (
    tester,
  ) async {
    for (final covered in [0.0, 16.0]) {
      final layers = basemap(
        provider: '',
        rasterUrl: 'https://t.example/{z}/{x}/{y}.png',
        coveredFoot: covered,
      );
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: layers.last)));
      final map = tester.getRect(find.byType(MapAttribution));
      final credit = tester.getRect(find.text('© OpenStreetMap contributors'));
      expect(map.bottom - credit.bottom, covered + 6);
    }
  });

  test('keeps the raster server path and nothing when unset', () {
    final raster = basemap(
      provider: '',
      rasterUrl: 'https://t.example/{z}/{x}/{y}.png',
    );
    expect(raster.first, isA<TileLayer>());
    expect(basemap(provider: '', rasterUrl: ''), isEmpty);
  });
}
