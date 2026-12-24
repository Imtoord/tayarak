/// How the maps of the Rider's app move: under their fingers, and with them.
library;

import 'dart:math' show max;

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/map/moving_marker.dart';

/// A map of this app moves and zooms under the fingers but never turns: north stays up and the names upright.
const mapTouch = InteractionOptions(
  flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
);

/// What the trip's map shows while nobody touches it.
enum MapMode {
  /// The whole way. It moves only when the Rider has left what it shows.
  whole,

  /// Close up: it goes with the Rider and keeps them near the middle.
  near,

  /// Where the Rider's finger put it.
  put,
}

/// The trip's map. In [MapMode.near] it glides in step with the [MovingMarker] of the same place, so the arrow keeps
/// its spot while the streets go by. It waits while fingers are on it, and tells a drag, which leaves the Rider, from
/// a zoom, which only changes how close it is.
class RiderMap extends StatefulWidget {
  const RiderMap({
    super.key,
    required this.map,
    required this.at,
    required this.mode,
    required this.room,
    required this.start,
    required this.fit,
    required this.onDrag,
    required this.onZoom,
    required this.onLeft,
    required this.children,
  });

  /// The change in metres that is a move, for the arrow and for the map under it.
  static const stillWithin = 5.0;

  /// The least zoom of [MapMode.near]: the streets can be read.
  static const nearZoom = 16.0;
  final MapController map;

  /// Where the Rider is; null while nobody knows.
  final LatLng? at;
  final MapMode mode;

  /// What the card on top, the buttons and the pins take from the map.
  final EdgeInsets room;
  final LatLng start;
  final CameraFit? fit;

  /// One finger moved the map; two fingers or a double tap zoomed it.
  final VoidCallback onDrag, onZoom;

  /// In [MapMode.whole] the Rider rode on and left what the map shows.
  final VoidCallback onLeft;
  final List<Widget> children;

  /// From the middle of a map to the middle of what [room] leaves of it.
  static Offset middle(EdgeInsets room) =>
      Offset((room.left - room.right) / 2, (room.top - room.bottom) / 2);
  @override
  State<RiderMap> createState() => _RiderMapState();
}

class _RiderMapState extends State<RiderMap>
    with SingleTickerProviderStateMixin {
  late final AnimationController glide;

  /// The place the arrow goes to, by the same rule as [MovingMarker].
  LatLng? shown;

  /// The glide under way: from the place now in the arrow's spot, to [to].
  LatLng? from, to;
  Offset spot = Offset.zero;

  /// Fingers on the map, and whether this touch ever had more than one: the last one to leave often slips a little.
  int fingers = 0;
  bool several = false;

  /// A double tap is still zooming.
  bool zooming = false;
  bool get touched => fingers > 0 || zooming;

  /// Where the Rider stood when they zoomed: until they ride on, what the map shows is what they want to see.
  LatLng? zoomedAt;

  @override
  void initState() {
    super.initState();
    shown = widget.at;
    glide = AnimationController(vsync: this, duration: MovingMarker.glide)
      ..addListener(step);
    if (widget.mode == MapMode.near) bringNear();
  }

  @override
  void didUpdateWidget(RiderMap old) {
    super.didUpdateWidget(old);
    final at = widget.at, before = shown;
    if (at == null ||
        before == null ||
        metersBetween(before, at) >= RiderMap.stillWithin) {
      shown = at;
    }
    switch (widget.mode) {
      case MapMode.near when old.mode != MapMode.near:
        bringNear(least: RiderMap.nearZoom);
      case MapMode.near:
        keepNear();
      case MapMode.whole:
        glide.stop();
        lookAfter();
      case MapMode.put:
        glide.stop();
    }
  }

  @override
  void dispose() {
    glide.dispose();
    super.dispose();
  }

  /// The map as it lies now; null before it has a size.
  MapCamera? get camera => switch (widget.map.camera) {
    final now when now.nonRotatedSize != MapCamera.kImpossibleSize => now,
    _ => null,
  };

  /// Puts the arrow in its spot at once. A map may not move while the page is being built, so after that.
  void bringNear({double least = 0}) {
    glide.stop();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final at = shown;
      if (!mounted || touched || at == null || widget.mode != MapMode.near) {
        return;
      }
      if (camera case final now?) {
        widget.map.move(
          at,
          max(now.zoom, least),
          offset: RiderMap.middle(widget.room),
        );
      }
    });
  }

  /// Brings the arrow back to its spot when the Rider went on, a zoom moved it, or its spot changed.
  void keepNear() {
    final at = shown, now = camera;
    if (at == null || now == null || touched) return;
    if (glide.isAnimating && at == to) return; // On its way.
    spot = RiderMap.middle(widget.room);
    final centre = now.nonRotatedSize.center(Offset.zero);
    final off = (now.latLngToScreenOffset(at) - centre - spot).distance;
    if (off < 1) return;
    // From far away the streets between are not worth drawing.
    if (MediaQuery.disableAnimationsOf(context) ||
        off > now.nonRotatedSize.longestSide * 2) {
      bringNear();
      return;
    }
    from = now.screenOffsetToLatLng(centre + spot);
    to = at;
    glide.forward(from: 0);
  }

  /// One step of the glide, in the line and at the pace of the arrow.
  void step() {
    final a = from, b = to, t = glide.value;
    // The start is told while the page is being built, and nothing has moved yet.
    if (a == null || b == null || t == 0) return;
    widget.map.move(
      LatLng(
        a.latitude + (b.latitude - a.latitude) * t,
        a.longitude + (b.longitude - a.longitude) * t,
      ),
      widget.map.camera.zoom,
      offset: spot,
    );
  }

  /// With the whole way in view: has the Rider left it?
  void lookAfter() {
    final at = shown;
    if (at == null || at == zoomedAt || inView(at)) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && widget.mode == MapMode.whole && !touched && !inView(at)) {
        widget.onLeft();
      }
    });
  }

  bool inView(LatLng at) => camera?.visibleBounds.contains(at) ?? true;

  void touch(int change) {
    if (change > 0) {
      several = fingers > 0;
      glide.stop();
    }
    fingers += change;
  }

  void heard(MapEvent event) {
    switch (event) {
      case MapEventDoubleTapZoomStart():
        zooming = true;
        glide.stop();
      case MapEventDoubleTapZoomEnd():
        zooming = false;
      case MapEventWithMove(source: MapEventSource.mapController):
        break; // The app's own move.
      case MapEventWithMove(source: MapEventSource.onDrag) when !several:
        widget.onDrag();
      case final MapEventWithMove move
          when move.camera.zoom != move.oldCamera.zoom:
        zoomedAt = shown;
        widget.onZoom();
      default:
    }
  }

  @override
  Widget build(BuildContext context) => FlutterMap(
    mapController: widget.map,
    options: MapOptions(
      initialCenter: widget.start,
      initialZoom: 14,
      initialCameraFit: widget.fit,
      interactionOptions: mapTouch,
      onMapEvent: heard,
      onPointerDown: (_, _) => touch(1),
      onPointerUp: (_, _) => touch(-1),
      onPointerCancel: (_, _) => touch(-1),
    ),
    children: widget.children,
  );
}
