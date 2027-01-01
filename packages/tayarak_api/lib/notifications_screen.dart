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
    this.onAnything,
    this.onDoctorBooking,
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

  /// Opens an «اطلب أي حاجة» request. Without it such a notice is only read.
  final Future<void> Function(BuildContext, String)? onAnything;

  /// Opens a doctor's turn. Without it such a notice is only read.
  final Future<void> Function(BuildContext, String)? onDoctorBooking;
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  List<Json> rows = [];
  String? before, error;
  bool busy = false, allowed = true;

  /// One notice at a time: from the tap until the page it opened closes again.
  bool opening = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => start());
  }

  Future<void> start() async {
    final target = widget.first;
    final direct = target == null
        ? null
        : target.isAnything
        ? widget.onAnything
        : target.isDoctorBooking
        ? widget.onDoctorBooking
        : null;
    if (target != null && (target.isChat || direct != null)) {
      // Straight to the conversation, the request or the turn; the list is there on the way back.
      final id = target.noticeId;
      if (id != null) {
        unawaited(widget.api.readNotification(id).catchError((_) {}));
      }
      if (direct != null) {
        await direct(context, target.id);
      } else {
        await openChat(target.id, target.channel!);
      }
    }
    final may = await PushNotices.allowed();
    if (!mounted) return;
    setState(() => allowed = may);
    await load();
    if (target == null || target.isChat || direct != null || !mounted) return;
    final row = rows.where((row) => row['id'] == target.noticeId).firstOrNull;
    if (row != null && canOpen(row)) await open(row);
  }

  Future<void> openChat(String order, String channel) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      settings: chatRouteSettings,
      builder: (_) => ChatScreen(
        api: widget.api,
        orderId: order,
        channel: channel,
        title: tr('محادثة الإشعار'),
      ),
    ),
  );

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
    final items = objects(page['items']);
    setState(() {
      if (older) {
        rows = [...rows, ...items];
        before = page['nextBefore'] as String?;
      } else {
        // The newest page: the older notices already on the screen stay under it, as in a conversation.
        final next = page['nextBefore'] as String?;
        final last = next == null || items.isEmpty
            ? -1
            : rows.indexWhere((row) => row['id'] == items.last['id']);
        final kept = last < 0 ? <Json>[] : rows.sublist(last + 1);
        rows = [...items, ...kept];
        if (kept.isEmpty) before = next;
      }
    });
  });
  String? resource(Json row) => switch (row['resourceType']) {
    // A message of a request opens its conversation; the other notices open the request.
    'ANYTHING' when row['kind'] == 'ANYTHING_CHAT_MESSAGE' => 'CHAT',
    final String type => type,
    _ => row['kind'] == 'CHAT_MESSAGE' ? 'CHAT' : null,
  };
  bool canOpen(Json row) => switch (resource(row)) {
    'CHAT' || 'PHARMACY_CHAT' => true,
    'RIDER_RETURN' => widget.api.identity?.role == 'RIDER',
    'ORDER' => widget.onOrder != null,
    'RIDER_ROUTE' || 'RIDER_WORK' => widget.onRoute != null,
    'RIDE' || 'RIDER_RIDE' => widget.onRide != null,
    'ANYTHING' => widget.onAnything != null,
    'CLINIC' =>
      widget.onDoctorBooking != null && row['doctorBookingId'] != null,
    _ => false,
  };
  Future<void> open(Json row) async {
    if (opening) return;
    setState(() => opening = true);
    try {
      await _open(row);
    } finally {
      if (mounted) setState(() => opening = false);
    }
    if (mounted) await load();
  }

  Future<void> _open(Json row) async {
    // An «اطلب أي حاجة» notice names its request, never an order.
    final request = row['anythingOrderId'];
    final id = text(request ?? row['doctorBookingId'] ?? row['orderId']);
    if (row['read'] != true) {
      // Opening it is reading it. A failure here must not hide the order.
      try {
        await widget.api.readNotification(text(row['id']));
        row['read'] = true;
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
      case 'ANYTHING':
        await widget.onAnything!(context, id);
      case 'CLINIC':
        await widget.onDoctorBooking!(context, id);
      case 'RIDER_RETURN':
        await Navigator.push(
          context,
          MaterialPageRoute<void>(
            builder: (_) => ReturnsScreen(api: widget.api),
          ),
        );
      default:
        await openChat(
          id,
          request == null ? text(row['channel']) : anythingChatChannel,
        );
    }
  }

  List<Json> get unread => rows.where((row) => row['read'] != true).toList();

  /// «قريت الكل»: every new notice on screen, one after another. The service reads one notice at a time.
  Future<void> readAll() => work(() async {
    for (final row in unread) {
      await widget.api.readNotification(text(row['id']));
      if (!mounted) return;
      setState(() => row['read'] = true);
    }
  });

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: tayarakBar(
      context,
      title: tr('الإشعارات'),
      actions: [
        DiscButton(
          icon: Icons.refresh_rounded,
          tooltip: tr('تحديث الإشعارات'),
          onPressed: busy ? null : load,
        ),
      ],
    ),
    body: PageBody(
      onRefresh: load,
      children: [
        if (busy || opening)
          LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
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
          const SizedBox(height: 8),
        ],
        if (rows.isNotEmpty)
          // The count and «قريت الكل» share a line, and fall on two at a large text size.
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Text(
                  switch (unread.length) {
                    0 => tr('قريت كل الإشعارات'),
                    final count => tr('إشعارات جديدة: {count}', {
                      'count': count,
                    }),
                  },
                  style: const TextStyle(
                    color: tayarakMuted,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (unread.isNotEmpty)
                TextButton(
                  key: const ValueKey('read-all'),
                  onPressed: busy ? null : readAll,
                  child: Text(tr('قريت الكل')),
                ),
            ],
          ),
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

  /// One notice: a new one has a soft red tint and a red dot. A tap opens what it is about (and reads it).
  Widget card(Json row) {
    final read = row['read'] == true, opens = canOpen(row);
    final at = DateTime.tryParse('${row['createdAt'] ?? ''}');
    final (icon, ink, fill) = switch (resource(row)) {
      'CHAT' ||
      'PHARMACY_CHAT' => (Icons.chat_bubble_outline_rounded, infoInk, infoSoft),
      'RIDER_RETURN' => (
        Icons.assignment_return_outlined,
        warningInk,
        tayarakGoldSoft,
      ),
      'RIDE' || 'RIDER_RIDE' => (Icons.two_wheeler, successInk, successSoft),
      'ANYTHING' => (
        Icons.shopping_basket_outlined,
        warningInk,
        tayarakGoldSoft,
      ),
      'CLINIC' => (Icons.medical_services_outlined, infoInk, infoSoft),
      _ => (Icons.delivery_dining_outlined, tayarakDeepRed, tayarakRedSoft),
    };
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Material(
        key: ValueKey('notice-${row['id']}'),
        color: read
            ? tayarakSurface
            : Color.alphaBlend(
                tayarakRedSoft.withValues(alpha: 0.5),
                tayarakSurface,
              ),
        borderRadius: BorderRadius.circular(14),
        clipBehavior: Clip.antiAlias,
        child: MergeSemantics(
          child: Semantics(
            button: opens,
            hint: !opens
                ? null
                : '${row['kind']}'.endsWith('CHAT_MESSAGE')
                ? tr('افتح المحادثة')
                : tr('افتح'),
            child: InkWell(
              onTap: busy || opening || !opens ? null : () => open(row),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 64),
                child: Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(10, 10, 12, 10),
                  child: Row(
                    children: [
                      PicBox(
                        icon: icon,
                        size: 44,
                        radius: 13,
                        fill: read ? tayarakCanvas : fill,
                        color: read ? tayarakMuted : ink,
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              // The service writes titles in Arabic; the English ones are in l10n/en_d.dart.
                              tr(text(row['title'])),
                              style: TextStyle(
                                fontSize: 14.5,
                                height: 1.5,
                                fontWeight: read
                                    ? FontWeight.w600
                                    : FontWeight.w800,
                              ),
                            ),
                            if (at != null)
                              Text(
                                // Whose turn it is stands here only, never on the phone's own alert.
                                switch (row['personName']) {
                                  final String name =>
                                    '${isolate(name)} • ${cairoMoment(at)}',
                                  _ => cairoMoment(at),
                                },
                                style: const TextStyle(
                                  color: tayarakMuted,
                                  fontSize: 12.5,
                                  height: 1.5,
                                ),
                              ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 10),
                      Semantics(
                        label: read ? tr('اتقرا') : tr('جديد'),
                        child: read
                            ? const SizedBox(width: 10)
                            : Container(
                                key: ValueKey('unread-${row['id']}'),
                                width: 10,
                                height: 10,
                                decoration: const BoxDecoration(
                                  color: tayarakRed,
                                  shape: BoxShape.circle,
                                ),
                              ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
