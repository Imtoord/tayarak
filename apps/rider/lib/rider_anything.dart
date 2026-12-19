import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/photo.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/ui.dart';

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

String _preview(AnythingOrder o) => o.lines.length == 1
    ? o.lines.first.text
    : tr('{first} و{n} حاجات تانية', {
        'first': isolate(o.lines.first.text),
        'n': '${o.lines.length - 1}',
      });

Widget _fact(IconData icon, String label, String value) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 3),
  child: Row(
    children: [
      Icon(icon, size: 20, color: tayarakMuted),
      const SizedBox(width: 8),
      Expanded(child: Text(label)),
      const SizedBox(width: 8),
      Flexible(
        child: Text(
          value,
          textAlign: TextAlign.end,
          style: const TextStyle(fontWeight: FontWeight.w800),
        ),
      ),
    ],
  ),
);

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
        keyboardType: number
            ? const TextInputType.numberWithOptions(decimal: true)
            : TextInputType.text,
        inputFormatters: number
            ? [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))]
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
      final taken = await widget.api.anythingAccept(
        o,
        keyFor('accept:${o.id}'),
      );
      done('accept:${o.id}');
      if (!mounted) return;
      await read();
      if (mounted) await openOrder(taken);
    });
  }

  Widget openCard(AnythingOrder o) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            _preview(o),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          _fact(
            Icons.storefront_outlined,
            tr('منين'),
            o.storeName ??
                (o.storePinned ? tr('محل متحدد') : tr('أي محل قريب')),
          ),
          if (o.distanceMeters != null)
            _fact(
              Icons.near_me_outlined,
              tr('بعيد عنك'),
              _km(o.distanceMeters!),
            ),
          _fact(Icons.route_outlined, tr('مسافة التوصيل'), _km(o.routeMeters)),
          _fact(
            Icons.account_balance_wallet_outlined,
            tr('هتصرف لحد'),
            egp(o.maxGoodsPiasters),
          ),
          _fact(
            Icons.payments_outlined,
            tr('مكسبك'),
            egp(o.earningsPiasters ?? 0),
          ),
          const SizedBox(height: 10),
          FilledButton(
            onPressed: busy ? null : () => accept(o),
            child: Text(tr('اقبل الطلب')),
          ),
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final b = board;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('اطلب أي حاجة')),
        actions: [
          IconButton(
            tooltip: tr('تحديث'),
            onPressed: busy ? null : load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (b != null && b.mine.isNotEmpty) ...[
            Text(
              tr('طلبك الحالي'),
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
            ),
            for (final o in b.mine)
              LinkTile(
                icon: o.status == 'PURCHASED'
                    ? Icons.delivery_dining_outlined
                    : Icons.shopping_cart_outlined,
                title: _preview(o),
                subtitle: anythingRiderStatusLabels[o.status] ?? o.status,
                onTap: () => openOrder(o),
              ),
            const SizedBox(height: 12),
          ],
          if (b?.reason == 'CLOSED')
            EmptyState(
              icon: Icons.shopping_basket_outlined,
              title: tr('«اطلب أي حاجة» مش مفعّلة في منطقتك'),
            )
          else if (b?.reason == 'OFFLINE')
            Notice(
              tr('اتصل الأول من «رحلتي» علشان تشوف الطلبات اللي حواليك.'),
              tone: Tone.info,
            )
          else if (b != null) ...[
            Text(
              tr('طلبات قريبة منك'),
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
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
    Text(
      tr('اللي العميل طالبه'),
      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
    ),
    Card(
      child: Column(
        children: [
          for (var i = 0; i < order.lines.length; i++)
            CheckboxListTile(
              value: missing.contains(i),
              onChanged: busy
                  ? null
                  : (v) => setState(() {
                      if (v == true) {
                        missing.add(i);
                      } else {
                        missing.remove(i);
                      }
                    }),
              title: Text(
                '${order.lines[i].text}  ×${order.lines[i].qty}',
                style: TextStyle(
                  decoration: missing.contains(i)
                      ? TextDecoration.lineThrough
                      : null,
                ),
              ),
              subtitle: Text(tr('علّم لو مش موجود')),
            ),
        ],
      ),
    ),
    if (order.notes != null)
      Notice(
        tr('ملاحظة العميل: {note}', {'note': isolate(order.notes!)}),
        tone: Tone.info,
      ),
    const SizedBox(height: 8),
    _fact(
      Icons.account_balance_wallet_outlined,
      tr('متصرفش أكتر من'),
      egp(order.maxGoodsPiasters),
    ),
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
    const SizedBox(height: 8),
    Text(
      tr('الفاتورة'),
      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
    ),
    if (shot == null)
      OutlinedButton.icon(
        onPressed: busy ? null : takePhoto,
        icon: const Icon(Icons.photo_camera_outlined),
        label: Text(tr('صوّر الفاتورة')),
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
      inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
      onChanged: (_) => setState(() {}),
      decoration: InputDecoration(
        labelText: tr('مبلغ الفاتورة بالجنيه'),
        hintText: tr('مثلاً 234.50'),
        errorText: receipt != null && receipt! > order.maxGoodsPiasters
            ? tr('أكبر من حد العميل. اطلب زيادة الأول.')
            : null,
      ),
    ),
    const SizedBox(height: 12),
    FilledButton(
      onPressed:
          busy ||
              imageId == null ||
              receipt == null ||
              receipt! > order.maxGoodsPiasters ||
              missing.length >= order.lines.length
          ? null
          : purchase,
      child: Text(tr('سجّلت الشراء')),
    ),
    const SizedBox(height: 18),
    Wrap(
      spacing: 8,
      children: [
        TextButton.icon(
          onPressed: busy ? null : () => leave(forbidden: false),
          icon: const Icon(Icons.undo),
          label: Text(tr('سيب الطلب')),
        ),
        TextButton.icon(
          onPressed: busy ? null : () => leave(forbidden: true),
          icon: const Icon(Icons.report_outlined),
          label: Text(tr('الطلب فيه حاجة ممنوعة')),
        ),
      ],
    ),
  ];

  List<Widget> delivering() => [
    Card(
      color: tayarakCanvas,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              tr('حصّل من العميل'),
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            _fact(
              Icons.receipt_long_outlined,
              tr('الفاتورة'),
              egp(order.receiptPiasters ?? 0),
            ),
            _fact(
              Icons.delivery_dining_outlined,
              tr('التوصيل'),
              egp(order.feePiasters),
            ),
            const Divider(),
            Text(
              egp(order.toPayPiasters ?? 0),
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900),
            ),
          ],
        ),
      ),
    ),
    const SizedBox(height: 12),
    FilledButton(
      onPressed: busy ? null : deliver,
      child: Text(
        tr('سلّمت وحصّلت {amount}', {'amount': egp(order.toPayPiasters ?? 0)}),
      ),
    ),
  ];

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('طلب رقم {code}', {'code': order.code}))),
    body: PageBody(
      onRefresh: load,
      children: [
        ...notices(),
        _InfoTile(
          icon: Icons.storefront_outlined,
          title:
              order.storeName ??
              (order.storePinned ? tr('محل متحدد') : tr('أي محل قريب')),
          subtitle: tr('اشتري من هنا'),
        ),
        _InfoTile(
          icon: Icons.place_outlined,
          title: order.destination,
          subtitle: order.customerName == null
              ? null
              : tr('العميل: {name}', {'name': isolate(order.customerName!)}),
        ),
        if (order.canChat)
          AnythingChatTile(
            key: ValueKey('anything-chat-${order.id}'),
            api: widget.api,
            orderId: order.id,
            code: order.code,
          ),
        const SizedBox(height: 8),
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

/// On «رحلتي»: a way in, with what is waiting. Nothing where the service is closed.
class RiderAnythingTile extends StatefulWidget {
  const RiderAnythingTile({
    super.key,
    required this.api,
    this.photo = cameraPhoto,
  });
  final TayarakApi api;
  final PhotoSource photo;
  @override
  State<RiderAnythingTile> createState() => _RiderAnythingTileState();
}

class _RiderAnythingTileState extends State<RiderAnythingTile> {
  AnythingBoard? board;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final value = await widget.api.anythingBoard();
      if (mounted) setState(() => board = value);
    } on ApiException catch (_) {}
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
      await load();
    }

    return RiderPanel(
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
  }
}

/// A fact, not a link: full contrast, no arrow.
class _InfoTile extends StatelessWidget {
  const _InfoTile({required this.icon, required this.title, this.subtitle});
  final IconData icon;
  final String title;
  final String? subtitle;
  @override
  Widget build(BuildContext context) => Card(
    child: ListTile(
      minTileHeight: 64,
      leading: Icon(icon, color: tayarakRed),
      title: Text(
        title,
        style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700),
      ),
      subtitle: subtitle == null
          ? null
          : Text(
              subtitle!,
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
    ),
  );
}
