import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'chat_screen.dart';
import 'returns_screen.dart';
import 'ui.dart';

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({
    super.key,
    required this.api,
    this.onOrder,
    this.onRoute,
  });
  final TayarakApi api;
  final Future<void> Function(BuildContext, String)? onOrder, onRoute;
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  List<Json> rows = [];
  String? before, error;
  bool busy = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          if ([401, 403, 404, 503].contains(e.status)) {
            rows = [];
            before = null;
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = 'تعذّر تحديث الإشعارات. حاول تاني.';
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

  Future<void> load({bool older = false}) => work(() async {
    final page = await widget.api.notifications(before: older ? before : null);
    if (!mounted) {
      return;
    }
    setState(() {
      rows = older
          ? [...rows, ...objects(page['items'])]
          : objects(page['items']);
      before = page['nextBefore'] as String?;
    });
  });
  String? resource(Json row) =>
      (row['resourceType'] ?? (row['kind'] == 'CHAT_MESSAGE' ? 'CHAT' : null))
          as String?;
  bool canOpen(Json row) => switch (resource(row)) {
    'CHAT' => true,
    'RIDER_RETURN' => widget.api.identity?.role == 'RIDER',
    'ORDER' => widget.onOrder != null,
    'RIDER_ROUTE' || 'RIDER_WORK' => widget.onRoute != null,
    _ => false,
  };
  Future<void> open(Json row) async {
    final id = text(row['orderId']);
    switch (resource(row)) {
      case 'ORDER':
        await widget.onOrder!(context, id);
      case 'RIDER_ROUTE' || 'RIDER_WORK':
        await widget.onRoute!(context, id);
      case final kind:
        await Navigator.push(
          context,
          MaterialPageRoute<void>(
            builder: (_) => kind == 'RIDER_RETURN'
                ? ReturnsScreen(api: widget.api)
                : ChatScreen(
                    api: widget.api,
                    orderId: id,
                    channel: text(row['channel']),
                    title: 'محادثة الإشعار',
                  ),
          ),
        );
    }
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('إشعارات الطلبات'),
      actions: [
        IconButton(
          tooltip: 'تحديث الإشعارات',
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: PageBody(
      children: [
        if (busy) const LinearProgressIndicator(semanticsLabel: 'جاري التحديث'),
        if (error != null) Notice(error!),
        if (rows.isNotEmpty)
          Text(
            'غير مقروء في الصفحات المعروضة: ${rows.where((row) => row['read'] != true).length}',
            style: const TextStyle(color: tayarakMuted),
          ),
        if (rows.isEmpty && !busy && error == null)
          const EmptyState(
            icon: Icons.notifications_none_rounded,
            title: 'مفيش إشعارات ظاهرة ليك دلوقتي.',
            message: 'أي تحديث على طلباتك هيظهر هنا.',
          ),
        for (final row in rows) card(row),
        if (before != null)
          TextButton(
            onPressed: busy ? null : () => load(older: true),
            child: const Text('إشعارات أقدم'),
          ),
        const Padding(
          padding: EdgeInsets.only(top: 12),
          child: Text(
            'إشعارات داخل التطبيق • SANDBOX. مش إشعارات دفع خارجية، ومفيش محتوى الرسالة أو عنوان العميل هنا.',
            style: TextStyle(color: tayarakMuted, fontSize: 13),
          ),
        ),
      ],
    ),
  );

  Widget card(Json row) {
    final read = row['read'] == true;
    return Card(
      color: read ? Colors.white : const Color(0xFFFFF6F4),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(switch (resource(row)) {
                  'CHAT' => Icons.chat_bubble_outline,
                  'RIDER_RETURN' => Icons.assignment_return_outlined,
                  _ => Icons.local_shipping_outlined,
                }, color: tayarakRed),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    text(row['title']),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
                const SizedBox(width: 8),
                StatusChip(
                  read ? 'مقروء' : 'غير مقروء',
                  tone: read ? Tone.neutral : Tone.danger,
                ),
              ],
            ),
            Wrap(
              alignment: WrapAlignment.end,
              children: [
                if (!read)
                  TextButton(
                    onPressed: busy
                        ? null
                        : () => work(() async {
                            await widget.api.readNotification(text(row['id']));
                            if (mounted) setState(() => row['read'] = true);
                          }),
                    child: const Text('تعليم الإشعار كمقروء'),
                  ),
                TextButton(
                  onPressed: busy || !canOpen(row) ? null : () => open(row),
                  child: Text(
                    row['kind'] == 'CHAT_MESSAGE'
                        ? 'فتح المحادثة المصرح بيها'
                        : 'فتح تحديث الطلب المصرح بيه',
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
