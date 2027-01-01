import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'ui.dart';

/// The colours of one app's mark. They match scripts/app-icons.py, which draws the launcher icon and the
/// Android start-up screen, so the hand-over from Android to Flutter does not jump.
class SplashColors {
  const SplashColors({
    required this.background,
    required this.pin,
    required this.dot,
    required this.arc,
    required this.speed,
  });
  final Color background, pin, dot, arc, speed;

  static const customer = SplashColors(
    background: tayarakRed,
    pin: Colors.white,
    dot: tayarakRed,
    arc: tayarakGold,
    speed: Colors.white,
  );
  static const rider = SplashColors(
    background: Color(0xFF2B2038),
    pin: tayarakRed,
    dot: Colors.white,
    arc: Color(0xFFFFC20E),
    speed: Color(0xFFFFC20E),
  );
}

// The mark in its own 64-unit square, as the launcher icon has it.
Path _markArc() => Path()
  ..moveTo(14, 44)
  ..cubicTo(24, 51, 40, 51, 50, 43);
Path _markPin() => Path()
  ..moveTo(32, 12)
  ..arcToPoint(const Offset(43, 23), radius: const Radius.circular(11))
  ..cubicTo(43, 30, 32, 38, 32, 38)
  ..cubicTo(32, 38, 21, 30, 21, 23)
  ..arcToPoint(const Offset(32, 12), radius: const Radius.circular(11))
  ..close();
const _markSpeed = [(19.0, 9.0, 16.0), (26.0, 6.0, 15.0)];

/// The app's mark at rest: the pin, the arc and the speed lines of the launcher icon. Never mirrored.
class TayarakMark extends StatelessWidget {
  const TayarakMark({super.key, required this.colors, required this.height});
  final SplashColors colors;
  final double height;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: CustomPaint(
      size: Size(height * 52 / 42, height),
      painter: _MarkPainter(colors),
    ),
  );
}

class _MarkPainter extends CustomPainter {
  const _MarkPainter(this.colors);
  final SplashColors colors;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.height / 42);
    canvas.translate(-3, -11);
    Paint line(Color color, double width) => Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = width
      ..strokeCap = StrokeCap.round;
    canvas.drawPath(_markArc(), line(colors.arc, 5));
    for (final (y, from, to) in _markSpeed) {
      canvas.drawLine(Offset(from, y), Offset(to, y), line(colors.speed, 2.6));
    }
    canvas.drawPath(_markPin(), Paint()..color = colors.pin);
    canvas.drawCircle(const Offset(32, 23), 4, Paint()..color = colors.dot);
  }

  @override
  bool shouldRepaint(_MarkPainter old) => old.colors != colors;
}

/// The top of a page in the app's own colour, under the phone's status bar. Its lower edge has the bend of the mark's
/// arc. What is inside reads in white.
class BrandHeader extends StatelessWidget {
  const BrandHeader({
    super.key,
    required this.colors,
    required this.child,
    this.bend = 30,
  });
  final SplashColors colors;
  final Widget child;

