/// The Rider's parcels (docs/production/PARCELS.md): pick up from the sender (and the fee, if the sender pays),
/// hand over with the recipient's code (and the fee, if the recipient pays), or bring the parcel back to the sender.
library;

import 'package:material_ui/material_ui.dart';

import 'chat_screen.dart';
import 'keep_fresh.dart';
import 'l10n.dart';
import 'parcel_screens.dart' show ParcelRoute;
import 'rider_kit.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// Calls a phone number with the phone's own dialer; the Rider app provides it.
typedef CallNumber = Future<void> Function(String phone);

class RiderParcelsScreen extends StatefulWidget {
  const RiderParcelsScreen({
    super.key,
    required this.api,
    this.call,
    this.takePhoto,
  });
  final TayarakApi api;
  final CallNumber? call;

  /// The phone camera, for the optional photo of the parcel at each step. Without it no photo button shows.
  final ParcelPhotoSource? takePhoto;
  @override
  State<RiderParcelsScreen> createState() => _RiderParcelsScreenState();
}

class _RiderParcelsScreenState extends State<RiderParcelsScreen> {
  List<RiderParcel>? rows;
  bool busy = false;
  String? error, info;

  /// One key per pending step: a retry after an unknown result is the same request, never a second fee.
  final Map<String, String> _keys = {};
  final Map<String, TextEditingController> codes = {};
  late final KeepFresh fresh;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    // A parcel cancelled or changed shows without pulling down, also after the app was in the background.
    fresh = KeepFresh(this, reload, idle: () => !busy, live: true);
  }

  @override
  void dispose() {
    fresh.dispose();
    for (final c in codes.values) {
      c.dispose();
    }
    super.dispose();
  }

  TextEditingController codeFor(String id) =>
      codes.putIfAbsent(id, TextEditingController.new);

  Future<void> run(Future<void> Function() action, {String? success}) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
      info = null;
    });
    try {
      await action();
      if (success != null && mounted) setState(() => info = success);
    } on ApiException catch (e) {
      if (mounted) {
        setState(
          () => error = switch (e.status) {
            422 => tr('الكود غلط. اتأكد منه مع المستلم وجرّب تاني.'),
            423 => tr(
              'الكود اتقفل بعد محاولات غلط كتير. كلّم الدعم علشان يفتحوه.',
            ),
            _ => e.message,
          },
        );
      }
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> load() => run(() async {
    final next = await widget.api.riderParcels();
    if (mounted) setState(() => rows = next);
  });

  Future<void> reload() async {
    final next = await widget.api.riderParcels();
    if (mounted) setState(() => rows = next);
  }

  Future<bool> sure(String title, String body) async =>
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

  Future<void> pickup(RiderParcel p) async {
    final fee = p.collectAtPickupPiasters;
    if (!await sure(
      tr('استلمت الطرد؟'),
      fee > 0
          ? tr('اتأكد إنك أخدت الطرد وحصّلت {amount} كاش من الراسل.', {
              'amount': egp(fee),
            })
          : tr('اتأكد إنك أخدت الطرد. المستلم هو اللي هيدفع التوصيل.'),
    )) {
      return;
    }
    final action = 'pickup:${p.id}';
    await run(() async {
      await widget.api.parcelPickup(
        p.id,
        feePiasters: fee > 0 ? fee : null,
        key: _keys[action] ??= mutationKey(),
      );
      _keys.remove(action);
      await reload();
    }, success: tr('تمام. روح سلّم الطرد.'));
  }

  Future<void> handOver(RiderParcel p, {required bool back}) async {
    final code = codeFor(p.id).text.trim();
    if (!RegExp(r'^\d{4}$').hasMatch(code)) {
      setState(() => error = tr('الكود 4 أرقام.'));
      return;
    }
    final fee = back ? p.collectAtReturnPiasters : p.collectAtDropoffPiasters;
    if (fee > 0 &&
        !await sure(
          back ? tr('حصّلت رسوم الرجوع؟') : tr('حصّلت التوصيل؟'),
          back
              ? tr('اتأكد إنك حصّلت {amount} كاش من الراسل.', {
                  'amount': egp(fee),
                })
              : tr('اتأكد إنك حصّلت {amount} كاش من المستلم.', {
                  'amount': egp(fee),
                }),
        )) {
      return;
    }
    final action = '${back ? 'returned' : 'deliver'}:${p.id}:$code';
    await run(
      () async {
        final key = _keys[action] ??= mutationKey();
        if (back) {
          await widget.api.parcelReturned(
            p.id,
            code: code,
            feePiasters: fee,
            key: key,
          );
        } else {
          await widget.api.parcelDeliver(
            p.id,
            code: code,
            feePiasters: fee > 0 ? fee : null,
            key: key,
          );
        }
        _keys.remove(action);
        codes.remove(p.id)?.dispose();
        await reload();
      },
      success: back
          ? tr('الطرد رجع للراسل. شكرًا!')
          : tr('الطرد اتسلّم. شكرًا!'),
    );
  }

  Future<void> failed(RiderParcel p) async {
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => const _FailedDialog(),
    );
    if (reason == null || !mounted) return;
    final action = 'failed:${p.id}';
    await run(() async {
      await widget.api.parcelFailed(
        p.id,
        reason: reason,
        key: _keys[action] ??= mutationKey(),
      );
      _keys.remove(action);
      await reload();
    }, success: tr('رجّع الطرد للراسل على نفس عنوان الاستلام.'));
  }

  Future<void> refuse(RiderParcel p) async {
    final answer = await showDialog<(String, String?)>(
      context: context,
      builder: (_) => const _RefuseDialog(),
    );
    if (answer == null || !mounted) return;
    final action = 'refuse:${p.id}';
    await run(() async {
      await widget.api.parcelRefuse(
        p.id,
        reason: answer.$1,
        note: answer.$2,
        key: _keys[action] ??= mutationKey(),
      );
      _keys.remove(action);
      await reload();
    }, success: tr('الطرد اتلغى والراسل عرف السبب. مفيش فلوس على حد.'));
  }

  /// One optional photo of the parcel at the step it is at, as evidence for support if something goes wrong.
  Future<void> addPhoto(RiderParcel p) async {
    final take = widget.takePhoto;
    if (take == null || busy) return;
    final List<int>? jpeg;
    try {
      jpeg = await take();
    } catch (_) {
      if (mounted) {
        setState(() => error = tr('مقدرناش نفتح الكاميرا. جرّب تاني.'));
      }
      return;
    }
    if (jpeg == null || !mounted) return;
    final action = 'photo:${p.id}:${p.photoStage}:${p.photos.length}';
    await run(() async {
      await widget.api.parcelRiderPhoto(
        p.id,
        jpeg!,
        _keys[action] ??= mutationKey(),
      );
      _keys.remove(action);
      await reload();
    }, success: tr('الصورة اتحفظت مع الطرد.'));
  }

  Widget photoRow(RiderParcel p) {
    if (widget.takePhoto == null || p.photoStage == null) {
      return const SizedBox.shrink();
    }
    final taken = p.photos.where((f) => f.stage == p.photoStage).length;
    // Text above the button: it stays readable at large text sizes and on narrow phones.
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            taken == 0
                ? tr('صوّر الطرد نفسه (اختياري): بيحميك لو حصلت مشكلة.')
                : tr('{n} من {max} صور اتحفظت {when}.', {
                    'n': '$taken',
                    'max': '$parcelPhotosPerStage',
                    'when': parcelPhotoStageLabels[p.photoStage] ?? '',
                  }),
            style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
          ),
          const SizedBox(height: 4),
          OutlinedButton.icon(
            onPressed: busy || !p.canAddPhoto ? null : () => addPhoto(p),
            icon: const Icon(Icons.photo_camera_outlined),
            label: Text(taken == 0 ? tr('صوّر الطرد') : tr('صورة كمان')),
          ),
        ],
      ),
    );
  }

  Widget person(String role, String name, String phone) => Card(
    margin: const EdgeInsets.symmetric(vertical: 4),
    child: ListTile(
      leading: const Icon(Icons.person_outline, color: tayarakMuted),
      title: Text(name, style: const TextStyle(fontWeight: FontWeight.w800)),
      subtitle: Text('$role • ${isolate(shownPhone(phone))}'),
      trailing: widget.call == null
          ? null
          : IconButton.filledTonal(
              tooltip: tr('اتصل بـ {name}', {'name': name}),
              onPressed: () => widget.call!(phone),
              icon: const Icon(Icons.call_outlined),
            ),
    ),
  );

  Widget money(String text, {required bool collect}) => Container(
    margin: const EdgeInsets.symmetric(vertical: 8),
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: collect ? warningSoft : tayarakTint,
      borderRadius: BorderRadius.circular(16),
    ),
    child: Row(
      children: [
        Icon(
          collect ? Icons.payments_outlined : Icons.money_off_outlined,
          color: collect ? warningInk : tayarakInk,
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            text,
            style: TextStyle(
              fontWeight: FontWeight.w800,
              color: collect ? warningInk : tayarakInk,
            ),
          ),
        ),
      ],
    ),
  );

  Widget codeField(RiderParcel p, String label) => Padding(
    padding: const EdgeInsets.only(top: 8, bottom: 12),
    child: TextField(
      controller: codeFor(p.id),
      keyboardType: TextInputType.number,
      inputFormatters: [latinDigits],
      maxLength: 4,
      textAlign: TextAlign.center,
      textDirection: TextDirection.ltr,
      style: const TextStyle(
        fontSize: 26,
        fontWeight: FontWeight.w900,
        letterSpacing: 14,
      ),
      decoration: InputDecoration(
        labelText: label,
        counterText: '',
        prefixIcon: const Icon(Icons.key_outlined),
      ),
    ),
  );

  List<Widget> step(RiderParcel p) => switch (p.stage) {
    'RIDER_ASSIGNED' => [
      Text(
        tr('الخطوة الجاية: استلم الطرد'),
        style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
      ),
      person(tr('الراسل'), p.senderName, p.senderPhone),
      if (p.pickup.note != null)
        Notice(
          tr('ملاحظة الراسل: {note}', {'note': p.pickup.note!}),
          tone: Tone.info,
        ),
      money(
        p.collectAtPickupPiasters > 0
            ? tr('حصّل {amount} كاش من الراسل', {
                'amount': egp(p.collectAtPickupPiasters),
              })
            : tr('ماتحصّلش حاجة هنا: المستلم هيدفع التوصيل'),
        collect: p.collectAtPickupPiasters > 0,
      ),
      photoRow(p),
      FilledButton.icon(
        onPressed: busy ? null : () => pickup(p),
        icon: const Icon(Icons.inventory_2_outlined),
        label: Text(tr('استلمت الطرد')),
      ),
      TextButton.icon(
        onPressed: busy ? null : () => refuse(p),
        icon: const Icon(Icons.block),
        label: Text(tr('فيه ممنوعات أو مش مقفول؟ ارفض الطرد')),
      ),
    ],
    'PICKED_UP' => [
      Text(
        tr('الخطوة الجاية: سلّم الطرد'),
        style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
      ),
      person(tr('المستلم'), p.recipientName, p.recipientPhone),
      money(
        p.collectAtDropoffPiasters > 0
            ? tr('حصّل {amount} كاش من المستلم', {
                'amount': egp(p.collectAtDropoffPiasters),
              })
            : tr('ماتحصّلش حاجة هنا: الراسل دفع التوصيل'),
        collect: p.collectAtDropoffPiasters > 0,
      ),
      if (p.codeLocked)
        Notice(
          tr('الكود اتقفل بعد محاولات غلط كتير. كلّم الدعم علشان يفتحوه.'),
          tone: Tone.warning,
        ),
      photoRow(p),
      codeField(p, tr('كود المستلم (4 أرقام)')),
      FilledButton.icon(
        onPressed: busy || p.codeLocked ? null : () => handOver(p, back: false),
        icon: const Icon(Icons.task_alt),
        label: Text(tr('سلّم الطرد')),
      ),
      TextButton.icon(
        onPressed: busy ? null : () => failed(p),
        icon: const Icon(Icons.assignment_return_outlined),
        label: Text(tr('المستلم مش موجود؟ رجّع الطرد')),
      ),
    ],
    'RETURNING' => [
      Text(
        tr('الخطوة الجاية: رجّع الطرد للراسل'),
        style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
      ),
      if (p.returnReason != null)
        Notice(
          tr('السبب: {reason}', {'reason': p.returnReason!}),
          tone: Tone.warning,
        ),
      person(tr('الراسل'), p.senderName, p.senderPhone),
      money(
        p.collectAtReturnPiasters > 0
            ? tr('حصّل {amount} كاش من الراسل (رسوم الرجوع)', {
                'amount': egp(p.collectAtReturnPiasters),
              })
            : tr('ماتحصّلش حاجة في الرجوع'),
        collect: p.collectAtReturnPiasters > 0,
      ),
      if (p.codeLocked)
        Notice(
          tr('الكود اتقفل بعد محاولات غلط كتير. كلّم الدعم علشان يفتحوه.'),
          tone: Tone.warning,
        ),
      photoRow(p),
      codeField(p, tr('كود الراسل (نفس كود الاستلام)')),
      FilledButton.icon(
        onPressed: busy || p.codeLocked ? null : () => handOver(p, back: true),
        icon: const Icon(Icons.keyboard_return),
        label: Text(tr('رجّعت الطرد للراسل')),
      ),
    ],
    _ => [],
  };

  Widget card(RiderParcel p) => Card(
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(20),
      side: const BorderSide(color: tayarakGold, width: 2),
    ),
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 6,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                tr('طرد {size} • رقم {code}', {
                  'size': parcelSizeLabels[p.size] ?? p.size,
                  'code': p.shortCode,
                }),
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w900,
                ),
              ),
              StatusChip(
                parcelStageLabels[p.stage] ?? p.stage,
                tone: parcelStageTone(p.stage),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            tr('{what} • نصيبك {amount}', {
              'what': p.description,
              'amount': egp(p.earningsPiasters),
            }),
            style: const TextStyle(color: tayarakMuted),
          ),
          const SizedBox(height: 12),
          ParcelRoute(
            from: p.pickup.text,
            to: p.stage == 'RETURNING' ? p.pickup.text : p.dropoff.text,
            toTitle: p.stage == 'RETURNING' ? tr('الرجوع لـ') : null,
          ),
          const Divider(),
          ...step(p),
          if (p.chatAvailable)
            TextButton.icon(
              onPressed: () => Navigator.push<void>(
                context,
                MaterialPageRoute(
                  settings: chatRouteSettings,
                  builder: (_) => ChatScreen(
                    api: widget.api,
                    orderId: p.id,
                    channel: 'rider',
                    title: tr('كلّم الراسل'),
                  ),
                ),
              ),
              icon: const Icon(Icons.chat_bubble_outline),
              label: Text(tr('كلّم الراسل')),
            ),
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: riderBar(
      context,
      tr('الطرود'),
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
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        if (error != null) Notice(error!),
        if (info != null) Notice(info!, tone: Tone.success),
        if (rows != null && rows!.isEmpty)
          EmptyState(
            icon: Icons.local_shipping_outlined,
            title: tr('مفيش طرود معاك دلوقتي'),
            message: tr('لما تقبل عرض طرد هيظهر هنا بخطواته.'),
          ),
        for (final p in rows ?? <RiderParcel>[]) card(p),
      ],
    ),
  );
}

