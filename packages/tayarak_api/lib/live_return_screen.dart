import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import 'keep_fresh.dart';
import 'l10n.dart';
import 'photo.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// Labels of the return reasons the API accepts (docs/production/LIVE_COD.md).
Map<String, String> get liveReturnReasons => {
  'DAMAGED': tr('تالف'),
  'WRONG_ITEM': tr('منتج غلط'),
  'EXPIRED': tr('منتهي الصلاحية'),
  'NOT_AS_DESCRIBED': tr('مش زي الوصف'),
  'OTHER': tr('سبب تاني'),
};
Map<String, String> get liveReturnStates => {
  'REQUESTED': tr('مستني قرار خدمة العملاء'),
  'APPROVED': tr('اتوافق عليه • رجّع البضاعة للمحل'),
  'REFUSED': tr('اترفض'),
  'RECEIVED': tr('المحل استلم البضاعة'),
};

/// The customer asks to return some products of a delivered real order. Owner decision D4: once the shop has the goods
/// back it hands the customer their value in cash and records it; the customer then confirms here (or says it did not
/// come). The delivery fee is kept unless the Rider was at fault.
class LiveReturnScreen extends StatefulWidget {
  const LiveReturnScreen({super.key, required this.api, required this.orderId});
  final TayarakApi api;
  final String orderId;
  @override
  State<LiveReturnScreen> createState() => _LiveReturnScreenState();
}

class _LiveReturnScreenState extends State<LiveReturnScreen> {
  Json? options;
  String? error, vendorOrderId, reason;
  bool busy = false;
  final quantities = <String, int>{};
  final note = TextEditingController();
  String? key;

  /// Photos chosen in the form, sent once the request exists, each with its own key.
  final photos = <(Uint8List, String)>[];

