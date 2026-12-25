/// Someone on the move, on any map: the customer's view of the Rider and the Rider's own place.
library;

import 'package:clock/clock.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';

/// Metres between two places in a straight line.
double metersBetween(LatLng a, LatLng b) =>
    const Distance(roundResult: false).as(LengthUnit.Meter, a, b);

/// Shows the way to the last reading and never past it, so a person who stopped is not seen moving on. A phone standing
/// still reads a few metres here and there, and the service rounds what a customer may see, so a change under
/// [stillWithin] metres is not a move.
///
/// The way takes [over]. With [untilNext] it takes as long as the readings are apart, so the person moves on steadily
/// instead of dashing and standing: they are seen a little later, always between two places where they really were.
/// After a long way ([jumpOver]) they are simply shown where they are.
class MovingMarker extends StatefulWidget {
  const MovingMarker({
    super.key,
    required this.at,
    required this.child,
    this.size = 42,
    this.stillWithin = 20,
    this.over = glide,
    this.untilNext = false,
    this.under,
  });
  static const glide = Duration(milliseconds: 1500);
  final LatLng at;
  final Widget child;
  final double size;
  final double stillWithin;
  final Duration over;
  final bool untilNext;
  static const longest = Duration(seconds: 10);
  static const jumpOver = 500.0;

  /// Drawn under the marker from the place where it is seen at this moment, such as the line of the way ahead.
  final Widget Function(LatLng at)? under;
  @override
  State<MovingMarker> createState() => _MovingMarkerState();
}

class _MovingMarkerState extends State<MovingMarker> {
  late LatLng shown = widget.at;
  late Duration over = widget.over;
  DateTime moved = clock.now();

  @override
  void didUpdateWidget(MovingMarker old) {
    super.didUpdateWidget(old);
    final way = metersBetween(shown, widget.at);
    if (way < widget.stillWithin) return;
    final now = clock.now(), apart = now.difference(moved);
    over = !widget.untilNext
        ? widget.over
        : way > MovingMarker.jumpOver
        ? Duration.zero
        : apart < widget.over
        ? widget.over
        : apart > MovingMarker.longest
        ? MovingMarker.longest
        : apart;
    moved = now;
    shown = widget.at;
  }

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<LatLng>(
    tween: _PlaceTween(shown),
    duration: MediaQuery.maybeDisableAnimationsOf(context) ?? false
        ? Duration.zero
        : over,
    builder: (context, at, child) {
      final marker = MarkerLayer(
        markers: [
          Marker(
            point: at,
            width: widget.size,
            height: widget.size,
            child: child!,
          ),
        ],
      );
      final under = widget.under;
      return under == null ? marker : Stack(children: [under(at), marker]);
    },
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
