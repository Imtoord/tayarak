part of 'tayarak_api.dart';

/// A personal credit from a referral: a single-use discount on goods, for this customer only (F10.8).
class ReferralCredit {
  ReferralCredit.fromJson(Json value)
    : id = text(value['id']),
      code = text(value['code']),
      amountPiasters = integer(value['amountPiasters']),
      minGoodsPiasters = integer(value['minGoodsPiasters']),
      expiresAt = DateTime.parse(text(value['expiresAt'])),
      reason = text(value['reason']),
      state = text(value['state']) {
    if (!const {'YOU_INVITED', 'YOU_JOINED'}.contains(reason) ||
        !const {'AVAILABLE', 'USED', 'EXPIRED', 'REVOKED'}.contains(state)) {
      throw ApiException(502, tr('رد الرصيد مش مظبوط.'));
    }
  }
  final String id, code, reason, state;
  final int amountPiasters, minGoodsPiasters;
  final DateTime expiresAt;
  bool get usable => state == 'AVAILABLE';
}

/// The customer's own code, how many friends used it, and their credits. Never who the friends are.
class ReferralSummary {
  ReferralSummary.fromJson(Json value)
    : code = text(value['code']),
      referredCount = integer(value['referredCount']),
      rewardedCount = integer(value['rewardedCount']),
      hasReferrer = value['hasReferrer'] == true,
      canAttach = value['canAttach'] == true,
      rewardsEnabled = value['rewardsEnabled'] == true,
      realOrdersEnabled = value['realOrdersEnabled'] == true,
      credits = objects(value['credits'])
          .map(ReferralCredit.fromJson)
          .toList() {
    if (!RegExp(r'^[A-HJKMNP-Z2-9]{10}$').hasMatch(code)) {
      throw ApiException(502, tr('كود الدعوة مش مظبوط.'));
    }
  }
  final String code;
  final int referredCount, rewardedCount;
  final bool hasReferrer, canAttach, rewardsEnabled, realOrdersEnabled;
  final List<ReferralCredit> credits;
}

extension ReferralCalls on TayarakApi {
  Future<ReferralSummary> referral() async => ReferralSummary.fromJson(
    jsonObject(await _request('GET', 'customer/referral')),
  );

  /// Attaches a friend's code to this account, once, before the first order.
  Future<void> attachReferral(String code, String key) => _explain(
    _request(
      'POST',
      'customer/referral/attach',
      key: key,
      body: {'code': code.trim()},
    ),
    {
      400: tr('الكود ده مش مظبوط. هو 10 حروف وأرقام.'),
      404: tr('الكود ده مش موجود.'),
      409: tr(
        'مينفعش تستخدم الكود ده: يمكن ده كودك، أو حسابك عليه كود قبل كده، أو عملت أول طلب.',
      ),
      503: tr('أكواد الدعوة مش متاحة دلوقتي.'),
    },
  );
}
