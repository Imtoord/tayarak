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
    this.builder,
  });
  final TayarakApi api;
  final String branchId, shopName;

  /// Places the «اسأل المحل» cell in the page's own layout (the shop's info strip); [chat] is null while shop chat
  /// is closed. Without it the cell stands alone.
  final Widget Function(BuildContext context, Widget? chat)? builder;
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
    final cell = value == null || !value.open
        ? null
        : Semantics(
            button: true,
            label: [
              tr('اسأل المحل'),
              tr('اسأل المحل قبل ما تطلب، وابعت صورة لو محتاج'),
              if (value.unread > 0) tr('{n} رسالة جديدة', {'n': value.unread}),
              ?error,
            ].join(tr('، ')),
            excludeSemantics: true,
            onTap: busy ? null : open,
            child: InkWell(
              onTap: busy ? null : open,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 56),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 10,
                  ),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Badge(
                        isLabelVisible: value.unread > 0,
                        label: Text('${value.unread}'),
                        child: const Icon(
                          Icons.chat_bubble_outline,
                          color: tayarakRed,
                          size: 22,
                        ),
                      ),
                      Text(
                        tr('اسأل المحل'),
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 12.5,
                        ),
                      ),
                      if (error != null)
                        Text(
                          error!,
                          textAlign: TextAlign.center,
                          style: const TextStyle(color: errorInk, fontSize: 12),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          );
    if (widget.builder case final place?) return place(context, cell);
    return cell ?? const SizedBox.shrink();
  }
}
