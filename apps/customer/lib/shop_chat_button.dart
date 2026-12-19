import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'floating_cart.dart';

/// «اسأل المحل» on a shop page: questions and photos to the shop before ordering (owner, 18 December 2026;
/// docs/production/SHOP_CHAT.md). Shown only where staff opened shop chat for the region (SHOP_CHAT), so it takes no
/// room anywhere else. Kept in its own file so the shop page carries one line for it.
class ShopChatButton extends StatefulWidget {
  const ShopChatButton({
    super.key,
    required this.api,
    required this.branchId,
    required this.shopName,
  });
  final TayarakApi api;
  final String branchId, shopName;
  @override
  State<ShopChatButton> createState() => _ShopChatButtonState();
}

class _ShopChatButtonState extends State<ShopChatButton> {
  ShopChatStatus? status;
  bool busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final value = await widget.api.shopChat(widget.branchId);
      if (mounted) setState(() => status = value);
    } on ApiException catch (_) {
      // Closed, an older service, or no network: the page simply has no button.
      if (mounted) setState(() => status = null);
    }
  }

  Future<void> open() async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final id =
          status?.conversationId ??
          await widget.api.startPharmacyChat(widget.branchId);
      if (!mounted) return;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          // No floating cart over a conversation (it covered the quick replies on the emulator, 18 December 2026).
          settings: withoutFloatingCart,
          builder: (_) => ChatScreen(
            api: widget.api,
            orderId: id,
            channel: pharmacyChatChannel,
            shop: true,
            title: widget.shopName,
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
    final value = status;
    if (value == null || !value.open) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
              minimumSize: const Size.fromHeight(48),
            ),
            onPressed: busy ? null : open,
            icon: Badge(
              isLabelVisible: value.unread > 0,
              label: Text('${value.unread}'),
              child: const Icon(Icons.chat_bubble_outline),
            ),
            label: Text(tr('اسأل المحل')),
          ),
          Text(
            tr('اسأل المحل قبل ما تطلب، وابعت صورة لو محتاج'),
            textAlign: TextAlign.center,
            style: const TextStyle(color: tayarakMuted, fontSize: 13),
          ),
          if (error != null)
            Text(error!, style: const TextStyle(color: errorInk)),
        ],
      ),
    );
  }
}
