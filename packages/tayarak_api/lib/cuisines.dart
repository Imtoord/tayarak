/// «أنواع الأكل» (owner, 19 December 2026): what a shop cooks. The names match apps/api/src/commerce/cuisines.ts;
/// each has its Arabic name, a picture (an emoji, drawn by the phone's own font) and a soft colour behind it.
library;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';

class Cuisine {
  const Cuisine._(this.id, this.emoji, this.tint);
  final String id;
  final String emoji;
  final Color tint;

  /// The Arabic name, or its English in the English app.
  String get name => switch (id) {
    'GRILL' => tr('مشويات'),
    'KOSHARY' => tr('كشري'),
    'PIZZA' => tr('بيتزا'),
    'BURGER' => tr('برجر'),
    'CHICKEN' => tr('فراخ'),
    'SHAWARMA' => tr('شاورما'),
    'CREPE' => tr('كريب'),
    'SANDWICH' => tr('سندوتشات'),
    'BREAKFAST' => tr('فول وطعمية'),
    'SEAFOOD' => tr('سمك'),
    'PASTA' => tr('مكرونة'),
    'ORIENTAL' => tr('أكل بيتي'),
    'SWEETS' => tr('حلويات'),
    'DRINKS' => tr('مشروبات'),
    _ => id,
  };

  static const all = <Cuisine>[
    Cuisine._('GRILL', '🍖', Color(0xFFFFE3E0)),
    Cuisine._('KOSHARY', '🍲', Color(0xFFFFE8D2)),
    Cuisine._('PIZZA', '🍕', Color(0xFFFFF3C9)),
    Cuisine._('BURGER', '🍔', Color(0xFFFFE8D2)),
    Cuisine._('CHICKEN', '🍗', Color(0xFFFFF3C9)),
    Cuisine._('SHAWARMA', '🌯', Color(0xFFE3F4E4)),
    Cuisine._('CREPE', '🥞', Color(0xFFF1E6FF)),
    Cuisine._('SANDWICH', '🥪', Color(0xFFFFF3C9)),
    Cuisine._('BREAKFAST', '🧆', Color(0xFFE3F4E4)),
    Cuisine._('SEAFOOD', '🐟', Color(0xFFE4EEFF)),
    Cuisine._('PASTA', '🍝', Color(0xFFFFE8D2)),
    Cuisine._('ORIENTAL', '🥘', Color(0xFFFFE3E0)),
    Cuisine._('SWEETS', '🍰', Color(0xFFF1E6FF)),
    Cuisine._('DRINKS', '🧃', Color(0xFFE3F4E4)),
  ];

  /// The cuisine called [id], or null for a name this app does not know (a newer server).
  static Cuisine? of(String id) {
    for (final c in all) {
      if (c.id == id) return c;
    }
    return null;
  }

  /// "كشري • مكرونة" for a shop's list; empty when it has none this app knows.
  static String line(List<String> ids) =>
      [for (final id in ids) ?of(id)?.name].join(' • ');
}
