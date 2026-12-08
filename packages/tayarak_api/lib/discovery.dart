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

extension DiscoveryCalls on TayarakApi {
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
