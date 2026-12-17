import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'chat_screen.dart';
import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// The pharmacies of the customer's region, each with «كلّم الصيدلية» (owner, 17 December 2026;
/// docs/production/PHARMACY_CHAT.md). A conversation only: buying medicine stays off, and the screen says so.
class PharmacyListScreen extends StatefulWidget {
  const PharmacyListScreen({
    super.key,
    required this.api,
    required this.regionId,
    this.first,
  });
  final TayarakApi api;
  final String regionId;

  /// The list already read by the caller (it decided the screen opens); null reads it here.
  final PharmacyList? first;
  @override
  State<PharmacyListScreen> createState() => _PharmacyListScreenState();
}

class _PharmacyListScreenState extends State<PharmacyListScreen> {
  late PharmacyList? list = widget.first;
  String? error;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    if (list == null) unawaited(load());
  }

  Future<void> load() async {
    try {
      final next = await widget.api.pharmacies(widget.regionId);
      if (mounted) {
        setState(() {
          list = next;
          error = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  /// Opens (and the first time makes) the conversation with this pharmacy.
  Future<void> talk(PharmacyBranch branch) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final id =
          branch.conversationId ??
          await widget.api.startPharmacyChat(branch.branchId);
      if (!mounted) return;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => ChatScreen(
            api: widget.api,
            orderId: id,
            channel: pharmacyChatChannel,
            title: branch.label.isEmpty
                ? branch.name
                : '${branch.name} • ${branch.label}',
          ),
        ),
      );
      await load();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final rows = list;
    return Scaffold(
      appBar: AppBar(title: Text(tr('صيدليات'))),
      body: PageBody(
        onRefresh: load,
        children: [
          Notice(
            tr(
              'شراء الأدوية من التطبيق لسه مش متاح. تقدر تسأل الصيدلية وتبعتلها صورة، والمحادثة للأسئلة بس ومش طلب دوا.',
            ),
            tone: Tone.info,
          ),
          if (error != null) Notice(error!),
          if (busy) const LinearProgressIndicator(minHeight: 2),
          if (rows == null && error == null)
            const Center(child: CircularProgressIndicator()),
          if (rows != null && (!rows.open || rows.items.isEmpty))
            EmptyState(
              icon: Icons.local_pharmacy_outlined,
              title: rows.open
                  ? tr('مفيش صيدليات في منطقتك لسه')
                  : tr('محادثة الصيدليات لسه مش متاحة في منطقتك'),
            ),
          for (final branch in rows?.items ?? const <PharmacyBranch>[])
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.local_pharmacy_outlined),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            isolate(branch.name),
                            style: const TextStyle(
                              fontWeight: FontWeight.w900,
                              fontSize: 16,
                            ),
                          ),
                        ),
                        if (branch.unread > 0)
                          Badge.count(
                            count: branch.unread,
                            backgroundColor: tayarakRed,
                            textColor: Colors.white,
                          ),
                      ],
                    ),
                    if (branch.label.isNotEmpty) Text(isolate(branch.label)),
                    if (branch.address.isNotEmpty)
                      Text(
                        isolate(branch.address),
                        style: const TextStyle(color: tayarakMuted),
                      ),
                    const SizedBox(height: 8),
                    FilledButton.icon(
                      onPressed: busy ? null : () => talk(branch),
                      icon: const Icon(Icons.chat_bubble_outline),
                      label: Text(
                        branch.conversationId == null
                            ? tr('كلّم الصيدلية')
                            : tr('كمّل المحادثة'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          if (rows != null && rows.open)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                pharmacyChatNotice(rows.retentionDays),
                style: const TextStyle(color: tayarakMuted),
              ),
            ),
        ],
      ),
    );
  }
}
