/// The one visual language of the customer and Rider apps.
library;

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'l10n.dart';

export 'counts.dart';
export 'select.dart';

// ---- The one palette (owner, 17 December 2026: one set of colours for every app; 19 December 2026: the white,
// quieter look — white screens, grey page background in the portal, one red for what matters). The portal's
// apps/admin/src/app/globals.css :root holds the same values under the names in docs/design/PALETTE.md, and
// apps/admin/test/design-tokens.test.mjs fails when the two drift apart. Use these names, never a new hex value.

/// Brand red: buttons, the selected tab, the logo.
const tayarakRed = Color(0xFFE60012);

/// The deeper red: red text and links on white (contrast 7:1), the red bar's second stop.
const tayarakDeepRed = Color(0xFFB00010);

/// The soft red behind red icons and selected items.
const tayarakRedSoft = Color(0xFFFFF0EE);
const tayarakGold = Color(0xFFFFB400);
const tayarakGoldSoft = Color(0xFFFFF6DC);
const tayarakInk = Color(0xFF1B1B1F), tayarakMuted = Color(0xFF6B6B74);
const tayarakSurface = Color(0xFFFFFFFF), tayarakCanvas = Color(0xFFF5F5F7);

/// Card edges (tayarakLine) and the thinner lines inside a card (tayarakDivider).
const tayarakLine = Color(0xFFEBEBEF), tayarakDivider = Color(0xFFF2F2F5);

/// A field's edge and a secondary button's edge: 3:1 on white, as controls need.
const tayarakField = Color(0xFF8E8E99);

/// A quiet grey fill (chips, tracks, empty pictures).
const tayarakTint = Color(0xFFF0F0F3);
const successInk = Color(0xFF0F5B3A),
    successSoft = Color(0xFFE5F5EC),
    successBorder = Color(0xFFB4DCC6);
const warningInk = Color(0xFF7A4B00),
    warningSoft = Color(0xFFFFF3DA),
    warningBorder = Color(0xFFF0D393);
const infoInk = Color(0xFF264A7D),
    infoSoft = Color(0xFFEAF1FB),
    infoBorder = Color(0xFFC5D7EF);
const errorInk = Color(0xFF8F000C), errorBorder = Color(0xFFEFB9BD);
const tayarakFocus = Color(0xFFA66B00);

/// The phone's own bars around both apps: its clock line over the page with nothing behind it, and a white strip with
/// dark buttons under the page. Without it Android up to 14 lays a grey strip over every page that has no app bar and
/// leaves the lower one black. From 15 on Android draws both over the page and reads only which signs are dark.
const tayarakSystemBars = SystemUiOverlayStyle(
  statusBarColor: Colors.transparent,
  statusBarIconBrightness: Brightness.dark,
  statusBarBrightness: Brightness.light,
  systemNavigationBarColor: tayarakSurface,
  systemNavigationBarIconBrightness: Brightness.dark,
);

ThemeData tayarakTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: tayarakRed,
    primary: tayarakRed,
    surface: Colors.white,
    onSurface: tayarakInk,
    error: errorInk,
    // The grey button (FilledButton.tonal): the quiet second choice beside the red one.
    secondaryContainer: tayarakCanvas,
    onSecondaryContainer: tayarakInk,
  );
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(14));
  const label = TextStyle(
    fontFamily: 'Cairo',
    fontSize: 15,
    fontWeight: FontWeight.w800,
  );
  OutlineInputBorder edge(Color color, [double width = 1]) =>
      OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: color, width: width),
      );
  return ThemeData(
    useMaterial3: true,
    fontFamily: 'Cairo',
    colorScheme: scheme,
    scaffoldBackgroundColor: tayarakSurface,
    textTheme: const TextTheme(
      bodyMedium: TextStyle(color: tayarakInk, fontSize: 14.5, height: 1.6),
      bodyLarge: TextStyle(color: tayarakInk, fontSize: 16, height: 1.5),
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: tayarakSurface,
      scrolledUnderElevation: 0,
      foregroundColor: tayarakInk,
      surfaceTintColor: Colors.transparent,
      titleTextStyle: TextStyle(
        fontFamily: 'Cairo',
        color: tayarakInk,
        fontSize: 18,
        fontWeight: FontWeight.w800,
      ),
    ),
    cardTheme: CardThemeData(
      color: Colors.white,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: const EdgeInsets.symmetric(vertical: 6),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: tayarakLine),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(64, 52),
        shape: shape,
        textStyle: label,
      ),
    ),
    // The second action: white with the red edge.
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(64, 50),
        foregroundColor: tayarakDeepRed,
        side: const BorderSide(color: tayarakRed, width: 1.5),
        shape: shape,
        textStyle: label,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(48, 48),
        foregroundColor: tayarakDeepRed,
        textStyle: label.copyWith(fontSize: 14, fontWeight: FontWeight.w700),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: tayarakSurface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
      labelStyle: const TextStyle(color: tayarakMuted),
      floatingLabelStyle: const TextStyle(color: tayarakMuted),
      hintStyle: const TextStyle(color: tayarakMuted),
      helperStyle: const TextStyle(color: tayarakMuted, fontSize: 12.5),
      prefixIconColor: tayarakMuted,
      suffixIconColor: tayarakMuted,
      border: edge(tayarakField),
      enabledBorder: edge(tayarakField),
      focusedBorder: edge(tayarakRed, 2),
      errorBorder: edge(errorInk),
      focusedErrorBorder: edge(errorInk, 2),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: tayarakCanvas,
      selectedColor: tayarakRedSoft,
      disabledColor: tayarakTint,
      // The red edge and the red words say what is chosen; a tick would push the words or cover the icon.
      showCheckmark: false,
      side: tayarakChipEdge,
      shape: const StadiumBorder(),
      labelStyle: const TextStyle(
        fontFamily: 'Cairo',
        color: tayarakInk,
        fontSize: 13.5,
        fontWeight: FontWeight.w600,
      ),
      secondaryLabelStyle: const TextStyle(
        fontFamily: 'Cairo',
        color: tayarakDeepRed,
        fontSize: 13.5,
        fontWeight: FontWeight.w800,
      ),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
    ),
    checkboxTheme: CheckboxThemeData(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(5)),
      side: const BorderSide(color: tayarakField, width: 2),
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: tayarakRed,
      linearTrackColor: tayarakTint,
    ),
    tabBarTheme: const TabBarThemeData(
      labelColor: tayarakInk,
      unselectedLabelColor: tayarakMuted,
      indicatorColor: tayarakRed,
      dividerColor: tayarakLine,
      labelStyle: TextStyle(
        fontFamily: 'Cairo',
        fontSize: 14,
        fontWeight: FontWeight.w800,
      ),
      unselectedLabelStyle: TextStyle(
        fontFamily: 'Cairo',
        fontSize: 14,
        fontWeight: FontWeight.w600,
      ),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      titleTextStyle: const TextStyle(
        fontFamily: 'Cairo',
        color: tayarakInk,
        fontSize: 19,
        height: 1.4,
        fontWeight: FontWeight.w800,
      ),
      contentTextStyle: const TextStyle(
        fontFamily: 'Cairo',
        color: tayarakInk,
        fontSize: 15,
        height: 1.6,
      ),
    ),
    dividerTheme: const DividerThemeData(color: tayarakLine, space: 24),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: tayarakInk,
      contentTextStyle: const TextStyle(
        fontFamily: 'Cairo',
        color: Colors.white,
        fontSize: 14,
        height: 1.5,
        fontWeight: FontWeight.w600,
      ),
      shape: shape,
    ),
  );
}

