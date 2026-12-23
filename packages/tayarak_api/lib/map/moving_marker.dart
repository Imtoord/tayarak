/// Someone on the move, on any map: the customer's view of the Rider and the Rider's own place.
library;

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';

/// Metres between two places in a straight line.
double metersBetween(LatLng a, LatLng b) =>
    const Distance(roundResult: false).as(LengthUnit.Meter, a, b);

/// Shows the last reading, and nothing that did not happen: it reaches a new reading in [glide], long before the next
/// one, so a person who stopped is not seen moving on. A phone standing still reads a few metres here and there, and
/// the service rounds what a customer may see, so a change under [stillWithin] metres is not a move.
class MovingMarker extends StatefulWidget {
  const MovingMarker({
    super.key,
    required this.at,
    required this.child,
    this.size = 42,
    this.stillWithin = 20,
  });
  static const glide = Duration(milliseconds: 1500);
  final LatLng at;
  final Widget child;
  final double size;
  final double stillWithin;
  @override
  State<MovingMarker> createState() => _MovingMarkerState();
}

class _MovingMarkerState extends State<MovingMarker> {
  late LatLng shown = widget.at;

  @override
  void didUpdateWidget(MovingMarker old) {
    super.didUpdateWidget(old);
    if (metersBetween(shown, widget.at) >= widget.stillWithin) {
      shown = widget.at;
    }
  }

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<LatLng>(
    tween: _PlaceTween(shown),
    duration: MediaQuery.maybeDisableAnimationsOf(context) ?? false
        ? Duration.zero
        : MovingMarker.glide,
    builder: (context, at, child) => MarkerLayer(
      markers: [
        Marker(
          point: at,
          width: widget.size,
          height: widget.size,
          child: child!,
        ),
      ],
    ),
    child: widget.child,
  );
}

class _PlaceTween extends Tween<LatLng> {
  _PlaceTween(LatLng at) : super(begin: at, end: at);
  @override
  LatLng lerp(double t) => LatLng(
    begin!.latitude + (end!.latitude - begin!.latitude) * t,
    begin!.longitude + (end!.longitude - begin!.longitude) * t,
  );
}
