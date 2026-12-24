/// The basemap under the customer's address pin and the Rider's route (roadmap F4e, MAP-01), chosen at build time:
///
/// - `--dart-define=MAP_PROVIDER=protomaps`: Protomaps vector tiles through the Tayarak API (`/api/map/tiles`). The
///   Protomaps key stays on the API server; the app only talks to the API it already uses.
/// - otherwise `--dart-define=MAP_TILE_URL=https://tiles.example/{z}/{x}/{y}.png`: the owner's own raster tile
///   server (docs/production/MAPS.md). Public OpenStreetMap tile servers are not for app traffic.
/// - neither: no basemap; the screens show their pins and lists without one.
///
/// The basemap only draws streets. Routes, prices and positions on top come from the authorised API answers, and
/// road distances come from OSRM on the server, never from the map.
library;

import 'dart:convert';

import 'package:flutter_map/flutter_map.dart';
import 'package:material_ui/material_ui.dart';
import 'package:vector_tile_renderer/vector_tile_renderer.dart' as vtr;

import 'l10n.dart';
import 'map/protomaps_style.g.dart';
import 'map/streets.dart';

const mapProvider = String.fromEnvironment('MAP_PROVIDER');
const mapTileUrl = String.fromEnvironment('MAP_TILE_URL');

/// The API base every screen uses (see `TayarakApi.configured`).
const configuredApiBase = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'http://127.0.0.1:3001/api/',
);

enum BasemapKind { protomaps, raster, none }

/// Protomaps serves zoom 0–15; closer views enlarge zoom-15 tiles.
const protomapsMaxZoom = 15;
const protomapsAttribution = 'Protomaps © OpenStreetMap contributors';

bool _rasterTemplate(String url) =>
    url.startsWith('https://') &&
    url.contains('{z}') &&
    url.contains('{x}') &&
    url.contains('{y}');

BasemapKind basemapKind({
  String provider = mapProvider,
  String rasterUrl = mapTileUrl,
}) {
  if (provider.trim() == 'protomaps') return BasemapKind.protomaps;
  return _rasterTemplate(rasterUrl) ? BasemapKind.raster : BasemapKind.none;
}

bool get basemapEnabled => basemapKind() != BasemapKind.none;

/// The API's tile address for [apiBase], such as `https://api.example/api/map/tiles/{z}/{x}/{y}.mvt`.
String protomapsTileUrl(String apiBase) {
  final base = Uri.parse(apiBase);
  final path = base.path.endsWith('/') ? base.path : '${base.path}/';
  return '${base.replace(path: path, query: null, fragment: null)}map/tiles/{z}/{x}/{y}.mvt';
}

final _themes = <AppLanguage, vtr.Theme>{};

/// The Protomaps light style with labels in [language], read once per language.
vtr.Theme protomapsTheme(AppLanguage language, {vtr.Logger? logger}) {
  vtr.Theme read() => vtr.ThemeReader(logger: logger).read({
    // Drawn tiles are kept on the phone under this name, so each language has its own; raise the version with the
    // style (map/protomaps_style.g.dart) or the way it is drawn (map/streets.dart), or phones keep the old pictures.
    'id': 'tayarak-${language.name}',
    'metadata': {'version': 2},
    'version': 8,
    'sources': {
      'protomaps': {'type': 'vector'},
    },
    'layers': jsonDecode(
      language == AppLanguage.en ? protomapsLightEnglish : protomapsLightArabic,
    ),
  });
  return logger == null ? _themes.putIfAbsent(language, read) : read();
}

/// The basemap layers and the attribution OpenStreetMap's licence (ODbL) requires, or nothing. Where the page lies over
/// the map's foot, [coveredFoot] says how much of it, so the credit stays in view above that.
List<Widget> basemap({
  String provider = mapProvider,
  String rasterUrl = mapTileUrl,
  String apiBase = configuredApiBase,
  double coveredFoot = 0,
}) => switch (basemapKind(provider: provider, rasterUrl: rasterUrl)) {
  BasemapKind.protomaps => [
    StreetLayer(
      key: ValueKey('protomaps-${appLanguage.value.name}'),
      theme: protomapsTheme(appLanguage.value),
      source: 'protomaps',
      urlTemplate: protomapsTileUrl(apiBase),
      maximumZoom: protomapsMaxZoom,
    ),
    MapAttribution(protomapsAttribution, coveredFoot: coveredFoot),
  ],
  BasemapKind.raster => [
    TileLayer(
      urlTemplate: rasterUrl,
      userAgentPackageName: 'tayarak',
      maxNativeZoom: 19,
    ),
    MapAttribution('© OpenStreetMap contributors', coveredFoot: coveredFoot),
  ],
  BasemapKind.none => const [],
};

/// Room around the pins in the first view of a map: more at its foot, where the credit line is.
EdgeInsets pinRoom(double side) =>
    EdgeInsets.fromLTRB(side, side, side, side + 20);

/// The credit OpenStreetMap's licence requires, in a corner of the map. It wraps instead of overflowing on a narrow
/// phone or with large text, and stays in the same corner in both languages.
class MapAttribution extends StatelessWidget {
  const MapAttribution(this.text, {super.key, this.coveredFoot = 0});
  final String text;
  final double coveredFoot;
  @override
  Widget build(BuildContext context) => Align(
    alignment: AlignmentDirectional.bottomStart,
    child: Container(
      margin: EdgeInsets.fromLTRB(4, 4, 4, 4 + coveredFoot),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: const Color(0xDDFFFFFF),
        borderRadius: BorderRadius.circular(4),
      ),
      child: Text(
        text,
        textDirection: TextDirection.ltr,
        style: const TextStyle(fontSize: 11, color: Color(0xFF333333)),
      ),
    ),
  );
}
