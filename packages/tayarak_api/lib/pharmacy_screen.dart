import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'chat_screen.dart';
import 'l10n.dart';
import 'pharmacy_invoice_screen.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// The pharmacies of the customer's region, each with «كلّم الصيدلية» (owner, 17 December 2026;
/// docs/production/PHARMACY_CHAT.md). A conversation only, and the screen says so; where invoices are open too (closed by
/// default, PHARMACY_INVOICES.md) the pharmacy's invoice is ordered from the cart, by its number or from the chat.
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
          settings: chatRouteSettings,
          builder: (_) => ChatScreen(
            api: widget.api,
            orderId: id,
            channel: pharmacyChatChannel,
            title: branch.name,
            place: branchNote(branch.name, branch.label),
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
    final items = rows?.items ?? const <PharmacyBranch>[];
    return Scaffold(
      appBar: tayarakBar(context, title: tr('صيدليات')),
      body: PageBody(
        onRefresh: load,
        children: [
          // Always first: how medicine is ordered here, or that it is not.
          if (rows?.invoicesOpen == true) ...[
            Hint(
              tr(
                'ابعت صورة الروشتة للصيدلية. هترد عليك بفاتورة فيها الأدوية والسعر، وتطلبها من السلة مع أي حاجة تانية.',
              ),
            ),
            InvoiceNumberBox(api: widget.api),
          ] else
            Notice(
              tr(
                'شراء الأدوية من التطبيق لسه مش متاح. تقدر تسأل الصيدلية وتبعتلها صورة، والمحادثة للأسئلة بس ومش طلب دوا.',
              ),
              tone: Tone.info,
            ),
          if (error != null) Notice(error!),
          if (busy) const LinearProgressIndicator(minHeight: 2),
          if (rows == null && error == null) const LoadingState(),
          if (rows != null && (!rows.open || rows.items.isEmpty))
            EmptyState(
              icon: Icons.local_pharmacy_outlined,
              title: rows.open
                  ? tr('مفيش صيدليات في منطقتك لسه')
                  : tr('محادثة الصيدليات لسه مش متاحة في منطقتك'),
            ),
          for (final (index, branch) in items.indexed) ...[
            if (index > 0) const Divider(height: 1),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const PicBox(
                    icon: Icons.local_pharmacy_outlined,
                    size: 64,
                    radius: 16,
                    fill: infoSoft,
                    color: infoInk,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                isolate(branch.name),
                                style: const TextStyle(
                                  fontSize: 15,
                                  height: 1.5,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            if (branch.unread > 0) ...[
                              const SizedBox(width: 8),
                              Badge.count(
                                count: branch.unread,
                                backgroundColor: tayarakRed,
                                textColor: Colors.white,
                              ),
                            ],
                          ],
                        ),
                        if (branchNote(branch.name, branch.label)
                            case final note?)
                          Text(
                            isolate(note),
                            style: const TextStyle(fontSize: 13.5),
                          ),
                        if (branch.address.isNotEmpty)
                          Text(
                            isolate(branch.address),
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 12.5,
                            ),
                          ),
                        const SizedBox(height: 6),
                        Align(
                          alignment: AlignmentDirectional.centerStart,
                          child: OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(48, 48),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 14,
                              ),
                            ),
                            onPressed: busy ? null : () => talk(branch),
                            icon: const Icon(
                              Icons.chat_bubble_outline_rounded,
                              size: 18,
                            ),
                            label: Text(
                              branch.conversationId == null
                                  ? rows?.invoicesOpen == true
                                        ? tr('ابعت الروشتة')
                                        : tr('كلّم الصيدلية')
                                  : tr('كمّل المحادثة'),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (rows != null && rows.open)
            Hint(
              rows.invoicesOpen
                  ? pharmacyInvoiceNotice(rows.retentionDays)
                  : pharmacyChatNotice(rows.retentionDays),
            ),
        ],
      ),
    );
  }
}
