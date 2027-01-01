/// Ratings: stars for a shop or a Rider after delivery, what a shop looks like to other customers, and a Rider's own average.
library;

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';
import 'l10n.dart';

/// Five stars that a thumb and a screen reader can both use. Each star says what it means ("3 من 5 نجوم").
class StarRating extends StatelessWidget {
  const StarRating({
    super.key,
    required this.value,
    required this.label,
    this.onChanged,
    this.size,
  });
  final int value;
  final String label;
  final ValueChanged<int>? onChanged;

  /// How large one star is drawn: 36 where a thumb taps it, 16 where it is only shown.
  final double? size;
  double get _star => size ?? (onChanged == null ? 16 : 36);
  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    label: label,
    // The first star is on the left in both languages, as the stars of a rating are drawn everywhere.
    child: Directionality(
      textDirection: TextDirection.ltr,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var star = 1; star <= 5; star++)
            Semantics(
              button: onChanged != null,
              selected: star == value,
              label: tr('{star} من 5 نجوم', {'star': star}),
              excludeSemantics: true,
              onTap: onChanged == null ? null : () => onChanged!(star),
              child: InkResponse(
                onTap: onChanged == null ? null : () => onChanged!(star),
                radius: 28,
                // 48 × 48 only where a thumb taps it; shown stars stay small, so five fit beside a date on a narrow
                // phone at large text.
                child: SizedBox(
                  width: _star + (onChanged == null ? 4 : 12),
                  height: _star + (onChanged == null ? 6 : 12),
                  child: Center(
                    child: Star(on: star <= value, size: _star),
                  ),
                ),
              ),
            ),
        ],
      ),
    ),
  );
}

/// The rating beside a shop's name: a star, the average and how many rated. Nothing at all while nobody has rated.
class RatingLine extends StatelessWidget {
  const RatingLine(this.rating, {super.key});
  final RatingSummary? rating;
  @override
  Widget build(BuildContext context) {
    final value = rating;
    if (value == null || value.count == 0) return const SizedBox.shrink();
    return Semantics(
      label: tr('تقييم المحل {rating}', {'rating': value.label}),
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Star(size: 15),
          const SizedBox(width: 4),
          Flexible(
            child: Text(
              value.label,
              style: const TextStyle(
                fontSize: 13,
                height: 1.4,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

mixin _ReviewWork<T extends StatefulWidget> on State<T> {
  bool busy = false;
  String? error;
  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  List<Widget> notices() => [
    if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
    if (error != null) Notice(error!),
  ];
}

/// "قيّم الطلب": one part for each shop of the delivered order and one for the Rider, with a grey band between
/// them. With [anything], the id is an order-anything request and the only part is its Rider ("قيّم المندوب").
class ReviewOrderScreen extends StatefulWidget {
  const ReviewOrderScreen({
    super.key,
    required this.api,
    required this.orderId,
    this.anything = false,
  });
  final TayarakApi api;
  final String orderId;
  final bool anything;
  @override
  State<ReviewOrderScreen> createState() => _ReviewOrderScreenState();
}

class _ReviewOrderScreenState extends State<ReviewOrderScreen>
    with _ReviewWork {
  OrderReviews? reviews;
  String? saved;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final result = widget.anything
        ? await widget.api.anythingReviews(widget.orderId)
        : await widget.api.orderReviews(widget.orderId);
    if (mounted) setState(() => reviews = result);
  });

  @override
  Widget build(BuildContext context) {
    final value = reviews;
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: widget.anything ? tr('قيّم المندوب') : tr('قيّم الطلب'),
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (saved != null) Notice(saved!, tone: Tone.success),
          if (value != null && !value.open)
            Notice(tr('التقييم مش متاح للطلب ده دلوقتي.'), tone: Tone.info),
          if (value != null && value.items.isEmpty && !busy)
            EmptyState(
              icon: Icons.star_border_rounded,
              title: tr('مفيش حاجة تتقيّم'),
              message: tr('التقييم بيفتح بعد ما الطلب يتسلم.'),
            ),
          for (final (index, target)
              in (value?.items ?? <ReviewTarget>[]).indexed) ...[
            if (index > 0) const Band(),
            _TargetCard(
              key: ValueKey(
                '${target.kind}:${target.subjectId}:${target.version}',
              ),
              api: widget.api,
              orderId: widget.orderId,
              anything: widget.anything,
              target: target,
              open: value!.open,
              onSaved: (message) async {
                setState(() => saved = message);
                await load();
              },
            ),
          ],
        ],
      ),
    );
  }
}

/// One shop of the order, or its Rider: who it is on a grey strip, five big stars, a few words, and its own button
/// (each rating is sent on its own).
class _TargetCard extends StatefulWidget {
  const _TargetCard({
    super.key,
    required this.api,
    required this.orderId,
    required this.target,
    required this.open,
    required this.onSaved,
    this.anything = false,
  });
  final TayarakApi api;
  final String orderId;
  final bool anything;
  final ReviewTarget target;
  final bool open;
  final Future<void> Function(String) onSaved;
  @override
  State<_TargetCard> createState() => _TargetCardState();
}

class _TargetCardState extends State<_TargetCard> with _ReviewWork {
  late int stars = widget.target.rating ?? 0;
  late final comment = TextEditingController(text: widget.target.comment ?? '');
  // An unknown result keeps its key and its words, so a second tap never writes twice.
  String? key, sent;
  @override
  void dispose() {
    comment.dispose();
    super.dispose();
  }

