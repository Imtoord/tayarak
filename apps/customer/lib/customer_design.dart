/// Design v5 (owner, 19 December 2026; docs/design/v5): the white, simpler look of the customer app. Presentation
/// only: actions and figures stay where they were.
///
/// White screens, grey ([tayarakCanvas]) only for fields and the thin bands between groups, one red for the one main
/// action and the selected tab, big rounded pictures, and the shop's rating beside its name wherever it is shown.
library;

import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/cuisines.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/shop_pictures.dart' show ShopLogo;
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

/// The customer app's theme: the shared palette with the v5 shapes, so the shared screens (support, parcels,
/// returns, chat…) open in the same look as the app's own.
ThemeData customerTheme() {
  final base = tayarakTheme();
  const label = TextStyle(
    fontFamily: 'Cairo',
    fontSize: 15.5,
    fontWeight: FontWeight.w800,
  );
  final rounded = RoundedRectangleBorder(
    borderRadius: BorderRadius.circular(14),
  );
  OutlineInputBorder edge(Color color, [double width = 1]) =>
      OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: color, width: width),
      );
  WidgetStateProperty<Color?> selectedRed() => WidgetStateProperty.resolveWith(
    (states) => states.contains(WidgetState.selected) ? tayarakRed : null,
  );
  return base.copyWith(
    appBarTheme: base.appBarTheme.copyWith(
      centerTitle: false,
      titleSpacing: 4,
      titleTextStyle: const TextStyle(
        fontFamily: 'Cairo',
        color: tayarakInk,
        fontSize: 19,
        fontWeight: FontWeight.w800,
      ),
    ),
    // Back and close are round grey buttons on every page, the app's own and the shared ones.
    actionIconTheme: ActionIconThemeData(
      backButtonIconBuilder: (_) => const RoundGlyph(Icons.arrow_back),
      closeButtonIconBuilder: (_) => const RoundGlyph(Icons.close),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(64, 52),
        shape: rounded,
        textStyle: label,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(64, 48),
        foregroundColor: tayarakInk,
        side: const BorderSide(color: tayarakField),
        shape: rounded,
        textStyle: label,
      ),
    ),
    inputDecorationTheme: base.inputDecorationTheme.copyWith(
      fillColor: tayarakCanvas,
      border: edge(tayarakLine),
      enabledBorder: edge(tayarakLine),
      focusedBorder: edge(tayarakRed, 1.5),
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
    listTileTheme: const ListTileThemeData(
      iconColor: tayarakMuted,
      minTileHeight: 56,
    ),
    bottomSheetTheme: base.bottomSheetTheme.copyWith(
      dragHandleColor: tayarakLine,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
    ),
    dialogTheme: base.dialogTheme.copyWith(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
    ),
    dividerTheme: const DividerThemeData(color: tayarakLine, space: 24),
    checkboxTheme: CheckboxThemeData(fillColor: selectedRed()),
    radioTheme: RadioThemeData(fillColor: selectedRed()),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: tayarakRed,
      linearTrackColor: tayarakTint,
    ),
    tabBarTheme: const TabBarThemeData(
      labelColor: tayarakInk,
      unselectedLabelColor: tayarakMuted,
      indicatorColor: tayarakRed,
      dividerColor: tayarakLine,
    ),
  );
}

/// The face of a round 40-point button: its icon on grey.
class RoundGlyph extends StatelessWidget {
  const RoundGlyph(this.icon, {super.key});
  final IconData icon;
  @override
  Widget build(BuildContext context) => Container(
    width: 40,
    height: 40,
    decoration: const BoxDecoration(
      color: tayarakCanvas,
      shape: BoxShape.circle,
    ),
    child: Icon(icon, size: 22, color: tayarakInk),
  );
}

/// A round 40-point button with a 48-point target: grey on a white page, white with a soft shadow over a picture.
class RoundIconButton extends StatelessWidget {
  const RoundIconButton({
    super.key,
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.onPicture = false,
    this.color = tayarakInk,
    this.dot = false,
  });
  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;
  final bool onPicture;
  final Color color;

