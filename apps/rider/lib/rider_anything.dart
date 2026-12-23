import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/photo.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/ui.dart';

import 'map_tiles.dart';

// "اطلب أي حاجة" for the Rider (docs/production/ANYTHING_ORDERS.md): take a nearby request, buy it with your own cash
// within the customer's limit, photograph the receipt, deliver and collect the receipt amount plus the fee.

/// Takes the receipt photo. Tests pass their own; the app uses the phone camera.
typedef PhotoSource = Future<List<int>?> Function();

/// Shrunk before sending, with the detail a receipt's small print needs.
Future<List<int>?> cameraPhoto() => Photos.shoot(receipt: true);

mixin _Work<T extends StatefulWidget> on State<T> {
  bool busy = false;
  String? error;
  final Map<String, String> _keys = {};

  /// One key per pending action: a retry after an unknown result is the same request, never a second purchase.
  String keyFor(String action) => _keys[action] ??= mutationKey();
  void done(String action) => _keys.remove(action);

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

String _km(int meters) => meters < 1000
    ? tr('{m} متر', {'m': '$meters'})
    : tr('{km} كم', {'km': (meters / 1000).toStringAsFixed(1)});

/// Where to buy and where to deliver, as the customer pinned them. The customer's place shows only once the request is
/// this Rider's, as with every other offer. Inside a page it is a still picture; on its own screen it moves and zooms.
class AnythingPlacesMap extends StatelessWidget {
  const AnythingPlacesMap(this.order, {super.key, this.still = false});
  final AnythingOrder order;
  final bool still;
  @override
  Widget build(BuildContext context) {
    final places = [
      if (order.storePinned)
        (
          LatLng(order.storeLat!, order.storeLng!),
          Icons.storefront,
          tayarakInk,
          tr('المحل'),
        ),
      if (order.status != 'OPEN' &&
          order.destinationLat != null &&
          order.destinationLng != null)
        (
          LatLng(order.destinationLat!, order.destinationLng!),
          Icons.home,
          successInk,
          tr('العميل'),
        ),
    ];
    if (places.isEmpty) return const SizedBox.shrink();
    final points = [for (final (at, _, _, _) in places) at];
    return FlutterMap(
      options: MapOptions(
        initialCenter: points.first,
        initialZoom: 16,
        initialCameraFit: points.toSet().length < 2
            ? null
            : CameraFit.bounds(
                bounds: LatLngBounds.fromPoints(points),
                padding: EdgeInsets.all(still ? 28 : 60),
                maxZoom: 17,
              ),
        interactionOptions: InteractionOptions(
          flags: still ? InteractiveFlag.none : InteractiveFlag.all,
        ),
      ),
      children: [
        const ColoredBox(color: Color(0xFFEEF2EE), child: SizedBox.expand()),
        ...basemap(),
        MarkerLayer(
          markers: [
            for (final (at, icon, color, label) in places.reversed)
              Marker(
                point: at,
                width: 40,
                height: 40,
                child: Container(
                  decoration: BoxDecoration(
                    color: color,
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white, width: 3),
                  ),
                  child: Icon(
                    icon,
                    color: Colors.white,
                    size: 20,
                    semanticLabel: label,
                  ),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

/// The same map on the whole screen.
void _openPlaces(BuildContext context, AnythingOrder order) =>
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (context) => Scaffold(
          appBar: riderBar(context, tr('المكان على الخريطة')),
          body: SafeArea(top: false, child: AnythingPlacesMap(order)),
        ),
      ),
    );

String _preview(AnythingOrder o) => o.lines.length == 1
    ? o.lines.first.text
    : tr('{first} و{n} حاجات تانية', {
        'first': isolate(o.lines.first.text),
        'n': '${o.lines.length - 1}',
      });

Future<String?> _ask(
  BuildContext context,
  String title,
  String hint, {
  bool number = false,
}) {
  final field = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      content: TextField(
        controller: field,
        autofocus: true,
        maxLength: number ? 9 : 300,
        buildCounter: lateCounter,
        keyboardType: number
            ? const TextInputType.numberWithOptions(decimal: true)
            : TextInputType.text,
        inputFormatters: number
            ? [
                latinDigits,
                FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
              ]
            : null,
        decoration: InputDecoration(hintText: hint),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(tr('رجوع')),
        ),
        FilledButton(
          onPressed: () {
            final value = plainMessage(field.text);
            if (value.isNotEmpty) Navigator.pop(context, value);
          },
          child: Text(tr('تمام')),
        ),
      ],
    ),
  );
}

Future<bool> _sure(BuildContext context, String title, String body) async =>
    await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: Text(body),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('لأ')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('أيوه')),
          ),
        ],
      ),
    ) ==
    true;

