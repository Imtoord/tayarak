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
      unread = v['unread'] is int ? v['unread'] as int : 0,
      rating = v['rating'] is Map<String, Object?>
          ? RatingSummary.fromJson(v['rating'] as Json)
          : null,
      openNow = v['openNow'] as bool?,
      opensAt = DateTime.tryParse('${v['nextOpensAt']}'),
      closesAt = DateTime.tryParse('${v['nextClosesAt']}'),
      meters = v['distanceMeters'] as int?;
  final String branchId, name, label, address;
  final String? conversationId;
  final int unread;
  final RatingSummary? rating;

  /// Null from a service that does not say.
  final bool? openNow;
  final DateTime? opensAt, closesAt;

  /// The straight line from the address the customer used last; null without one in this area.
  final int? meters;

  /// «لحد 11 م» while open, «يفتح 9 ص» or «يفتح بكرة 9 ص» while shut, on Cairo's clock; null when nobody knows.
  String? hoursLine([DateTime? at]) {
    final now = at ?? serviceNow();
    if (openNow == true) {
      final closes = closesAt;
      return closes == null || closes.difference(now).inHours >= 24
          ? null
          : tr('لحد {time}', {'time': _clock(closes)});
    }
    final opens = opensAt;
    if (openNow == null || opens == null) return null;
    final day = cairoClock(opens), today = cairoClock(now);
    final days = DateTime.utc(
      day.year,
      day.month,
      day.day,
    ).difference(DateTime.utc(today.year, today.month, today.day)).inDays;
    return days <= 0
        ? tr('يفتح {time}', {'time': _clock(opens)})
        : tr('يفتح {day} {time}', {
            'day': days == 1 ? tr('بكرة') : _weekdays[day.weekday - 1],
            'time': _clock(opens),
          });
  }

  static String _clock(DateTime at) {
    final local = cairoClock(at),
        hour = local.hour % 12 == 0 ? 12 : local.hour % 12,
        minute = local.minute == 0
            ? ''
            : ':${local.minute.toString().padLeft(2, '0')}';
    return '$hour$minute ${local.hour < 12 ? tr('ص') : tr('م')}';
  }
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
