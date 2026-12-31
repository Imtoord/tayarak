// Screen tour helpers (phase 8): each screen in Arabic (RTL) and English (LTR), checked for layout errors, tap
// targets and text contrast. With --dart-define=CAPTURE_DIR=<folder> it also writes a PNG of each screen, rendered
// with the app's real fonts, for the rendered screen inventory (docs/UI_SCREEN_INVENTORY.md).
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

const captureDir = String.fromEnvironment('CAPTURE_DIR');
const _boundary = ValueKey('tour-boundary');
var _fontsLoaded = false;

/// Real glyphs instead of the test font's boxes; only needed for pictures.
Future<void> loadRealFonts(WidgetTester t) async {
  if (_fontsLoaded || captureDir.isEmpty) return;
  await t.runAsync(() async {
    // The package has no font of its own: the apps' Cairo is the one they paint with.
    final font = File('../../apps/customer/assets/Cairo.ttf').readAsBytesSync();
    final cairo = FontLoader('Cairo')
      ..addFont(Future.value(ByteData.sublistView(font)));
    await cairo.load();
    final root = Platform.environment['FLUTTER_ROOT'];
    final icons = File(
      '$root/bin/cache/artifacts/material_fonts/materialicons-regular.otf',
    );
    if (root != null && icons.existsSync()) {
      final loader = FontLoader('MaterialIcons')
        ..addFont(Future.value(ByteData.sublistView(icons.readAsBytesSync())));
      await loader.load();
    }
  });
  _fontsLoaded = true;
}

/// The app shell used by the tour: the given language, text size and phone width.
Widget tourApp(Widget home, {required AppLanguage language, double scale = 1}) {
  appLanguage.value = language;
  return MaterialApp(
    theme: tayarakTheme(),
    locale: appLocale,
    supportedLocales: supportedAppLocales,
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    builder: (context, child) => RepaintBoundary(
      key: _boundary,
      child: MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
    ),
    home: home,
  );
}

/// A picture when capturing (taken first, so a failing check still leaves its evidence), then layout, tap-target
/// and contrast checks on what is on screen now.
Future<void> checkScreen(
  WidgetTester t,
  String id, {
  bool contrast = true,
}) async {
  expect(
    Directionality.of(t.element(find.byType(Scaffold).first)),
    isEnglish ? TextDirection.ltr : TextDirection.rtl,
    reason: '$id: text direction follows the language',
  );
  if (captureDir.isNotEmpty) {
    // Pictures decoded off the test clock (the home screen's artwork) need real time before they paint.
    await t.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 500)),
    );
    await t.pumpAndSettle();
    final boundary = t.renderObject<RenderRepaintBoundary>(
      find.byKey(_boundary),
    );
    await t.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 2);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      final file = File('$captureDir/$id.png')..createSync(recursive: true);
      file.writeAsBytesSync(bytes!.buffer.asUint8List());
    });
  }
  await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(t, meetsGuideline(androidTapTargetGuideline));
  expect(
    silentButtons(t),
    isEmpty,
    reason: '$id: buttons that a screen reader reads but cannot press',
  );
  if (contrast) {
    expect(lowContrast(t), isEmpty, reason: '$id: text below WCAG AA contrast');
  }
  expect(t.takeException(), isNull, reason: id);
}

/// Buttons that are read out as such, are not switched off, and take no press from a screen reader: the usual cause is
/// a [Semantics] that excludes its children, their press among them, without an `onTap` of its own.
List<String> silentButtons(WidgetTester t) {
  final out = <String>[];
  void visit(SemanticsNode node) {
    final data = node.getSemanticsData();
    final flags = data.flagsCollection;
    if (flags.isButton &&
        flags.isEnabled != ui.Tristate.isFalse &&
        // The choice that is already made has nothing left to do.
        flags.isSelected != ui.Tristate.isTrue &&
        !data.hasAction(SemanticsAction.tap)) {
      out.add(data.label.isEmpty ? '(${data.tooltip})' : data.label);
    }
    node.visitChildren((child) {
      visit(child);
      return true;
    });
  }

  final root =
      t.binding.renderViews.first.owner?.semanticsOwner?.rootSemanticsNode;
  if (root != null) visit(root);
  return out;
}

