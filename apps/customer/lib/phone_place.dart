/// The phone's own position, once, when the customer asks for it. The app never follows the customer.
library;

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// A made-up place, for the local demo windows only (`--dart-define=SIMULATED_POSITION=true`, as in the Rider app): the
/// middle of the demo map. A normal build never has it.
const _simulated = bool.fromEnvironment('SIMULATED_POSITION');

bool get phonePlaceSupported =>
    _simulated || !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

/// Where the phone is, and how many metres off that may be ([rough]) when it is too far off to be a door. [refused] is
/// said when the customer does not allow it: what they can do instead.
Future<({LatLng at, int? rough})> phonePlace({required String refused}) async {
  if (_simulated) {
    return (at: LatLng(demoOrigin[0], demoOrigin[1]), rough: null);
  }
  if (!await Geolocator.isLocationServiceEnabled()) {
    throw ApiException(0, tr('شغّل الـ GPS من إعدادات الموبايل.'));
  }
  var permission = await Geolocator.checkPermission();
  if (permission == LocationPermission.denied) {
    permission = await Geolocator.requestPermission();
  }
  if (permission == LocationPermission.denied ||
      permission == LocationPermission.deniedForever) {
    throw ApiException(0, refused);
  }
  final p = await Geolocator.getCurrentPosition(
    locationSettings: const LocationSettings(
      accuracy: LocationAccuracy.high,
      timeLimit: Duration(seconds: 20),
    ),
  );
  if (p.isMocked) throw ApiException(0, tr('الموقع ده مش حقيقي.'));
  return (
    at: LatLng(p.latitude, p.longitude),
    rough: p.accuracy > 60 ? p.accuracy.round() : null,
  );
}
