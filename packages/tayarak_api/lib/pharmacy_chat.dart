part of 'tayarak_api.dart';

// Customer ↔ pharmacy conversation without an order (owner, 17 December 2026; docs/production/PHARMACY_CHAT.md).
// A conversation only: nothing here sells, reserves or prices medicine. Where invoices are open too (closed by default,
// pharmacy_invoice.dart) the pharmacy sends a priced invoice in it, and the customer orders that from the cart.

/// The chat channel of a pharmacy conversation; its id stands in for the order id in the chat calls.
const pharmacyChatChannel = 'pharmacy';

/// How a conversation with a shop that is not a pharmacy looks on the screen (owner, 18 December 2026; SHOP_CHAT.md).
/// It travels on [pharmacyChatChannel] (the same calls); the service marks it `kind: SHOP`.
const shopChatChannel = 'shop';

/// Whether the customer may write to one shop now (the shop page's «اسأل المحل»), and their conversation if any.
class ShopChatStatus {
  ShopChatStatus.fromJson(Json v)
    : open = v['open'] == true,
      conversationId = v['conversationId'] as String?,
      unread = v['unread'] is int ? v['unread'] as int : 0;
  final bool open;
  final String? conversationId;
  final int unread;
}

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
      invoicesOpen = v['invoicesOpen'] == true,
      retentionDays = v['retentionDays'] is int
          ? v['retentionDays'] as int
          : 30,
      items = objects(v['items']).map(PharmacyBranch.fromJson).toList();
  final bool open;

  /// Pharmacies here answer a prescription with an invoice to order (pharmacy_invoice.dart).
  final bool invoicesOpen;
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

  /// Whether this shop takes questions before an order (the SHOP_CHAT switch, or PHARMACY_CHAT for a pharmacy).
  Future<ShopChatStatus> shopChat(String branchId) async =>
      ShopChatStatus.fromJson(
        jsonObject(
          await _request(
            'GET',
            'pharmacy-chats/shops/${Uri.encodeComponent(branchId)}',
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
