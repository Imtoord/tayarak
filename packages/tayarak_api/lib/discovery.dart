part of 'tayarak_api.dart';

/// Where an order goes. [text] is what the Rider reads after accepting.
abstract interface class DeliveryPlace {
  String get text;
  double get latitude;
  double get longitude;
}

class CustomerAddress implements DeliveryPlace {
  CustomerAddress.fromJson(Json value)
    : id = _receiptId(value['id']),
      label = _receiptLabel(value['label']),
      details = _receiptLabel(value['details']),
      version = integer(value['version']),
      _point = Coordinate.fromObject({
        'lat': value['latitude'],
        'lng': value['longitude'],
      });
  final String id, label, details;
  final int version;
  final Coordinate _point;
  @override
  String get text => '$label • $details';
  @override
  double get latitude => _point.latitude;
  @override
  double get longitude => _point.longitude;
}

class CatalogHit {
  CatalogHit.fromJson(Json value)
    : product = Product.fromJson(value),
      branch = Branch.fromJson(jsonObject(value['branch']));
  final Product product;
  final Branch branch;
}

class CatalogResult {
  CatalogResult.fromJson(Json value)
    : shops = objects(value['shops']).map(Branch.fromJson).toList(),
      products = objects(value['products']).map(CatalogHit.fromJson).toList();
  final List<Branch> shops;
  final List<CatalogHit> products;
}

/// A product category on the home (roadmap F10.1): the region's staff gather shop sections under one name.
class HomeCategory {
  HomeCategory.fromJson(Json value)
    : id = text(value['id']),
      nameAr = text(value['name']),
      nameEn =
          value['nameEn'] is String && (value['nameEn'] as String).isNotEmpty
          ? value['nameEn'] as String
          : text(value['name']),
      products = value['products'] is int ? value['products'] as int : null;
  final String id, nameAr, nameEn;

  /// Products that can be ordered now; null on a category page.
  final int? products;

  /// The name in the language on screen.
  String get name => isEnglish ? nameEn : nameAr;
}

/// A kind of shop the region's staff added («خضار وفاكهة»), beside the fixed ones (docs/production/SHOP_KINDS.md).
class ShopKind {
  ShopKind.fromJson(Json value)
    : id = text(value['id']),
      nameAr = text(value['nameAr']),
      nameEn = text(value['nameEn']),
      emoji = text(value['emoji']);
  final String id, nameAr, nameEn, emoji;

  /// The name in the language on screen.
  String get name => isEnglish ? nameEn : nameAr;
}

/// A promotion code the home may show. Only ever sent while real orders accept codes (owner decision D12).
class HomeOffer {
  HomeOffer.fromJson(Json value)
    : id = text(value['id']),
      code = text(value['code']),
      kind = text(value['kind']),
      amountPiasters = value['amountPiasters'] as int?,
      percentBps = value['percentBps'] as int?,
      maxDiscountPiasters = value['maxDiscountPiasters'] as int?,
      minGoodsPiasters = value['minGoodsPiasters'] is int
          ? value['minGoodsPiasters'] as int
          : 0,
      endsAt = DateTime.tryParse('${value['endsAt']}'),
      shopName = value['shop'] is Map
          ? text(jsonObject(value['shop'])['vendorName'])
          : null;
  final String id, code, kind;
  final int? amountPiasters, percentBps, maxDiscountPiasters;
  final int minGoodsPiasters;
  final DateTime? endsAt;
  final String? shopName;
}

/// What the home shows for a region besides the banners (roadmap F10.1).
class HomeDiscovery {
  HomeDiscovery.fromJson(Json value)
    : categories = objects(value['categories'])
          .map(HomeCategory.fromJson)
          .toList(),
      // A service from before the added kinds says nothing about them.
      shopKinds = [
        for (final kind in (value['shopKinds'] as List?) ?? const [])
          ShopKind.fromJson(jsonObject(kind)),
      ],
      featured = objects(value['featured']).map(Branch.fromJson).toList(),
      offersEnabled = jsonObject(value['offers'])['enabled'] == true,
      offers = jsonObject(value['offers'])['enabled'] == true
          ? objects(jsonObject(value['offers'])['items'])
                .map(HomeOffer.fromJson)
                .toList()
          : const [];
  const HomeDiscovery.empty()
    : categories = const [],
      shopKinds = const [],
      featured = const [],
      offersEnabled = false,
      offers = const [];
  final List<HomeCategory> categories;

  /// The added kinds with a shop to order from now.
  final List<ShopKind> shopKinds;
  final List<Branch> featured;

  /// False while real orders refuse codes: then [offers] is always empty and the home has no offers row.
  final bool offersEnabled;
  final List<HomeOffer> offers;
}

/// A product on offer in the «عروض» tab, with its shop (docs/production/OFFERS.md).
class OfferDeal {
  OfferDeal.fromJson(Json value)
    : product = Product.fromJson(value),
      branch = Branch.fromJson(jsonObject(value['branch'])),
      maxQty = value['maxQty'] is int && (value['maxQty'] as int) > 0
          ? value['maxQty'] as int
          : 1 {
    if (!product.onOffer) {
      throw ApiException(502, tr('بيانات العرض غير صالحة من الخدمة.'));
    }
  }
  final Product product;
  final Branch branch;