/// A chip's edge: red when it is the chosen one, none otherwise.
final tayarakChipEdge = WidgetStateBorderSide.resolveWith(
  (states) => states.contains(WidgetState.selected)
      ? const BorderSide(color: tayarakRed, width: 1.5)
      : BorderSide.none,
);

/// The counter of a limited field (`buildCounter:`): nothing until four fifths of the room is used, then how much is
/// left. A «0/400» under every empty field only adds noise.
Widget? lateCounter(
  BuildContext context, {
  required int currentLength,
  required bool isFocused,
  required int? maxLength,
}) => maxLength == null || currentLength * 5 < maxLength * 4
    ? null
    : Text(
        tr('باقي {n} حرف', {'n': maxLength - currentLength}),
        style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
      );

/// The clock in Egypt, with its winter (+2) and summer (+3) time.
DateTime cairoClock(DateTime instant) {
  final utc = instant.toUtc();
  DateTime lastWeekday(int month, int weekday) {
    var day = DateTime.utc(utc.year, month + 1, 0);
    while (day.weekday != weekday) {
      day = day.subtract(const Duration(days: 1));
    }
    return day;
  }

  // Summer time: last Friday of April 00:00 to the end of the last Thursday of October.
  final start = lastWeekday(
    4,
    DateTime.friday,
  ).subtract(const Duration(hours: 2));
  final end = lastWeekday(10, DateTime.thursday).add(const Duration(hours: 21));
  final summer = !utc.isBefore(start) && utc.isBefore(end);
  return utc.add(Duration(hours: summer ? 3 : 2));
}

String cairoDay(DateTime instant) {
  final local = cairoClock(instant);
  final months = [
    tr('يناير'),
    tr('فبراير'),
    tr('مارس'),
    tr('أبريل'),
    tr('مايو'),
    tr('يونيو'),
    tr('يوليو'),
    tr('أغسطس'),
    tr('سبتمبر'),
    tr('أكتوبر'),
    tr('نوفمبر'),
    tr('ديسمبر'),
  ];
  return '${local.day} ${months[local.month - 1]} ${local.year}';
}

/// A day in a list: the year is written only when it is not this one («23 ديسمبر», «23 ديسمبر 2025»).
String cairoListDay(DateTime instant, {DateTime? now}) {
  final year = cairoClock(instant).year, day = cairoDay(instant);
  return year == cairoClock(now ?? DateTime.now()).year
      ? day.replaceFirst(' $year', '')
      : day;
}

/// From one day to another in one short line: the month and the year are written once when they are the same
/// («5 – 11 ديسمبر 2026»).
String cairoDays(DateTime first, DateTime last) {
  final a = cairoClock(first), b = cairoClock(last);
  final end = cairoDay(last);
  if (a.year != b.year) return '${cairoDay(first)} – $end';
  if (a.month == b.month) return a.day == b.day ? end : '${a.day} – $end';
  return '${cairoDay(first).replaceFirst(' ${a.year}', '')} – $end';
}

/// The day and the time, the way people say them.
String cairoMoment(DateTime instant) {
  final local = cairoClock(instant),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  return tr('{day}، {time} {period}', {
    'day': cairoDay(instant),
    'time': '$hour:${local.minute.toString().padLeft(2, '0')}',
    'period': local.hour < 12 ? tr('ص') : tr('م'),
  });
}

/// A time the API sends twice: the instant ([raw], ISO 8601) and a label it wrote itself in Cairo time (in Arabic,
/// with Arabic-Indic digits). The app writes the instant in its own language and digits; the server's [label] is
/// kept only when the instant is missing or unreadable.
String serverMoment(Object? raw, String label) {
  final at = raw is String ? DateTime.tryParse(raw) : null;
  return at == null ? label : cairoMoment(at);
}

/// The day of a period's edge. A period ends at the midnight after its last day, so its [end] names the day before.
String serverDay(Object? raw, String label, {bool end = false}) {
  var at = raw is String ? DateTime.tryParse(raw) : null;
  if (at == null) return label;
  if (end) at = at.subtract(const Duration(milliseconds: 1));
  return cairoDay(at);
}

enum Tone { neutral, info, success, warning, danger }

(Color, Color) _toneColors(Tone tone) => switch (tone) {
  Tone.neutral => (tayarakMuted, tayarakCanvas),
  Tone.info => (infoInk, infoSoft),
  Tone.success => (successInk, successSoft),
  Tone.warning => (warningInk, tayarakGoldSoft),
  Tone.danger => (errorInk, tayarakRedSoft),
};

/// A state in a few words: «في الطريق», «وصل», «اتلغى».
class StatusChip extends StatelessWidget {
  const StatusChip(
    this.label, {
    super.key,
    this.tone = Tone.neutral,
    this.icon,
  });
  final String label;
  final Tone tone;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final (ink, fill) = _toneColors(tone);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(9),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 2),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[
              Icon(icon, size: 15, color: ink),
              const SizedBox(width: 4),
            ],
            Flexible(
              child: Text(
                label,
                style: TextStyle(
                  color: ink,
                  fontSize: 12.5,
                  height: 1.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Nothing to show yet: a small drawing, one clear sentence and one button, inside a quiet card.
class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.icon,
    required this.title,
    this.message,
    this.action,
  });
  final IconData icon;
  final String title;
  final String? message;
  final Widget? action;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(18, 34, 18, 28),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Center(
          child: DecoratedBox(
            decoration: const BoxDecoration(
              color: tayarakCanvas,
              shape: BoxShape.circle,
            ),
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Icon(icon, size: 36, color: tayarakMuted),
            ),
          ),
        ),
        const SizedBox(height: 14),
        Text(
          title,
          textAlign: TextAlign.center,
          style: const TextStyle(
            fontSize: 17,
            height: 1.4,
            fontWeight: FontWeight.w800,
          ),
        ),
        if (message != null) ...[
          const SizedBox(height: 4),
          Text(
            message!,
            textAlign: TextAlign.center,
            style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
          ),
        ],
        if (action != null) ...[const SizedBox(height: 14), action!],
      ],
    ),
  );
}

