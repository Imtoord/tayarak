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

  /// D4: the Rider was at fault, so Tayarak paid the delivery fee back; the customer confirms it arrived.
  Widget _feeCard(Json fee) => Card(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ListTile(
          title: Text(tr('رسوم التوصيل رجعتلك من طيارك')),
          subtitle: Text(
            fee['answer'] == 'CONFIRMED'
                ? tr('فلوسك رجعت')
                : fee['answer'] == 'DISPUTED'
                ? tr('قلت إن الفلوس مرجعتش • خدمة العملاء هتتابع')
                : tr('طيارك سجّلت إنها رجّعتلك {amount} • أكّد لو استلمتها', {
                    'amount': egp(integer(fee['amountPiasters'])),
                  }),
          ),
        ),
        if (fee['answer'] == null)
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                FilledButton(
                  onPressed: busy
                      ? null
                      : () => answer(text(fee['entryId']), true),
                  child: Text(
                    tr('استلمت {amount}', {
                      'amount': egp(integer(fee['amountPiasters'])),
                    }),
                  ),
                ),
                OutlinedButton(
                  onPressed: busy
                      ? null
                      : () => answer(text(fee['entryId']), false),
                  child: Text(tr('مستلمتش الفلوس')),
                ),
              ],
            ),
          ),
      ],
    ),
  );

  Widget _caseCard(Json c) {
    final refund = c['refund'] is Map ? jsonObject(c['refund']) : null;
    final money = liveRefundStates[c['refundState']];
    return Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ListTile(
            title: Text(isolate(text(c['shop']))),
            subtitle: Text(
              [
                '${liveReturnStates[c['state']] ?? text(c['state'])} • ${egp(integer(c['goodsPiasters']))}',
                ?money,
              ].join('\n'),
            ),
          ),
          if (OrderPhoto.list(c['photos']).isNotEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: PhotoRow(
                api: widget.api,
                photos: OrderPhoto.list(c['photos']),
                title: tr('صور المشكلة'),
              ),
            ),
          if (c['state'] == 'REQUESTED' &&
              c['photos'] is List &&
              OrderPhoto.list(c['photos']).length < orderPhotosPerStep)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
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
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  FilledButton(
                    onPressed: busy
                        ? null
                        : () => answer(text(refund['entryId']), true),
                    child: Text(
                      tr('استلمت {amount}', {
                        'amount': egp(integer(refund['amountPiasters'])),
                      }),
                    ),
                  ),
                  OutlinedButton(
                    onPressed: busy
                        ? null
                        : () => answer(text(refund['entryId']), false),
                    child: Text(tr('مستلمتش الفلوس')),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('رجّع منتجات'))),
    body: PageBody(
      onRefresh: load,
      children: [
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        if (error != null) Notice(error!),
        Notice(
          tr(
            'اختار المنتجات اللي عايز ترجّعها. خدمة العملاء هتراجع الطلب وتقولك إزاي البضاعة ترجع وإزاي فلوسك ترجعلك.',
          ),
          tone: Tone.info,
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
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        // A shop that cannot be chosen is a plain row (a disabled radio greys its text below AA).
                        if (s['hold'] == null)
                          RadioListTile<String>(
                            value: text(s['vendorOrderId']),
                            title: Text(isolate(text(s['shop']))),
                          )
                        else
                          ListTile(
                            leading: const Icon(
                              Icons.block,
                              color: tayarakMuted,
                            ),
                            title: Text(isolate(text(s['shop']))),
                            subtitle: Text(holdText(text(s['hold']))),
                          ),
                        if (vendorOrderId == s['vendorOrderId'])
                          for (final item in objects(s['items']))
                            if (integer(item['returnableQty']) > 0)
                              _QtyRow(
                                name: text(item['name']),
                                max: integer(item['returnableQty']),
                                value:
                                    quantities[text(item['orderItemId'])] ?? 0,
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
                    ),
                  ),
                ),
            ],
          ),
        ),
        if (shop != null) ...[
          Text(
            tr('السبب'),
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          Wrap(
            spacing: 8,
            children: [
              for (final e in liveReturnReasons.entries)
                ChoiceChip(
                  label: Text(e.value),
                  selected: reason == e.key,
                  onSelected: busy
                      ? null
                      : (_) => setState(() => reason = e.key),
                ),
            ],
          ),
          TextField(
            controller: note,
            maxLength: 1000,
            maxLines: 3,
            decoration: InputDecoration(labelText: tr('تفاصيل (اختياري)')),
          ),
          if (photosFor == null) ...[
            if (photos.isNotEmpty)
              Wrap(
                spacing: 8,
                children: [
                  for (final photo in photos)
                    InputChip(
                      avatar: ClipRRect(
                        borderRadius: BorderRadius.circular(6),
                        child: Image.memory(
                          photo.$1,
                          width: 24,
                          height: 24,
                          fit: BoxFit.cover,
                          cacheWidth: 96,
                        ),
                      ),
                      label: Text(tr('صورة')),
                      deleteButtonTooltipMessage: tr('شيل الصورة'),
                      onDeleted: busy
                          ? null
                          : () => setState(() => photos.remove(photo)),
                    ),
                ],
              ),
            if (photos.length < orderPhotosPerStep)
              OutlinedButton.icon(
                onPressed: busy ? null : choosePhoto,
                icon: const Icon(Icons.add_a_photo_outlined),
                label: Text(tr('ضيف صورة للمشكلة (اختياري)')),
              ),
          ],
          FilledButton(
            onPressed: busy || chosen == 0 || reason == null ? null : send,
            child: Text(tr('ابعت طلب الإرجاع')),
          ),
        ],
      ],
    ),
  );
}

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
  Widget build(BuildContext context) => Row(
    children: [
      Expanded(child: Text(name)),
      IconButton(
        tooltip: tr('أقل'),
        onPressed: onChanged == null || value == 0
            ? null
            : () => onChanged!(value - 1),
        icon: const Icon(Icons.remove_circle_outline),
      ),
      Text('$value / $max'),
      IconButton(
        tooltip: tr('أكتر'),
        onPressed: onChanged == null || value >= max
            ? null
            : () => onChanged!(value + 1),
        icon: const Icon(Icons.add_circle_outline),
      ),
    ],
  );
}
