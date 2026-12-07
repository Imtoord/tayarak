part of 'tayarak_api.dart';

/// A figure the service could not give, with the reason it says why.
int? _optionalCount(dynamic value) => value == null ? null : integer(value);
String? _optionalReason(dynamic value) =>
    value is String && value.isNotEmpty ? value : null;

/// A Rider's own figures for a period of Cairo days. Informational only: nothing here changes offers, pay or access.
class RiderPerformance {
  factory RiderPerformance.fromJson(Json value) {
    final period = jsonObject(value['period']);
    final offers = jsonObject(value['offers']);
    final onTime = jsonObject(value['onTime']);
    final duration = jsonObject(value['deliveryDuration']);
    final failed = jsonObject(value['failedDeliveryRate']);
    final result = RiderPerformance._(
      from: text(period['from']),
      to: text(period['to']),
      days: integer(period['days']),
      completed: integer(value['completedDeliveries']),
      received: integer(offers['received']),
      accepted: integer(offers['accepted']),
      rejected: integer(offers['rejected']),
      expired: integer(offers['expired']),
      revoked: integer(offers['revoked']),
      open: integer(offers['open']),
      acceptanceRateBps: _optionalCount(offers['acceptanceRateBps']),
      acceptanceReason: _optionalReason(offers['acceptanceRateReason']),
      onTimeEligible: integer(onTime['eligible']),
      onTimeCount: _optionalCount(onTime['onTime']),
      onTimeRateBps: _optionalCount(onTime['rateBps']),
      onTimeReason: _optionalReason(onTime['reason']),
      durationSamples: integer(duration['samples']),
      averageSeconds: _optionalCount(duration['averageSeconds']),
      durationReason: _optionalReason(duration['reason']),
      failedReason: _optionalReason(failed['reason']),
      rating: RatingSummary.fromJson(jsonObject(value['rating'])),
    );
    // A rate with no figure behind it, or a figure with no reason, would be a guess.
    if ((result.acceptanceRateBps == null) ==
            (result.acceptanceReason == null) ||
        (result.onTimeRateBps == null) == (result.onTimeReason == null) ||
        (result.averageSeconds == null) == (result.durationReason == null) ||
        (result.acceptanceRateBps ?? 0) > 10000 ||
        (result.onTimeRateBps ?? 0) > 10000) {
      throw const ApiException(502, 'استجابة غير صالحة من الخدمة.');
    }
    return result;
  }
  const RiderPerformance._({
    required this.from,
    required this.to,
    required this.days,
    required this.completed,
    required this.received,
    required this.accepted,
    required this.rejected,
    required this.expired,
    required this.revoked,
    required this.open,
    required this.acceptanceRateBps,
    required this.acceptanceReason,
    required this.onTimeEligible,
    required this.onTimeCount,
    required this.onTimeRateBps,
    required this.onTimeReason,
    required this.durationSamples,
    required this.averageSeconds,
    required this.durationReason,
    required this.failedReason,
    required this.rating,
  });
  final String from, to;
  final int days,
      completed,
      received,
      accepted,
      rejected,
      expired,
      revoked,
      open;
  final int? acceptanceRateBps, onTimeCount, onTimeRateBps, averageSeconds;
  final int onTimeEligible, durationSamples;
  final String? acceptanceReason, onTimeReason, durationReason, failedReason;
  final RatingSummary rating;
}

extension RiderPerformanceCalls on TayarakApi {
  /// The signed-in Rider's own figures. [from] and [to] are Cairo days as yyyy-mm-dd.
  Future<RiderPerformance> myPerformance(String from, String to) async =>
      RiderPerformance.fromJson(
        jsonObject(
          await _request(
            'GET',
            'rider/performance',
            query: {'from': from, 'to': to},
          ),
        ),
      );
}