  /// The most the deal sheet offers at once: the shop's stock, at most 99. The cart still checks it.
  final int maxQty;
}

/// A promotion code in the «عروض» tab: its public terms only. [branch] is null for a code of every shop in the region.
class OfferDiscount {
  OfferDiscount.fromJson(Json value)
    : id = text(value['id']),
      code = text(value['code']),
      kind = text(value['kind']),
      amountPiasters = value['amountPiasters'] as int?,
      percentBps = value['percentBps'] as int?,
      maxDiscountPiasters = value['maxDiscountPiasters'] as int?,
      minGoodsPiasters = value['minGoodsPiasters'] is int
          ? value['minGoodsPiasters'] as int
          : 0,
      endsAt = DateTime.tryParse('${value['endsAt']}'),
      branch = value['branch'] is Map
          ? Branch.fromJson(jsonObject(value['branch']))
          : null;
  final String id, code, kind;
  final int? amountPiasters, percentBps, maxDiscountPiasters;
  final int minGoodsPiasters;
  final DateTime? endsAt;
  final Branch? branch;
}

/// Everything the «عروض» tab shows for a region.
class RegionOffers {
  RegionOffers.fromJson(Json value)
    : deals = objects(value['deals']).map(OfferDeal.fromJson).toList(),
      discountsEnabled = value['discountsEnabled'] == true,
      discounts = value['discountsEnabled'] == true
          ? objects(value['discounts']).map(OfferDiscount.fromJson).toList()
          : const [];
  const RegionOffers.empty()
    : deals = const [],
      discounts = const [],
      discountsEnabled = false;
  final List<OfferDeal> deals;
  final List<OfferDiscount> discounts;

  /// False while real orders refuse codes (owner decision D12): then [discounts] is always empty.
  final bool discountsEnabled;
  bool get isEmpty => deals.isEmpty && discounts.isEmpty;
}

/// One category across the region's shops: open shops first, then the lower price.
class CategoryProducts {
  CategoryProducts.fromJson(Json value)
    : category = HomeCategory.fromJson(jsonObject(value['category'])),
      products = objects(value['products']).map(CatalogHit.fromJson).toList();
  final HomeCategory category;
  final List<CatalogHit> products;
}

extension DiscoveryCalls on TayarakApi {
  /// The «عروض» tab: shops' deals and the region's codes.
  Future<RegionOffers> regionOffers(String regionId) async =>
      RegionOffers.fromJson(
        jsonObject(
          await _request(
            'GET',
            'catalog/regions/${Uri.encodeComponent(regionId)}/offers',
          ),
        ),
      );

  /// Categories, featured shops and offers of the region, in one answer.
  Future<HomeDiscovery> homeDiscovery(String regionId) async =>
      HomeDiscovery.fromJson(
        jsonObject(
          await _request('GET', 'catalog/home', query: {'regionId': regionId}),
        ),
      );

  /// The products of one home category.
  Future<CategoryProducts> categoryProducts(String categoryId) async =>
      CategoryProducts.fromJson(
        jsonObject(
          await _request(
            'GET',
            'catalog/categories/${Uri.encodeComponent(categoryId)}/products',
          ),
        ),
      );

  /// [openNow] keeps only shops open now; [cheapestFirst] sorts products by price (Phase 4).
  Future<CatalogResult> searchCatalog(
    String regionId,
    String query, {
    bool openNow = false,
    bool cheapestFirst = false,
  }) async => CatalogResult.fromJson(
    jsonObject(
      await _request(
        'GET',
        'catalog/search',
        query: {
          'regionId': regionId,
          'q': query,
          if (openNow) 'openNow': 'true',
          if (cheapestFirst) 'sort': 'price',
        },
      ),
    ),
  );

  /// Up to 8 product and shop names that start with what was typed.
  Future<List<String>> suggestCatalog(String regionId, String query) async =>
      (jsonObject(
                    await _request(
                      'GET',
                      'catalog/suggest',
                      query: {'regionId': regionId, 'q': query},
                    ),
                  )['suggestions']
                  as List? ??
              const [])
          .whereType<String>()
          .toList();

  Future<List<CustomerAddress>> addresses() async =>
      objects(jsonObject(await _request('GET', 'customer/addresses'))['items'])
          .map(CustomerAddress.fromJson)
          .toList();

  /// Returns the id of the saved address.
  Future<String> saveAddress({
    CustomerAddress? current,
    required String label,
    required String details,
    required double latitude,
    required double longitude,
    required String key,
  }) => _explain(
    _request(
      current == null ? 'POST' : 'PATCH',
      current == null
          ? 'customer/addresses'
          : 'customer/addresses/${Uri.encodeComponent(current.id)}',
      key: key,
      body: {
        'label': label,
        'details': details,
        'latitude': latitude,
        'longitude': longitude,
        'expectedVersion': ?current?.version,
      },
    ).then((value) => text(jsonObject(value)['id'])),
    {
      if (current == null)
        409: tr('عندك 10 عناوين. امسح عنوان مش محتاجه الأول.'),
    },
  );

  Future<void> removeAddress(String id) async =>
      _request('DELETE', 'customer/addresses/${Uri.encodeComponent(id)}');

  Future<void> addressUsed(String id) async =>
      _request('POST', 'customer/addresses/${Uri.encodeComponent(id)}/used');
}
