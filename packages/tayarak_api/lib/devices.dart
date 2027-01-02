part of 'tayarak_api.dart';

/// This phone's push address (docs/production/PUSH.md, owner decision D9): Android and the iPhone.
///
/// The address belongs to whoever signed in last on this phone; the server keeps five phones per person and forgets
/// an address it has not seen for 90 days.
extension DeviceCalls on TayarakApi {
  /// After sign-in and at each start, so the server knows this phone still belongs to the person.
  Future<void> registerDevice(String token, {String? appVersion}) async {
    await _request(
      'POST',
      'devices',
      body: {
        'token': token,
        'platform': defaultTargetPlatform == TargetPlatform.iOS
            ? 'IOS'
            : 'ANDROID',
        'appVersion': ?appVersion,
      },
    );
  }

  /// At sign-out, while the session still works: this phone stops getting the person's pushes.
  Future<void> removeDevice(String token) async {
    await _request('DELETE', 'devices', body: {'token': token});
  }
}