  /// A small red dot (something new behind it).
  final bool dot;
  @override
  Widget build(BuildContext context) {
    final button = IconButton(
      tooltip: tooltip,
      onPressed: onPressed,
      style: IconButton.styleFrom(
        fixedSize: const Size.square(40),
        minimumSize: const Size.square(40),
        padding: EdgeInsets.zero,
        tapTargetSize: MaterialTapTargetSize.padded,
        backgroundColor: onPicture ? Colors.white : tayarakCanvas,
        disabledBackgroundColor: onPicture ? Colors.white : tayarakCanvas,
        foregroundColor: color,
        elevation: onPicture && onPressed != null ? 2 : 0,
        shadowColor: const Color(0x33000000),
      ),
      icon: Icon(icon, size: 22),
    );
    if (!dot) return button;
    return Stack(
      children: [
        button,
        const PositionedDirectional(
          top: 11,
          end: 12,
          child: IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: tayarakRed,
                shape: BoxShape.circle,
                border: Border.fromBorderSide(
                  BorderSide(color: Colors.white, width: 2),
                ),
              ),
              child: SizedBox.square(dimension: 10),
            ),
          ),
        ),
      ],
    );
  }
}

/// The big title of a tab («العروض»، «طلباتي»، «حسابي») with its round buttons at the end. It is as high without a
/// button as with one, so the title stays in its place from tab to tab.
class TabHeader extends StatelessWidget {
  const TabHeader(this.title, {super.key, this.actions = const []});
  final String title;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsetsDirectional.fromSTEB(16, 8, 8, 6),
    child: ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 48),
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              header: true,
              child: Text(
                title,
                style: const TextStyle(
                  fontSize: 24,
                  height: 1.35,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
          ),
          ...actions,
        ],
      ),
    ),
  );
}

/// A section's title, with a red link at its end («الكل»).
class SectionTitle extends StatelessWidget {
  const SectionTitle(
    this.title, {
    super.key,
    this.action,
    this.onAction,
    this.padding = const EdgeInsets.fromLTRB(16, 18, 16, 10),
  });
  final String title;
  final String? action;
  final VoidCallback? onAction;
  final EdgeInsets padding;
  @override
  Widget build(BuildContext context) => Padding(
    padding: padding,
    child: Row(
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(
              title,
              style: const TextStyle(
                fontSize: 17.5,
                height: 1.4,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
        ),
        if (action != null && onAction != null)
          TextButton(
            style: TextButton.styleFrom(
              foregroundColor: tayarakDeepRed,
              padding: const EdgeInsets.symmetric(horizontal: 8),
              minimumSize: const Size(48, 48),
              textStyle: const TextStyle(
                fontFamily: 'Cairo',
                fontSize: 13.5,
                fontWeight: FontWeight.w700,
              ),
            ),
            onPressed: onAction,
            child: Text(action!),
          ),
      ],
    ),
  );
}

/// The thin grey band between two groups of a page.
class GreyBand extends StatelessWidget {
  const GreyBand({super.key, this.margin = 14});
  final double margin;
  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.symmetric(vertical: margin),
    child: const SizedBox(
      height: 8,
      width: double.infinity,
      child: ColoredBox(color: tayarakCanvas),
    ),
  );
}

/// A gold star, drawn: the number beside it carries the meaning (and the screen reader's label).
class StarMark extends StatelessWidget {
  const StarMark({super.key, this.size = 16});
  final double size;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: CustomPaint(size: Size.square(size), painter: const _Star()),
  );
}

class _Star extends CustomPainter {
  const _Star();
  @override
  void paint(Canvas canvas, Size size) {
    final outer = size.shortestSide / 2, inner = outer * .45;
    final center = size.center(Offset.zero);
    final path = Path();
    for (var i = 0; i < 10; i++) {
      final radius = i.isEven ? outer : inner;
      final angle = -math.pi / 2 + i * math.pi / 5;
      final point =
          center + Offset(radius * math.cos(angle), radius * math.sin(angle));
      if (i == 0) {
        path.moveTo(point.dx, point.dy);
      } else {
        path.lineTo(point.dx, point.dy);
      }
    }
    canvas.drawPath(path..close(), Paint()..color = tayarakGold);
  }