/// Pounds as typed ("234.5") to whole piasters, or null.
int? piastersOf(String value) {
  final match = RegExp(r'^(\d{1,7})(?:\.(\d{1,2}))?$').firstMatch(value.trim());
  if (match == null) return null;
  final pounds = int.parse(match[1]!),
      cents = (match[2] ?? '').padRight(2, '0');
  final total = pounds * 100 + int.parse(cents);
  return total > 0 ? total : null;
}

/// Nearby requests to take, and the one the Rider holds.
class RiderAnythingScreen extends StatefulWidget {
  const RiderAnythingScreen({
    super.key,
    required this.api,
    this.photo = cameraPhoto,
  });
  final TayarakApi api;
  final PhotoSource photo;
  @override
  State<RiderAnythingScreen> createState() => _RiderAnythingScreenState();
}

class _RiderAnythingScreenState extends State<RiderAnythingScreen> with _Work {
  AnythingBoard? board;

  /// Every 20 s while on screen, and at once back in front (B10).
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    fresh = KeepFresh(
      this,
      quiet,
      every: const Duration(seconds: 20),
      idle: () => !busy,
    );
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  Future<void> load() => work(read);
  Future<void> quiet() async {
    try {
      await read();
    } on ApiException catch (_) {}
  }

  Future<void> read() async {
    final value = await widget.api.anythingBoard();
    if (mounted) setState(() => board = value);
  }

