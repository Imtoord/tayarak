part of 'tayarak_api.dart';

/// A saved product or shop. A gone, unapproved or pharmacy item arrives with no name and no price.
class FavoriteItem {
  FavoriteItem.fromJson(Json value)
    : isProduct = value['kind'] == 'PRODUCT',
      id = text(value['id']),
      name = value['name'] as String?,
      label = value['label'] as String?,
      vendorName = value['vendorName'] as String?,
      branchLabel = value['branchLabel'] as String?,
      imageId = value['imageId'] as String?,
      imageUrl = value['imageUrl'] as String?,
      thumbUrl = value['thumbUrl'] as String?,
      piasters = value['pricePiasters'] == null
          ? null
          : integer(value['pricePiasters']),
      available = value['available'] == true,
      open = value['open'] == true,
      shop = value['shop'] is Map
          ? Branch.fromJson(jsonObject(value['shop']))
          : null {
    if (value['kind'] != 'PRODUCT' && value['kind'] != 'BRANCH') {
      throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
    }
  }
  final bool isProduct, available, open;
  final String id;
  final String? name, label, vendorName, branchLabel, imageId, imageUrl;
  final String? thumbUrl;
  final int? piasters;

  /// The shop this favorite opens: the saved shop itself, or the product's shop. Null once it is hidden or switched off.
  final Branch? shop;
  String get title =>
      (isProduct ? name : (vendorName ?? label)) ?? tr('عنصر مش متاح');
}

class ReorderLine {
  ReorderLine.fromJson(Json value)
    : productId = value['productId'] as String?,
      optionNames = value['optionNames'] is List
          ? (value['optionNames'] as List).map(text).toList()
          : const [],
      name = text(value['name']),
      imageId = value['imageId'] as String?,
      imageUrl = value['imageUrl'] as String?,
      thumbUrl = value['thumbUrl'] as String?,
      oldQty = integer(value['oldQty']),
      oldPiasters = integer(value['oldUnitPricePiasters']),
      currentPiasters = value['currentUnitPricePiasters'] == null
          ? null
          : integer(value['currentUnitPricePiasters']),
      orderable = value['orderable'] == true,
      reason = value['reason'] as String?,
      addableQty = integer(value['addableQty']);
  final String? productId, imageId, imageUrl, thumbUrl, reason;
  final String name;

  /// The sizes and add-ons the old line chose; reordering adds them again when they still exist.
  final List<String> optionNames;
  String get label =>
      optionNames.isEmpty ? name : '$name (${optionNames.join(' + ')})';
  final int oldQty, oldPiasters, addableQty;
  final int? currentPiasters;
  final bool orderable;
  bool get priceChanged => reason == 'PRICE_CHANGED';
  bool get cappedByStock => orderable && addableQty < oldQty;
}

class ReorderPreview {
  ReorderPreview.fromJson(Json value)
    : orderId = text(value['orderId']),
      cartVersion = integer(value['cartVersion']),
      totalPiasters = integer(value['totalAtCurrentPricesPiasters']),
      lines = objects(value['lines']).map(ReorderLine.fromJson).toList();
  final String orderId;
  final int cartVersion, totalPiasters;
  final List<ReorderLine> lines;
}

class ReorderResult {
  ReorderResult.fromJson(Json value)
    : added = objects(value['added']).length,
      skipped = objects(value['skipped']).length,
      cartVersion = integer(value['cartVersion']);
  final int added, skipped, cartVersion;
}

Map<String, String> get reorderReasons => {
  'GONE': tr('المنتج ده اتشال'),
  'UNAVAILABLE': tr('المنتج ده مش متاح دلوقتي'),
  'OUT_OF_STOCK': tr('خلص من المحل'),
  'BRANCH_CLOSED': tr('المحل مقفول دلوقتي'),
  'OTHER_REGION': tr('مش بيوصل لمنطقة السلة'),
  'OPTIONS_CHANGED': tr('الحجم أو الإضافات اتغيّرت. اختارهم تاني من المحل'),
  'PRICE_CHANGED': tr('السعر اتغيّر'),
};

extension FavoriteCalls on TayarakApi {
  Future<List<FavoriteItem>> favorites() async =>
      objects(jsonObject(await _request('GET', 'customer/favorites'))['items'])
          .map(FavoriteItem.fromJson)
          .toList();

  /// Saves or removes one. Both are safe to repeat.
  Future<void> setFavorite({
    required bool product,
    required String id,
    required bool on,
    required String key,
  }) => _request(
    on ? 'PUT' : 'DELETE',
    'customer/favorites/${product ? 'products' : 'branches'}/${Uri.encodeComponent(id)}',
    key: key,
  );

  Future<ReorderPreview> reorderPreview(String orderId) async =>
      ReorderPreview.fromJson(
        jsonObject(
          await _request(
            'POST',
            'customer/orders/${Uri.encodeComponent(orderId)}/reorder-preview',
          ),
        ),
      );

  /// Adds the chosen lines to the cart. Never places an order.
  Future<ReorderResult> reorder(
    String orderId,
    int cartVersion,
    List<String> productIds,
    String key,
  ) async => ReorderResult.fromJson(
    jsonObject(
      await _request(
        'POST',
        'customer/orders/${Uri.encodeComponent(orderId)}/reorder',
        key: key,
        body: {'expectedCartVersion': cartVersion, 'productIds': productIds},
      ),
    ),
  );
}
