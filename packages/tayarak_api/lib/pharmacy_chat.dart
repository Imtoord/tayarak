part of 'tayarak_api.dart';

// Customer ↔ pharmacy conversation without an order (owner, 17 December 2026; docs/production/PHARMACY_CHAT.md).
// A conversation only: pharmacy orders stay off, and nothing here sells, reserves or prices medicine.

/// The chat channel of a pharmacy conversation; its id stands in for the order id in the chat calls.
const pharmacyChatChannel = 'pharmacy';

/// One pharmacy branch the customer may write to, with their conversation if they already have one.
class PharmacyBranch {
  PharmacyBranch.fromJson(Json v)
    : branchId = text(v['branchId']),
      name = text(v['pharmacyName']),
      label = v['branchLabel'] as String? ?? '',
      address = v['addressText'] as String? ?? '',
      conversationId = v['conversationId'] as String?,
      unread = v['unread'] is int ? v['unread'] as int : 0;
  final String branchId, name, label, address;
  final String? conversationId;
  final int unread;
}

/// The pharmacies of a region: empty and closed where staff did not open pharmacy chat.
class PharmacyList {
  PharmacyList.fromJson(Json v)
    : open = v['open'] == true,
      retentionDays = v['retentionDays'] is int
          ? v['retentionDays'] as int
          : 30,
      items = objects(v['items']).map(PharmacyBranch.fromJson).toList();
  final bool open;
  final int retentionDays;
  final List<PharmacyBranch> items;
}

extension PharmacyChatCalls on TayarakApi {
  Future<PharmacyList> pharmacies(String regionId) async =>
      PharmacyList.fromJson(
        jsonObject(
          await _request(
            'GET',
            'pharmacy-chats/pharmacies',
            query: {'regionId': regionId},
          ),
        ),
      );

  /// «كلّم الصيدلية»: the customer's conversation with this branch, made the first time. Returns its id.
  Future<String> startPharmacyChat(String branchId) async => text(
    jsonObject(
      await _request('POST', 'pharmacy-chats', body: {'branchId': branchId}),
    )['id'],
  );
}