  Future<void> openOrder(AnythingOrder o) async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => RiderAnythingOrderScreen(
          api: widget.api,
          order: o,
          photo: widget.photo,
        ),
      ),
    );
    if (mounted) await load();
  }

  Future<void> accept(AnythingOrder o) async {
    final yes = await _sure(
      context,
      tr('تاخد الطلب ده؟'),
      tr(
        'هتشتري من فلوسك لحد {max}، وتحصّلها من العميل مع التوصيل. مكسبك {earn}.',
        {'max': egp(o.maxGoodsPiasters), 'earn': egp(o.earningsPiasters ?? 0)},
      ),
    );
    if (!yes || !mounted) return;
    await work(() async {
      final AnythingOrder taken;
      try {
        taken = await widget.api.anythingAccept(o, keyFor('accept:${o.id}'));
      } on ApiException catch (e) {
        // Taken by someone else or changed: show what is open now, and still say why.
        if (e.status == 409) {
          done('accept:${o.id}');
          await quiet();
        }
        rethrow;
      }
      done('accept:${o.id}');
      if (!mounted) return;
      await read();
      if (mounted) await openOrder(taken);
    });
  }

  /// A nearby request (design v5 ٢١): what the customer wants, where from, and what the Rider earns and may spend.
  Widget openCard(AnythingOrder o) => RiderPanel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 52,
              height: 52,
              decoration: BoxDecoration(
                color: successSoft,
                borderRadius: BorderRadius.circular(14),
              ),
              child: const Icon(
                Icons.shopping_cart_outlined,
                color: successInk,
                size: 28,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _preview(o),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 16.5,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    [
                      o.storeName ??
                          (o.storePinned ? tr('محل متحدد') : tr('أي محل قريب')),
                      tr('مسافة التوصيل {distance}', {
                        'distance': _km(o.routeMeters),
                      }),
                    ].join(' • '),
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        TileRow(
          children: [
            StatTile(
              value: egp(o.earningsPiasters ?? 0),
              label: tr('هتكسب'),
              good: true,
            ),
            StatTile(value: egp(o.maxGoodsPiasters), label: tr('هتصرف لحد')),
            if (o.distanceMeters != null)
              StatTile(value: _km(o.distanceMeters!), label: tr('بعيد عنك')),
          ],
        ),
        const SizedBox(height: 12),
        bigButton(tr('اقبل الطلب'), onPressed: busy ? null : () => accept(o)),
        if (o.storePinned)
          quietButton(
            tr('المكان على الخريطة'),
            icon: Icons.map_outlined,
            onPressed: () => _openPlaces(context, o),
          ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final b = board;
    return Scaffold(
      appBar: riderBar(
        context,
        tr('اطلب أي حاجة'),
        actions: [
          RoundAction(
            icon: Icons.refresh,
            tooltip: tr('تحديث'),
            size: 48,
            onPressed: busy ? null : load,
          ),
        ],
      ),
      body: KitPage(
        onRefresh: load,
        children: [
          ...notices(),
          if (b != null && b.mine.isNotEmpty) ...[
            SectionTitle(tr('طلبك الحالي')),
            KitList(
              children: [
                for (final o in b.mine)
                  KitRow(
                    icon: o.status == 'PURCHASED'
                        ? Icons.delivery_dining_outlined
                        : Icons.shopping_cart_outlined,
                    title: _preview(o),
                    subtitle: anythingRiderStatusLabels[o.status] ?? o.status,
                    onTap: () => openOrder(o),
                  ),
              ],
            ),
          ],
          if (b?.reason == 'CLOSED')
            EmptyState(
              icon: Icons.shopping_basket_outlined,
              title: tr('«اطلب أي حاجة» مش مفعّلة في منطقتك'),
            )
          else if (b?.reason == 'OFFLINE')
            Notice(
              tr('اتصل الأول من «{tab}» علشان تشوف الطلبات اللي حواليك.', {
                'tab': tr('الطلبات'),
              }),
              tone: Tone.info,
            )
          else if (b != null) ...[
            SectionTitle(
              tr('طلبات قريبة منك'),
              note: tr('الصفحة بتتحدّث لوحدها.'),
            ),
            if (b.open.isEmpty)
              EmptyState(
                icon: Icons.inbox_outlined,
                title: tr('مفيش طلبات دلوقتي'),
                message: tr('الصفحة بتتحدّث لوحدها.'),
              ),
            for (final o in b.open) openCard(o),
          ],
        ],
      ),
    );
  }
}

/// One request the Rider holds: buy within the limit, photograph the receipt, deliver and collect.
class RiderAnythingOrderScreen extends StatefulWidget {
  const RiderAnythingOrderScreen({
    super.key,
    required this.api,
    required this.order,
    this.photo = cameraPhoto,
  });
  final TayarakApi api;
  final AnythingOrder order;
  final PhotoSource photo;
  @override
  State<RiderAnythingOrderScreen> createState() =>
      _RiderAnythingOrderScreenState();
}

