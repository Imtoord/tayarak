import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

/// The customer's own thread with a shop, kept across orders. It is how a pharmacy sends the invoice and how a
/// customer asks a shop anything. Contact details never travel through it: the service hides them and says so.
class ConversationScreen extends StatefulWidget {
  const ConversationScreen({
    super.key,
    required this.api,
    required this.vendorId,
    this.title,
  });
  final TayarakApi api;
  final String vendorId;
  final String? title;
  @override
  State<ConversationScreen> createState() => _ConversationScreenState();
}

class _ConversationScreenState extends State<ConversationScreen> {
  final draft = TextEditingController();
  Conversation? thread;
  List<ConversationMessage> messages = const [];
  String? error, notice;
  bool busy = false, opening = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => open());
  }

  @override
  void dispose() {
    draft.dispose();
    super.dispose();
  }

  Future<void> open() async {
    try {
      final value = await widget.api.openConversation(
        widget.vendorId,
        DateTime.now().microsecondsSinceEpoch.toString(),
      );
      if (!mounted) return;
      setState(() {
        thread = value;
        opening = false;
      });
      await load();
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          opening = false;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = tr('تعذّر الاتصال. جرّب تاني.');
          opening = false;
        });
      }
    }
  }

  Future<void> load() async {
    final current = thread;
    if (current == null) return;
    try {
      final value = await widget.api.conversationMessages(current.id);
      if (mounted) setState(() => messages = value);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('تعذّر الاتصال. جرّب تاني.'));
    }
  }

  Future<void> send() async {
    final current = thread;
    final body = draft.text.trim();
    if (current == null || body.isEmpty || busy) return;
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    try {
      final sent = await widget.api.sendConversationMessage(
        current.id,
        body,
        DateTime.now().microsecondsSinceEpoch.toString(),
      );
      if (!mounted) return;
      draft.clear();
      setState(() => notice = sent.hidden);
      await load();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('تعذّر الاتصال. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.title ?? thread?.shopName ?? tr('محل'))),
    body: PageBody(
      children: [
        if (opening) const LinearProgressIndicator(),
        if (error != null) Notice(error!, tone: Tone.danger),
        if (notice != null) Notice(notice!, tone: Tone.warning),
        if (!opening && messages.isEmpty)
          EmptyState(
            icon: Icons.chat_bubble_outline,
            title: tr('مفيش رسايل لسه'),
            message: tr('اكتب أول رسالة للمحل.'),
          ),
        for (final message in messages)
          Align(
            alignment: message.mine
                ? AlignmentDirectional.centerEnd
                : AlignmentDirectional.centerStart,
            child: Container(
              margin: const EdgeInsets.symmetric(vertical: 4),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              constraints: const BoxConstraints(maxWidth: 300),
              decoration: BoxDecoration(
                color: message.mine ? const Color(0xFFFDEEF1) : Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFECECF1)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(message.body, style: const TextStyle(height: 1.5)),
                  if (message.totalPiasters != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text(
                        tr('{total} جنيه', {
                          'total': (message.totalPiasters! / 100)
                              .toStringAsFixed(2),
                        }),
                        style: const TextStyle(fontWeight: FontWeight.w800),
                      ),
                    ),
                ],
              ),
            ),
          ),
        const SizedBox(height: 12),
        if (thread != null)
          Row(
            children: [
              Expanded(
                child: TextField(
                  key: const Key('conversation-draft'),
                  controller: draft,
                  enabled: !busy,
                  maxLength: 1000,
                  minLines: 1,
                  maxLines: 3,
                  decoration: InputDecoration(
                    labelText: tr('رسالتك'),
                    border: const OutlineInputBorder(),
                    counterText: '',
                  ),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: busy ? null : send,
                child: Text(tr('إرسال')),
              ),
            ],
          ),
        const SizedBox(height: 10),
        Text(
          tr('متبعتش بيانات طبية أو أرقام بطاقات. الرسايل مش إثبات دفع.'),
          style: const TextStyle(color: tayarakMuted, height: 1.5),
        ),
      ],
    ),
  );
}