/// WCAG relative luminance of an opaque colour.
double _luminance(Color c) {
  double channel(double v) =>
      v <= 0.04045 ? v / 12.92 : math.pow((v + 0.055) / 1.055, 2.4).toDouble();
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/// WCAG contrast ratio of two opaque colours.
double contrastRatio(Color a, Color b) {
  final (x, y) = (_luminance(a), _luminance(b));
  return (math.max(x, y) + 0.05) / (math.min(x, y) + 0.05);
}

Color _over(Color top, Color bottom) => Color.alphaBlend(top, bottom);

/// The colour behind [element]: the nearest painted ancestor (ColoredBox, a BoxDecoration colour, or a Material's
/// physical shape), blended over what is behind it while it is translucent. Null when a picture or gradient is behind
/// it, which a colour value cannot judge.
Color? _background(Element element, Color canvas) {
  final layers = <Color>[];
  var unknown = false;
  element.visitAncestorElements((ancestor) {
    final w = ancestor.widget;
    Color? color;
    if (w is ColoredBox) color = w.color;
    if (w is PhysicalModel) color = w.color;
    if (w is PhysicalShape) color = w.color;
    if (w is DecoratedBox) {
      final d = w.decoration;
      if (d is BoxDecoration && d.image == null && d.gradient == null) {
        color = d.color;
      } else if (d is ShapeDecoration &&
          d.image == null &&
          d.gradient == null) {
        color = d.color;
      } else {
        unknown = true;
        return false;
      }
    }
    if (w is CustomPaint && w.painter != null) {
      unknown = true;
      return false;
    }
    if (color != null && color.a > 0) {
      layers.add(color);
      if (color.a >= 1) return false;
    }
    return true;
  });
  if (unknown) return null;
  var result = canvas;
  for (final layer in layers.reversed) {
    result = _over(layer, result);
  }
  return result;
}

/// Every visible text run whose colour value is below WCAG 2.1 AA against the colour behind it: 4.5:1, or 3:1 for
/// large text (24 px, or 18.66 px bold). Exact colour values, not sampled pixels: anti-aliased thin glyphs make the
/// pixel-sampling guideline report contrast far lower than the colours really have.
List<String> lowContrast(WidgetTester t) {
  final canvas = Theme.of(t.element(find.byType(Scaffold).first))
      .scaffoldBackgroundColor;
  final failures = <String>[];
  for (final element in find.byType(RichText).evaluate()) {
    final widget = element.widget as RichText;
    // WCAG 1.4.3 does not apply to inactive controls.
    var disabled = false;
    element.visitAncestorElements((a) {
      final w = a.widget;
      disabled =
          (w is ButtonStyleButton && !w.enabled) ||
          (w is IconButton && w.onPressed == null);
      return !disabled && w is! Scaffold;
    });
    if (disabled) continue;
    final background = _background(element, canvas);
    if (background == null) continue;
    final scaler = widget.textScaler;
    void visit(InlineSpan span, TextStyle inherited) {
      final style = inherited.merge(span.style);
      if (span is TextSpan) {
        final text = span.text?.trim() ?? '';
        final color = style.foreground?.color ?? style.color;
        if (text.isNotEmpty && color != null && color.a > 0) {
          final size = scaler.scale(style.fontSize ?? 14);
          final bold = (style.fontWeight ?? FontWeight.w400).value >= 700;
          final icon = style.fontFamily == 'MaterialIcons';
          final large = icon || size >= 24 || (bold && size >= 18.66);
          final ratio = contrastRatio(_over(color, background), background);
          if (ratio < (large ? 3 : 4.5)) {
            failures.add(
              '"$text" ${ratio.toStringAsFixed(2)}:1 (${_hex(color)} on ${_hex(background)}, ${size.toStringAsFixed(1)} px)',
            );
          }
        }
        for (final child in span.children ?? const <InlineSpan>[]) {
          visit(child, style);
        }
      }
    }

    visit(widget.text, const TextStyle());
  }
  return failures;
}

String _hex(Color c) =>
    '#${c.toARGB32().toRadixString(16).padLeft(8, '0').substring(2).toUpperCase()}';
