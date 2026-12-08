import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart' show serverMoment;

/// A conversation about one order. It refreshes only while it is open and in
/// front, and keeps no drafts.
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
  bool busy = false, closed = true, allowed = false, foreground = true;

  /// This person stopped messages in this conversation (only the matching button is shown).
  bool blocked = false;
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
    if (foreground) unawaited(load(quiet: true));
  }

  void schedule() {
    timer?.cancel();
    if (mounted && foreground) {
      timer = Timer(
        Duration(seconds: error == null ? 15 : 60),
        () => unawaited(load(quiet: true)),
      );
    }
  }

  Future<void> load({bool older = false, bool quiet = false}) async {
    if (!mounted || busy) return schedule();
    // A background refresh must not disturb somebody who is typing.
    if (!quiet) {
      setState(() {
        busy = true;
        error = null;
      });
    }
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
        blocked = page['blocked'] == true;
        // The server answered, so this person may use this conversation (sandbox or real order).
        allowed = true;
        unread = integer(page['unreadCount']);
        error = null;
      });
      // What is on the screen has been seen.
      if (unread > 0 && foreground && messages.isNotEmpty) {
        await widget.api.readChat(
          widget.orderId,
          widget.channel,
          integer(messages.last['sequence']),
        );
        unread = 0;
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
    } catch (_) {
      if (mounted) {
        setState(() {
          error = tr('تعذّر تحميل الرسائل. جرّب التحديث.');
          allowed = false;
        });
      }
    } finally {
      if (mounted) {
        if (!quiet) setState(() => busy = false);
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
            Text(
              tr('إيه المشكلة في الرسالة؟'),
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
            ),
            // The reason is sent in Arabic, as the support team reads it;
            // only the list is shown translated.
            for (final (sent, shown) in [
              (keepArabic('كلام مسيء أو تهديد'), tr('كلام مسيء أو تهديد')),
              (
                keepArabic('طلب فلوس أو بيانات خاصة'),
                tr('طلب فلوس أو بيانات خاصة'),
              ),
              (keepArabic('إزعاج أو رسايل مكررة'), tr('إزعاج أو رسايل مكررة')),
              (keepArabic('سبب تاني'), tr('سبب تاني')),
            ])
              ListTile(
                title: Text(shown),
                onTap: () => Navigator.pop(context, sent),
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
          error = tr(
            'تعذّر تأكيد الإرسال. إعادة المحاولة بنفس الرسالة مش هتكررها.',
          );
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
          error = tr('تعذّر تأكيد الخطوة. حدّث البيانات قبل المحاولة.');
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
          tooltip: tr('تحديث الرسائل'),
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(
          tr(
            'متبعتش بيانات طبية أو أرقام بطاقات. الرسايل مش إثبات دفع أو تسليم.',
          ),
        ),
        if (busy) const LinearProgressIndicator(),
        if (allowed)
          Wrap(
            children: [
              if (!blocked)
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
                  child: Text(tr('وقّف الرسايل')),
                ),
              if (blocked)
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
                  child: Text(tr('رجّع الرسايل')),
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
            child: Text(tr('رسائل أقدم')),
          ),
        if (messages.isEmpty && !busy && allowed) Text(tr('لسه مفيش رسايل.')),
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
                        ? tr('أنت')
                        : row['senderRole'] == 'MERCHANT'
                        ? tr('المحل')
                        : row['senderRole'] == 'RIDER'
                        ? tr('المندوب')
                        : tr('العميل'),
                  ),
                  Text(text(row['body'])),
                  if (row['mine'] != true)
                    TextButton(
                      onPressed: busy ? null : () => report(text(row['id'])),
                      child: Text(tr('الإبلاغ عن الرسالة')),
                    ),
                  Text(
                    serverMoment(row['createdAt'], text(row['createdAtCairo'])),
                    style: const TextStyle(fontSize: 11),
                  ),
                ],
              ),
            ),
          ),
        if (allowed && closed)
          Text(tr('المحادثة مقفولة دلوقتي. لو محتاج حاجة، كلّم المساعدة.')),
        if (allowed && !closed) ...[
          TextField(
            controller: draft,
            enabled: !busy && pendingKey == null,
            maxLength: 1000,
            minLines: 1,
            maxLines: 4,
            decoration: InputDecoration(labelText: tr('رسالتك')),
          ),
          FilledButton(
            onPressed: busy ? null : send,
            child: Text(
              pendingKey == null ? tr('إرسال') : tr('ابعت نفس الرسالة تاني'),
            ),
          ),
          if (pendingKey != null)
            Text(tr('مش متأكدين إن الرسالة وصلت. ابعتها تاني ومش هتتكرر.')),
        ],
      ],
    ),
  );
}
