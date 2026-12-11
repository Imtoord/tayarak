import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// Real answers of the parcel API, recorded by apps/api/test/parcels.test.mjs, which also fails when their shape
/// changes. The app's models must read every one of them.
void main() {
  final api = jsonDecode(
    File('test/fixtures/parcel_api.json').readAsStringSync(),
  ) as Map<String, dynamic>;
  Json one(String name) => api[name] as Json;

  test('availability and the price', () {
    final area = ParcelAvailability.fromJson(one('availability'));
    expect(area.open, isTrue);
    expect(area.vehicles.first.sizes, isNotEmpty);
    final quote = ParcelQuote.fromJson(one('quote'));
    expect(quote.feePiasters, greaterThan(0));
  });

  test('the sender\'s parcel, placed and delivered', () {
    final placed = Parcel.fromJson(one('placed'));
    expect(placed.stage, 'AWAITING_RIDER');
    expect(placed.handoverCode, matches(RegExp(r'^\d{4}$')));
    final delivered = Parcel.fromJson(one('delivered'));
    expect(delivered.stage, 'DELIVERED');
    expect(delivered.handoverCode, isNull);
    expect(delivered.deliveredAt, isNotNull);
    expect(delivered.photos.single.stage, 'PICKUP');
    expect(one('photoAdded')['photoId'], delivered.photos.single.id);
  });

  test('the Rider\'s parcels and offer', () {
    final rider = (api['riderParcels'] as List)
        .cast<Json>()
        .map(RiderParcel.fromJson)
        .single;
    expect(rider.collectAtPickupPiasters, greaterThan(0));
    expect(rider.photoStage, 'PICKUP');
    expect(rider.photos.single.stage, 'PICKUP');
    expect(rider.canAddPhoto, isTrue);
    final offer = RiderOffer.fromJson(one('riderOffer'));
    expect(offer.kind, 'PARCEL');
    expect(offer.parcelSize, 'SMALL');
  });

  test('a parcel in the orders list', () {
    final page = one('ordersPage');
    final order = OrderSummary.fromJson(
      (page['items'] as List).cast<Json>().single,
    );
    expect(order.kind, 'PARCEL');
  });
}
