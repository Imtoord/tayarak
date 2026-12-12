part of 'tayarak_api.dart';

/// Sizes and add-ons of a product (F11.2c, docs/production/VARIANTS.md).
///
/// - A SIZE group is one required choice; its price replaces the product price.
/// - An ADDONS group allows [OptionGroup.minChoices]..[OptionGroup.maxChoices] extras, each adding its own price.
/// - The service prices every line again; these helpers only show the customer the same total before it answers.
class ProductOption {
  ProductOption.fromJson(Json value)
    : id = text(value['id']),
      name = text(value['name']),
      piasters = integer(value['pricePiasters']),
      available = value['isAvailable'] != false;
  final String id, name;
  final int piasters;
  final bool available;
}

class OptionGroup {
  OptionGroup.fromJson(Json value)
    : id = text(value['id']),
      size = value['kind'] == 'SIZE',
      name = text(value['name']),
      minChoices = integer(value['minChoices']),
      maxChoices = integer(value['maxChoices']),
      options = objects(value['options']).map(ProductOption.fromJson).toList() {
    if ((value['kind'] != 'SIZE' && value['kind'] != 'ADDONS') ||
        maxChoices < 1 ||
        minChoices > maxChoices ||
        options.isEmpty) {
      throw ApiException(502, tr('بيانات الاختيارات غير صالحة من الخدمة.'));
    }
  }
  final String id, name;

  /// True for the size group (one required choice that sets the price).
  final bool size;
  final int minChoices, maxChoices;
  final List<ProductOption> options;
  bool get required => minChoices > 0;
}

/// One chosen option on a cart line, as the service priced it.
class ChosenOption {
  ChosenOption.fromJson(Json value)
    : id = text(value['optionId']),
      group = text(value['group']),
      name = text(value['name']),
      size = value['kind'] == 'SIZE',
      piasters = integer(value['pricePiasters']);
  final String id, group, name;
  final bool size;
  final int piasters;
}

/// The cart store's key for a line: the product alone, or the product and its sorted choices.
String cartLineKey(String productId, [Iterable<String> optionIds = const []]) {
  final sorted = optionIds.toList()..sort();
  return sorted.isEmpty ? productId : '$productId|${sorted.join(',')}';
}

/// The product id and choices of a [cartLineKey].
({String productId, List<String> optionIds}) splitCartLineKey(String key) {
  final at = key.indexOf('|');
  if (at < 0) return (productId: key, optionIds: const []);
  return (
    productId: key.substring(0, at),
    optionIds: key.substring(at + 1).split(','),
  );
}

/// The first choice to show: the first available size, and no add-ons.
Set<String> defaultChoice(Product product) => {
  for (final group in product.optionGroups.where((g) => g.size))
    ?group.options.where((o) => o.available).firstOrNull?.id,
};

/// The unit price of [chosen] as the service computes it: the size price (or the product price) plus each add-on.
int choicePiasters(Product product, Set<String> chosen) {
  var unit = product.piasters;
  for (final group in product.optionGroups) {
    for (final option in group.options.where((o) => chosen.contains(o.id))) {
      unit = group.size ? option.piasters : unit + option.piasters;
    }
  }
  return unit;
}

/// Why [chosen] cannot be added yet, or null when it can.
String? choiceProblem(Product product, Set<String> chosen) {
  for (final group in product.optionGroups) {
    final picked = group.options.where((o) => chosen.contains(o.id)).toList();
    if (picked.any((o) => !o.available)) {
      return tr('«{group}»: فيه اختيار مش متاح دلوقتي', {'group': group.name});
    }
    if (picked.length < group.minChoices) {
      return group.size
          ? tr('اختار {group}', {'group': group.name})
          : tr('اختار {count} على الأقل من «{group}»', {
              'count': group.minChoices,
              'group': group.name,
            });
    }
    if (picked.length > group.maxChoices) {
      return tr('أقصى {count} من «{group}»', {
        'count': group.maxChoices,
        'group': group.name,
      });
    }
  }
  return null;
}

/// Taps one option: a size replaces the size; an add-on toggles, never past the group's maximum.
Set<String> toggleChoice(
  Product product,
  Set<String> chosen,
  OptionGroup group,
  ProductOption option,
) {
  if (!option.available) return chosen;
  final next = {...chosen};
  if (group.size || group.maxChoices == 1) {
    final wasOn = next.contains(option.id);
    next.removeAll(group.options.map((o) => o.id));
    if (!wasOn || group.size) next.add(option.id);
    return next;
  }
  if (!next.remove(option.id)) {
    final picked = group.options.where((o) => next.contains(o.id)).length;
    if (picked >= group.maxChoices) return chosen;
    next.add(option.id);
  }
  return next;
}