  /// How far the middle of the edge hangs under its ends.
  final double bend;
  @override
  Widget build(BuildContext context) => AnnotatedRegion<SystemUiOverlayStyle>(
    value: tayarakSystemBars.copyWith(
      statusBarIconBrightness: Brightness.light,
      statusBarBrightness: Brightness.dark,
    ),
    child: ClipPath(
      clipper: _ArcEdge(bend),
      child: ColoredBox(
        color: colors.background,
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: EdgeInsets.only(bottom: bend),
            child: Theme(
              data: Theme.of(context).copyWith(
                textButtonTheme: TextButtonThemeData(
                  style: TextButton.styleFrom(
                    minimumSize: const Size(48, 48),
                    foregroundColor: Colors.white,
                    textStyle: const TextStyle(
                      fontFamily: 'Cairo',
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ),
              child: DefaultTextStyle.merge(
                style: const TextStyle(color: Colors.white),
                child: child,
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

class _ArcEdge extends CustomClipper<Path> {
  const _ArcEdge(this.bend);
  final double bend;
  @override
  Path getClip(Size size) {
    final ends = size.height - bend, low = ends + bend * 4 / 3;
    return Path()
      ..lineTo(0, ends)
      ..cubicTo(size.width * .28, low, size.width * .72, low, size.width, ends)
      ..lineTo(size.width, 0)
      ..close();
  }

  @override
  bool shouldReclip(_ArcEdge old) => old.bend != bend;
}

/// Shows the brand moment over [child] when the app opens, then fades away.
///
/// The first frame is the same mark, size and place Android's start-up screen shows. Then the pin hops
/// and lands with a ripple, the speed lines streak, the arc is drawn again, the mark rises and the name
/// appears. [child] is built underneath from the start, so its first network calls are not delayed, and
/// it keeps its place in the tree when the picture goes: the same page stays, with its client and its session.
/// With reduced motion (the system "remove animations" setting) it only fades.
class TayarakSplash extends StatefulWidget {
  const TayarakSplash({
    super.key,
    required this.child,
    required this.colors,
    required this.tagline,
    this.duration = const Duration(milliseconds: 2100),
    this.onDone,
  });

  /// Called once, when [child] is all there is on the screen.
  final VoidCallback? onDone;
  final Widget child;
  final SplashColors colors;
  final String tagline;
  final Duration duration;

  @override
  State<TayarakSplash> createState() => _TayarakSplashState();
}

class _TayarakSplashState extends State<TayarakSplash>
    with TickerProviderStateMixin {
  late final AnimationController intro = AnimationController(
    vsync: this,
    duration: widget.duration,
  );
  late final AnimationController exit = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 380),
  );
  bool done = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (intro.isAnimating || intro.isCompleted) return;
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (still) intro.value = 1;
    intro.forward().whenComplete(() {
      if (!mounted) return;
      exit.forward().whenComplete(() {
        if (!mounted) return;
        setState(() => done = true);
        widget.onDone?.call();
      });
    });
  }

  @override
  void dispose() {
    intro.dispose();
    exit.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Stack(
    fit: StackFit.expand,
    children: [
      widget.child,
      if (!done)
        AnimatedBuilder(
          animation: Listenable.merge([intro, exit]),
          builder: (context, _) {
            final fade = Curves.easeIn.transform(exit.value);
            return IgnorePointer(
              ignoring: exit.value > 0,
              child: Opacity(
                opacity: 1 - fade,
                child: AnnotatedRegion<SystemUiOverlayStyle>(
                  // The phone's bars belong to the brand's colour, and to the app as soon as it shows through.
                  value: exit.value > 0
                      ? tayarakSystemBars
                      : SystemUiOverlayStyle(
                          statusBarColor: Colors.transparent,
                          statusBarIconBrightness: Brightness.light,
                          statusBarBrightness: Brightness.dark,
                          systemNavigationBarColor: widget.colors.background,
                          systemNavigationBarIconBrightness: Brightness.light,
                        ),
                  child: Semantics(
                    label: tr('طيارك'),
                    liveRegion: true,
                    child: ColoredBox(
                      color: widget.colors.background,
                      child: CustomPaint(
                        painter: _SplashPainter(
                          t: intro.value,
                          exit: fade,
                          colors: widget.colors,
                          name: tr('طيارك'),
                          tagline: widget.tagline,
                          direction: Directionality.of(context),
                        ),
                        child: const SizedBox.expand(),
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        ),
    ],
  );
}

/// [t] runs 0→1 over the intro; [exit] 0→1 while the splash fades away.
class _SplashPainter extends CustomPainter {
  _SplashPainter({
    required this.t,
    required this.exit,
    required this.colors,
    required this.name,
    required this.tagline,
    required this.direction,
  });
  final double t, exit;
  final SplashColors colors;
  final String name, tagline;
  final TextDirection direction;

  // Logical pixels per mark unit: Android 12's start-up icon is 240dp for the 108-unit adaptive canvas,
  // and the mark sits in it at scale 1.05 (scripts/app-icons.py).
  static const unit = 240 / 108 * 1.05;

  double span(double from, double to, [Curve curve = Curves.linear]) =>
      curve.transform(((t - from) / (to - from)).clamp(0.0, 1.0));

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    // A soft light behind the mark.
    canvas.drawRect(
      Offset.zero & size,
      Paint()
        ..shader =
            RadialGradient(
              colors: [
                Color.lerp(colors.background, Colors.white, .14)!,
                colors.background,
              ],
            ).createShader(
              Rect.fromCircle(center: center, radius: size.shortestSide * .75),
            ),
    );

    final rise = span(.52, .78, Curves.easeInOutCubic) * 46 + exit * 10;
    final grow = 1 + exit * .06;
    canvas.save();
    canvas.translate(center.dx, center.dy - rise);
    canvas.scale(unit * grow);
    canvas.translate(-28, -31.5);

    // Arc: drawn again from its start, left to right.
    final arc = _markArc();
    final drawn = .35 + .65 * span(.18, .5, Curves.easeOutCubic);
    final metric = arc.computeMetrics().first;
    canvas.drawPath(
      metric.extractPath(0, metric.length * drawn),
      Paint()
        ..color = colors.arc
        ..style = PaintingStyle.stroke
        ..strokeWidth = 5
        ..strokeCap = StrokeCap.round,
    );

    // Pin: hops up, lands with a small squash, then a ripple spreads from where it landed.
    final hop = math.sin(span(0, .32) * math.pi);
    final land = span(.3, .42);
    final squash = land > 0 && land < 1 ? math.sin(land * math.pi) * .12 : 0.0;
    final ripple = span(.32, .72, Curves.easeOutCubic);
    if (ripple > 0 && ripple < 1) {
      canvas.drawOval(
        Rect.fromCenter(
          center: const Offset(32, 38),
          width: 8 + ripple * 34,
          height: 3 + ripple * 11,
        ),
        Paint()
          ..color = colors.pin.withValues(alpha: (1 - ripple) * .55)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.4,
      );
    }
    // Shadow under the pin while it is in the air.
    canvas.drawOval(
      Rect.fromCenter(
        center: const Offset(32, 39.5),
        width: 12 - hop * 5,
        height: 2.4 - hop,
      ),
      Paint()..color = Colors.black.withValues(alpha: .16 - hop * .08),
    );
    canvas.save();
    canvas.translate(32, 38 - hop * 7);
    canvas.scale(1 + squash, 1 - squash);
    canvas.translate(-32, -38);
    canvas.drawPath(_markPin(), Paint()..color = colors.pin);
    canvas.drawCircle(const Offset(32, 23), 4, Paint()..color = colors.dot);
    canvas.restore();

    // Speed lines: pulled back while the pin is up, then streak out.
    final streak = span(.24, .5, Curves.easeOutBack);
    final speed = Paint()
      ..color = colors.speed.withValues(alpha: .8)
      ..strokeWidth = 2.6
      ..strokeCap = StrokeCap.round;
    for (final (y, from, to) in _markSpeed) {
      final length = (to - from) * (.25 + .75 * streak);
      canvas.drawLine(Offset(to - length, y), Offset(to, y), speed);
    }
    canvas.restore();

    // Name and tagline rise in under the mark.
    final words = span(.6, .9, Curves.easeOutCubic);
    if (words > 0) {
      final top = center.dy - rise + 26 * unit + (1 - words) * 18;
      _text(canvas, size, name, top, 44, FontWeight.w900, words);
      _text(canvas, size, tagline, top + 62, 17, FontWeight.w600, words * .9);
    }
  }

  void _text(
    Canvas canvas,
    Size size,
    String value,
    double top,
    double fontSize,
    FontWeight weight,
    double alpha,
  ) {
    final painter = TextPainter(
      text: TextSpan(
        text: value,
        style: TextStyle(
          color: Colors.white.withValues(alpha: alpha),
          fontSize: fontSize,
          fontWeight: weight,
          height: 1.2,
        ),
      ),
      textAlign: TextAlign.center,
      textDirection: direction,
      maxLines: 2,
    )..layout(maxWidth: size.width - 48);
    painter.paint(canvas, Offset((size.width - painter.width) / 2, top));
  }

  @override
  bool shouldRepaint(_SplashPainter old) =>
      old.t != t || old.exit != exit || old.name != name;
}
