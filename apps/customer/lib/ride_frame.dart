/// What the two pages of a personal ride share: asking for it (ride_request.dart) and following it (ride_follow.dart).
/// The map fills the screen, one white sheet lies over its foot, and the places have the same marks and names on both.
library;

import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart' show liveVehicles;
import 'package:tayarak_api/ui.dart';

import 'customer_design.dart' show RoundIconButton;

IconData rideVehicleIcon(String vehicle) => switch (vehicle) {
  'CAR' => Icons.directions_car_filled_outlined,
  'TUKTUK' => Icons.electric_rickshaw_outlined,
  'BICYCLE' => Icons.pedal_bike,
  _ => Icons.two_wheeler,
};

String rideVehicleLabel(String vehicle) => liveVehicles[vehicle] ?? vehicle;

/// The picture of a vehicle, looking to the left; its icon where this app has no picture of it yet.
class RideVehicle extends StatelessWidget {
  const RideVehicle(
    this.kind, {
    super.key,
    required this.width,
    required this.height,
  });
  final String kind;
  final double width, height;
  @override
  Widget build(BuildContext context) => Image.asset(
    'assets/vehicles/${kind.toLowerCase()}.png',
    width: width,
    height: height,
    filterQuality: FilterQuality.medium,
    excludeFromSemantics: true,
    errorBuilder: (_, _, _) => SizedBox(
      width: width,
      height: height,
      child: Icon(rideVehicleIcon(kind), color: tayarakInk),
    ),
  );
}

/// The two colours of a trip: green where it starts, red where it ends.
const rideStart = successInk, rideEnd = tayarakRed;

/// A map on the whole screen with a sheet over its foot. The sheet is as high as its content and never takes the whole
/// map; what does not fit scrolls inside it. A pull folds it down to its [heading], or opens it again.
class RideOverMap extends StatefulWidget {
  const RideOverMap({
    super.key,
    required this.title,
    required this.map,
    required this.heading,
    required this.children,
    required this.folded,
    required this.onPull,
    this.foot,
    this.notice,
    this.button,
  });
  final String title;

  /// Built with how much of the map's edges the page lies over.
  final Widget Function(EdgeInsets covered) map;

  /// The head of the sheet, which also stays while the sheet is [folded].
  final Widget heading;
  final List<Widget> children;
  final bool folded;

  /// The sheet was pulled down (true) or up (false), or its handle was pressed (null).
  final ValueChanged<bool?> onPull;

  /// Under the content, always in sight.
  final Widget? foot;

  /// A word about the map itself, over its head.
  final Widget? notice;

  /// A round button over the corner of the sheet, while the map has room for it.
  final Widget? button;
  @override
  State<RideOverMap> createState() => _RideOverMapState();
}

class _RideOverMapState extends State<RideOverMap> {
  final sheet = GlobalKey(), notice = GlobalKey();
  double sheetHeight = 0, noticeHeight = 0;

