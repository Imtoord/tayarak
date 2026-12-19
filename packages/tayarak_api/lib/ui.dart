/// The one visual language of the customer and Rider apps.
library;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';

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

ThemeData tayarakTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: tayarakRed,
    primary: tayarakRed,
    surface: Colors.white,
    onSurface: tayarakInk,
    error: errorInk,
  );
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(16));
  const label = TextStyle(
    fontFamily: 'Cairo',
    fontSize: 15,
    fontWeight: FontWeight.w700,
  );
  return ThemeData(
    useMaterial3: true,
    fontFamily: 'Cairo',
    colorScheme: scheme,
    scaffoldBackgroundColor: tayarakSurface,
    textTheme: const TextTheme(
      bodyMedium: TextStyle(color: tayarakInk, fontSize: 14.5, height: 1.7),
      bodyLarge: TextStyle(color: tayarakInk, fontSize: 16, height: 1.6),
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: tayarakSurface,
      scrolledUnderElevation: 0,
      foregroundColor: tayarakInk,
      surfaceTintColor: Colors.transparent,
      titleTextStyle: TextStyle(
        fontFamily: 'Cairo',
        color: tayarakInk,
        fontSize: 19,
        fontWeight: FontWeight.w800,
      ),
    ),
    cardTheme: CardThemeData(
      color: Colors.white,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: const EdgeInsets.symmetric(vertical: 7),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: const BorderSide(color: tayarakLine),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(64, 50),
        shape: shape,
        textStyle: label,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(64, 48),
        foregroundColor: tayarakInk,
        side: const BorderSide(color: tayarakField),
        shape: shape,
        textStyle: label,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(48, 48),
        foregroundColor: tayarakDeepRed,
        textStyle: label,
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: tayarakSurface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(16)),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: tayarakField),
      ),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
    ),
    dialogTheme: const DialogThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
    ),
    dividerTheme: const DividerThemeData(color: tayarakDivider, space: 24),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      shape: shape,
    ),
  );
}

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

enum Tone { neutral, info, success, warning, danger }

class StatusChip extends StatelessWidget {
  const StatusChip(this.label, {super.key, this.tone = Tone.neutral});
  final String label;
  final Tone tone;
  @override
  Widget build(BuildContext context) {
    final (ink, fill) = switch (tone) {
      Tone.neutral => (tayarakInk, tayarakTint),
      Tone.info => (infoInk, infoSoft),
      Tone.success => (successInk, successSoft),
      Tone.warning => (warningInk, warningSoft),
      Tone.danger => (errorInk, tayarakRedSoft),
    };
    return DecoratedBox(
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(99),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 3),
        child: Text(
          label,
          style: TextStyle(
            color: ink,
            fontSize: 13,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
    );
  }
}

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
    padding: const EdgeInsets.symmetric(vertical: 44, horizontal: 24),
    child: Column(
      children: [
        DecoratedBox(
          decoration: const BoxDecoration(
            color: tayarakRedSoft,
            shape: BoxShape.circle,
          ),
          child: Padding(
            padding: const EdgeInsets.all(22),
            child: Icon(icon, size: 42, color: tayarakRed),
          ),
        ),
        const SizedBox(height: 18),
        Text(
          title,
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        if (message != null) ...[
          const SizedBox(height: 6),
          Text(
            message!,
            textAlign: TextAlign.center,
            style: const TextStyle(color: tayarakMuted),
          ),
        ],
        if (action != null) ...[const SizedBox(height: 18), action!],
      ],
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
  Widget build(BuildContext context) {
    final (ink, fill, icon) = switch (tone) {
      Tone.success => (successInk, successSoft, Icons.check_circle_outline),
      Tone.danger => (errorInk, tayarakRedSoft, Icons.error_outline),
      Tone.warning => (warningInk, warningSoft, Icons.warning_amber_rounded),
      _ => (infoInk, infoSoft, Icons.info_outline),
    };
    return Semantics(
      liveRegion: true,
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: 8),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: fill,
          borderRadius: BorderRadius.circular(16),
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
                  Text(message, style: TextStyle(color: ink)),
                  if (action != null) ...[const SizedBox(height: 8), action!],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// A whole-row destination with an icon, title and plain explanation.
class LinkTile extends StatelessWidget {
  const LinkTile({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    required this.onTap,
    this.trailing,
    this.leading,
  });
  final IconData icon;
  final String title;

  /// Replaces the icon box, for example a shop's logo.
  final Widget? leading;
  final String? subtitle;
  final VoidCallback? onTap;

  /// Replaces the arrow, for example a heart.
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Card(
    clipBehavior: Clip.antiAlias,
    child: ListTile(
      enabled: onTap != null,
      minTileHeight: 64,
      contentPadding: const EdgeInsetsDirectional.fromSTEB(14, 4, 10, 4),
      leading:
          leading ??
          DecoratedBox(
            decoration: BoxDecoration(
              color: tayarakRedSoft,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Padding(
              padding: const EdgeInsets.all(10),
              child: Icon(icon, color: tayarakRed),
            ),
          ),
      title: Text(
        title,
        style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700),
      ),
      subtitle: subtitle == null
          ? null
          : Text(
              subtitle!,
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
      trailing:
          trailing ?? const Icon(Icons.chevron_right, color: tayarakMuted),
      onTap: onTap,
    ),
  );
}

/// Keeps long lines readable on tablets and the web preview.
class PageBody extends StatelessWidget {
  const PageBody({
    super.key,
    required this.children,
    this.onRefresh,
    this.controller,
  });
  final ScrollController? controller;
  final List<Widget> children;
  final Future<void> Function()? onRefresh;
  @override
  Widget build(BuildContext context) {
    final width =
        MediaQuery.sizeOf(context).width -
        MediaQuery.paddingOf(context).horizontal;
    final list = ListView(
      controller: controller,
      padding: EdgeInsets.symmetric(
        horizontal: 16 + ((width - 720) / 2).clamp(0.0, double.infinity),
        vertical: 14,
      ),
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
