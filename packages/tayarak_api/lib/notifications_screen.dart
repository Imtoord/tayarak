import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'chat_screen.dart';
import 'push.dart';
import 'returns_screen.dart';
import 'ui.dart';

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({
    super.key,
    required this.api,
    this.onOrder,
    this.onRoute,
    this.onLiveOrder,
    this.onRide,
    this.first,
  });

  /// The push the person tapped: opened at once, over the list.
  final PushTarget? first;
  final TayarakApi api;
  final Future<void> Function(BuildContext, String)? onOrder, onRoute;

  /// Opens a real (not sandbox) order; without it [onOrder] opens every order.
  final Future<void> Function(BuildContext, String)? onLiveOrder;

  /// Opens a personal ride: the customer's own ride, or the Rider's rides. Without it a ride notice is only read.
  final Future<void> Function(BuildContext, String)? onRide;
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  List<Json> rows = [];
  String? before, error;
  bool busy = false, allowed = true;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => start());
  }

  Future<void> start() async {
    final target = widget.first;
    if (target != null && target.isChat) {
      // Straight to the conversation; the list is there on the way back.
      final id = target.noticeId;
      if (id != null &&
          (target.kind == 'CHAT_MESSAGE' ||
              target.kind == 'PHARMACY_CHAT_MESSAGE')) {
        unawaited(widget.api.readNotification(id).catchError((_) {}));
      }
      await Navigator.push(
        context,
        MaterialPageRoute<void>(
          settings: chatRouteSettings,
          builder: (_) => ChatScreen(
            api: widget.api,
            orderId: target.id,
            channel: target.channel!,
            title: tr('محادثة الإشعار'),
          ),
        ),
      );
    }
    final may = await PushNotices.allowed();
    if (!mounted) return;
    setState(() => allowed = may);
    await load();
    if (target == null || target.isChat || !mounted) return;
    final row = rows.where((row) => row['id'] == target.noticeId).firstOrNull;
    if (row != null && canOpen(row)) await open(row);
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
          error = tr('تعذّر تحديث الإشعارات. حاول تاني.');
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
    'CHAT' || 'PHARMACY_CHAT' => true,
    'RIDER_RETURN' => widget.api.identity?.role == 'RIDER',
    'ORDER' => widget.onOrder != null,
    'RIDER_ROUTE' || 'RIDER_WORK' => widget.onRoute != null,
    'RIDE' || 'RIDER_RIDE' => widget.onRide != null,
    _ => false,
  };
  Future<void> open(Json row) async {
    final id = text(row['orderId']);
    if (row['read'] != true) {
      // Opening it is reading it. A failure here must not hide the order.
      try {
        await widget.api.readNotification(text(row['id']));
      } on ApiException catch (_) {}
      if (!mounted) return;
    }
    switch (resource(row)) {
      case 'ORDER' when row['isSandbox'] == false && widget.onLiveOrder != null:
        await widget.onLiveOrder!(context, id);
      case 'ORDER':
        await widget.onOrder!(context, id);
      case 'RIDER_ROUTE' || 'RIDER_WORK':
        await widget.onRoute!(context, id);
      case 'RIDE' || 'RIDER_RIDE':
        await widget.onRide!(context, id);
      case final kind:
        await Navigator.push(
          context,
          MaterialPageRoute<void>(
            settings: kind == 'RIDER_RETURN' ? null : chatRouteSettings,
            builder: (_) => kind == 'RIDER_RETURN'
                ? ReturnsScreen(api: widget.api)
                : ChatScreen(
                    api: widget.api,
                    orderId: id,
                    channel: text(row['channel']),
                    title: tr('محادثة الإشعار'),
                  ),
          ),
        );
    }
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(tr('إشعارات الطلبات')),
      actions: [
        IconButton(
          tooltip: tr('تحديث الإشعارات'),
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: PageBody(
      children: [
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        if (error != null) Notice(error!),
        if (!allowed) ...[
          Notice(
            tr(
              'الإشعارات مقفولة من إعدادات الموبايل، فمش هيوصلك تنبيه لو حد بعتلك رسالة.',
            ),
          ),
          OutlinedButton.icon(
            onPressed: PushNotices.openSettings,
            icon: const Icon(Icons.notifications_active_outlined),
            label: Text(tr('افتح إعدادات الإشعارات')),
          ),
        ],
        if (rows.isNotEmpty)
          Text(switch (rows.where((row) => row['read'] != true).length) {
            0 => tr('قريت كل الإشعارات'),
            final count => tr('إشعارات جديدة: {count}', {'count': count}),
          }, style: const TextStyle(color: tayarakMuted)),
        if (rows.isEmpty && !busy && error == null)
          EmptyState(
            icon: Icons.notifications_none_rounded,
            title: tr('مفيش إشعارات دلوقتي'),
            message: tr('أي تحديث على طلباتك هيظهر هنا.'),
          ),
        for (final row in rows) card(row),
        if (before != null)
          TextButton(
            onPressed: busy ? null : () => load(older: true),
            child: Text(tr('إشعارات أقدم')),
          ),
      ],
    ),
  );

  Widget card(Json row) {
    final read = row['read'] == true;
    return Card(
      color: read ? Colors.white : tayarakCanvas,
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
                  'RIDE' || 'RIDER_RIDE' => Icons.two_wheeler,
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
                  read ? tr('اتقرا') : tr('جديد'),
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
                    child: Text(tr('قريته')),
                  ),
                TextButton(
                  onPressed: busy || !canOpen(row) ? null : () => open(row),
                  child: Text(
                    row['kind'] == 'CHAT_MESSAGE'
                        ? tr('افتح المحادثة')
                        : tr('افتح'),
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