/// Something went wrong (no internet, the service refused): the same card as [EmptyState] with «جرّب تاني».
class ErrorState extends StatelessWidget {
  const ErrorState({
    super.key,
    required this.message,
    this.title,
    this.onRetry,
    this.icon = Icons.wifi_off_rounded,
  });
  final String message;
  final String? title;
  final VoidCallback? onRetry;
  final IconData icon;
  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: EmptyState(
      icon: icon,
      title: title ?? tr('حصلت مشكلة'),
      message: message,
      action: onRetry == null
          ? null
          : OutlinedButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh_rounded),
              label: Text(tr('جرّب تاني')),
            ),
    ),
  );
}

/// The first load of a screen.
class LoadingState extends StatelessWidget {
  const LoadingState({super.key, this.label});
  final String? label;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 56),
    child: Center(
      child: SizedBox(
        width: 34,
        height: 34,
        child: CircularProgressIndicator(
          strokeWidth: 3,
          semanticsLabel: label ?? tr('جاري التحميل'),
        ),
      ),
    ),
  );
}

/// A message that matters now: announced to screen readers, never colour only.
class Notice extends StatelessWidget {
  const Notice(this.message, {super.key, this.tone = Tone.danger, this.action});
  final String message;
  final Tone tone;
  final Widget? action;
  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Hint(
      message,
      tone: tone,
      action: action,
      icon: switch (tone) {
        Tone.success => Icons.check_circle_outline,
        Tone.danger => Icons.error_outline,
        Tone.warning => Icons.warning_amber_rounded,
        _ => Icons.info_outline,
      },
    ),
  );
}