  Future<void> submit() => work(() async {
    final words = comment.text.trim(), body = '$stars|$words';
    if (body != sent) key = null;
    sent = body;
    await (widget.anything ? widget.api.rateAnything : widget.api.rate)(
      widget.orderId,
      widget.target,
      stars,
      words,
      key ??= mutationKey(),
    );
    if (mounted) await widget.onSaved(tr('التقييم اتسجل. شكرًا ليك.'));
  });

  @override
  Widget build(BuildContext context) {
    final target = widget.target, editable = widget.open && target.canReview;
    final title = target.isRider ? tr('المندوب') : target.name;
    const quiet = TextStyle(color: tayarakMuted, fontSize: 12.5);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: tayarakCanvas,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(
              children: [
                PicBox(
                  icon: target.isRider
                      ? Icons.two_wheeler
                      : Icons.storefront_outlined,
                  size: 44,
                  radius: target.isRider ? 22 : 12,
                  fill: target.isRider ? infoSoft : tayarakGoldSoft,
                  color: target.isRider ? infoInk : warningInk,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    title,
                    style: const TextStyle(
                      fontSize: 15.5,
                      height: 1.5,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Center(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: StarRating(
                value: stars,
                label: tr('تقييم {title}: {stars}', {
                  'title': title,
                  'stars': stars == 0
                      ? tr('لسه')
                      : tr('{stars} من 5', {'stars': stars}),
                }),
                onChanged: editable && !busy
                    ? (value) => setState(() => stars = value)
                    : null,
              ),
            ),
          ),
          const SizedBox(height: 10),
          if (editable)
            TextField(
              controller: comment,
              maxLength: 500,
              buildCounter: lateCounter,
              maxLines: 3,
              decoration: InputDecoration(
                labelText: tr('تعليق (اختياري) على {title}', {'title': title}),
                alignLabelWithHint: true,
              ),
            )
          else if ((target.comment ?? '').isNotEmpty)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: tayarakCanvas,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(target.comment!),
            ),
          if (target.rating != null && !target.canReview)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                tr('اتسجل. التقييم بيتعدّل مرة واحدة بس.'),
                textAlign: TextAlign.center,
                style: quiet,
              ),
            ),
          ...notices(),
          if (editable) const SizedBox(height: 12),
          if (editable)
            FilledButton(
              onPressed: busy || stars == 0 ? null : submit,
              child: Text(
                target.rating == null ? tr('ابعت التقييم') : tr('عدّل التقييم'),
              ),
            ),
          if (editable && target.rating != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                tr('تقدر تعدّل مرة واحدة بس.'),
                textAlign: TextAlign.center,
                style: quiet,
              ),
            ),
        ],
      ),
    );
  }
}

