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
  });
  final int value;
  final String label;
  final ValueChanged<int>? onChanged;
  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    label: label,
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
                width: onChanged == null ? 26 : 48,
                height: onChanged == null ? 26 : 48,
                child: Icon(
                  star <= value
                      ? Icons.star_rounded
                      : Icons.star_border_rounded,
                  size: onChanged == null ? 22 : 34,
                  color: star <= value ? const Color(0xFFB27A00) : tayarakMuted,
                ),
              ),
            ),
          ),
      ],
    ),
  );
}

/// "★ 4.5 • 12 تقييم" for a shop row. Nothing at all while nobody has rated.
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
      child: Text(
        '★ ${value.label}',
        style: const TextStyle(
          color: Color(0xFF7A4B00),
          fontWeight: FontWeight.w700,
        ),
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

/// "قيّم الطلب": one card for each shop of the delivered order and one for the Rider. With [anything], the id is an
/// order-anything request and the only card is its Rider ("قيّم المندوب").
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
      appBar: AppBar(
        title: Text(widget.anything ? tr('قيّم المندوب') : tr('قيّم الطلب')),
        actions: barActions(context),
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
          for (final target in value?.items ?? <ReviewTarget>[])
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
      ),
    );
  }
}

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
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              title,
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 4),
            StarRating(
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
            if (editable)
              TextField(
                controller: comment,
                maxLength: 500,
                maxLines: 3,
                decoration: InputDecoration(
                  labelText: tr('تعليق (اختياري) على {title}', {
                    'title': title,
                  }),
                ),
              )
            else if ((target.comment ?? '').isNotEmpty)
              Text(target.comment!),
            if (target.rating != null && !target.canReview)
              Text(
                tr('اتسجل. التقييم بيتعدّل مرة واحدة بس.'),
                style: TextStyle(color: tayarakMuted),
              ),
            ...notices(),
            if (editable)
              FilledButton(
                onPressed: busy || stars == 0 ? null : submit,
                child: Text(
                  target.rating == null
                      ? tr('ابعت التقييم')
                      : tr('عدّل التقييم'),
                ),
              ),
            if (editable && target.rating != null)
              Text(
                tr('تقدر تعدّل مرة واحدة بس.'),
                style: TextStyle(color: tayarakMuted),
              ),
          ],
        ),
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

  @override
  Widget build(BuildContext context) {
    final value = data;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('تقييمات {title}', {'title': widget.title})),
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (value != null) ...[
            Text(
              value.summary.label,
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
            ),
            if (value.recent.isEmpty && !busy)
              EmptyState(
                icon: Icons.rate_review_outlined,
                title: tr('لسه مفيش تعليقات'),
              ),
            for (final line in value.recent)
              Card(
                child: ListTile(
                  title: StarRating(
                    value: line.rating,
                    label: tr('تقييم {rating} من 5', {'rating': line.rating}),
                  ),
                  subtitle: Text(line.comment),
                  trailing: Text(line.month),
                ),
              ),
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
      child: Card(
        child: ListTile(
          leading: const Icon(Icons.star_rounded, color: Color(0xFFB27A00)),
          title: Text(tr('تقييمك')),
          subtitle: Text(
            value.count == 0
                ? tr('لسه مفيش تقييمات. بتظهر بعد ما العملاء يقيّموا.')
                : value.label,
          ),
        ),
      ),
    );
  }
}