/// A quiet strip that explains something: grey by default, or in a [tone]. It is not announced; for something that
/// just happened use [Notice].
class Hint extends StatelessWidget {
  const Hint(
    this.message, {
    super.key,
    this.icon = Icons.info_outline,
    this.tone = Tone.neutral,
    this.action,
  });
  final String message;
  final IconData icon;
  final Tone tone;
  final Widget? action;
  @override
  Widget build(BuildContext context) {
    final (ink, fill) = _toneColors(tone);
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 6),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: ink, size: 22),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  message,
                  style: TextStyle(color: ink, fontSize: 13.5, height: 1.6),
                ),
                if (action != null) ...[
                  const SizedBox(height: 8),
                  TextButtonTheme(
                    data: TextButtonThemeData(
                      style: TextButton.styleFrom(
                        backgroundColor: tayarakSurface,
                        foregroundColor: ink == tayarakMuted ? tayarakInk : ink,
                        padding: const EdgeInsets.symmetric(horizontal: 18),
                        minimumSize: const Size(48, 48),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                        textStyle: const TextStyle(
                          fontFamily: 'Cairo',
                          fontSize: 14,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    child: Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: action,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// A figure or a short word that stays whole on one line («16.00 ج.م», «موتوسيكل»): in a narrow place it gets smaller
/// instead of breaking in the middle.
class OneLine extends StatelessWidget {
  const OneLine(
    this.text, {
    super.key,
    this.style,
    this.alignment = AlignmentDirectional.centerStart,
  });
  final String text;
  final TextStyle? style;
  final AlignmentGeometry alignment;
  @override
  Widget build(BuildContext context) => FittedBox(
    fit: BoxFit.scaleDown,
    alignment: alignment,
    child: Text(text, maxLines: 1, softWrap: false, style: style),
  );
}

/// Buttons that answer one question («موافق» / «لأ»): the same width side by side, the main one first. When one of
/// them does not fit its share on a line (a narrow phone, large text) they go one under the other, full width.
class ButtonRow extends MultiChildRenderObjectWidget {
  const ButtonRow({super.key, this.gap = 10, required super.children});
  final double gap;
  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderButtonRow(gap, Directionality.of(context));
  @override
  void updateRenderObject(BuildContext context, RenderObject renderObject) =>
      (renderObject as _RenderButtonRow).update(
        gap,
        Directionality.of(context),
      );
}

class _ButtonRowPlace extends ContainerBoxParentData<RenderBox> {}

class _RenderButtonRow extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _ButtonRowPlace>,
        RenderBoxContainerDefaultsMixin<RenderBox, _ButtonRowPlace> {
  _RenderButtonRow(this.gap, this.direction);
  double gap;
  TextDirection direction;
  void update(double newGap, TextDirection newDirection) {
    if (newGap == gap && newDirection == direction) return;
    gap = newGap;
    direction = newDirection;
    markNeedsLayout();
  }

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _ButtonRowPlace) {
      child.parentData = _ButtonRowPlace();
    }
  }

  /// Each button's width on one line, or null when they must go one under the other.
  double? _share(double width) {
    final buttons = getChildrenAsList();
    if (buttons.length < 2) return null;
    final share = (width - gap * (buttons.length - 1)) / buttons.length;
    return buttons.every(
          (b) => b.getMaxIntrinsicWidth(double.infinity) <= share,
        )
        ? share
        : null;
  }

  double _height(double width, double Function(RenderBox, double) heightOf) {
    final share = _share(width);
    var total = 0.0;
    for (final button in getChildrenAsList()) {
      final height = heightOf(button, share ?? width);
      total = share != null
          ? math.max(total, height)
          : total + height + (button == firstChild ? 0 : gap);
    }
    return total;
  }

  double _width(double Function(RenderBox) widthOf) =>
      getChildrenAsList().fold(0, (w, b) => math.max(w, widthOf(b)));

  @override
  double computeMinIntrinsicWidth(double height) =>
      _width((b) => b.getMinIntrinsicWidth(double.infinity));
  @override
  double computeMaxIntrinsicWidth(double height) =>
      _width((b) => b.getMaxIntrinsicWidth(double.infinity)) * childCount +
      gap * math.max(0, childCount - 1);
  @override
  double computeMinIntrinsicHeight(double width) =>
      _height(width, (b, w) => b.getMinIntrinsicHeight(w));
  @override
  double computeMaxIntrinsicHeight(double width) =>
      _height(width, (b, w) => b.getMaxIntrinsicHeight(w));

  double _wide(BoxConstraints given) => given.hasBoundedWidth
      ? given.maxWidth
      : computeMaxIntrinsicWidth(double.infinity);

  @override
  Size computeDryLayout(BoxConstraints constraints) {
    final width = _wide(constraints);
    return constraints.constrain(
      Size(
        width,
        _height(
          width,
          (b, w) => b.getDryLayout(BoxConstraints.tightFor(width: w)).height,
        ),
      ),
    );
  }

  @override
  void performLayout() {
    final width = _wide(constraints), share = _share(width);
    final buttons = getChildrenAsList();
    for (final button in buttons) {
      button.layout(
        BoxConstraints.tightFor(width: share ?? width),
        parentUsesSize: true,
      );
    }
    final tallest = buttons.fold<double>(
      0,
      (h, b) => math.max(h, b.size.height),
    );
    var at = 0.0;
    for (final button in buttons) {
      final place = button.parentData! as _ButtonRowPlace;
      if (share == null) {
        place.offset = Offset(0, at);
        at += button.size.height + gap;
      } else {
        place.offset = Offset(
          direction == TextDirection.rtl ? width - at - share : at,
          (tallest - button.size.height) / 2,
        );
        at += share + gap;
      }
    }
    size = constraints.constrain(
      Size(width, share == null ? math.max(0, at - gap) : tallest),
    );
  }

  @override
  void paint(PaintingContext context, Offset offset) =>
      defaultPaint(context, offset);
  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);
}

/// A whole-row destination with an icon, title and plain explanation: one line of a clean list, no card.
class LinkTile extends StatelessWidget {
  const LinkTile({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    required this.onTap,
    this.trailing,
    this.leading,
    this.danger = false,
  });
  final IconData icon;
  final String title;

  /// Replaces the icon, for example a shop's logo.
  final Widget? leading;
  final String? subtitle;
  final VoidCallback? onTap;

  /// Replaces the arrow, for example a heart or «تغيير».
  final Widget? trailing;

  /// A row that removes something: written in red.
  final bool danger;
  @override
  Widget build(BuildContext context) {
    final ink = danger ? tayarakDeepRed : tayarakInk;
    // Its own sheet of material, so the row works wherever it is put (the ink of a tap needs one).
    return Material(type: MaterialType.transparency, child: _row(ink));
  }

  Widget _row(Color ink) {
    return ListTile(
      enabled: onTap != null,
      minTileHeight: 56,
      minLeadingWidth: 24,
      horizontalTitleGap: 12,
      contentPadding: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      leading:
          leading ?? Icon(icon, color: danger ? tayarakDeepRed : tayarakMuted),
      title: Text(
        title,
        style: TextStyle(
          color: onTap == null ? tayarakMuted : ink,
          fontSize: 14.5,
          height: 1.5,
          fontWeight: FontWeight.w600,
        ),
      ),
      subtitle: subtitle == null
          ? null
          : Text(
              subtitle!,
              style: const TextStyle(
                color: tayarakMuted,
                fontSize: 12.5,
                height: 1.5,
                fontWeight: FontWeight.w500,
              ),
            ),
      trailing:
          trailing ??
          (danger
              ? null
              : const Icon(Icons.chevron_right, color: tayarakMuted, size: 20)),
      onTap: onTap,
    );
  }
}

/// Keeps long lines readable on tablets and the web preview.
class PageBody extends StatelessWidget {
  const PageBody({
    super.key,
    required this.children,
    this.onRefresh,
    this.controller,
    this.side = 16,
  });
  final ScrollController? controller;
  final List<Widget> children;

  /// The margin at both sides; a little less where the page is made of cards with their own padding.
  final double side;
  final Future<void> Function()? onRefresh;
  @override
  Widget build(BuildContext context) {
    final width =
        MediaQuery.sizeOf(context).width -
        MediaQuery.paddingOf(context).horizontal;
    final list = ListView(
      controller: controller,
      padding:
          EdgeInsets.symmetric(
            horizontal: side + ((width - 720) / 2).clamp(0.0, double.infinity),
            vertical: 10,
          ) +
          EdgeInsets.only(bottom: FootBarScope.roomOf(context)),
      physics: const AlwaysScrollableScrollPhysics(),
      children: children,
    );
    return SafeArea(
      child: onRefresh == null
          ? list
          : RefreshIndicator(onRefresh: onRefresh!, child: list),
    );
  }
}

// ---- Design v5 pieces (owner, 19 December 2026; docs/design/v5): the same few parts on every screen.

/// A round button of the top bar and of a person's card: 40 wide to the eye, 48 to the finger.
class DiscButton extends StatelessWidget {
  const DiscButton({
    super.key,
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.fill = tayarakCanvas,
    this.color = tayarakInk,
  });
  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;
  final Color fill, color;
  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: tooltip,
    onPressed: onPressed,
    icon: Icon(icon, size: 22),
    style: IconButton.styleFrom(
      backgroundColor: fill,
      foregroundColor: color,
      disabledBackgroundColor: tayarakTint,
      disabledForegroundColor: tayarakField,
      minimumSize: const Size(40, 40),
      fixedSize: const Size(40, 40),
      padding: EdgeInsets.zero,
      tapTargetSize: MaterialTapTargetSize.padded,
    ),
  );
}

/// The top bar of every screen: a round grey back button, the title (with an optional line under it and something
/// beside it, such as a rating), and what the screen adds at the end.
AppBar tayarakBar(
  BuildContext context, {
  required String title,
  String? subtitle,
  Widget? beforeTitle,
  Widget? besideTitle,

  /// A small chip before the subtitle, so the title keeps its whole line.
  Widget? besideSubtitle,
  List<Widget> actions = const [],
  PreferredSizeWidget? bottom,
  bool line = false,
}) {
  final back = ModalRoute.of(context)?.impliesAppBarDismissal ?? false;
  // Room for the title (and the line under it) at the person's text size.
  final scale = MediaQuery.textScalerOf(context).scale(18) / 18;
  final under = besideSubtitle != null
      ? 20.0
      : subtitle != null
      ? 12.5 * 1.4
      : 0.0;
  final height = (18 * 1.45 + under) * scale + 12;
  return AppBar(
    automaticallyImplyLeading: false,
    toolbarHeight: math.max(kToolbarHeight, height),
    leadingWidth: 62,
    leading: back
        ? Padding(
            padding: const EdgeInsetsDirectional.only(start: 12),
            child: Center(
              child: DiscButton(
                icon: Icons.arrow_back,
                tooltip: MaterialLocalizations.of(context).backButtonTooltip,
                onPressed: () => Navigator.maybePop(context),
              ),
            ),
          )
        : null,
    titleSpacing: back ? 4 : 16,
    centerTitle: false,
    shape: line ? const Border(bottom: BorderSide(color: tayarakLine)) : null,
    title: Row(
      children: [
        if (beforeTitle != null) ...[beforeTitle, const SizedBox(width: 10)],
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Flexible(
                    child: Semantics(
                      header: true,
                      child: Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(height: 1.45),
                      ),
                    ),
                  ),
                  if (besideTitle != null) ...[
                    const SizedBox(width: 8),
                    besideTitle,
                  ],
                ],
              ),
              if (subtitle != null || besideSubtitle != null)
                Row(
                  children: [
                    ?besideSubtitle,
                    if (subtitle != null && besideSubtitle != null)
                      const SizedBox(width: 6),
                    if (subtitle != null)
                      Flexible(
                        child: Text(
                          subtitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            color: tayarakMuted,
                            fontSize: 12.5,
                            height: 1.3,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                  ],
                ),
            ],
          ),
        ),
      ],
    ),
    actions: [...actions, const SizedBox(width: 12)],
    bottom: bottom,
  );
}