  /// The return those photos belong to, while one still has to be sent.
  String? photosFor;
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    load();
    // Support's decision and the shop's refund show without pulling down, also after the app was in the background.
    fresh = KeepFresh(this, quiet, idle: () => !busy);
  }

  @override
  void dispose() {
    fresh.dispose();
    note.dispose();
    super.dispose();
  }

  Future<void> run(Future<void> Function() action) async {
    if (busy) return;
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

  Future<void> load() => run(() async {
    final page = await widget.api.liveReturnOptions(widget.orderId);
    if (mounted) setState(() => options = page);
  });

  /// No spinner and no error: what the customer typed in the form stays as it is.
  Future<void> quiet() async {
    final page = await widget.api.liveReturnOptions(widget.orderId);
    if (mounted && !busy) setState(() => options = page);
  }

  List<Json> get shops => options == null ? [] : objects(options!['shops']);
  List<Json> get cases => options == null ? [] : objects(options!['cases']);
  Json? get shop =>
      shops.where((s) => s['vendorOrderId'] == vendorOrderId).firstOrNull;
  int get chosen => quantities.values.fold(0, (sum, n) => sum + n);

  String holdText(String hold) => switch (hold) {
    'RETURNS_CLOSED' => tr(
      'الإرجاع من التطبيق مش متاح دلوقتي. كلّم خدمة العملاء.',
    ),
    'NOT_DELIVERED' => tr('الإرجاع بعد ما الطلب يتسلّم.'),
    'NOT_RETURNABLE' => tr('المنتجات دي مش بترجع من التطبيق.'),
    'WINDOW_CLOSED' => tr('مدة الإرجاع خلصت. كلّم خدمة العملاء.'),
    'RETURN_OPEN' => tr('في طلب إرجاع مفتوح للمحل ده.'),
    'NOTHING_LEFT' => tr('كل المنتجات اتطلب رجوعها.'),
    _ => hold,
  };

  Future<void> send() async {
    final v = vendorOrderId, r = reason;
    if (v == null || r == null || chosen == 0) return;
    if (r == 'OTHER' && note.text.trim().isEmpty) {
      setState(() => error = tr('اكتب المشكلة.'));
      return;
    }
    key ??= mutationKey();
    await run(() async {
      final made = await widget.api.liveRequestReturn(
        widget.orderId,
        vendorOrderId: v,
        quantities: quantities,
        reason: r,
        note: note.text.trim().isEmpty ? null : note.text.trim(),
        key: key!,
      );
      key = null;
      photosFor = photos.isEmpty ? null : text(made['id']);
      quantities.clear();
      vendorOrderId = null;
      reason = null;
      note.clear();
      // The request is in already: a photo that fails stays here to be sent again, and nothing is asked twice.
      try {
        await sendPhotos();
      } finally {
        final page = await widget.api.liveReturnOptions(widget.orderId);
        if (mounted) setState(() => options = page);
      }
    });
  }

  Future<void> sendPhotos() async {
    final id = photosFor;
    if (id == null) return;
    while (photos.isNotEmpty) {
      final (jpeg, key) = photos.first;
      await widget.api.addReturnPhoto(id, jpeg, key);
      photos.removeAt(0);
    }
    photosFor = null;
  }

  Future<void> choosePhoto() => run(() async {
    final jpeg = await Photos.choose(context);
    if (jpeg != null) photos.add((Uint8List.fromList(jpeg), mutationKey()));
  });

  /// One more photo on a return that support has not answered yet.
  Future<void> addTo(String id) => run(() async {
    if (photosFor == null) {
      final jpeg = await Photos.choose(context);
      if (jpeg == null) return;
      photos
        ..clear()
        ..add((Uint8List.fromList(jpeg), mutationKey()));
      photosFor = id;
    }
    await sendPhotos();
    final page = await widget.api.liveReturnOptions(widget.orderId);
    if (mounted) setState(() => options = page);
  });

  /// The customer answers the shop's recorded refund: yes it came, or no it did not (support follows up).
  Future<void> answer(String entryId, bool confirmed) => run(() async {
    await widget.api.liveAnswerReceived(
      entryId,
      confirmed: confirmed,
      key: mutationKey(),
    );
    final page = await widget.api.liveReturnOptions(widget.orderId);
    if (mounted) setState(() => options = page);
  });

  /// «Yes it came» in red and «no it did not» beside it, for money a shop or Tayarak recorded as handed back.
  Widget _answerButtons(String entryId, int piasters) => Padding(
    padding: const EdgeInsets.only(top: 10),
    child: ButtonRow(
      children: [
        FilledButton(
          onPressed: busy ? null : () => answer(entryId, true),
          child: Text(tr('استلمت {amount}', {'amount': egp(piasters)})),
        ),
        OutlinedButton(
          onPressed: busy ? null : () => answer(entryId, false),
          child: Text(tr('مستلمتش الفلوس')),
        ),
      ],
    ),
  );

  /// D4: the Rider was at fault, so Tayarak paid the delivery fee back; the customer confirms it arrived.
  Widget _feeCard(Json fee) => Panel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const PicBox(
              icon: Icons.payments_outlined,
              size: 44,
              radius: 12,
              fill: successSoft,
              color: successInk,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                tr('رسوم التوصيل رجعتلك من طيارك'),
                style: const TextStyle(
                  fontSize: 15,
                  height: 1.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
        ),
        _Reply(
          fee['answer'] == 'CONFIRMED'
              ? tr('فلوسك رجعت')
              : fee['answer'] == 'DISPUTED'
              ? tr('قلت إن الفلوس مرجعتش • خدمة العملاء هتتابع')
              : tr('طيارك سجّلت إنها رجّعتلك {amount} • أكّد لو استلمتها', {
                  'amount': egp(integer(fee['amountPiasters'])),
                }),
        ),
        if (fee['answer'] == null)
          _answerButtons(text(fee['entryId']), integer(fee['amountPiasters'])),
      ],
    ),
  );

  /// One return already asked for: the shop, where it stands, the value of its products, what happens with the
  /// money (in a grey strip), its photos, and what the customer can do now.
  Widget _caseCard(Json c) {
    final refund = c['refund'] is Map ? jsonObject(c['refund']) : null;
    final money = liveRefundStates[c['refundState']];
    final photos = OrderPhoto.list(c['photos']);
    return Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const PicBox(
                icon: Icons.storefront_outlined,
                size: 44,
                radius: 12,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      isolate(text(c['shop'])),
                      style: const TextStyle(
                        fontSize: 15,
                        height: 1.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    StatusChip(
                      liveReturnStates[c['state']] ?? text(c['state']),
                      tone: switch (c['state']) {
                        'REQUESTED' => Tone.warning,
                        'APPROVED' => Tone.info,
                        'REFUSED' => Tone.danger,
                        'RECEIVED' => Tone.success,
                        _ => Tone.neutral,
                      },
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          KvRow(tr('قيمة المنتجات'), egp(integer(c['goodsPiasters']))),
          if (money != null) _Reply(money),
          if (photos.isNotEmpty)
            PhotoRow(api: widget.api, photos: photos, title: tr('صور المشكلة')),
          if (c['state'] == 'REQUESTED' &&
              c['photos'] is List &&
              photos.length < orderPhotosPerStep)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: OutlinedButton.icon(
                onPressed: busy ? null : () => addTo(text(c['id'])),
                icon: const Icon(Icons.add_a_photo_outlined),
                label: Text(
                  photosFor == c['id']
                      ? tr('ابعت نفس الصورة تاني')
                      : tr('ضيف صورة للمشكلة'),
                ),
              ),
            ),
          if (c['refundState'] == 'AWAITING_CUSTOMER' && refund != null)
            _answerButtons(
              text(refund['entryId']),
              integer(refund['amountPiasters']),
            ),
        ],
      ),
    );
  }

  /// A photo chosen for the request that is being written, with a button to drop it.
  Widget _chosenPhoto((Uint8List, String) photo) => SizedBox(
    width: 72,
    height: 72,
    child: Stack(
      fit: StackFit.expand,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(14),
          child: Image.memory(
            photo.$1,
            fit: BoxFit.cover,
            cacheWidth: 216,
            semanticLabel: tr('صورة'),
          ),
        ),
        Align(
          alignment: AlignmentDirectional.topEnd,
          child: SizedBox(
            width: 48,
            height: 48,
            child: IconButton(
              tooltip: tr('شيل الصورة'),
              onPressed: busy
                  ? null
                  : () => setState(() => photos.remove(photo)),
              padding: const EdgeInsets.all(4),
              alignment: AlignmentDirectional.topEnd,
              icon: const DecoratedBox(
                decoration: BoxDecoration(
                  color: tayarakInk,
                  shape: BoxShape.circle,
                ),
                child: Padding(
                  padding: EdgeInsets.all(3),
                  child: Icon(Icons.close, size: 15, color: Colors.white),
                ),
              ),
            ),
          ),
        ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: tayarakBar(context, title: tr('رجّع منتجات')),
    // The one red button stays at the foot once a shop is chosen.
    bottomNavigationBar: shop == null
        ? null
        : BottomBar(
            child: FilledButton(
              onPressed: busy || chosen == 0 || reason == null ? null : send,
              child: Text(tr('ابعت طلب الإرجاع')),
            ),
          ),
    body: PageBody(
      onRefresh: load,
      children: [
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        if (error != null) Notice(error!),
        Hint(
          tr(
            'اختار المنتجات اللي عايز ترجّعها. خدمة العملاء هتراجع الطلب وتقولك إزاي البضاعة ترجع وإزاي فلوسك ترجعلك.',
          ),
        ),
        if (options?['feeRefund'] is Map)
          _feeCard(jsonObject(options!['feeRefund'])),
        for (final c in cases) _caseCard(c),
        RadioGroup<String>(
          groupValue: vendorOrderId,
          onChanged: (value) {
            if (busy) return;
            setState(() {
              vendorOrderId = value;
              quantities.clear();
            });
          },
          child: Column(
            children: [
              for (final s in shops)
                Panel(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 4,
                  ),
                  edge: vendorOrderId == s['vendorOrderId']
                      ? tayarakRed
                      : tayarakLine,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // A shop that cannot be chosen is a plain row (a disabled radio greys its text below AA).
                      if (s['hold'] == null)
                        RadioListTile<String>(
                          value: text(s['vendorOrderId']),
                          contentPadding: const EdgeInsetsDirectional.only(
                            end: 8,
                          ),
                          title: Text(
                            isolate(text(s['shop'])),
                            style: const TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        )
                      else
                        ListTile(
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 10,
                          ),
                          leading: const Icon(Icons.block, color: tayarakMuted),
                          title: Text(
                            isolate(text(s['shop'])),
                            style: const TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          subtitle: Text(
                            holdText(text(s['hold'])),
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 12.5,
                            ),
                          ),
                        ),
                      if (vendorOrderId == s['vendorOrderId'])
                        for (final item in objects(s['items']))
                          if (integer(item['returnableQty']) > 0) ...[
                            const Divider(height: 1, indent: 10, endIndent: 10),
                            _QtyRow(
                              name: text(item['name']),
                              max: integer(item['returnableQty']),
                              value: quantities[text(item['orderItemId'])] ?? 0,
                              onChanged: busy
                                  ? null
                                  : (n) => setState(
                                      () =>
                                          quantities[text(
                                                item['orderItemId'],
                                              )] =
                                              n,
                                    ),
                            ),
                          ],
                    ],
                  ),
                ),
            ],
          ),
        ),
        if (shop != null) ...[
          const SizedBox(height: 8),
          GroupTitle(tr('السبب')),
          Wrap(
            spacing: 8,
            children: [
              for (final e in liveReturnReasons.entries)
                ChoicePill(
                  label: e.value,
                  selected: reason == e.key,
                  onTap: busy ? null : () => setState(() => reason = e.key),
                ),
            ],
          ),
          const SizedBox(height: 10),
          TextField(
            controller: note,
            maxLength: 1000,
            buildCounter: lateCounter,
            maxLines: 3,
            decoration: InputDecoration(
              labelText: tr('تفاصيل (اختياري)'),
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: 10),
          if (photosFor == null) ...[
            if (photos.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: [for (final photo in photos) _chosenPhoto(photo)],
                ),
              ),
            if (photos.length < orderPhotosPerStep)
              _PhotoTile(
                label: tr('ضيف صورة للمشكلة (اختياري)'),
                onTap: busy ? null : choosePhoto,
              ),
          ],
        ],
      ],
    ),
  );
}