  @override
  bool shouldRepaint(_Star oldDelegate) => false;
}

/// The rating in words, for a screen reader.
String ratingWords(RatingSummary? rating) => rating != null && rating.count > 0
    ? tr('تقييم {average} من 5، {count} تقييم', {
        'average': rating.average!.toStringAsFixed(1),
        'count': '${rating.count}',
      })
    : tr('لسه مفيش تقييمات');

/// The shop's stars beside its name (owner, 2026-12-17 and v5): «★ 4.5 (12)», or «★ جديد» while nobody rated it.
class RatingLine extends StatelessWidget {
  const RatingLine({super.key, required this.rating, this.size = 13.5});
  final RatingSummary? rating;
  final double size;
  @override
  Widget build(BuildContext context) {
    final r = rating;
    final rated = r != null && r.count > 0;
    return Semantics(
      label: ratingWords(r),
      excludeSemantics: true,
      // One run of text, so very large text wraps instead of overflowing.
      child: Text.rich(
        TextSpan(
          children: [
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: Padding(
                padding: const EdgeInsetsDirectional.only(end: 3),
                child: StarMark(size: size + 3),
              ),
            ),
            TextSpan(
              text: rated ? r.average!.toStringAsFixed(1) : tr('جديد'),
              style: TextStyle(
                fontSize: size,
                fontWeight: FontWeight.w700,
                color: tayarakInk,
              ),
            ),
            if (rated)
              TextSpan(
                text: ' (${r.count})',
                style: TextStyle(
                  fontSize: size - 1.5,
                  fontWeight: FontWeight.w500,
                  color: tayarakMuted,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// A shop's name with its rating right beside it; they wrap together on a narrow line.
class ShopTitle extends StatelessWidget {
  const ShopTitle({
    super.key,
    required this.name,
    required this.rating,
    this.size = 15.5,
    this.maxLines = 2,
  });
  final String name;
  final RatingSummary? rating;
  final double size;
  final int maxLines;
  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 8,
    runSpacing: 2,
    crossAxisAlignment: WrapCrossAlignment.center,
    children: [
      Text(
        name,
        maxLines: maxLines,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: size,
          height: 1.4,
          fontWeight: FontWeight.w800,
        ),
      ),
      RatingLine(rating: rating, size: size > 17 ? 14 : 13),
    ],
  );
}

/// The hour in Egypt, the way people say it: «8:15 م».
String hourText(DateTime instant) {
  final local = cairoClock(instant),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  return tr('{time} {period}', {
    'time': '$hour:${local.minute.toString().padLeft(2, '0')}',
    'period': local.hour < 12 ? tr('ص') : tr('م'),
  });
}

/// «تجهيز ~20 د» from the shop's own preparation time; null when it has not said. Never a promise of arrival.
String? prepText(Branch branch) {
  final seconds = branch.readyInSeconds;
  if (seconds == null || seconds <= 0) return null;
  return tr('تجهيز ~{n} د', {'n': (seconds / 60).ceil()});
}

/// «توصيل من 15 ج.م»: the lowest fee the area's prices allow; null when the service did not say.
String? deliveryFromText(Branch branch) {
  final fee = branch.deliveryFromPiasters;
  return fee == null ? null : tr('توصيل من {amount}', {'amount': egp(fee)});
}

/// The shop's time and fee line, each part only when the service gave it; nothing when it gave neither.
class ShopMeta extends StatelessWidget {
  const ShopMeta({super.key, required this.branch});
  final Branch branch;
  @override
  Widget build(BuildContext context) {
    final parts = <(IconData, String)>[
      if (prepText(branch) case final prep?) (Icons.schedule, prep),
      if (deliveryFromText(branch) case final fee?)
        (Icons.delivery_dining_outlined, fee),
    ];
    const style = TextStyle(color: tayarakMuted, fontSize: 12.5, height: 1.5);
    // A part goes to the next line whole, its icon with it.
    return Wrap(
      children: [
        for (final (i, (icon, text)) in parts.indexed)
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              ExcludeSemantics(
                child: Icon(icon, size: 15, color: tayarakMuted),
              ),
              const SizedBox(width: 3),
              Flexible(child: Text(text, style: style)),
              if (i < parts.length - 1)
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 7),
                  child: ExcludeSemantics(child: Text('•', style: style)),
                ),
            ],
          ),
      ],
    );
  }
}

IconData categoryIcon(String category) => switch (category) {
  'RESTAURANT' => Icons.restaurant,
  'GROCERY' => Icons.local_grocery_store_outlined,
  'BAKERY' => Icons.bakery_dining_outlined,
  'PHARMACY' => Icons.local_pharmacy_outlined,
  _ => Icons.storefront_outlined,
};

/// A food type's picture: its emoji on its soft colour, round or rounded.
class CuisinePicture extends StatelessWidget {
  const CuisinePicture({
    super.key,
    required this.cuisine,
    required this.size,
    this.circle = false,
    this.radius = 14,
    this.fallback = Icons.storefront_outlined,
  });
  final Cuisine? cuisine;
  final double size;
  final bool circle;
  final double radius;
  final IconData fallback;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: cuisine?.tint ?? tayarakTint,
        shape: circle ? BoxShape.circle : BoxShape.rectangle,
        borderRadius: circle ? null : BorderRadius.circular(radius),
      ),
      child: cuisine == null
          ? Icon(fallback, size: size * .42, color: tayarakMuted)
          : Text(
              cuisine!.emoji,
              textScaler: TextScaler.noScaling,
              style: TextStyle(fontSize: size * .46, height: 1.1),
            ),
    ),
  );
}