/// The thin grey band between two groups of a screen, from edge to edge.
class Band extends StatelessWidget {
  const Band({super.key, this.space = 14});
  final double space;
  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    return Padding(
      padding: EdgeInsets.symmetric(vertical: space),
      child: SizedBox(
        height: 8,
        child: OverflowBox(
          minWidth: width,
          maxWidth: width,
          child: const ColoredBox(
            color: tayarakCanvas,
            child: SizedBox.expand(),
          ),
        ),
      ),
    );
  }
}

/// The heading of a group, with an optional link at the end.
class GroupTitle extends StatelessWidget {
  const GroupTitle(this.text, {super.key, this.trailing, this.small = false});
  final String text;
  final Widget? trailing;

  /// The quieter heading inside a list («طلبات قبل كده»).
  final bool small;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 6, bottom: 8),
    child: Row(
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(
              text,
              style: small
                  ? const TextStyle(
                      color: tayarakMuted,
                      fontSize: 13.5,
                      fontWeight: FontWeight.w700,
                    )
                  : const TextStyle(
                      fontSize: 16.5,
                      height: 1.5,
                      fontWeight: FontWeight.w800,
                    ),
            ),
          ),
        ),
        ?trailing,
      ],
    ),
  );
}

/// The big heading of a step («اكتب الكود») with its explanation.
class StepHeading extends StatelessWidget {
  const StepHeading(this.title, {super.key, this.message});
  final String title;
  final String? message;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 8, bottom: 14),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          header: true,
          child: Text(
            title,
            style: const TextStyle(
              fontSize: 23,
              height: 1.4,
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
        if (message != null)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
              message!,
              style: const TextStyle(color: tayarakMuted, fontSize: 14),
            ),
          ),
      ],
    ),
  );
}

/// Thin bars that fill in red as the steps pass: three for a sign-up, four for an order. With [labels] each bar has
/// its name under it and the step being done now is written in red.
class ProgressBars extends StatelessWidget {
  const ProgressBars({
    super.key,
    required this.total,
    required this.done,
    this.labels,
    this.semanticsLabel,
  });
  final int total;

