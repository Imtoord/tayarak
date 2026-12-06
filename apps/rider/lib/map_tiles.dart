import 'package:flutter_map/flutter_map.dart';
import 'package:material_ui/material_ui.dart';

/// The basemap (roadmap F4e). Off unless the build names a tile server:
///   --dart-define=MAP_TILE_URL=https://tiles.example/{z}/{x}/{y}.png
/// The owner hosts the tiles (docs/production/MAPS.md); public OpenStreetMap tile servers are not for app traffic.
const mapTileUrl = String.fromEnvironment('MAP_TILE_URL');
bool get basemapEnabled =>
    mapTileUrl.startsWith('https://') &&
    mapTileUrl.contains('{z}') &&
    mapTileUrl.contains('{x}') &&
    mapTileUrl.contains('{y}');

/// The tile layer and the attribution OpenStreetMap's licence (ODbL) requires, or nothing.
List<Widget> basemap() => basemapEnabled
    ? [
        TileLayer(
          urlTemplate: mapTileUrl,
          userAgentPackageName: 'tayarak',
          maxNativeZoom: 19,
        ),
        const SimpleAttributionWidget(
          source: Text('© OpenStreetMap contributors'),
        ),
      ]
    : const [];