/// Why the Rider will not take the parcel. It owns its text field, which must outlive the closing animation.
class _RefuseDialog extends StatefulWidget {
  const _RefuseDialog();
  @override
  State<_RefuseDialog> createState() => _RefuseDialogState();
}

class _RefuseDialogState extends State<_RefuseDialog> {
  final field = TextEditingController();
  String reason = 'PROHIBITED';
  @override
  void dispose() {
    field.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(tr('ترفض الطرد؟')),
    content: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(tr('الطرد هيتلغي من غير فلوس، والراسل هيشوف السبب.')),
          RadioGroup<String>(
            groupValue: reason,
            onChanged: (v) => setState(() => reason = v ?? reason),
            child: Column(
              children: [
                for (final entry in parcelRefusalLabels.entries)
                  RadioListTile<String>(
                    value: entry.key,
                    title: Text(entry.value),
                    contentPadding: EdgeInsets.zero,
                  ),
              ],
            ),
          ),
          TextField(
            controller: field,
            maxLength: 300,
            buildCounter: lateCounter,
            decoration: InputDecoration(hintText: tr('تفاصيل (اختياري)')),
          ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(tr('رجوع')),
      ),
      FilledButton(
        onPressed: () => Navigator.pop(context, (
          reason,
          field.text.trim().isEmpty ? null : field.text.trim(),
        )),
        child: Text(tr('ارفض الطرد')),
      ),
    ],
  );
}

/// Why nobody took the parcel. It owns its text field, which must outlive the closing animation.
class _FailedDialog extends StatefulWidget {
  const _FailedDialog();
  @override
  State<_FailedDialog> createState() => _FailedDialogState();
}

class _FailedDialogState extends State<_FailedDialog> {
  final field = TextEditingController();
  @override
  void dispose() {
    field.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(tr('الطرد مش هيتسلّم؟')),
    content: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(tr('هترجّع الطرد للراسل على عنوان الاستلام. اكتب حصل إيه.')),
          const SizedBox(height: 8),
          TextField(
            controller: field,
            autofocus: true,
            maxLength: 500,
            buildCounter: lateCounter,
            decoration: InputDecoration(
              hintText: tr('مثلًا: محدش فتح والموبايل مقفول'),
            ),
          ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(tr('رجوع')),
      ),
      FilledButton(
        onPressed: () {
          final reason = field.text.trim();
          if (reason.isNotEmpty) Navigator.pop(context, reason);
        },
        child: Text(tr('رجّع الطرد')),
      ),
    ],
  );
}