  /// How many bars are red (the step being done now counts).
  final int done;
  final List<String>? labels;
  final String? semanticsLabel;
  @override
  Widget build(BuildContext context) {
    // Four names side by side have no room for large words, so only the step being done now is written, under the bars.
    final large =
        labels != null && MediaQuery.textScalerOf(context).scale(10) > 14;
    final named = large ? null : labels;
    final bars = Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (var i = 0; i < total; i++) ...[
          if (i > 0) const SizedBox(width: 5),
          Expanded(
            child: Column(
              children: [
                DecoratedBox(
                  decoration: BoxDecoration(
                    color: i < done ? tayarakRed : tayarakLine,
                    borderRadius: BorderRadius.circular(3),
                  ),
                  child: const SizedBox(height: 5, width: double.infinity),
                ),
                if (named != null && i < named.length)
                  Padding(
                    padding: const EdgeInsets.only(top: 5),
                    child: Text(
                      named[i],
                      textAlign: TextAlign.center,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        height: 1.4,
                        color: i == done - 1 ? tayarakDeepRed : tayarakMuted,
                        fontWeight: i == done - 1
                            ? FontWeight.w800
                            : FontWeight.w500,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ],
    );
    return Semantics(
      label: semanticsLabel,
      container: semanticsLabel != null,
      child: !large || done < 1 || done > labels!.length
          ? bars
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                bars,
                const SizedBox(height: 5),
                Text(
                  labels![done - 1],
                  style: const TextStyle(
                    fontSize: 12,
                    height: 1.4,
                    color: tayarakDeepRed,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
    );
  }
}

/// The picture beside a delivery vehicle's name, by its API name.
const vehicleIcons = <String, IconData>{
  'MOTORCYCLE': Icons.two_wheeler,
  'TUKTUK': Icons.electric_rickshaw_outlined,
  'CAR': Icons.directions_car_outlined,
  'BICYCLE': Icons.pedal_bike,
};

/// One choice among a few, as a pill: grey, and soft red with a red edge when chosen. 48 high to the finger.
class ChoicePill extends StatelessWidget {
  const ChoicePill({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.icon,
  });
  final String label;
  final bool selected;
  final VoidCallback? onTap;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final ink = onTap == null
        ? tayarakMuted
        : selected
        ? tayarakDeepRed
        : tayarakInk;
    return Semantics(
      button: true,
      selected: selected,
      enabled: onTap != null,
      child: InkWell(
        onTap: onTap,
        customBorder: const StadiumBorder(),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
          child: Center(
            widthFactor: 1,
            child: DecoratedBox(
              decoration: ShapeDecoration(
                color: selected ? tayarakRedSoft : tayarakCanvas,
                shape: StadiumBorder(
                  side: selected
                      ? const BorderSide(color: tayarakRed, width: 1.5)
                      : BorderSide.none,
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 7,
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (icon != null) ...[
                      Icon(icon, size: 18, color: ink),
                      const SizedBox(width: 5),
                    ],
                    Flexible(
                      child: Text(
                        label,
                        style: TextStyle(
                          color: ink,
                          fontSize: 13.5,
                          height: 1.5,
                          fontWeight: selected
                              ? FontWeight.w800
                              : FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Two or three views of one screen side by side in a grey track; the chosen one is the white one. Each view is 48
/// high to the finger; the white part is drawn a little smaller inside it.
class ViewSwitch<T> extends StatelessWidget {
  const ViewSwitch({
    super.key,
    required this.options,
    required this.value,
    required this.onChanged,
  });

  /// Each choice with its label.
  final List<(T, String)> options;
  final T value;
  final ValueChanged<T>? onChanged;
  @override
  Widget build(BuildContext context) => Material(
    color: tayarakCanvas,
    borderRadius: BorderRadius.circular(12),
    clipBehavior: Clip.antiAlias,
    child: IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (choice, label) in options)
            Expanded(
              child: Semantics(
                button: true,
                selected: choice == value,
                child: InkWell(
                  onTap: onChanged == null || choice == value
                      ? null
                      : () => onChanged!(choice),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
                    child: Padding(
                      padding: const EdgeInsets.all(4),
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: choice == value ? tayarakSurface : null,
                          borderRadius: BorderRadius.circular(9),
                          border: choice == value
                              ? Border.all(color: tayarakLine)
                              : null,
                        ),
                        child: Center(
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 4,
                            ),
                            child: OneLine(
                              label,
                              alignment: Alignment.center,
                              style: TextStyle(
                                fontSize: 13.5,
                                height: 1.4,
                                fontWeight: FontWeight.w700,
                                color: choice == value
                                    ? tayarakInk
                                    : tayarakMuted,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    ),
  );
}

/// A white card with a thin edge. With [onTap] the whole card is one button.
class Panel extends StatelessWidget {
  const Panel({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(14),
    this.color = tayarakSurface,
    this.edge = tayarakLine,
    this.margin = const EdgeInsets.symmetric(vertical: 6),
    this.onTap,
  });
  final Widget child;
  final EdgeInsetsGeometry padding, margin;
  final Color color;

  /// The edge's colour; the same as [color] for a card without an edge.
  final Color edge;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(16),
      side: BorderSide(color: edge),
    );
    return Padding(
      padding: margin,
      child: Material(
        color: color,
        shape: shape,
        clipBehavior: Clip.antiAlias,
        child: onTap == null
            ? Padding(padding: padding, child: child)
            : InkWell(
                onTap: onTap,
                child: Padding(padding: padding, child: child),
              ),
      ),
    );
  }
}

/// A bar the app lays over the foot of its pages (the customer's red cart bar). It stays off a page that has something
/// of its own down there, which the page says with [OwnsFoot]; a page that only scrolls leaves it room at the end.
abstract interface class FootBar implements Listenable {
  /// [page] has something of its own at its foot, until the same number of [release] calls.
  void own(Route<dynamic> page);
  void release(Route<dynamic> page);

  /// Whether the bar may lie over the end of [page].
  bool covers(Route<dynamic>? page);
}

/// Puts the app's [FootBar] above its pages. The Rider app has none.
class FootBarScope extends InheritedNotifier<FootBar> {
  const FootBarScope({super.key, required FootBar bar, required super.child})
    : super(notifier: bar);

  /// How much of the foot the bar takes, with the gap under it; it grows with the text.
  static double heightOf(BuildContext context) =>
      math.max(64, 26 + 1.9 * MediaQuery.textScalerOf(context).scale(16));

  /// What a scrolling page adds at its end, so that its last button can be scrolled clear of the bar.
  static double roomOf(BuildContext context) {
    final bar = context
        .dependOnInheritedWidgetOfExactType<FootBarScope>()
        ?.notifier;
    return bar == null || !bar.covers(ModalRoute.of(context))
        ? 0
        : heightOf(context);
  }
}

/// Around what a page keeps at its own foot (a button, a chat's message box): while it is there, the app's own bar
/// stays off the page.
class OwnsFoot extends StatefulWidget {
  const OwnsFoot({super.key, this.child = const SizedBox.shrink()});
  final Widget child;
  @override
  State<OwnsFoot> createState() => _OwnsFootState();
}

class _OwnsFootState extends State<OwnsFoot> {
  FootBar? bar;
  Route<dynamic>? page;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final nextBar = context
        .getInheritedWidgetOfExactType<FootBarScope>()
        ?.notifier;
    final nextPage = ModalRoute.of(context);
    if (nextBar == bar && nextPage == page) return;
    release();
    bar = nextBar;
    page = nextPage;
    if (nextPage != null) nextBar?.own(nextPage);
  }

  void release() {
    if (page case final page?) bar?.release(page);
  }

  @override
  void dispose() {
    release();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

/// The foot of a screen: the one main button, held at the bottom above the keyboard, with an optional line of
/// explanation under it. Give it to `Scaffold.bottomNavigationBar`. No other bar lies over it ([OwnsFoot]).
class BottomBar extends StatelessWidget {
  const BottomBar({
    super.key,
    required this.child,
    this.note,
    this.problem,
    this.edge = true,
  });
  final Widget child;
  final String? note;

  /// The line over it. Not at the foot of a sheet, which has an edge of its own.
  final bool edge;

  /// Why the button's last press was refused. It shows over the button, where the person is looking, also while the
  /// keyboard is open. Long words in large text scroll there, so that the button and some of the page stay.
  final String? problem;
  @override
  Widget build(BuildContext context) => OwnsFoot(child: _bar(context));

  /// At most two fifths of what the keyboard leaves of the screen.
  Widget _problem(BuildContext context) => ConstrainedBox(
    constraints: BoxConstraints(
      maxHeight:
          (MediaQuery.sizeOf(context).height -
              MediaQuery.viewInsetsOf(context).bottom) *
          .4,
    ),
    child: SingleChildScrollView(child: Notice(problem!)),
  );

  Widget _bar(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: tayarakSurface,
      border: edge ? const Border(top: BorderSide(color: tayarakLine)) : null,
    ),
    child: Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SafeArea(
        top: false,
        child: Center(
          heightFactor: 1,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (problem != null) _problem(context),
                  child,
                  if (note != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Text(
                        note!,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 12.5,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/// The small bar at the top of a sheet that says it can be pulled down.
class SheetGrab extends StatelessWidget {
  const SheetGrab({super.key});
  @override
  Widget build(BuildContext context) => Center(
    child: Container(
      width: 40,
      height: 4,
      margin: const EdgeInsets.only(top: 10, bottom: 12),
      decoration: BoxDecoration(
        color: tayarakField.withValues(alpha: 0.4),
        borderRadius: BorderRadius.circular(2),
      ),
    ),
  );
}

/// A person without a photo: the first letter of the name on a soft blue disc.
class InitialDisc extends StatelessWidget {
  const InitialDisc(this.name, {super.key, this.size = 44});
  final String name;
  final double size;
  @override
  Widget build(BuildContext context) {
    final letters = name.trim().characters;
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: const BoxDecoration(
          color: infoSoft,
          shape: BoxShape.circle,
        ),
        child: letters.isEmpty
            ? Icon(Icons.person, color: infoInk, size: size * 0.5)
            : Text(
                letters.first,
                textScaler: TextScaler.noScaling,
                style: TextStyle(
                  color: infoInk,
                  fontSize: size * 0.42,
                  height: 1.2,
                  fontWeight: FontWeight.w800,
                ),
              ),
      ),
    );
  }
}

/// A rounded box that holds a picture, or an icon where there is no picture.
class PicBox extends StatelessWidget {
  const PicBox({
    super.key,
    this.icon,
    this.child,
    this.size = 48,
    this.radius = 14,
    this.fill = tayarakTint,
    this.color = tayarakMuted,
  });
  final IconData? icon;

  /// The picture; it is clipped to the box.
  final Widget? child;
  final double size, radius;
  final Color fill, color;
  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(radius),
    child: ColoredBox(
      color: fill,
      child: SizedBox(
        width: size,
        height: size,
        child:
            child ??
            (icon == null
                ? null
                : Icon(icon, color: color, size: (size * 0.5).clamp(18, 40))),
      ),
    ),
  );
}

class _StarPainter extends CustomPainter {
  const _StarPainter(this.fill, this.edge);
  final Color? fill;
  final Color edge;
  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero), outer = size.shortestSide / 2;
    final inner = outer * 0.46, path = Path();
    for (var i = 0; i < 10; i++) {
      final r = i.isEven ? outer : inner;
      // Starts at the top point; every step is 36 degrees.
      final a = -math.pi / 2 + i * math.pi / 5;
      final x = c.dx + r * 0.94 * math.cos(a),
          y = c.dy + r * 0.94 * math.sin(a);
      i == 0 ? path.moveTo(x, y) : path.lineTo(x, y);
    }
    path.close();
    final join = Paint()
      ..strokeJoin = StrokeJoin.round
      ..strokeWidth = size.shortestSide * 0.07;
    if (fill != null) {
      canvas.drawPath(
        path,
        join
          ..style = PaintingStyle.fill
          ..color = fill!,
      );
    }
    canvas.drawPath(
      path,
      join
        ..style = PaintingStyle.stroke
        ..color = edge,
    );
  }

  @override
  bool shouldRepaint(_StarPainter old) => old.fill != fill || old.edge != edge;
}

/// One star: gold when [on], an empty grey outline when not. Drawn, not a font glyph, so the gold keeps a thin
/// darker edge that can be told from white.
class Star extends StatelessWidget {
  const Star({super.key, this.on = true, this.size = 16});
  final bool on;
  final double size;
  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: size,
    child: CustomPaint(
      painter: _StarPainter(
        on ? tayarakGold : null,
        on ? tayarakFocus : tayarakField,
      ),
    ),
  );
}

/// Five stars showing [value]; they read as one sentence.
class StarLine extends StatelessWidget {
  const StarLine(this.value, {super.key, this.size = 16});
  final int value;
  final double size;
  @override
  Widget build(BuildContext context) => Semantics(
    label: tr('{stars} من 5 نجوم', {'stars': value}),
    child: Directionality(
      textDirection: TextDirection.ltr,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 1; i <= 5; i++)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 1),
              child: Star(on: i <= value, size: size),
            ),
        ],
      ),
    ),
  );
}

/// The rating that sits beside a name wherever the name is shown: a star, the average and how many rated.
class RatingBeside extends StatelessWidget {
  const RatingBeside({super.key, required this.average, required this.count});

  /// Already written with one decimal («4.7»).
  final String average;
  final int count;
  @override
  Widget build(BuildContext context) => Semantics(
    label: tr('التقييم {average} من 5، من {count} تقييم', {
      'average': average,
      'count': count,
    }),
    excludeSemantics: true,
    // In a narrow row at a large text size it shrinks instead of pushing the name out.
    child: FittedBox(
      fit: BoxFit.scaleDown,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Star(size: 15),
          const SizedBox(width: 3),
          Text(
            average,
            style: const TextStyle(
              fontSize: 13,
              height: 1.4,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(width: 3),
          Text(
            '($count)',
            style: const TextStyle(
              color: tayarakMuted,
              fontSize: 12,
              height: 1.4,
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    ),
  );
}

/// One line of a bill: what it is and how much. [total] is the last, heavier line.
class KvRow extends StatelessWidget {
  const KvRow(
    this.label,
    this.value, {
    super.key,
    this.total = false,
    this.color,
  });
  final String label, value;
  final bool total;

  /// For a discount (green) or something refused (red); the label and the amount share it.
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final style = total
        ? TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: color)
        : TextStyle(
            fontSize: 14,
            color: color,
            fontWeight: color == null ? FontWeight.w400 : FontWeight.w700,
          );
    // Large words leave no room for two columns: the amount goes under its name, and neither is cut.
    if (MediaQuery.textScalerOf(context).scale(10) > 15) {
      return MergeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            spacing: 12,
            children: [
              Text(label, style: style),
              Text(value, style: style),
            ],
          ),
        ),
      );
    }
    return MergeSemantics(
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: LayoutBuilder(
          builder: (context, box) => Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(label, style: style)),
              const SizedBox(width: 12),
              // A long amount at a large text size wraps inside its own share instead of pushing the label out.
              ConstrainedBox(
                constraints: BoxConstraints(maxWidth: box.maxWidth * 0.6),
                child: Text(value, style: style, textAlign: TextAlign.end),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The heavy last line of a bill from one written sentence («هتدفع عند الاستلام 185.00 ج.م»): the words at the start and
/// the amount at the end, under the amounts above it. A sentence without the amount («مفيش حاجة تدفعها») stays whole.
class TotalLine extends StatelessWidget {
  const TotalLine(this.sentence, {super.key, required this.amount});
  final String sentence, amount;
  @override
  Widget build(BuildContext context) => sentence.contains(amount)
      ? KvRow(sentence.replaceFirst(amount, '').trim(), amount, total: true)
      : Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Text(
            sentence,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
        );
}

class _DashPainter extends CustomPainter {
  const _DashPainter(this.color, this.vertical);
  final Color color;
  final bool vertical;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = vertical ? size.width : size.height;
    final length = vertical ? size.height : size.width;
    for (var at = 0.0; at < length; at += 8) {
      final end = (at + 4).clamp(0.0, length);
      canvas.drawLine(
        vertical ? Offset(size.width / 2, at) : Offset(at, size.height / 2),
        vertical ? Offset(size.width / 2, end) : Offset(end, size.height / 2),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(_DashPainter old) =>
      old.color != color || old.vertical != vertical;
}

/// The dashed line above a bill's total.
class DashedLine extends StatelessWidget {
  const DashedLine({super.key, this.space = 8});
  final double space;
  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.symmetric(vertical: space),
    child: const SizedBox(
      height: 1.5,
      width: double.infinity,
      child: CustomPaint(painter: _DashPainter(tayarakField, false)),
    ),
  );
}

/// One end of a trip: a ring (black where it starts, red where it ends), a small label and the place. With [more]
/// a dashed line runs down to the next one.
class RouteLeg extends StatelessWidget {
  const RouteLeg({
    super.key,
    required this.text,
    this.label,
    this.note,
    this.destination = false,
    this.more = false,
    this.trailing,
  });
  final String text;
  final String? label, note;
  final bool destination, more;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => IntrinsicHeight(
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ExcludeSemantics(
          child: SizedBox(
            width: 14,
            child: Column(
              children: [
                const SizedBox(height: 6),
                Container(
                  width: 13,
                  height: 13,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(
                      color: destination ? tayarakRed : tayarakInk,
                      width: 3,
                    ),
                  ),
                ),
                if (more)
                  const Expanded(
                    child: Padding(
                      padding: EdgeInsets.only(top: 3),
                      child: SizedBox(
                        width: 2,
                        child: CustomPaint(
                          painter: _DashPainter(tayarakField, true),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Padding(
            padding: EdgeInsets.only(bottom: more ? 12 : 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (label != null)
                  Text(
                    label!,
                    style: const TextStyle(
                      color: tayarakMuted,
                      fontSize: 12,
                      height: 1.4,
                    ),
                  ),
                Text(
                  text,
                  style: const TextStyle(
                    fontSize: 14.5,
                    height: 1.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                if (note != null)
                  Text(
                    note!,
                    style: const TextStyle(
                      color: tayarakMuted,
                      fontSize: 12.5,
                      height: 1.5,
                    ),
                  ),
              ],
            ),
          ),
        ),
        if (trailing != null) ...[const SizedBox(width: 8), trailing!],
      ],
    ),
  );
}

/// A person on the order (the Rider, the customer): the disc, the name with the rating beside it, a line under it,
/// and round buttons to write or call.
class PersonRow extends StatelessWidget {
  const PersonRow({
    super.key,
    required this.name,
    this.subtitle,
    this.rating,
    this.avatar,
    this.actions = const [],
  });
  final String name;
  final String? subtitle;

  /// Usually a [RatingBeside].
  final Widget? rating;

  /// Replaces the letter disc, for example the Rider's approved photo.
  final Widget? avatar;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) => Row(
    children: [
      avatar ?? InitialDisc(name),
      const SizedBox(width: 12),
      Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  name,
                  style: const TextStyle(
                    fontSize: 15,
                    height: 1.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                ?rating,
              ],
            ),
            if (subtitle != null)
              Text(
                subtitle!,
                style: const TextStyle(
                  color: tayarakMuted,
                  fontSize: 12.5,
                  height: 1.5,
                ),
              ),
          ],
        ),
      ),
      for (final action in actions) ...[const SizedBox(width: 4), action],
    ],
  );
}

/// First in the formatters of every code and amount field, before any filter: the digits of an Arabic keyboard (٠-٩ and
/// ۰-۹) become 0-9 and ٫ becomes the decimal point, so nobody has to change the keyboard.
final latinDigits = TextInputFormatter.withFunction(
  (_, typed) => typed.copyWith(
    // One character for one, so the cursor stays where it is.
    text: typed.text.replaceAllMapped(
      RegExp('[\u0660-\u0669\u06f0-\u06f9\u066b]'),
      (m) => m[0] == '\u066b' ? '.' : '${m[0]!.codeUnitAt(0) & 0xf}',
    ),
  ),
);

/// For every field with a rule: once it was refused it is checked again as it changes, so its red words go as soon as it
/// is right. A field nobody was told about stays quiet while it is typed in.
const recheck = AutovalidateMode.onUserInteractionIfError;

/// A code typed one digit to a box (six by default). It is one text field to the keyboard, to autofill and to a
/// screen reader; give that field a key with [fieldKey]. It joins the [Form] around it like any other field.
class CodeBoxes extends StatefulWidget {
  const CodeBoxes({
    super.key,
    required this.controller,
    this.length = 6,
    this.label,
    this.validator,
    this.fieldKey,
    this.autofocus = true,
    this.enabled = true,
    this.onDone,
  });
  final TextEditingController controller;
  final int length;
  final String? label;
  final String? Function(String? value)? validator;
  final Key? fieldKey;
  final bool autofocus, enabled;

  /// The keyboard's «تم».
  final VoidCallback? onDone;
  @override
  State<CodeBoxes> createState() => _CodeBoxesState();
}

class _CodeBoxesState extends State<CodeBoxes> {
  final focus = FocusNode();
  final field = GlobalKey<FormFieldState<String>>();
  @override
  void initState() {
    super.initState();
    focus.addListener(_changed);
    widget.controller.addListener(_changed);
  }

  @override
  void didUpdateWidget(CodeBoxes old) {
    super.didUpdateWidget(old);
    if (old.controller != widget.controller) {
      old.controller.removeListener(_changed);
      widget.controller.addListener(_changed);
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(_changed);
    focus.dispose();
    super.dispose();
  }

  void _changed() {
    if (!mounted) return;
    setState(() {});
    final typed = widget.controller.text, state = field.currentState;
    if (state != null && state.value != typed) state.didChange(typed);
  }

  @override
  Widget build(BuildContext context) {
    final text = widget.controller.text;
    const none = InputBorder.none;
    return FormField<String>(
      key: field,
      autovalidateMode: recheck,
      validator: (_) => widget.validator?.call(widget.controller.text),
      builder: (field) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            height: 62,
            child: Stack(
              children: [
                ExcludeSemantics(
                  child: Directionality(
                    textDirection: TextDirection.ltr,
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        for (var i = 0; i < widget.length; i++)
                          Flexible(
                            child: Container(
                              constraints: const BoxConstraints(maxWidth: 56),
                              margin: const EdgeInsets.symmetric(horizontal: 4),
                              alignment: Alignment.center,
                              decoration: BoxDecoration(
                                color: tayarakSurface,
                                borderRadius: BorderRadius.circular(14),
                                border: Border.all(
                                  color: field.hasError
                                      ? errorInk
                                      : focus.hasFocus &&
                                            i ==
                                                text.length.clamp(
                                                  0,
                                                  widget.length - 1,
                                                )
                                      ? tayarakRed
                                      : tayarakField,
                                  width:
                                      focus.hasFocus &&
                                          i ==
                                              text.length.clamp(
                                                0,
                                                widget.length - 1,
                                              )
                                      ? 2
                                      : 1.2,
                                ),
                              ),
                              child: i < text.length
                                  ? FittedBox(
                                      fit: BoxFit.scaleDown,
                                      child: Text(
                                        text[i],
                                        textScaler: TextScaler.noScaling,
                                        style: const TextStyle(
                                          fontSize: 26,
                                          height: 1.2,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    )
                                  : null,
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
                Positioned.fill(
                  child: Semantics(
                    label: widget.label ?? tr('الكود'),
                    child: TextField(
                      key: widget.fieldKey,
                      controller: widget.controller,
                      focusNode: focus,
                      enabled: widget.enabled,
                      autofocus: widget.autofocus,
                      textDirection: TextDirection.ltr,
                      keyboardType: TextInputType.number,
                      autofillHints: const [AutofillHints.oneTimeCode],
                      inputFormatters: [
                        latinDigits,
                        FilteringTextInputFormatter.digitsOnly,
                        LengthLimitingTextInputFormatter(widget.length),
                      ],
                      onSubmitted: (_) => widget.onDone?.call(),
                      showCursor: false,
                      enableInteractiveSelection: false,
                      expands: true,
                      maxLines: null,
                      style: const TextStyle(
                        color: Colors.transparent,
                        fontSize: 1,
                      ),
                      decoration: const InputDecoration(
                        border: none,
                        enabledBorder: none,
                        focusedBorder: none,
                        disabledBorder: none,
                        errorBorder: none,
                        focusedErrorBorder: none,
                        filled: false,
                        isCollapsed: true,
                        contentPadding: EdgeInsets.zero,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          if (field.hasError)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                field.errorText!,
                textAlign: TextAlign.center,
                style: const TextStyle(color: errorInk, fontSize: 13),
              ),
            ),
        ],
      ),
    );
  }
}
