import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'chat_screen.dart';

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
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Text(
          'إشعارات داخل التطبيق • SANDBOX. مش إشعارات دفع خارجية، ومفيش محتوى الرسالة أو عنوان العميل هنا.',
        ),
        if (busy) const LinearProgressIndicator(),
        if (error != null)
          Text(
            error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        Text(
          'غير مقروء في الصفحات المعروضة: ${rows.where((row) => row['read'] != true).length}',
        ),
        if (rows.isEmpty && !busy && error == null)
          const Text('مفيش إشعارات ظاهرة ليك دلوقتي.'),
        for (final row in rows)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(text(row['title'])),
                  Text(row['read'] == true ? 'مقروء' : 'غير مقروء'),
                  TextButton(
                    onPressed: busy || !canOpen(row)
                        ? null
                        : () async {
                            final resource =
                                row['resourceType'] ??
                                (row['kind'] == 'CHAT_MESSAGE' ? 'CHAT' : null);
                            if (resource == 'ORDER') {
                              await widget.onOrder!(
                                context,
                                text(row['orderId']),
                              );
                            } else if ((resource == 'RIDER_ROUTE' ||
                                resource == 'RIDER_WORK')) {
                              await widget.onRoute!(
                                context,
                                text(row['orderId']),
                              );
                            } else {
                              await Navigator.push(
                                context,
                                MaterialPageRoute<void>(
                                  builder: (_) => ChatScreen(
                                    api: widget.api,
                                    orderId: text(row['orderId']),
                                    channel: text(row['channel']),
                                    title: 'محادثة الإشعار',
                                  ),
                                ),
                              );
                            }
                            if (mounted) {
                              await load();
                            }
                          },
                    child: Text(
                      row['kind'] == 'CHAT_MESSAGE'
                          ? 'فتح المحادثة المصرح بيها'
                          : 'فتح تحديث الطلب المصرح بيه',
                    ),
                  ),
                  if (row['read'] != true)
                    TextButton(
                      onPressed: busy
                          ? null
                          : () => work(() async {
                              await widget.api.readNotification(
                                text(row['id']),
                              );
                              if (mounted) {
                                setState(() {
                                  row['read'] = true;
                                });
                              }
                            }),
                      child: const Text('تعليم الإشعار كمقروء'),
                    ),
                ],
              ),
            ),
          ),
        if (before != null)
          TextButton(
            onPressed: busy ? null : () => load(older: true),
            child: const Text('إشعارات أقدم'),
          ),
      ],
    ),
  );
  bool canOpen(Json row) {
    final resource =
        row['resourceType'] ?? (row['kind'] == 'CHAT_MESSAGE' ? 'CHAT' : null);
    return resource == 'CHAT' ||
        resource == 'ORDER' && widget.onOrder != null ||
        (resource == 'RIDER_ROUTE' || resource == 'RIDER_WORK') &&
            widget.onRoute != null;
  }
}