class _RiderAnythingOrderScreenState extends State<RiderAnythingOrderScreen>
    with _Work {
  late AnythingOrder order = widget.order;
  final missing = <int>{};
  final amount = TextEditingController();
  List<int>? shot;
  String? imageId;

  /// A request cancelled by the customer or support shows without a manual refresh, also after the app was in the
  /// background (QA 1.0.0 B10).
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    fresh = KeepFresh(this, quiet, idle: () => !busy);
  }

  @override
  void dispose() {
    fresh.dispose();
    amount.dispose();
    super.dispose();
  }

  Future<void> load() => work(() async {
    final value = await widget.api.anythingOrder(order.id);
    if (mounted) setState(() => order = value);
  });

  /// The same read without the spinner; a failure keeps what is shown.
  Future<void> quiet() async {
    final value = await widget.api.anythingOrder(order.id);
    if (mounted && !busy) setState(() => order = value);
  }

  int? get receipt => piastersOf(amount.text);

  Future<void> takePhoto() => work(() async {
    final bytes = await widget.photo();
    if (bytes == null || !mounted) return;
    final id = await widget.api.anythingUploadReceipt(
      order.id,
      bytes,
      keyFor('photo:${bytes.length}'),
    );
    done('photo:${bytes.length}');
    if (mounted) {
      setState(() {
        shot = bytes;
        imageId = id;
      });
    }
  });

  Future<void> askMore() async {
    final value = await _ask(
      context,
      tr('محتاج تصرف لحد كام؟'),
      tr('أكبر من {max}', {'max': egp(order.maxGoodsPiasters)}),
      number: true,
    );
    final piasters = value == null ? null : piastersOf(value);
    if (piasters == null || !mounted) return;
    await work(() async {
      final updated = await widget.api.anythingAskBudget(
        order.id,
        piasters,
        null,
        keyFor('budget:$piasters'),
      );
      done('budget:$piasters');
      if (mounted) setState(() => order = updated);
    });
  }

  Future<void> purchase() async {
    final value = receipt!;
    final yes = await _sure(
      context,
      tr('تسجّل الشراء؟'),
      tr('الفاتورة {amount}. مش هتقدر تغيّرها بعد كده.', {
        'amount': egp(value),
      }),
    );
    if (!yes || !mounted) return;
    await work(() async {
      final action = 'buy:$imageId:$value:${missing.join(',')}';
      final updated = await widget.api.anythingPurchase(
        order.id,
        receiptPiasters: value,
        imageId: imageId!,
        unavailable: missing.toList()..sort(),
        key: keyFor(action),
      );
      done(action);
      if (mounted) setState(() => order = updated);
    });
  }

  Future<void> deliver() async {
    final yes = await _sure(
      context,
      tr('سلّمت وحصّلت؟'),
      tr('أكّد إنك استلمت {amount} كاش من العميل.', {
        'amount': egp(order.toPayPiasters ?? 0),
      }),
    );
    if (!yes || !mounted) return;
    await work(() async {
      await widget.api.anythingDeliver(order, keyFor('deliver'));
      done('deliver');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(tr('اتسلّم. الفلوس اتسجلت في حسابك.'))),
      );
      Navigator.pop(context);
    });
  }

  Future<void> leave({required bool forbidden}) async {
    final reason = await _ask(
      context,
      forbidden ? tr('الطلب فيه حاجة ممنوعة؟') : tr('تسيب الطلب؟'),
      forbidden ? tr('إيه الحاجة الممنوعة؟') : tr('السبب'),
    );
    if (reason == null || !mounted) return;
    await work(() async {
      if (forbidden) {
        await widget.api.anythingReport(order.id, reason, keyFor('report'));
      } else {
        await widget.api.anythingRelease(order.id, reason, keyFor('release'));
      }
      if (mounted) Navigator.pop(context);
    });
  }

  List<Widget> buying() => [
    SectionTitle(tr('اللي العميل طالبه')),
    Column(
      children: [
        for (var i = 0; i < order.lines.length; i++) ...[
          if (i > 0) const Divider(height: 1, color: tayarakDivider),
          Row(
            children: [
              Expanded(
                child: Text(
                  '${order.lines[i].text}  ×${order.lines[i].qty}',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: missing.contains(i) ? tayarakMuted : tayarakInk,
                    decoration: missing.contains(i)
                        ? TextDecoration.lineThrough
                        : null,
                  ),
                ),
              ),
              const SizedBox(width: 10),
              ChoicePill(
                key: ValueKey('missing-$i'),
                label: tr('مش موجود'),
                selected: missing.contains(i),
                onTap: busy
                    ? null
                    : () => setState(
                        () => missing.contains(i)
                            ? missing.remove(i)
                            : missing.add(i),
                      ),
              ),
            ],
          ),
        ],
      ],
    ),
    if (order.notes != null)
      Notice(
        tr('ملاحظة العميل: {note}', {'note': isolate(order.notes!)}),
        tone: Tone.info,
      ),
    const SizedBox(height: 8),
    KvLine(label: tr('متصرفش أكتر من'), value: egp(order.maxGoodsPiasters)),
    if (order.requestedGoodsPiasters != null)
      Notice(
        tr('طلبت تصرف لحد {amount}. مستنيين رد العميل.', {
          'amount': egp(order.requestedGoodsPiasters!),
        }),
        tone: Tone.warning,
      )
    else
      Align(
        alignment: AlignmentDirectional.centerStart,
        child: TextButton.icon(
          onPressed: busy ? null : askMore,
          icon: const Icon(Icons.add_card_outlined),
          label: Text(tr('محتاج أصرف أكتر')),
        ),
      ),
    SectionTitle(tr('الفاتورة')),
    if (shot == null)
      plainButton(
        tr('صوّر الفاتورة'),
        icon: Icons.photo_camera_outlined,
        onPressed: busy ? null : takePhoto,
      )
    else
      Notice(
        tr('صورة الفاتورة اتبعتت.'),
        tone: Tone.success,
        action: TextButton(
          onPressed: busy ? null : takePhoto,
          child: Text(tr('صوّرها تاني')),
        ),
      ),
    const SizedBox(height: 10),
    TextField(
      controller: amount,
      keyboardType: const TextInputType.numberWithOptions(decimal: true),
      inputFormatters: [
        latinDigits,
        FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
      ],
      onChanged: (_) => setState(() {}),
      decoration: InputDecoration(
        labelText: tr('مبلغ الفاتورة بالجنيه'),
        hintText: tr('مثلاً 234.50'),
        errorText: receipt != null && receipt! > order.maxGoodsPiasters
            ? tr('أكبر من حد العميل. اطلب زيادة الأول.')
            : null,
      ),
    ),
    const SizedBox(height: 14),
    bigButton(
      tr('سجّلت الشراء'),
      icon: Icons.check_circle_outline,
      onPressed:
          busy ||
              imageId == null ||
              receipt == null ||
              receipt! > order.maxGoodsPiasters ||
              missing.length >= order.lines.length
          ? null
          : purchase,
    ),
    const SizedBox(height: 8),
    Wrap(
      alignment: WrapAlignment.center,
      spacing: 8,
      children: [
        quietButton(
          tr('سيب الطلب'),
          icon: Icons.undo,
          onPressed: busy ? null : () => leave(forbidden: false),
        ),
        quietButton(
          tr('الطلب فيه حاجة ممنوعة'),
          icon: Icons.report_outlined,
          onPressed: busy ? null : () => leave(forbidden: true),
        ),
      ],
    ),
  ];

  List<Widget> delivering() => [
    RiderPanel(
      color: tayarakGoldSoft,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            tr('حصّل من العميل'),
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          KvLine(label: tr('الفاتورة'), value: egp(order.receiptPiasters ?? 0)),
          KvLine(label: tr('التوصيل'), value: egp(order.feePiasters)),
          const Divider(color: warningBorder),
          Text(
            egp(order.toPayPiasters ?? 0),
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w900),
          ),
        ],
      ),
    ),
    const SizedBox(height: 4),
    bigButton(
      tr('سلّمت وحصّلت {amount}', {'amount': egp(order.toPayPiasters ?? 0)}),
      icon: Icons.check_circle_outline,
      onPressed: busy ? null : deliver,
    ),
  ];

  /// One request the Rider holds (design v5 ٩): who and where, the list to buy, the receipt, then the cash.
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: riderBar(context, tr('طلب رقم {code}', {'code': order.code})),
    body: KitPage(
      onRefresh: load,
      children: [
        ...notices(),
        KitList(
          children: [
            KitRow(
              icon: Icons.storefront_outlined,
              title:
                  order.storeName ??
                  (order.storePinned ? tr('محل متحدد') : tr('أي محل قريب')),
              subtitle: tr('اشتري من هنا'),
              trailing: order.earningsPiasters == null
                  ? null
                  : StatusChip(
                      tr('هتكسب {amount}', {
                        'amount': egp(order.earningsPiasters!),
                      }),
                      tone: Tone.success,
                    ),
            ),
            KitRow(
              icon: Icons.place_outlined,
              iconColor: infoInk,
              iconBackground: infoSoft,
              title: order.destination,
              subtitle: order.customerName == null
                  ? null
                  : tr('العميل: {name}', {
                      'name': isolate(order.customerName!),
                    }),
            ),
          ],
        ),
        // Until it is delivered: which shop, and where to take it.
        if (['ACCEPTED', 'PURCHASED'].contains(order.status) &&
            (order.storePinned || order.destinationLat != null))
          Padding(
            padding: const EdgeInsets.only(top: 4, bottom: 12),
            child: Semantics(
              button: true,
              label: tr('المكان على الخريطة'),
              child: InkWell(
                onTap: () => _openPlaces(context, order),
                child: ExcludeSemantics(
                  child: IgnorePointer(
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(16),
                      child: SizedBox(
                        height: 150,
                        child: AnythingPlacesMap(order, still: true),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        if (order.canChat)
          AnythingChatTile(
            key: ValueKey('anything-chat-${order.id}'),
            api: widget.api,
            orderId: order.id,
            code: order.code,
          ),
        const KitBand(),
        if (order.status == 'ACCEPTED') ...buying(),
        if (order.status == 'PURCHASED') ...delivering(),
        if (order.finished || order.status == 'OPEN')
          Notice(
            anythingStatusLabels[order.status] ?? order.status,
            tone: Tone.info,
          ),
      ],
    ),
  );
}

/// On «الطلبات»: a way in, with what is waiting. Nothing where the service is closed.
class RiderAnythingTile extends StatefulWidget {
  const RiderAnythingTile({
    super.key,
    required this.api,
    this.photo = cameraPhoto,
    this.refreshToken = 0,
    this.onBack,
    this.title,
  });
  final TayarakApi api;
  final PhotoSource photo;

  /// The section's title, shown only together with the tile.
  final String? title;

  /// Changes with each read of the home page (its timer, a pull, back in front): the tile reads the board again then,
  /// because no notice says that a new request is open.
  final int refreshToken;

  /// Called on the way back from the requests, where a job may have been finished.
  final VoidCallback? onBack;
  @override
  State<RiderAnythingTile> createState() => _RiderAnythingTileState();
}

class _RiderAnythingTileState extends State<RiderAnythingTile> {
  AnythingBoard? board;
  bool reading = false;
  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void didUpdateWidget(RiderAnythingTile old) {
    super.didUpdateWidget(old);
    // Where the service is closed there is nothing to wait for until the page is opened again.
    if (old.refreshToken != widget.refreshToken && board?.reason != 'CLOSED') {
      load();
    }
  }

  /// Quiet: a failure keeps what is shown until the next read.
  Future<void> load() async {
    if (reading) return;
    reading = true;
    try {
      final value = await widget.api.anythingBoard();
      if (mounted) setState(() => board = value);
    } on ApiException catch (_) {
    } finally {
      reading = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final b = board;
    if (b == null || b.reason == 'CLOSED') return const SizedBox.shrink();
    Future<void> show() async {
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) =>
              RiderAnythingScreen(api: widget.api, photo: widget.photo),
        ),
      );
      widget.onBack?.call();
      await load();
    }

    final tile = RiderPanel(
      padding: const EdgeInsets.symmetric(horizontal: 14),
      child: KitRow(
        icon: Icons.shopping_basket_outlined,
        iconColor: warningInk,
        iconBackground: tayarakGoldSoft,
        title: tr('اطلب أي حاجة'),
        subtitle: b.mine.isNotEmpty
            ? tr('عندك طلب شغال')
            : b.open.isEmpty
            ? tr('مفيش طلبات قريبة دلوقتي')
            : tr('{n} طلب قريب منك', {'n': '${b.open.length}'}),
        onTap: show,
        trailing: OutlinedButton(
          style: OutlinedButton.styleFrom(
            foregroundColor: tayarakDeepRed,
            side: const BorderSide(color: tayarakRed, width: 1.5),
            minimumSize: const Size(48, 48),
            padding: const EdgeInsets.symmetric(horizontal: 16),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
          ),
          onPressed: show,
          child: Text(tr('شوفهم')),
        ),
      ),
    );
    return widget.title == null
        ? tile
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [SectionTitle(widget.title!), tile],
          );
  }
}
