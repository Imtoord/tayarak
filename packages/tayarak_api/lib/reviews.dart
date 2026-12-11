part of 'tayarak_api.dart';

/// An average and how many ratings stand behind it. No writer is ever part of it.
class RatingSummary {
  const RatingSummary(this.average, this.count);
  factory RatingSummary.fromJson(Json value) {
    final average = value['average'];
    final count = integer(value['count']);
    if (average != null && (average is! num || average < 1 || average > 5)) {
      throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
    }
    if ((average == null) != (count == 0)) {
      throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
    }
    return RatingSummary(average?.toDouble(), count);
  }
  final double? average;
  final int count;

  /// "4.5 • 12 تقييم", or nothing to say yet. Digits are Western in both languages, like every amount and date.
  String get label => count == 0
      ? tr('لسه مفيش تقييمات')
      : tr('{average} • {count} تقييم', {
          'average': average!.toStringAsFixed(1),
          'count': '$count',
        });
}

/// What anybody browsing a shop sees: the stars, the words and the month.
class ShopReviews {
  ShopReviews.fromJson(Json value)
    : summary = RatingSummary.fromJson(value),
      recent = List.unmodifiable(
        objects(value['recent']).map(ShopReviewLine.fromJson),
      );
  final RatingSummary summary;
  final List<ShopReviewLine> recent;
}

class ShopReviewLine {
  ShopReviewLine.fromJson(Json value)
    : rating = _stars(value['rating']),
      comment = text(value['comment']),
      month = text(value['month']);
  final int rating;
  final String comment, month;
}

int _stars(dynamic value) {
  if (value is! int || value < 1 || value > 5) {
    throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
  }
  return value;
}

/// One thing the customer can rate on a delivered order, and what they already said.
class ReviewTarget {
  ReviewTarget.fromJson(Json value)
    : kind = _kind(value['kind']),
      subjectId = text(value['subjectId']),
      name = text(value['name']),
      canReview = value['canReview'] == true,
      rating = value['review'] == null
          ? null
          : _stars(jsonObject(value['review'])['rating']),
      comment = value['review'] == null
          ? null
          : jsonObject(value['review'])['comment'] as String?,
      version = value['review'] == null
          ? null
          : integer(jsonObject(value['review'])['version']),
      edited =
          value['review'] != null &&
          jsonObject(value['review'])['edited'] == true;
  final String kind, subjectId, name;
  final bool canReview, edited;
  final int? rating, version;
  final String? comment;
  bool get isRider => kind == 'RIDER';
}

String _kind(dynamic value) {
  if (value != 'SHOP' && value != 'RIDER') {
    throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
  }
  return value as String;
}

class OrderReviews {
  OrderReviews.fromJson(Json value)
    : open = value['open'] == true,
      items = List.unmodifiable(
        objects(value['items']).map(ReviewTarget.fromJson),
      );
  final bool open;
  final List<ReviewTarget> items;
}

extension ReviewCalls on TayarakApi {
  Future<OrderReviews> orderReviews(String orderId) async =>
      OrderReviews.fromJson(
        jsonObject(
          await _request(
            'GET',
            'orders/${Uri.encodeComponent(orderId)}/reviews',
          ),
        ),
      );

  /// First rating, or the one edit (with the version that was read).
  Future<void> rate(
    String orderId,
    ReviewTarget target,
    int stars,
    String comment,
    String key,
  ) => _explain(
    _request(
      'PUT',
      'orders/${Uri.encodeComponent(orderId)}/reviews/${target.kind}/${Uri.encodeComponent(target.subjectId)}',
      key: key,
      body: {
        'rating': stars,
        if (comment.trim().isNotEmpty) 'comment': comment.trim(),
        'expectedVersion': ?target.version,
      },
    ),
    {
      404: tr('مش قادرين نلاقي الحاجة دي في طلبك.'),
      409: tr(
        'التقييم مش متاح دلوقتي: يا إما الوقت خلص، يا إما اتعدّل قبل كده. حدّث الصفحة.',
      ),
      429: tr('حاولت كتير. استنى دقيقة وجرّب تاني.'),
    },
  );

  /// The Rider of a delivered order-anything request, and what the customer already said (same shape as an order).
  Future<OrderReviews> anythingReviews(String requestId) async =>
      OrderReviews.fromJson(
        jsonObject(
          await _request(
            'GET',
            'anything/orders/${Uri.encodeComponent(requestId)}/reviews',
          ),
        ),
      );

  /// First rating of the request's Rider, or the one edit; the same rules and answers as [rate].
  Future<void> rateAnything(
    String requestId,
    ReviewTarget target,
    int stars,
    String comment,
    String key,
  ) => _explain(
    _request(
      'PUT',
      'anything/orders/${Uri.encodeComponent(requestId)}/reviews/${target.kind}/${Uri.encodeComponent(target.subjectId)}',
      key: key,
      body: {
        'rating': stars,
        if (comment.trim().isNotEmpty) 'comment': comment.trim(),
        'expectedVersion': ?target.version,
      },
    ),
    {
      404: tr('مش قادرين نلاقي الحاجة دي في طلبك.'),
      409: tr(
        'التقييم مش متاح دلوقتي: يا إما الوقت خلص، يا إما اتعدّل قبل كده. حدّث الصفحة.',
      ),
      429: tr('حاولت كتير. استنى دقيقة وجرّب تاني.'),
    },
  );

  Future<ShopReviews> shopReviews(String branchId) async =>
      ShopReviews.fromJson(
        jsonObject(
          await _request(
            'GET',
            'catalog/branches/${Uri.encodeComponent(branchId)}/reviews',
          ),
        ),
      );

  /// The Rider's own average. Nobody else sees it.
  Future<RatingSummary> myRating() async =>
      RatingSummary.fromJson(jsonObject(await _request('GET', 'rider/rating')));
}
