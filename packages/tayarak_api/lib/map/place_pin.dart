/// The pin a person puts on a map, or reads a place from.
library;

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';

import '../ui.dart';

/// A pin whose tip stands on [at]. With its middle there, the tip shows a door about 18 metres too far south at the
/// zoom a door is chosen at, and a person moves the place to correct a pin that was right.
Marker placePin(
  LatLng at, {
  required String label,
  Color color = tayarakRed,
  double size = 40,
}) => Marker(
  point: at,
  width: size,
  height: size,
  // The tip of Icons.location_on is at 22 of the icon's 24 parts from its top.
  alignment: const Alignment(0, 2 * (1 - 22 / 24) - 1),
  child: Icon(
    Icons.location_on,
    size: size,
    color: color,
    semanticLabel: label,
  ),
);