  /// How much of the map the sheet and the notice lie over, once they stand still.
  void measure() => WidgetsBinding.instance.addPostFrameCallback((_) {
    final foot = sheet.currentContext?.size?.height;
    final head = notice.currentContext?.size?.height ?? 0;
    if (!mounted || foot == null) return;
    if ((foot - sheetHeight).abs() < 1 && (head - noticeHeight).abs() < 1) {
      return;
    }
    setState(() {
      sheetHeight = foot;
      noticeHeight = head;
    });
  });

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: _page);

  Widget _page(BuildContext context, BoxConstraints size) {
    measure();
    final still = MediaQuery.disableAnimationsOf(context);
    final head = MediaQuery.paddingOf(context).top + 60;
    final large = MediaQuery.textScalerOf(context).scale(10) > 13;
    // The map keeps a good part of a phone. With large text the words need it more, and on a phone on its side the sheet
    // may take all but the title.
    final most = math.max(
      200.0,
      math.min(
        size.maxHeight - head,
        math.max(340.0, size.maxHeight * (large ? .88 : .64)),
      ),
    );
    final inside = widget.folded
        ? const SizedBox(width: double.infinity)
        : SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: widget.children,
            ),
          );
    final under = sheetHeight == 0 ? size.maxHeight * .45 : sheetHeight;
    return Stack(
      children: [
        Positioned.fill(
          // What the map shows is said in the sheet, where a screen reader finds it.
          child: ExcludeSemantics(
            child: widget.map(
              EdgeInsets.only(top: head + noticeHeight, bottom: under),
            ),
          ),
        ),
        Positioned(top: 0, left: 0, right: 0, child: RideHeader(widget.title)),
        if (widget.button case final button?
            when under + 72 < size.maxHeight - head - noticeHeight)
          PositionedDirectional(
            end: 12 + math.max(0, (size.maxWidth - 640) / 2),
            bottom: under + 12,
            child: button,
          ),
        if (widget.notice case final words?)
          Positioned(
            top: head,
            left: 0,
            right: 0,
            child: Center(
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  maxWidth: 640,
                  maxHeight: math.max(0, size.maxHeight - head - under),
                ),
                child: SingleChildScrollView(
                  child: Padding(
                    key: notice,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    child: words,
                  ),
                ),
              ),
            ),
          ),
        Align(
          alignment: Alignment.bottomCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: 640, maxHeight: most),
            child: DecoratedBox(
              key: sheet,
              decoration: const BoxDecoration(
                color: tayarakSurface,
                borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
                boxShadow: [
                  BoxShadow(
                    color: Color(0x1F000000),
                    blurRadius: 18,
                    offset: Offset(0, -4),
                  ),
                ],
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    excludeFromSemantics: true,
                    onVerticalDragEnd: (drag) {
                      final speed = drag.primaryVelocity ?? 0;
                      if (speed != 0) widget.onPull(speed > 0);
                    },
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Column(
                        children: [
                          GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            excludeFromSemantics: true,
                            onTap: () => widget.onPull(null),
                            child: const SizedBox(
                              width: 96,
                              height: 24,
                              child: Center(
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    color: tayarakLine,
                                    borderRadius: BorderRadius.all(
                                      Radius.circular(3),
                                    ),
                                  ),
                                  child: SizedBox(width: 44, height: 5),
                                ),
                              ),
                            ),
                          ),
                          widget.heading,
                        ],
                      ),
                    ),
                  ),
                  Flexible(
                    // A size that changes in no time at all is not an animation: the one below cannot do it.
                    child: still
                        ? inside
                        : AnimatedSize(
                            duration: const Duration(milliseconds: 220),
                            curve: Curves.easeOut,
                            alignment: Alignment.topCenter,
                            onEnd: measure,
                            child: inside,
                          ),
                  ),
                  widget.foot ??
                      const SafeArea(top: false, child: SizedBox(height: 10)),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// The way back and the name of the page, over the map.
class RideHeader extends StatelessWidget {
  const RideHeader(this.title, {super.key});
  final String title;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: const BoxDecoration(
      gradient: LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        stops: [0, .6, 1],
        colors: [Color(0xF5FFFFFF), Color(0xD9FFFFFF), Color(0x00FFFFFF)],
      ),
    ),
    child: SafeArea(
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(10, 6, 10, 18),
        child: Row(
          children: [
            RoundIconButton(
              icon: Icons.arrow_back,
              tooltip: MaterialLocalizations.of(context).backButtonTooltip,
              onPicture: true,
              onPressed: () => Navigator.maybePop(context),
            ),
            Expanded(
              child: Semantics(
                header: true,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    title,
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 48),
          ],
        ),
      ),
    ),
  );
}

/// The green person and the red flag of the two places.
class RideMark extends StatelessWidget {
  const RideMark(this.icon, this.color, {super.key, this.size = 40});
  final IconData icon;
  final Color color;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(size * .3),
    ),
    child: Icon(icon, size: size * .56, color: Colors.white),
  );
}

/// A place to go to with one press, or another way to say where: its mark, its name, and a quiet word under it.
class RidePlaceRow extends StatelessWidget {
  const RidePlaceRow({
    super.key,
    required this.icon,
    required this.name,
    required this.onTap,
    this.detail,
    this.aside,
    this.color = tayarakInk,
    this.fill = tayarakCanvas,
  });
  final IconData icon;
  final String name;
  final String? detail;