/// What other customers wrote about a shop: stars, words and the month, never who wrote it.
class ShopReviewsScreen extends StatefulWidget {
  const ShopReviewsScreen({
    super.key,
    required this.api,
    required this.branchId,
    required this.title,
  });
  final TayarakApi api;
  final String branchId, title;
  @override
  State<ShopReviewsScreen> createState() => _ShopReviewsScreenState();
}

class _ShopReviewsScreenState extends State<ShopReviewsScreen>
    with _ReviewWork {
  ShopReviews? data;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final result = await widget.api.shopReviews(widget.branchId);
    if (mounted) setState(() => data = result);
  });

  /// The big average on the gold card, with the stars and how many customers rated.
  Widget _summary(RatingSummary summary) => Semantics(
    container: true,
    label: tr('تقييم المحل {rating}', {'rating': summary.label}),
    excludeSemantics: true,
    child: Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: tayarakGoldSoft,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        children: [
          MediaQuery.withClampedTextScaling(
            maxScaleFactor: 1.3,
            child: SizedBox(
              width: 96,
              child: Column(
                children: [
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      summary.average!.toStringAsFixed(1),
                      style: const TextStyle(
                        fontSize: 44,
                        height: 1.15,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  Text(
                    tr('من 5'),
                    style: const TextStyle(color: warningInk, fontSize: 12),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: StarLine(summary.average!.round(), size: 24),
                ),
                const SizedBox(height: 4),
                Text(
                  tr('{count} تقييم', {'count': '${summary.count}'}),
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                Text(
                  tr('من عملاء طلبوا واستلموا فعلًا'),
                  style: const TextStyle(color: warningInk, fontSize: 12.5),
                ),
              ],
            ),
          ),
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final value = data;
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: tr('تقييمات {title}', {'title': widget.title}),
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (value != null) ...[
            if (value.summary.count > 0)
              _summary(value.summary)
            else
              GroupTitle(value.summary.label),
            if (value.recent.isEmpty && !busy)
              EmptyState(
                icon: Icons.rate_review_outlined,
                title: tr('لسه مفيش تعليقات'),
              ),
            for (final (index, line) in value.recent.indexed) ...[
              if (index > 0) const Divider(height: 1),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        StarRating(
                          value: line.rating,
                          label: tr('تقييم {rating} من 5', {
                            'rating': line.rating,
                          }),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            line.month,
                            textAlign: TextAlign.end,
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 12,
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (line.comment.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          line.comment,
                          style: const TextStyle(fontSize: 14),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

/// A Rider's own average, on the home screen. It is private to the Rider.
class RiderRatingTile extends StatefulWidget {
  const RiderRatingTile({super.key, required this.api});
  final TayarakApi api;
  @override
  State<RiderRatingTile> createState() => _RiderRatingTileState();
}

class _RiderRatingTileState extends State<RiderRatingTile> {
  RatingSummary? rating;
  @override
  void initState() {
    super.initState();
    () async {
      try {
        final value = await widget.api.myRating();
        if (mounted) setState(() => rating = value);
      } catch (_) {
        // The rating is a courtesy; the work screen never waits for it.
      }
    }();
  }

  @override
  Widget build(BuildContext context) {
    final value = rating;
    if (value == null) return const SizedBox.shrink();
    return Semantics(
      container: true,
      label: tr('تقييمك عند العملاء: {rating}', {'rating': value.label}),
      excludeSemantics: true,
      child: Panel(
        child: Row(
          children: [
            const PicBox(
              size: 44,
              radius: 12,
              fill: tayarakGoldSoft,
              child: Center(child: Star(size: 22)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    tr('تقييمك'),
                    style: const TextStyle(
                      fontSize: 14.5,
                      height: 1.5,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  Text(
                    value.count == 0
                        ? tr('لسه مفيش تقييمات. بتظهر بعد ما العملاء يقيّموا.')
                        : value.label,
                    style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
