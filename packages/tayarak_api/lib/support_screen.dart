/// Help requests for customers and Riders: ask, read the answer, reply, close.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

(String, Tone) _state(SupportTicket ticket) => switch (ticket.status) {
  'OPEN' => (tr('مستني رد طيارك'), Tone.warning),
  'WAITING' => (tr('طيارك رد عليك'), Tone.success),
  _ => (tr('اتقفل'), Tone.neutral),
};

mixin _Work<T extends StatefulWidget> on State<T> {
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

/// One text is sent once: an unknown result keeps its key and its words.
class _Outbox {
  String? key, body;
  String hold(String value) {
    if (value != body) key = null;
    body = value;
    return key ??= mutationKey();
  }
}

class SupportScreen extends StatefulWidget {
  const SupportScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<SupportScreen> createState() => _SupportScreenState();
}

class _SupportScreenState extends State<SupportScreen> with _Work {
  List<SupportTicket>? rows;
  String? before;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load({bool older = false}) => work(() async {
    final page = await widget.api.supportTickets(before: older ? before : null);
    if (!mounted) return;
    setState(() {
      rows = [if (older) ...?rows, ...page.items];
      before = page.cursor;
    });
  });
  Future<void> open(Widget screen) async {
    await Navigator.push(
      context,
      MaterialPageRoute<void>(builder: (_) => screen),
    );
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: tayarakBar(context, title: tr('المساعدة')),
    bottomNavigationBar: BottomBar(
      child: FilledButton.icon(
        onPressed: () => open(SupportRequestScreen(api: widget.api)),
        icon: const Icon(Icons.add_rounded),
        label: Text(tr('اطلب مساعدة')),
      ),
    ),
    body: PageBody(
      onRefresh: load,
      children: [
        ...notices(),
        if (rows?.isEmpty ?? false)
          EmptyState(
            icon: Icons.headset_mic_outlined,
            title: tr('لسه ماطلبتش مساعدة'),
            message: tr('لو في مشكلة اكتبها، ورد طيارك هيظهر هنا.'),
          ),
        if (rows?.isNotEmpty ?? false)
          Hint(
            tr('لو في مشكلة اكتبها، ورد طيارك هيظهر هنا.'),
            icon: Icons.headset_mic_outlined,
          ),
        for (final ticket in rows ?? <SupportTicket>[]) tile(ticket),
        if (before != null)
          TextButton(
            onPressed: busy ? null : () => load(older: true),
            child: Text(tr('طلبات أقدم')),
          ),
      ],
    ),
  );

  /// One request: what it is about, when it last moved, its state, and a red line when طيارك answered.
  Widget tile(SupportTicket ticket) {
    final (label, tone) = _state(ticket);
    return Panel(
      onTap: () =>
          open(SupportThreadScreen(api: widget.api, ticketId: ticket.id)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // The state sits at the end of the title's line, and under it at a large text size.
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 10,
            runSpacing: 4,
            children: [
              Text(
                ticket.title,
                style: const TextStyle(
                  fontSize: 15,
                  height: 1.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
              StatusChip(label, tone: tone),
            ],
          ),
          if (ticket.preview.isNotEmpty)
            Text(
              ticket.preview,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 13.5),
            ),
          Text(
            cairoMoment(ticket.lastMessageAt),
            style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
          ),
          if (ticket.unread)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Row(
                children: [
                  const Icon(
                    Icons.mark_chat_unread_outlined,
                    size: 18,
                    color: tayarakDeepRed,
                  ),
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      tr('رد جديد'),
                      style: const TextStyle(
                        color: tayarakDeepRed,
                        fontSize: 13,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class SupportRequestScreen extends StatefulWidget {
  const SupportRequestScreen({
    super.key,
    required this.api,
    this.orderId,
    this.initialTopic,
    this.initialText,
  });
  final TayarakApi api;
  final String? orderId;

  /// The problem kind chosen when the form opens: a key of [supportTopics] (for example `PAYMENT`). An unknown
  /// name is ignored and the usual first choice stays.
  final String? initialTopic;

  /// Words already in the message box when the form opens; the person may change them before sending.
  final String? initialText;
  @override
  State<SupportRequestScreen> createState() => _SupportRequestScreenState();
}

class _SupportRequestScreenState extends State<SupportRequestScreen>
    with _Work {
  final form = GlobalKey<FormState>(), outbox = _Outbox();
  late final message = TextEditingController(text: widget.initialText);
  late String topic = supportTopics.containsKey(widget.initialTopic)
      ? widget.initialTopic!
      : widget.orderId == null
      ? 'OTHER'
      : 'LATE';
  List<Region> regions = [];
  String? region;

  /// Riders have one region. Customers may shop in several.
  bool get asksRegion =>
      widget.orderId == null && widget.api.identity?.role == 'CUSTOMER';
  @override
  void initState() {
    super.initState();
    if (asksRegion) {
      WidgetsBinding.instance.addPostFrameCallback((_) => loadRegions());
    }
  }

  Future<void> loadRegions() => work(() async {
    final found = await widget.api.regions();
    if (!mounted) return;
    setState(() {
      regions = found;
      if (found.length == 1) region = found.single.id;
    });
  });

  @override
  void dispose() {
    message.dispose();
    super.dispose();
  }

  Future<void> send() async {
    if (!form.currentState!.validate()) return;
    if (asksRegion && regions.isEmpty) await loadRegions();
    final body = plainMessage(message.text);
    await work(() async {
      final ticket = await widget.api.openSupport(
        topic: topic,
        message: body,
        orderId: widget.orderId,
        regionId: asksRegion ? region : null,
        key: outbox.hold('$topic|$region|$body'),
      );
      if (!mounted) return;
      await Navigator.pushReplacement(
        context,
        MaterialPageRoute<void>(
          builder: (_) =>
              SupportThreadScreen(api: widget.api, ticketId: ticket.id),
        ),
      );
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: tayarakBar(context, title: tr('اطلب مساعدة')),
    bottomNavigationBar: BottomBar(
      problem: error,
      child: FilledButton(
        onPressed: busy ? null : send,
        child: Text(busy ? tr('ثواني…') : tr('إرسال')),
      ),
    ),
    body: Form(
      key: form,
      child: PageBody(
        children: [
          GroupTitle(tr('المشكلة في إيه؟')),
          Wrap(
            spacing: 8,
            children: [
              for (final entry in supportTopics.entries)
                ChoicePill(
                  key: ValueKey('topic-${entry.key}'),
                  label: entry.value,
                  selected: topic == entry.key,
                  onTap: busy ? null : () => setState(() => topic = entry.key),
                ),
            ],
          ),
          if (widget.orderId != null)
            Hint(
              tr('عن طلب رقم {code}', {'code': orderCode(widget.orderId!)}),
              icon: Icons.receipt_long_outlined,
            ),
          const SizedBox(height: 10),
          if (asksRegion && regions.length > 1) ...[
            TayarakSelect<String>(
              initialValue: region,
              decoration: InputDecoration(labelText: tr('منطقتك')),
              options: [
                for (final row in regions) SelectOption(row.id, row.name),
              ],
              onChanged: busy
                  ? null
                  : (value) => setState(() => region = value),
              validator: (value) => value == null ? tr('اختار منطقتك') : null,
            ),
            const SizedBox(height: 14),
          ],
          TextFormField(
            controller: message,
            minLines: 5,
            maxLines: 10,
            maxLength: 2000,
            buildCounter: lateCounter,
            decoration: InputDecoration(
              labelText: tr('احكيلنا اللي حصل'),
              alignLabelWithHint: true,
            ),
            autovalidateMode: recheck,
            validator: (value) => plainMessage(value ?? '').isEmpty
                ? tr('اكتب المشكلة في سطر على الأقل')
                : null,
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              const Icon(Icons.lock_outline, size: 18, color: tayarakMuted),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  tr('متكتبش كلمة مرور أو رقم بطاقة.'),
                  style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        ],
      ),
    ),
  );
}

class SupportThreadScreen extends StatefulWidget {
  const SupportThreadScreen({
    super.key,
    required this.api,
    required this.ticketId,
  });
  final TayarakApi api;
  final String ticketId;
  @override
  State<SupportThreadScreen> createState() => _SupportThreadScreenState();
}

class _SupportThreadScreenState extends State<SupportThreadScreen>
    with _Work, WidgetsBindingObserver {
  final reply = TextEditingController(), outbox = _Outbox();
  SupportThread? thread;
  Timer? timer;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    poll();
  }

  /// Only while this screen is open and in front.
  void poll() {
    timer?.cancel();
    timer = Timer.periodic(const Duration(seconds: 20), (_) => quietly());
  }

  /// A background refresh must not disturb somebody who is typing.
  Future<void> quietly() async {
    if (busy) return;
    try {
      await fetch();
    } catch (_) {}
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) =>
      state == AppLifecycleState.resumed ? poll() : timer?.cancel();

  @override
  void dispose() {
    timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    reply.dispose();
    super.dispose();
  }

  Future<void> load() => work(fetch);
  Future<void> fetch() async {
    try {
      final next = await widget.api.supportTicket(widget.ticketId);
      if (mounted) setState(() => thread = next);
    } on ApiException catch (e) {
      // Nothing private stays on screen after access has ended.
      if (mounted && [401, 403, 404, 503].contains(e.status)) {
        setState(() => thread = null);
      }
      rethrow;
    }
  }

  Future<void> send() => work(() async {
    final body = plainMessage(reply.text);
    if (body.isEmpty) return;
    await widget.api.replySupport(widget.ticketId, body, outbox.hold(body));
    outbox.key = null;
    if (mounted) reply.clear();
    await fetch();
  });
  Future<void> close() => work(() async {
    await widget.api.resolveSupport(thread!.ticket);
    await fetch();
  });

  @override
  Widget build(BuildContext context) {
    final ticket = thread?.ticket;
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: ticket == null
            ? tr('المساعدة')
            : tr('طلب مساعدة {code}', {'code': ticket.code}),
        line: true,
        actions: [
          DiscButton(
            icon: Icons.refresh_rounded,
            tooltip: tr('تحديث الرسايل'),
            onPressed: busy ? null : load,
          ),
        ],
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          if (ticket != null) ...[
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 10,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  ticket.title,
                  style: const TextStyle(
                    fontSize: 16.5,
                    height: 1.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                StatusChip(_state(ticket).$1, tone: _state(ticket).$2),
              ],
            ),
            const SizedBox(height: 8),
            for (final message in thread!.messages) bubble(message),
            const SizedBox(height: 12),
            TextField(
              controller: reply,
              minLines: 2,
              maxLines: 8,
              maxLength: 2000,
              buildCounter: lateCounter,
              decoration: InputDecoration(
                labelText: ticket.status == 'RESOLVED'
                    ? tr('لسه في مشكلة؟ اكتب هنا')
                    : tr('ردك'),
                alignLabelWithHint: true,
              ),
            ),
          ],
          ...notices(),
          if (ticket != null) ...[
            const SizedBox(height: 12),
            FilledButton(
              onPressed: busy ? null : send,
              child: Text(tr('إرسال')),
            ),
            if (ticket.status != 'RESOLVED')
              TextButton(
                onPressed: busy ? null : close,
                child: Text(tr('المشكلة اتحلت، اقفل الطلب')),
              ),
          ],
        ],
      ),
    );
  }

  /// Mine in red at the start side, طيارك's in grey at the end side: the same as an order's conversation.
  Widget bubble(SupportMessage message) {
    final mine = !message.fromStaff;
    final ink = mine ? Colors.white : tayarakInk;
    const corner = Radius.circular(18), small = Radius.circular(6);
    return Align(
      alignment: mine
          ? AlignmentDirectional.centerStart
          : AlignmentDirectional.centerEnd,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 520),
        margin: EdgeInsetsDirectional.only(
          top: 4,
          bottom: 4,
          start: mine ? 0 : 36,
          end: mine ? 36 : 0,
        ),
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
        decoration: BoxDecoration(
          color: mine ? tayarakRed : tayarakCanvas,
          borderRadius: BorderRadiusDirectional.only(
            topStart: corner,
            topEnd: corner,
            bottomStart: mine ? small : corner,
            bottomEnd: mine ? corner : small,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              message.fromStaff ? tr('طيارك') : tr('أنت'),
              style: TextStyle(
                color: ink,
                fontWeight: FontWeight.w800,
                fontSize: 12.5,
              ),
            ),
            Text(message.body, style: TextStyle(color: ink, fontSize: 14.5)),
            Text(
              cairoMoment(message.at),
              style: TextStyle(
                color: mine ? Colors.white : tayarakMuted,
                fontSize: 11.5,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