  /// At the end of the row; with large text it goes under the rest.
  final String? aside;
  final Color color, fill;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final detail = this.detail == null || this.detail!.isEmpty
        ? null
        : this.detail;
    final beside = MediaQuery.textScalerOf(context).scale(10) <= 13;
    const quiet = TextStyle(color: tayarakMuted, fontSize: 12.5);
    return Semantics(
      button: true,
      enabled: onTap != null,
      label: [name, ?detail, ?aside].join(', '),
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(16),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 58),
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 12, 6),
              child: Row(
                children: [
                  CircleAvatar(
                    radius: 18,
                    backgroundColor: fill,
                    child: Icon(icon, size: 19, color: color),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Text(
                          name,
                          maxLines: beside ? 1 : 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 15,
                            height: 1.4,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        if (detail != null)
                          Text(
                            detail,
                            maxLines: beside ? 1 : 2,
                            overflow: TextOverflow.ellipsis,
                            style: quiet,
                          ),
                        if (aside != null && !beside)
                          Text(aside!, style: quiet),
                      ],
                    ),
                  ),
                  if (aside != null && beside) ...[
                    const SizedBox(width: 8),
                    Text(aside!, style: quiet),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A fare in figures: whole pounds as they are, piasters only where there are some.
String rideFigure(int piasters) => piasters % 100 == 0
    ? '${piasters ~/ 100}'
    : (piasters / 100).toStringAsFixed(2);

String ridePounds(int piasters) => tr('{n} جنيه', {'n': rideFigure(piasters)});

/// The name of a place and what comes after it: «البيت» and «شارع 1» of «البيت • شارع 1».
(String, String?) placeWords(String text) {
  final cut = RegExp('\\s*[•,\u060c]\\s*').firstMatch(text);
  if (cut == null || cut.start == 0 || cut.end == text.length) {
    return (text, null);
  }
  return (text.substring(0, cut.start), text.substring(cut.end));
}

class RideFare extends StatelessWidget {
  const RideFare(this.piasters, {super.key, this.color = tayarakInk});
  final int piasters;
  final Color color;
  @override
  Widget build(BuildContext context) => Text.rich(
    TextSpan(
      children: [
        TextSpan(
          text: rideFigure(piasters),
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w900,
            color: color,
          ),
        ),
        TextSpan(
          text: ' ${tr('جنيه')}',
          style: TextStyle(
            fontSize: 12.5,
            color: color == tayarakInk ? tayarakMuted : color,
          ),
        ),
      ],
    ),
    maxLines: 1,
    semanticsLabel: ridePounds(piasters),
  );
}

/// The price between «−» and «+», in the row of its vehicle. Nobody types a number, so a price outside the service's
/// limits cannot be made.
class RideFareStepper extends StatelessWidget {
  const RideFareStepper({
    super.key,
    required this.fares,
    required this.value,
    required this.onChanged,
  });

  /// From [fareSteps]; [value] is one of them.
  final List<int> fares;
  final int value;
  final ValueChanged<int>? onChanged;
  @override
  Widget build(BuildContext context) {
    final at = fares.indexOf(value);
    Widget button(IconData icon, String words, int next) => RoundIconButton(
      icon: icon,
      tooltip: words,
      onPicture: true,
      onPressed: onChanged == null || next < 0 || next >= fares.length
          ? null
          : () {
              HapticFeedback.selectionClick();
              onChanged!(fares[next]);
            },
    );
    return Row(
      mainAxisSize: MainAxisSize.min,
      // Less on the left and more on the right, as on a ruler, in both languages.
      textDirection: TextDirection.ltr,
      children: [
        button(Icons.remove, tr('قلّل السعر'), at - 1),
        Flexible(
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 56),
            child: Semantics(
              liveRegion: true,
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Directionality(
                  textDirection: Directionality.of(context),
                  child: RideFare(value),
                ),
              ),
            ),
          ),
        ),
        button(Icons.add, tr('زوّد السعر'), at + 1),
      ],
    );
  }
}

/// A place of the trip on the map.
Marker rideDot(LatLng at, Color color) => Marker(
  point: at,
  width: 22,
  height: 22,
  child: DecoratedBox(
    decoration: BoxDecoration(
      color: color,
      shape: BoxShape.circle,
      border: Border.all(color: Colors.white, width: 4),
      boxShadow: const [BoxShadow(color: Color(0x40000000), blurRadius: 5)],
    ),
  ),
);

/// The name of a place beside its [rideDot]: over it when [above], and leaning to the right when [side] is 1 or to the left
/// when it is -1, so that two names neither leave the screen nor lie on each other. [width] is the map's.
Marker rideName(
  LatLng at, {
  required bool above,
  required int side,
  required double width,
  required IconData icon,
  required Color color,
  required String label,
  required String name,
  VoidCallback? onTap,
}) {
  final wide = math.min(212.0, width / 2 + 12);
  return Marker(
    point: at,
    width: wide,
    height: 74,
    // 30 points of it are on the other side of the place.
    alignment: Alignment(side * (1 - 60 / wide), above ? -1 : 1),
    child: Align(
      alignment: Alignment(-side.toDouble(), above ? 1 : -1),
      child: Padding(
        padding: EdgeInsets.only(top: above ? 0 : 16, bottom: above ? 16 : 0),
        child: MediaQuery.withClampedTextScaling(
          maxScaleFactor: 1.15,
          child: Material(
            color: Colors.white,
            elevation: 3,
            shadowColor: const Color(0x66000000),
            borderRadius: BorderRadius.circular(14),
            child: InkWell(
              onTap: onTap,
              borderRadius: BorderRadius.circular(14),
              child: Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(6, 4, 4, 4),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    RideMark(icon, color, size: 32),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 10.5,
                              height: 1.4,
                            ),
                          ),
                          Text(
                            placeWords(name).$1,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 13,
                              height: 1.4,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ],
                      ),
                    ),
                    onTap == null
                        ? const SizedBox(width: 8)
                        : const Icon(
                            Icons.chevron_right,
                            size: 18,
                            color: tayarakMuted,
                          ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