/// A shop's big picture: its cover, else its logo, else the picture of what it cooks on its colour.
class ShopPicture extends StatelessWidget {
  const ShopPicture({
    super.key,
    required this.api,
    required this.branch,
    required this.width,
    required this.height,
    this.radius = 14,
    this.tag,
    this.dim = false,
  });
  final TayarakApi api;
  final Branch branch;
  final double width, height, radius;

  /// A short red label in the corner («عرض»).
  final String? tag;

  /// A closed shop: the picture is quieter.
  final bool dim;
  @override
  Widget build(BuildContext context) {
    final cuisine = branch.cuisines.isEmpty
        ? null
        : Cuisine.of(branch.cuisines.first);
    final empty = ExcludeSemantics(
      child: Container(
        width: width,
        height: height,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: cuisine?.tint ?? tayarakTint,
          borderRadius: BorderRadius.circular(radius),
        ),
        child: cuisine == null
            ? Icon(
                categoryIcon(branch.category),
                size: math.min(width, height) * .38,
                color: tayarakMuted,
              )
            : Text(
                cuisine.emoji,
                textScaler: TextScaler.noScaling,
                style: TextStyle(
                  fontSize: math.min(width, height) * .46,
                  height: 1.1,
                ),
              ),
      ),
    );
    final picture = branch.cover ?? branch.logo;
    Widget child = picture == null
        ? empty
        : ClipRRect(
            borderRadius: BorderRadius.circular(radius),
            child: Image.network(
              api.shopPictureUrl(picture, small: width * 3 <= 560).toString(),
              width: width,
              height: height,
              fit: BoxFit.cover,
              excludeFromSemantics: true,
              errorBuilder: (_, _, _) => empty,
            ),
          );
    if (dim) child = Opacity(opacity: .5, child: child);
    if (tag == null) return child;
    return Stack(
      children: [
        child,
        PositionedDirectional(top: 8, start: 8, child: RedTag(tag!)),
      ],
    );
  }
}

/// A short white-on-red label on a picture («خصم 20%»).
class RedTag extends StatelessWidget {
  const RedTag(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
    decoration: BoxDecoration(
      color: tayarakRed,
      borderRadius: BorderRadius.circular(8),
    ),
    child: Text(
      text,
      style: const TextStyle(
        color: Colors.white,
        fontSize: 12,
        height: 1.5,
        fontWeight: FontWeight.w700,
      ),
    ),
  );
}