/// What happens with the money, or what was answered: a quiet grey strip inside a card.
class _Reply extends StatelessWidget {
  const _Reply(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    margin: const EdgeInsets.only(top: 10),
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
    decoration: BoxDecoration(
      color: tayarakCanvas,
      borderRadius: BorderRadius.circular(12),
    ),
    child: Text(text, style: const TextStyle(fontSize: 13, height: 1.6)),
  );
}

class _DashedEdge extends CustomPainter {
  const _DashedEdge();
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = tayarakField
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5;
    final edge = Path()
      ..addRRect(
        RRect.fromRectAndRadius(
          (Offset.zero & size).deflate(1),
          const Radius.circular(14),
        ),
      );
    for (final metric in edge.computeMetrics()) {
      for (var at = 0.0; at < metric.length; at += 9) {
        canvas.drawPath(metric.extractPath(at, at + 5), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_DashedEdge old) => false;
}

/// «Add a photo»: a dashed square with a camera and the words beside it; the whole row is the button.
class _PhotoTile extends StatelessWidget {
  const _PhotoTile({required this.label, required this.onTap});
  final String label;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    enabled: onTap != null,
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Row(
        children: [
          const SizedBox(
            width: 72,
            height: 72,
            child: CustomPaint(
              painter: _DashedEdge(),
              child: Center(
                child: Icon(Icons.add_a_photo_outlined, color: tayarakMuted),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              label,
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
          ),
        ],
      ),
    ),
  );
}

/// One product of the chosen shop and how many of it go back.
class _QtyRow extends StatelessWidget {
  const _QtyRow({
    required this.name,
    required this.max,
    required this.value,
    required this.onChanged,
  });
  final String name;
  final int max, value;
  final ValueChanged<int>? onChanged;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsetsDirectional.fromSTEB(10, 4, 4, 4),
    child: Row(
      children: [
        Expanded(
          child: Text(
            name,
            style: TextStyle(
              fontSize: 14.5,
              fontWeight: value > 0 ? FontWeight.w700 : FontWeight.w500,
            ),
          ),
        ),
        const SizedBox(width: 6),
        DecoratedBox(
          decoration: const ShapeDecoration(
            shape: StadiumBorder(side: BorderSide(color: tayarakLine)),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              IconButton(
                tooltip: tr('أقل'),
                onPressed: onChanged == null || value == 0
                    ? null
                    : () => onChanged!(value - 1),
                color: tayarakDeepRed,
                icon: const Icon(Icons.remove, size: 20),
              ),
              Text(
                '$value / $max',
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w800,
                ),
              ),
              IconButton(
                tooltip: tr('أكتر'),
                onPressed: onChanged == null || value >= max
                    ? null
                    : () => onChanged!(value + 1),
                color: tayarakDeepRed,
                icon: const Icon(Icons.add, size: 20),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}
