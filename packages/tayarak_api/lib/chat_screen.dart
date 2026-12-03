import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';

/// Explicit sandbox conversation. No background work or persistent drafts.
class ChatScreen extends StatefulWidget {
  const ChatScreen({
    super.key,
    required this.api,
    required this.orderId,
    required this.channel,
    required this.title,
  });
  final TayarakApi api;
  final String orderId, channel, title;
  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> with WidgetsBindingObserver {
  final draft = TextEditingController();
  List<Json> messages = [];
  Timer? timer;
  String? error, pendingKey, pendingText;
  int? before;
  int unread = 0;
  bool busy = false,
      closed = true,
      allowed = false,
      polling = false,
      foreground = true;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(load());
  }

  @override
  void dispose() {
    timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    draft.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    foreground = state == AppLifecycleState.resumed;
    timer?.cancel();
    if (foreground && polling) unawaited(load());
  }

  void schedule() {
    timer?.cancel();
    if (mounted && foreground && polling) {
      timer = Timer(
        Duration(seconds: error == null ? 15 : 60),
        () => unawaited(load()),
      );
    }
  }

  Future<void> load({bool older = false}) async {
    if (!mounted || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final page = await widget.api.chatHistory(
        widget.orderId,
        widget.channel,
        before: older ? before : null,
      );
      final rows = objects(page['items']);
      if (!mounted) return;
      setState(() {
        messages = older ? [...rows, ...messages] : rows;
        before = page['nextBefore'] as int?;
        closed = page['closed'] == true;
        allowed = page['isSandbox'] == true;
        unread = integer(page['unreadCount']);
      });
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          if ([401, 403, 404, 503].contains(e.status)) {
            messages = [];
            allowed = false;
            closed = true;
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = 'تعذّر تحميل الرسائل. جرّب التحديث.';
          allowed = false;
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
        schedule();
      }
    }
  }

  Future<void> report(String message) async {
    final reason = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'إيه المشكلة في الرسالة؟',
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
            ),
            for (final option in const [
              'كلام مسيء أو تهديد',
              'طلب فلوس أو بيانات خاصة',
              'إزعاج أو رسايل مكررة',
              'سبب تاني',
            ])
              ListTile(
                title: Text(option),
                onTap: () => Navigator.pop(context, option),
              ),
          ],
        ),
      ),
    );
    if (reason == null || !mounted) return;
    await safety(
      () => widget.api.reportChat(
        widget.orderId,
        widget.channel,
        message,
        reason,
      ),
    );
  }

  Future<void> send() async {
    if (busy || !allowed || closed) return;
    final message = pendingText ?? plainMessage(draft.text);
    if (message.isEmpty) return;
    pendingText = message;
    pendingKey ??= mutationKey();
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.api.sendChat(
        widget.orderId,
        widget.channel,
        message,
        pendingKey!,
      );
      if (!mounted) return;
      draft.clear();
      pendingText = null;
      pendingKey = null;
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          // A refused message was never stored, so it can be edited and sent again.
          if ([400, 409].contains(e.status)) {
            pendingText = null;
            pendingKey = null;
          }
          if ([401, 403, 404, 503].contains(e.status)) {
            messages = [];
            allowed = false;
            closed = true;
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error =
              'تعذّر تأكيد الإرسال. إعادة المحاولة بنفس الرسالة مش هتكررها.';
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
    if (mounted && pendingKey == null) await load();
  }

  Future<void> acknowledge() async {
    if (busy || messages.isEmpty || !allowed) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.api.readChat(
        widget.orderId,
        widget.channel,
        integer(messages.last['sequence']),
      );
      if (mounted) {
        setState(() {
          unread = 0;
        });
      }
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          if ([401, 403, 404, 503].contains(e.status)) {
            messages = [];
            allowed = false;
            closed = true;
          }
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }

  Future<void> safety(Future<void> Function() action) async {
    if (busy) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    var success = false;
    try {
      await action();
      success = true;
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          if ([401, 403, 404, 503].contains(e.status)) {
            messages = [];
            allowed = false;
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = 'تعذّر تأكيد الخطوة. حدّث البيانات قبل المحاولة.';
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
    if (mounted && success) {
      await load();
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(widget.title),
      actions: [
        IconButton(
          tooltip: 'تحديث الرسائل',
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Text(
          'SANDBOX • محادثة طلب تجريبي. متبعتش بيانات طبية أو أسرار دفع. الرسائل مش إثبات دفع أو تسليم.',
        ),
        SwitchListTile(
          title: const Text('تحديث كل ١٥ ثانية والشاشة مفتوحة'),
          value: polling,
          onChanged: (value) {
            setState(() {
              polling = value;
            });
            schedule();
          },
        ),
        if (busy) const LinearProgressIndicator(),
        if (allowed) Text('رسائل غير مقروءة: $unread'),
        if (allowed)
          Wrap(
            children: [
              TextButton(
                onPressed: busy
                    ? null
                    : () => safety(
                        () => widget.api.blockChat(
                          widget.orderId,
                          widget.channel,
                          true,
                        ),
                      ),
                child: const Text('حظر الإرسال في المحادثة'),
              ),
              TextButton(
                onPressed: busy
                    ? null
                    : () => safety(
                        () => widget.api.blockChat(
                          widget.orderId,
                          widget.channel,
                          false,
                        ),
                      ),
                child: const Text('إلغاء حظري للمحادثة'),
              ),
            ],
          ),
        if (error != null)
          Text(
            error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
            semanticsLabel: error,
          ),
        if (before != null)
          TextButton(
            onPressed: busy ? null : () => load(older: true),
            child: const Text('رسائل أقدم'),
          ),
        if (messages.isEmpty && !busy && allowed)
          const Text('لسه مفيش رسائل في المحادثة.'),
        for (final row in messages)
          Card(
            color: row['mine'] == true ? const Color(0xffffeded) : null,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    row['mine'] == true
                        ? 'أنت'
                        : row['senderRole'] == 'MERCHANT'
                        ? 'المحل'
                        : row['senderRole'] == 'RIDER'
                        ? 'المندوب'
                        : 'العميل',
                  ),
                  Text(text(row['body'])),
                  if (row['mine'] != true)
                    TextButton(
                      onPressed: busy ? null : () => report(text(row['id'])),
                      child: const Text('الإبلاغ عن الرسالة'),
                    ),
                  Text(
                    'توقيت القاهرة: ${text(row['createdAtCairo'])}',
                    style: const TextStyle(fontSize: 11),
                  ),
                ],
              ),
            ),
          ),
        if (allowed && messages.isNotEmpty)
          TextButton(
            onPressed: busy ? null : acknowledge,
            child: const Text('تأكيد قراءة الرسائل المعروضة'),
          ),
        if (allowed && closed)
          const Text('المحادثة مقفولة للإرسال. ده مش قرار استرداد أو تسوية.'),
        if (allowed && !closed) ...[
          TextField(
            controller: draft,
            enabled: !busy && pendingKey == null,
            maxLength: 1000,
            minLines: 1,
            maxLines: 4,
            decoration: const InputDecoration(labelText: 'رسالتك'),
          ),
          FilledButton(
            onPressed: busy ? null : send,
            child: Text(
              pendingKey == null ? 'إرسال' : 'إعادة تأكيد نفس الرسالة',
            ),
          ),
          if (pendingKey != null)
            const Text(
              'استنى نتيجة نفس الرسالة قبل كتابة رسالة جديدة. النص مش محفوظ بعد قفل الشاشة.',
            ),
        ],
      ],
    ),
  );
}