/// The small logo beside a shop's name on its page.
class SmallLogo extends StatelessWidget {
  const SmallLogo({super.key, required this.api, required this.branch});
  final TayarakApi api;
  final Branch branch;
  @override
  Widget build(BuildContext context) => branch.logo == null
      ? CuisinePicture(
          cuisine: branch.cuisines.isEmpty
              ? null
              : Cuisine.of(branch.cuisines.first),
          size: 56,
          radius: 16,
          fallback: categoryIcon(branch.category),
        )
      : ShopLogo(
          api: api,
          branch: branch,
          fallback: categoryIcon(branch.category),
          size: 56,
        );
}

/// One chip of a sideways row: grey, or soft red with a red edge when chosen; [outlined] for the quieter filters.
class V5Chip extends StatelessWidget {
  const V5Chip({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.icon,
    this.emoji,
    this.outlined = false,
  });
  final String label;
  final bool selected, outlined;
  final VoidCallback? onTap;
  final IconData? icon;
  final String? emoji;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    selected: selected,
    child: Material(
      type: MaterialType.transparency,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
          child: Center(
            widthFactor: 1,
            heightFactor: 1,
            child: Container(
              constraints: const BoxConstraints(minHeight: 38),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
              decoration: BoxDecoration(
                color: selected
                    ? tayarakRedSoft
                    : outlined
                    ? Colors.white
                    : tayarakCanvas,
                borderRadius: BorderRadius.circular(20),
                border: selected
                    ? Border.all(color: tayarakRed, width: 1.5)
                    : outlined
                    ? Border.all(color: tayarakLine)
                    : null,
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (emoji != null) ...[
                    ExcludeSemantics(
                      child: Text(
                        emoji!,
                        textScaler: TextScaler.noScaling,
                        style: const TextStyle(fontSize: 16),
                      ),
                    ),
                    const SizedBox(width: 6),
                  ] else if (icon != null) ...[
                    Icon(
                      icon,
                      size: 17,
                      color: selected ? tayarakDeepRed : tayarakMuted,
                    ),
                    const SizedBox(width: 5),
                  ],
                  // Long words at a large text size take two lines instead of leaving the screen.
                  Flexible(
                    child: Text(
                      label,
                      style: TextStyle(
                        color: selected ? tayarakDeepRed : tayarakInk,
                        fontSize: 13.5,
                        height: 1.4,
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

/// A row of chips that scrolls sideways, with the page's 16-point edges.
class ChipRow extends StatelessWidget {
  const ChipRow({super.key, required this.children, this.padding = 16});
  final List<Widget> children;
  final double padding;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    padding: EdgeInsets.symmetric(horizontal: padding),
    child: Row(
      children: [
        for (final (i, child) in children.indexed) ...[
          if (i > 0) const SizedBox(width: 8),
          child,
        ],
      ],
    ),
  );
}

/// One choice of a list's filter, in a single line that scrolls sideways when it does not fit.
class FilterChips<T> extends StatelessWidget {
  const FilterChips({
    super.key,
    required this.value,
    required this.options,
    required this.onSelected,
    this.padding = 0,
  });
  final T value;
  final List<(T, String)> options;
  final ValueChanged<T> onSelected;
  final double padding;

  @override
  Widget build(BuildContext context) => ChipRow(
    padding: padding,
    children: [
      for (final (option, label) in options)
        V5Chip(
          label: label,
          selected: value == option,
          outlined: true,
          onTap: () => onSelected(option),
        ),
    ],
  );
}

/// Two or three choices in one grey track; the chosen one is white.
class Segmented<T> extends StatelessWidget {
  const Segmented({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
  });
  final T value;
  final List<(T, String)> options;
  final ValueChanged<T> onChanged;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(4),
    decoration: BoxDecoration(
      color: tayarakCanvas,
      borderRadius: BorderRadius.circular(14),
    ),
    child: Row(
      children: [
        for (final (option, label) in options)
          Expanded(
            child: Semantics(
              button: true,
              selected: option == value,
              child: Material(
                color: option == value ? Colors.white : tayarakCanvas,
                elevation: option == value ? 1 : 0,
                shadowColor: const Color(0x33000000),
                borderRadius: BorderRadius.circular(10),
                child: InkWell(
                  borderRadius: BorderRadius.circular(10),
                  onTap: () => onChanged(option),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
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
                            color: option == value ? tayarakInk : tayarakMuted,
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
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
  );
}

/// Progress as short bars, one per step, with the step names under them; the current step is red.
class StepBars extends StatelessWidget {
  const StepBars({
    super.key,
    required this.steps,
    required this.done,
    this.labels = true,
  });
  final List<String> steps;

  /// How many steps are reached (0 to [steps].length).
  final int done;
  final bool labels;
  @override
  Widget build(BuildContext context) => Semantics(
    label: done == 0
        ? null
        : tr('الخطوة {n} من {all}: {step}', {
            'n': done,
            'all': steps.length,
            'step': steps[done - 1],
          }),
    excludeSemantics: true,
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final (i, step) in steps.indexed)
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: Column(
                children: [
                  Container(
                    height: 5,
                    decoration: BoxDecoration(
                      color: i < done ? tayarakRed : tayarakTint,
                      borderRadius: BorderRadius.circular(3),
                    ),
                  ),
                  if (labels) ...[
                    const SizedBox(height: 6),
                    Text(
                      step,
                      textAlign: TextAlign.center,
                      // A word of a step never breaks in its narrow place; the state is in big words over it.
                      textScaler: MediaQuery.textScalerOf(context)
                          .clamp(maxScaleFactor: 1.6),
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.35,
                        color: i == done - 1 ? tayarakDeepRed : tayarakMuted,
                        fontWeight: i == done - 1
                            ? FontWeight.w800
                            : FontWeight.w500,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
      ],
    ),
  );
}

/// One line of a list: an icon, a title with a quiet line under it, and an arrow (or [trailing]).
class ListRow extends StatelessWidget {
  const ListRow({
    super.key,
    required this.icon,
    required this.title,
    required this.onTap,
    this.subtitle,
    this.trailing,
    this.danger = false,
  });
  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback? onTap;
  final Widget? trailing;

  /// «خروج»: red words.
  final bool danger;
  @override
  Widget build(BuildContext context) => Semantics(
    button: onTap != null,
    child: Material(
      type: MaterialType.transparency,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Row(
              children: [
                Icon(
                  icon,
                  color: danger ? tayarakDeepRed : tayarakMuted,
                  size: 24,
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: TextStyle(
                          color: danger ? tayarakDeepRed : tayarakInk,
                          fontSize: 15,
                          height: 1.45,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (subtitle != null)
                        Text(
                          subtitle!,
                          style: const TextStyle(
                            color: tayarakMuted,
                            fontSize: 12.5,
                            height: 1.45,
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                trailing ??
                    (danger || onTap == null
                        ? const SizedBox.shrink()
                        : const Icon(
                            Icons.chevron_right,
                            color: tayarakMuted,
                            size: 22,
                          )),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

/// A [ListRow] in a thin rounded frame, for a page whose content sits in cards (an order, a request).
class LinkRow extends StatelessWidget {
  const LinkRow({
    super.key,
    required this.icon,
    required this.title,
    required this.onTap,
    this.subtitle,
  });
  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 5),
    child: Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: tayarakLine),
      ),
      clipBehavior: Clip.antiAlias,
      child: ListRow(
        icon: icon,
        title: title,
        subtitle: subtitle,
        onTap: onTap,
      ),
    ),
  );
}

/// A round soft badge with the first letter of a name, or an icon.
class LetterAvatar extends StatelessWidget {
  const LetterAvatar({
    super.key,
    this.name,
    this.icon = Icons.person,
    this.size = 64,
  });
  final String? name;
  final IconData icon;
  final double size;
  @override
  Widget build(BuildContext context) {
    final letter = name?.trim().isNotEmpty == true
        ? name!.trim().characters.first
        : null;
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: const BoxDecoration(
          color: tayarakRedSoft,
          shape: BoxShape.circle,
        ),
        child: letter == null
            ? Icon(icon, color: tayarakDeepRed, size: size * .45)
            : Text(
                letter.toUpperCase(),
                textScaler: TextScaler.noScaling,
                style: TextStyle(
                  color: tayarakDeepRed,
                  fontSize: size * .42,
                  fontWeight: FontWeight.w800,
                ),
              ),
      ),
    );
  }
}

/// The red bar at the bottom that opens the cart: how many, «شوف السلة», and the total.
class RedCartBar extends StatelessWidget {
  const RedCartBar({
    super.key,
    required this.count,
    required this.totalPiasters,
    required this.onTap,
    this.countKey,
  });
  final int count, totalPiasters;
  final VoidCallback onTap;

  /// Where an added product's picture flies to.
  final Key? countKey;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: tr('شوف السلة، فيها {count}، الإجمالي {amount}', {
      'count': count,
      'amount': egp(totalPiasters),
    }),
    excludeSemantics: true,
    onTap: onTap,
    child: Material(
      color: tayarakRed,
      elevation: 6,
      shadowColor: const Color(0x55E60012),
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 54),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            child: Row(
              children: [
                Container(
                  key: countKey,
                  constraints: const BoxConstraints(
                    minWidth: 28,
                    minHeight: 28,
                  ),
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  decoration: BoxDecoration(
                    color: tayarakDeepRed,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Center(
                    widthFactor: 1,
                    heightFactor: 1,
                    child: Text(
                      count > 99 ? '99+' : '$count',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 14,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: OneLine(
                    tr('شوف السلة'),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                ConstrainedBox(
                  constraints: BoxConstraints(
                    maxWidth: MediaQuery.sizeOf(context).width * 0.4,
                  ),
                  child: OneLine(
                    egp(totalPiasters),
                    alignment: AlignmentDirectional.centerEnd,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

/// The dark bar that floats over the home while an order or a ride is moving: «طلبك من … • تابع».
class LiveBar extends StatelessWidget {
  const LiveBar({
    super.key,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });
  final String title, subtitle;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: tr('{title}، {subtitle}، تابع', {
      'title': title,
      'subtitle': subtitle,
    }),
    excludeSemantics: true,
    onTap: onTap,
    child: Material(
      color: tayarakInk,
      elevation: 8,
      shadowColor: const Color(0x44000000),
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Row(
              children: [
                Container(
                  width: 10,
                  height: 10,
                  decoration: const BoxDecoration(
                    color: Color(0xFF3DDC84),
                    shape: BoxShape.circle,
                    boxShadow: [
                      BoxShadow(color: Color(0x443DDC84), spreadRadius: 4),
                    ],
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 14,
                          height: 1.4,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Color(0xFFE4E4E8),
                          fontSize: 12.5,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    tr('تابع'),
                    style: const TextStyle(
                      color: tayarakInk,
                      fontSize: 13,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

/// The groups of «طلباتي»'s filter.
enum OrderFilter { all, active, delivered, cancelled }

/// Which group an order's status belongs to. Unknown statuses count as active, so nothing in progress is hidden.
OrderFilter orderGroup(String status) => switch (status) {
  'DELIVERED' || 'RETURNED' || 'RESOLVED' => OrderFilter.delivered,
  'CANCELLED' => OrderFilter.cancelled,
  _ => OrderFilter.active,
};

/// The icon beside an order's status.
IconData orderStatusIcon(String status) => switch (orderGroup(status)) {
  OrderFilter.delivered => Icons.check_circle_outline,
  OrderFilter.cancelled => Icons.cancel_outlined,
  _ => switch (status) {
    'OUT_FOR_DELIVERY' || 'PICKING_UP' || 'PICKED_UP' => Icons.delivery_dining,
    _ => Icons.schedule,
  },
};
