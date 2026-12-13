/// Help requests for customers and Riders: ask, read the answer, reply, close.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

(String, Tone) _state(SupportTicket ticket) => switch (ticket.status) {
  'OPEN' => (tr('مستني رد طيارك'), Tone.info),
  'WAITING' => (tr('طيارك رد عليك'), Tone.warning),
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
    appBar: AppBar(title: Text(tr('المساعدة')), actions: barActions(context)),
    body: PageBody(
      onRefresh: load,
      children: [
        FilledButton.icon(
          onPressed: () => open(SupportRequestScreen(api: widget.api)),
          icon: const Icon(Icons.support_agent),
          label: Text(tr('اطلب مساعدة')),
        ),
        const SizedBox(height: 8),
        ...notices(),
        if (rows?.isEmpty ?? false)
          EmptyState(
            icon: Icons.support_agent,
            title: tr('لسه ماطلبتش مساعدة'),
            message: tr('لو في مشكلة اكتبها، ورد طيارك هيظهر هنا.'),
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

  Widget tile(SupportTicket ticket) {
    final (label, tone) = _state(ticket);
    return Card(
      clipBehavior: Clip.antiAlias,
      color: ticket.unread ? const Color(0xFFFFF6F4) : null,
      child: InkWell(
        onTap: () =>
            open(SupportThreadScreen(api: widget.api, ticketId: ticket.id)),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                ticket.title,
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                ),
              ),
              Text(
                ticket.preview,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 10,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  StatusChip(
                    ticket.unread ? tr('رد جديد') : label,
                    tone: ticket.unread ? Tone.danger : tone,
                  ),
                  Text(
                    cairoMoment(ticket.lastMessageAt),
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class SupportRequestScreen extends StatefulWidget {
  const SupportRequestScreen({super.key, required this.api, this.orderId});
  final TayarakApi api;
  final String? orderId;
  @override
  State<SupportRequestScreen> createState() => _SupportRequestScreenState();
}

class _SupportRequestScreenState extends State<SupportRequestScreen>
    with _Work {
  final form = GlobalKey<FormState>(),
      message = TextEditingController(),
      outbox = _Outbox();
  late String topic = widget.orderId == null ? 'OTHER' : 'LATE';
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
    appBar: AppBar(title: Text(tr('اطلب مساعدة'))),
    body: Form(
      key: form,
      child: PageBody(
        children: [
          if (widget.orderId != null)
            Text(
              tr('عن طلب رقم {code}', {'code': orderCode(widget.orderId!)}),
              style: const TextStyle(color: tayarakMuted),
            ),
          Text(
            tr('المشكلة في إيه؟'),
            style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              for (final entry in supportTopics.entries)
                ChoiceChip(
                  label: Text(entry.value),
                  selected: topic == entry.key,
                  onSelected: busy
                      ? null
                      : (_) => setState(() => topic = entry.key),
                ),
            ],
          ),
          const SizedBox(height: 14),
          if (asksRegion && regions.length > 1) ...[
            DropdownButtonFormField<String>(
              initialValue: region,
              isExpanded: true,
              decoration: InputDecoration(labelText: tr('منطقتك')),
              items: [
                for (final row in regions)
                  DropdownMenuItem(value: row.id, child: Text(row.name)),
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
            minLines: 4,
            maxLines: 10,
            maxLength: 2000,
            decoration: InputDecoration(
              labelText: tr('احكيلنا اللي حصل'),
              helperText: tr('متكتبش كلمة مرور أو رقم بطاقة.'),
            ),
            validator: (value) => plainMessage(value ?? '').isEmpty
                ? tr('اكتب المشكلة في سطر على الأقل')
                : null,
          ),
          ...notices(),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: busy ? null : send,
            child: Text(busy ? tr('ثواني…') : tr('إرسال')),
          ),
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
      appBar: AppBar(
        title: Text(
          ticket == null
              ? tr('المساعدة')
              : tr('طلب مساعدة {code}', {'code': ticket.code}),
        ),
        actions: barActions(context, [
          IconButton(
            tooltip: tr('تحديث الرسايل'),
            onPressed: busy ? null : load,
            icon: const Icon(Icons.refresh),
          ),
        ]),
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          if (ticket != null) ...[
            Wrap(
              spacing: 10,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  ticket.title,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                StatusChip(_state(ticket).$1, tone: _state(ticket).$2),
              ],
            ),
            const SizedBox(height: 8),
            for (final message in thread!.messages) bubble(message),
            const SizedBox(height: 8),
            TextField(
              controller: reply,
              minLines: 2,
              maxLines: 8,
              maxLength: 2000,
              decoration: InputDecoration(
                labelText: ticket.status == 'RESOLVED'
                    ? tr('لسه في مشكلة؟ اكتب هنا')
                    : tr('ردك'),
              ),
            ),
          ],
          ...notices(),
          if (ticket != null) ...[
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

  Widget bubble(SupportMessage message) => Align(
    alignment: message.fromStaff
        ? AlignmentDirectional.centerStart
        : AlignmentDirectional.centerEnd,
    child: Container(
      constraints: const BoxConstraints(maxWidth: 520),
      margin: const EdgeInsets.symmetric(vertical: 5),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: message.fromStaff ? Colors.white : const Color(0xFFFFEFEA),
        border: Border.all(color: tayarakLine),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            message.fromStaff ? tr('طيارك') : tr('أنت'),
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
          ),
          Text(message.body),
          Text(
            cairoMoment(message.at),
            style: const TextStyle(color: tayarakMuted, fontSize: 12),
          ),
        ],
      ),
    ),
  );
}
