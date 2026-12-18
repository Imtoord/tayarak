import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'photo.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// Who is on each side of an order conversation, from its channel.
enum ChatParty { customer, rider, shop }

/// The two parties of a channel: `rider` and an order-anything request's
/// [anythingChatChannel] are customer ↔ Rider, `rs-…` is Rider ↔ shop,
/// anything else (a shop order id) is customer ↔ shop.
(ChatParty, ChatParty) chatParties(String channel) =>
    channel == 'rider' || channel == anythingChatChannel
    ? (ChatParty.customer, ChatParty.rider)
    : channel.startsWith('rs-')
    ? (ChatParty.rider, ChatParty.shop)
    : (ChatParty.customer, ChatParty.shop);

ChatParty? partyOfRole(String? role) => switch (role) {
  'CUSTOMER' => ChatParty.customer,
  'RIDER' => ChatParty.rider,
  'MERCHANT' => ChatParty.shop,
  _ => null,
};

/// The other side of [channel] for somebody with [role].
ChatParty peerOf(String channel, String? role) {
  final (a, b) = chatParties(channel);
  return (partyOfRole(role) ?? a) == a ? b : a;
}

/// In a pharmacy conversation ([pharmacyChatChannel]) the shop side is the pharmacy.
IconData partyIcon(ChatParty party, [String? channel]) => switch (party) {
  ChatParty.customer => Icons.home_outlined,
  ChatParty.rider => Icons.two_wheeler,
  ChatParty.shop when channel == pharmacyChatChannel =>
    Icons.local_pharmacy_outlined,
  ChatParty.shop => Icons.storefront_outlined,
};

String partyName(ChatParty party, [String? channel]) => switch (party) {
  ChatParty.customer => tr('العميل'),
  ChatParty.rider => tr('المندوب'),
  ChatParty.shop when channel == pharmacyChatChannel => tr('الصيدلية'),
  ChatParty.shop => tr('المحل'),
};

/// The line under a conversation with a shop before an order (owner, 18 December 2026).
String shopChatNotice(int days) => tr(
  'المحادثة دي للأسئلة قبل الطلب. الطلب والدفع من التطبيق بس. الرسايل والصور بتتمسح بعد {days} يوم.',
  {'days': days},
);

/// The line under a pharmacy conversation: questions only, never a medicine order (owner, 17 December 2026).
String pharmacyChatNotice(int days) => tr(
  'المحادثة دي للأسئلة بس، ومش طلب دوا: مفيش بيع أو حجز أو دفع من هنا. الرسايل والصور بتتمسح بعد {days} يوم.',
  {'days': days},
);

/// Short replies people send most, by who is writing to whom.
List<String> quickReplies(ChatParty me, ChatParty peer, [String? channel]) =>
    switch ((me, peer)) {
      // A pharmacy conversation: questions, not an order.
      (ChatParty.customer, ChatParty.shop)
          when channel == pharmacyChatChannel =>
        [tr('الدوا ده متوفر عندكم؟'), tr('في بديل للدوا ده؟')],
      (ChatParty.shop, ChatParty.customer)
          when channel == pharmacyChatChannel =>
        [tr('أيوه متوفر عندنا'), tr('مش متوفر دلوقتي')],
      // A shop before an order: availability, and a picture of the thing.
      (ChatParty.customer, ChatParty.shop) when channel == shopChatChannel => [
        tr('ده متوفر عندكم؟'),
        tr('ممكن صورة للمنتج؟'),
      ],
      (ChatParty.shop, ChatParty.customer) when channel == shopChatChannel => [
        tr('أيوه متوفر'),
        tr('مش متوفر دلوقتي'),
      ],
      (ChatParty.customer, ChatParty.rider) => [
        tr('أنا مستني تحت'),
        tr('كلّمني لما توصل'),
        tr('العنوان مظبوط في الطلب'),
      ],
      (ChatParty.rider, ChatParty.customer) => [
        tr('أنا في الطريق'),
        tr('أنا قدام الباب'),
        tr('هتأخر 5 دقايق'),
      ],
      (ChatParty.rider, ChatParty.shop) => [
        tr('أنا وصلت الفرع'),
        tr('الطلب جاهز؟'),
        tr('هوصل كمان 5 دقايق'),
      ],
      (ChatParty.customer, ChatParty.shop) => [
        tr('ممكن أعدّل الطلب؟'),
        tr('الطلب هيجهز إمتى؟'),
      ],
      _ => const [],
    };

/// The title of an order-anything conversation, for the side not reading it.
String anythingChatTitle(ChatParty peer, String code) =>
    tr('{peer} • اطلب أي حاجة {code}', {'peer': partyName(peer), 'code': code});

/// The server's Cairo label is "date, time"; the date heads each day.
(String, String) splitCairo(String label) {
  final at = label.indexOf(RegExp('[,\u060C]'));
  if (at < 0) return ('', label.trim());
  return (label.substring(0, at).trim(), label.substring(at + 1).trim());
}

/// A conversation about one order. It refreshes only while it is open and in
/// front, and keeps no drafts.

/// Every chat page is pushed with these settings, so an app can keep its floating buttons off the chat's composer
/// and quick replies (QA 2026-12-17: the customer's floating cart covered them).
const chatRouteSettings = RouteSettings(name: 'tayarak-chat');

class ChatScreen extends StatefulWidget {
  const ChatScreen({
    super.key,
    required this.api,
    required this.orderId,
    required this.channel,
    required this.title,
    this.shop = false,
  });
  final TayarakApi api;
  final String orderId, channel, title;

  /// A conversation with a shop that is not a pharmacy, known before the service says so (the page shows it at once).
  final bool shop;

  static final _open = <String>[];

  /// Whether this conversation is the one on the screen now.
  static bool isOpen(String orderId, String channel) =>
      _open.isNotEmpty && _open.last == '$orderId/$channel';
  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> with WidgetsBindingObserver {
  final draft = TextEditingController();
  List<Json> messages = [];
  Timer? timer;
  String? error, pendingKey, pendingText;

  /// A picture whose sending has no known result yet.
  List<int>? pendingPhoto;
  int? before;
  int unread = 0, peerRead = 0;
  bool busy = false, closed = true, allowed = false, foreground = true;
  bool held = false, moderated = false, staffCanRead = false;

  /// How long a pharmacy conversation keeps its messages (the service says; 30 days by default).
  int retentionDays = 30;

  /// `SHOP` for a shop that is not a pharmacy (the service's `kind`).
  late String? kind = widget.shop ? 'SHOP' : null;

  /// How the conversation looks: [shopChatChannel] for a shop, otherwise its own channel.
  String get shown => widget.channel == pharmacyChatChannel && kind == 'SHOP'
      ? shopChatChannel
      : widget.channel;

  /// Somebody stopped messages in this conversation.
  bool blocked = false;

  ChatParty get peer => peerOf(widget.channel, widget.api.identity?.role);
  ChatParty get me {
    final (a, b) = chatParties(widget.channel);
    return peer == a ? b : a;
  }

  @override
  void initState() {
    super.initState();
    ChatScreen._open.add('${widget.orderId}/${widget.channel}');
    WidgetsBinding.instance.addObserver(this);
    draft.addListener(_typed);
    unawaited(load());
  }

  void _typed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    timer?.cancel();
    ChatScreen._open.remove('${widget.orderId}/${widget.channel}');
    WidgetsBinding.instance.removeObserver(this);
    draft.removeListener(_typed);
    draft.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    foreground = state == AppLifecycleState.resumed;
    timer?.cancel();
    if (foreground) unawaited(load(quiet: true));
  }

  /// Every 5 seconds while in front; 60 after an error.
  void schedule() {
    timer?.cancel();
    if (mounted && foreground) {
      timer = Timer(
        Duration(seconds: error == null ? 5 : 60),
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
        held = page['held'] == true;
        moderated = page['moderated'] == true;
        staffCanRead = page['staffCanRead'] == true;
        if (page['retentionDays'] case final int days when days > 0) {
          retentionDays = days;
        }
        if (page['kind'] case final String value) kind = value;
        // An older service sends no read receipts.
        final seen = page['peerReadSequence'];
        peerRead = seen is int ? seen : 0;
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
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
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

  /// A tap on someone else's message: what can be done with it.
  Future<void> messageActions(String id) async {
    final chosen = await showModalBottomSheet<bool>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListTile(
          leading: const Icon(Icons.flag_outlined, color: tayarakDeepRed),
          title: Text(tr('الإبلاغ عن الرسالة')),
          subtitle: Text(
            tr('الدعم هيراجعها، والطرف التاني مش هيعرف مين بلّغ.'),
          ),
          onTap: () => Navigator.pop(context, true),
        ),
      ),
    );
    if (chosen == true && mounted) await report(id);
  }

  Future<void> sendPhoto() async {
    if (busy || !allowed || closed || pendingKey != null) return;
    setState(() => error = null);
    try {
      pendingPhoto = await Photos.choose(context);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) {
        setState(() => error = tr('تعذّر فتح الكاميرا أو الصور. جرّب تاني.'));
      }
    }
    if (pendingPhoto != null && mounted) await send();
  }

  Future<void> send([String? quick]) async {
    if (busy || !allowed || closed) return;
    final photo = pendingPhoto;
    final message = pendingText ?? plainMessage(quick ?? draft.text);
    if (photo == null && message.isEmpty) return;
    if (photo == null) pendingText = message;
    pendingKey ??= mutationKey();
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (photo != null) {
        await widget.api.sendChatPhoto(
          widget.orderId,
          widget.channel,
          photo,
          pendingKey!,
        );
      } else {
        await widget.api.sendChat(
          widget.orderId,
          widget.channel,
          message,
          pendingKey!,
        );
      }
      if (!mounted) return;
      if (quick == null && photo == null) draft.clear();
      pendingPhoto = null;
      pendingText = null;
      pendingKey = null;
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          // A refused message was never stored, so it can be edited and sent again.
          if ([400, 409, 413, 415].contains(e.status)) {
            pendingPhoto = null;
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

  void setBlocked(bool value) =>
      safety(() => widget.api.blockChat(widget.orderId, widget.channel, value));

  String closedReason() => held
      ? tr('الدعم وقّف المحادثة دي مؤقتًا. هيرجعوا يفتحوها أو يكلموك هنا.')
      : moderated
      ? tr('المحادثة متوقفة لحد ما الدعم يراجع بلاغ.')
      : blocked
      ? tr('الرسايل متوقفة في المحادثة دي.')
      : tr('المحادثة مقفولة دلوقتي. لو محتاج حاجة، كلّم المساعدة.');

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    String? day;
    for (final row in messages) {
      final (date, time) = splitCairo(text(row['createdAtCairo']));
      if (date.isNotEmpty && date != day) {
        day = date;
        rows.add(_DayDivider(date));
      }
      final mine = row['mine'] == true;
      rows.add(
        _Bubble(
          key: ValueKey('message-${text(row['id'])}'),
          row: row,
          photo: row['kind'] == 'PHOTO'
              ? PrivatePhoto(
                  key: ValueKey('photo-${text(row['id'])}'),
                  read: () => widget.api.chatPhoto(
                    widget.orderId,
                    widget.channel,
                    text(row['id']),
                  ),
                  label: tr('صورة في المحادثة'),
                  width: 200,
                  height: 200,
                )
              : null,
          time: time.isEmpty
              ? serverMoment(row['createdAt'], text(row['createdAtCairo']))
              : time,
          author: row['fromStaff'] == true
              ? tr('دعم طيارك')
              : mine
              ? tr('أنت')
              : partyName(partyOfRole(text(row['senderRole'])) ?? peer, shown),
          read: mine && integer(row['sequence']) <= peerRead,
          onReport: mine || row['fromStaff'] == true || busy
              ? null
              : () => messageActions(text(row['id'])),
        ),
      );
    }
    final replies = quickReplies(me, peer, shown);
    final pharmacy = shown == pharmacyChatChannel;
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.title),
        actions: [
          IconButton(
            tooltip: tr('تحديث الرسايل'),
            onPressed: busy ? null : load,
            icon: const Icon(Icons.refresh),
          ),
          if (allowed && !held && !moderated)
            PopupMenuButton<bool>(
              tooltip: tr('خيارات المحادثة'),
              enabled: !busy,
              onSelected: setBlocked,
              itemBuilder: (context) => [
                PopupMenuItem(
                  value: !blocked,
                  child: Text(
                    blocked ? tr('رجّع الرسايل') : tr('وقّف الرسايل'),
                  ),
                ),
              ],
            ),
        ],
      ),
      body: Column(
        children: [
          _PartyStrip(
            me: me,
            peer: peer,
            orderId: widget.orderId,
            channel: shown,
          ),
          if (busy) const LinearProgressIndicator(minHeight: 2),
          Expanded(
            child: ListView(
              reverse: true,
              padding: const EdgeInsets.fromLTRB(14, 8, 14, 8),
              children: [
                ...rows.reversed,
                if (messages.isEmpty && !busy && allowed)
                  _EmptyChat(peer: peer, channel: shown),
                if (before != null)
                  Center(
                    child: TextButton(
                      onPressed: busy ? null : () => load(older: true),
                      child: Text(tr('رسائل أقدم')),
                    ),
                  ),
                _Notice(
                  text: [
                    if (pharmacy)
                      pharmacyChatNotice(retentionDays)
                    else if (shown == shopChatChannel)
                      shopChatNotice(retentionDays)
                    else
                      tr(
                        'متبعتش بيانات طبية أو أرقام بطاقات. الرسايل مش إثبات دفع أو تسليم.',
                      ),
                    if (staffCanRead)
                      tr('دعم طيارك ممكن يراجع المحادثة للأمان والجودة.'),
                    if (messages.any((m) => m['mine'] != true))
                      tr('اضغط على أي رسالة علشان تبلّغ عنها.'),
                  ].join(' '),
                ),
              ],
            ),
          ),
          if (error != null)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Text(
                error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
                semanticsLabel: error,
              ),
            ),
          if (allowed && closed)
            _ClosedBar(
              text: closedReason(),
              action: blocked && !held && !moderated
                  ? TextButton(
                      onPressed: busy ? null : () => setBlocked(false),
                      child: Text(tr('رجّع الرسايل')),
                    )
                  : null,
            ),
          if (allowed && !closed)
            _Composer(
              draft: draft,
              busy: busy,
              pending: pendingKey != null,
              replies: pendingKey == null && draft.text.isEmpty
                  ? replies
                  : const [],
              onQuick: send,
              onSend: send,
              onPhoto: sendPhoto,
            ),
        ],
      ),
    );
  }
}

/// The two sides of the conversation, joined by the delivery route between them.
class _PartyStrip extends StatelessWidget {
  const _PartyStrip({
    required this.me,
    required this.peer,
    required this.orderId,
    required this.channel,
  });
  final ChatParty me, peer;
  final String orderId, channel;
  @override
  Widget build(BuildContext context) {
    Widget side(ChatParty party, String label, bool strong) => Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        CircleAvatar(
          radius: 18,
          backgroundColor: strong ? tayarakRed : tayarakRedSoft,
          foregroundColor: strong ? Colors.white : tayarakRed,
          child: Icon(partyIcon(party, channel), size: 20),
        ),
        const SizedBox(height: 2),
        Text(
          label,
          style: const TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: tayarakMuted,
          ),
        ),
      ],
    );
    return Semantics(
      container: true,
      label: channel == pharmacyChatChannel || channel == shopChatChannel
          ? tr('محادثة بينك وبين {peer} • من غير طلب', {
              'peer': partyName(peer, channel),
            })
          : tr('محادثة بينك وبين {peer} • طلب {code}', {
              'peer': partyName(peer),
              'code': orderCode(orderId),
            }),
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 10),
        decoration: const BoxDecoration(
          border: Border(bottom: BorderSide(color: tayarakLine)),
        ),
        child: Row(
          children: [
            side(me, tr('أنت'), false),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(bottom: 18),
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    const SizedBox(
                      height: 2,
                      width: double.infinity,
                      child: CustomPaint(painter: _RoutePainter()),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: tayarakGold,
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(
                        channel == pharmacyChatChannel ||
                                channel == shopChatChannel
                            ? tr('سؤال من غير طلب')
                            : tr('طلب {code}', {'code': orderCode(orderId)}),
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: tayarakInk,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            side(peer, partyName(peer, channel), true),
          ],
        ),
      ),
    );
  }
}

class _RoutePainter extends CustomPainter {
  const _RoutePainter();
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = tayarakRed.withValues(alpha: 0.45)
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round;
    for (var x = 6.0; x < size.width - 6; x += 9) {
      canvas.drawLine(Offset(x, 1), Offset(x + 4, 1), paint);
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _DayDivider extends StatelessWidget {
  const _DayDivider(this.date);
  final String date;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 10),
    child: Center(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 3),
        decoration: BoxDecoration(
          color: tayarakDivider,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Text(
          date,
          style: const TextStyle(fontSize: 12, color: tayarakMuted),
        ),
      ),
    ),
  );
}

class _Bubble extends StatelessWidget {
  const _Bubble({
    super.key,
    required this.row,
    required this.photo,
    required this.time,
    required this.author,
    required this.read,
    required this.onReport,
  });
  final Json row;
  final Widget? photo;
  final String time, author;
  final bool read;
  final VoidCallback? onReport;
  @override
  Widget build(BuildContext context) {
    final staff = row['fromStaff'] == true;
    final mine = row['mine'] == true && !staff;
    final body = text(row['body']);
    final background = staff
        ? tayarakGoldSoft
        : mine
        ? tayarakRed
        : Colors.white;
    final radius = BorderRadiusDirectional.only(
      topStart: const Radius.circular(18),
      topEnd: const Radius.circular(18),
      bottomStart: Radius.circular(mine ? 18 : 4),
      bottomEnd: Radius.circular(mine ? 4 : 18),
    );
    final status = mine ? (read ? tr('اتقرت') : tr('اتبعتت')) : '';
    return Align(
      alignment: staff
          ? Alignment.center
          : mine
          ? AlignmentDirectional.centerEnd
          : AlignmentDirectional.centerStart,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: MediaQuery.sizeOf(context).width * (staff ? 0.9 : 0.78),
        ),
        child: _Tappable(
          onTap: onReport,
          radius: radius,
          child: Container(
            margin: const EdgeInsets.symmetric(vertical: 3),
            padding: const EdgeInsets.fromLTRB(14, 8, 14, 6),
            decoration: BoxDecoration(
              color: background,
              borderRadius: radius,
              border: mine
                  ? null
                  : Border.all(color: staff ? tayarakGold : tayarakLine),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (!mine)
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (staff) ...[
                        const Icon(
                          Icons.verified_user_outlined,
                          size: 14,
                          color: tayarakInk,
                        ),
                        const SizedBox(width: 4),
                      ],
                      Text(
                        author,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: staff ? tayarakInk : tayarakDeepRed,
                        ),
                      ),
                    ],
                  ),
                if (photo != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: photo,
                  )
                else
                  Text(
                    body,
                    style: TextStyle(
                      color: mine ? Colors.white : tayarakInk,
                      fontSize: 15.5,
                      height: 1.5,
                    ),
                  ),
                const SizedBox(height: 2),
                Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 4,
                  children: [
                    Text(
                      time,
                      style: TextStyle(
                        fontSize: 11,
                        color: mine ? Colors.white : tayarakMuted,
                      ),
                    ),
                    if (mine)
                      Icon(
                        read ? Icons.done_all : Icons.done,
                        size: 15,
                        color: Colors.white,
                        semanticLabel: status,
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Someone else's message: a tap offers what can be done with it (report).
class _Tappable extends StatelessWidget {
  const _Tappable({
    required this.onTap,
    required this.radius,
    required this.child,
  });
  final VoidCallback? onTap;
  final BorderRadiusDirectional radius;
  final Widget child;
  @override
  Widget build(BuildContext context) => onTap == null
      ? child
      : Semantics(
          button: true,
          hint: tr('اضغط علشان تبلّغ عن الرسالة'),
          child: Material(
            type: MaterialType.transparency,
            child: InkWell(
              onTap: onTap,
              borderRadius: radius.resolve(Directionality.of(context)),
              child: child,
            ),
          ),
        );
}

class _EmptyChat extends StatelessWidget {
  const _EmptyChat({required this.peer, this.channel});
  final ChatParty peer;
  final String? channel;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 36),
    child: Column(
      children: [
        Icon(partyIcon(peer, channel), size: 40, color: tayarakMuted),
        const SizedBox(height: 8),
        Text(
          tr('لسه مفيش رسايل.'),
          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
        ),
        Text(
          tr('ابدأ برسالة قصيرة، أو اختار رد جاهز من تحت.'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted),
        ),
      ],
    ),
  );
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Icon(Icons.privacy_tip_outlined, size: 16, color: tayarakMuted),
        const SizedBox(width: 6),
        Expanded(
          child: Text(
            text,
            style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
          ),
        ),
      ],
    ),
  );
}

class _ClosedBar extends StatelessWidget {
  const _ClosedBar({required this.text, this.action});
  final String text;
  final Widget? action;
  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
      decoration: const BoxDecoration(
        color: tayarakTint,
        border: Border(top: BorderSide(color: tayarakLine)),
      ),
      child: Row(
        children: [
          const Icon(Icons.lock_outline, size: 18, color: tayarakMuted),
          const SizedBox(width: 8),
          Expanded(child: Text(text)),
          ?action,
        ],
      ),
    ),
  );
}

class _Composer extends StatelessWidget {
  const _Composer({
    required this.draft,
    required this.busy,
    required this.pending,
    required this.replies,
    required this.onQuick,
    required this.onSend,
    required this.onPhoto,
  });
  final VoidCallback onPhoto;
  final TextEditingController draft;
  final bool busy, pending;
  final List<String> replies;
  final ValueChanged<String> onQuick;
  final VoidCallback onSend;
  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: Container(
      padding: const EdgeInsets.fromLTRB(10, 6, 10, 8),
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: tayarakLine)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (replies.isNotEmpty)
            SizedBox(
              height: 48,
              child: ListView(
                scrollDirection: Axis.horizontal,
                children: [
                  for (final reply in replies)
                    Padding(
                      padding: const EdgeInsetsDirectional.only(end: 6),
                      child: ActionChip(
                        label: Text(reply),
                        onPressed: busy ? null : () => onQuick(reply),
                        side: const BorderSide(color: tayarakLine),
                        backgroundColor: tayarakCanvas,
                      ),
                    ),
                ],
              ),
            ),
          if (pending)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  const Icon(Icons.sync_problem, color: tayarakDeepRed),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      tr('مش متأكدين إن الرسالة وصلت. ابعتها تاني ومش هتتكرر.'),
                    ),
                  ),
                  TextButton(
                    onPressed: busy ? null : onSend,
                    child: Text(tr('ابعت نفس الرسالة تاني')),
                  ),
                ],
              ),
            ),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              IconButton(
                tooltip: tr('ابعت صورة'),
                onPressed: busy || pending ? null : onPhoto,
                color: tayarakRed,
                style: IconButton.styleFrom(minimumSize: const Size(48, 48)),
                icon: const Icon(Icons.add_a_photo_outlined),
              ),
              Expanded(
                child: TextField(
                  controller: draft,
                  enabled: !busy && !pending,
                  maxLength: 1000,
                  minLines: 1,
                  maxLines: 4,
                  decoration: InputDecoration(
                    hintText: tr('اكتب رسالتك'),
                    labelText: tr('رسالتك'),
                    floatingLabelBehavior: FloatingLabelBehavior.never,
                    counterText: '',
                    filled: true,
                    fillColor: tayarakCanvas,
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 12,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(24),
                      borderSide: const BorderSide(color: tayarakLine),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(24),
                      borderSide: const BorderSide(color: tayarakLine),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                tooltip: tr('إرسال'),
                onPressed: busy || pending || plainMessage(draft.text).isEmpty
                    ? null
                    : onSend,
                style: IconButton.styleFrom(
                  backgroundColor: tayarakRed,
                  foregroundColor: Colors.white,
                  minimumSize: const Size(48, 48),
                ),
                icon: const Icon(Icons.send_rounded),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}

/// Every conversation of this person, newest first, with unread counts.
class ChatInboxScreen extends StatefulWidget {
  const ChatInboxScreen({super.key, required this.api, this.orderId});
  final TayarakApi api;

  /// Only this order's conversations, when given.
  final String? orderId;
  @override
  State<ChatInboxScreen> createState() => _ChatInboxScreenState();
}

class _ChatInboxScreenState extends State<ChatInboxScreen>
    with WidgetsBindingObserver {
  List<Json>? items;
  String? error;
  Timer? timer;
  bool foreground = true, busy = false;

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
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    foreground = state == AppLifecycleState.resumed;
    timer?.cancel();
    if (foreground) unawaited(load());
  }

  /// Every 20 seconds while in front.
  Future<void> load() async {
    if (busy || !mounted) return;
    busy = true;
    try {
      final page = await widget.api.myChats(orderId: widget.orderId);
      if (mounted) {
        setState(() {
          items = objects(page['items']);
          error = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.status == 503
              ? tr('المحادثات مش مفعّلة دلوقتي.')
              : e.message;
          items = [];
        });
      }
    } catch (_) {
      if (mounted) setState(() => error = tr('تعذّر تحميل المحادثات.'));
    } finally {
      busy = false;
      timer?.cancel();
      if (mounted && foreground) {
        timer = Timer(const Duration(seconds: 20), () => unawaited(load()));
      }
    }
  }

  String titleOf(Json row) {
    final peer = peerOf(text(row['channel']), widget.api.identity?.role);
    final shop = row['shopName'];
    final code = orderCode(text(row['orderId']));
    if (text(row['channel']) == anythingChatChannel) {
      return anythingChatTitle(peer, code);
    }
    if (text(row['channel']) == pharmacyChatChannel && row['kind'] == 'SHOP') {
      return peer == ChatParty.shop && shop is String && shop.isNotEmpty
          ? tr('{shop} • قبل الطلب', {'shop': shop})
          : tr('{peer} • من غير طلب', {
              'peer': partyName(peer, shopChatChannel),
            });
    }
    if (text(row['channel']) == pharmacyChatChannel) {
      return peer == ChatParty.shop && shop is String && shop.isNotEmpty
          ? tr('{pharmacy} • صيدلية', {'pharmacy': shop})
          : tr('{peer} • من غير طلب', {
              'peer': partyName(peer, pharmacyChatChannel),
            });
    }
    return peer == ChatParty.shop && shop is String && shop.isNotEmpty
        ? tr('{shop} • طلب {code}', {'shop': shop, 'code': code})
        : tr('{peer} • طلب {code}', {'peer': partyName(peer), 'code': code});
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('محادثاتي'))),
    body: RefreshIndicator(
      onRefresh: load,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          if (items == null && error == null)
            const Center(child: CircularProgressIndicator()),
          if (error != null) Text(error!),
          if (items != null && items!.isEmpty && error == null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 48),
              child: Column(
                children: [
                  const Icon(
                    Icons.forum_outlined,
                    size: 44,
                    color: tayarakMuted,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    tr('مفيش محادثات مفتوحة دلوقتي.'),
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                  Text(
                    tr('المحادثة بتظهر هنا لما يكون عندك طلب شغال.'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: tayarakMuted),
                  ),
                ],
              ),
            ),
          for (final row in items ?? const <Json>[])
            _InboxTile(
              title: titleOf(row),
              peer: peerOf(text(row['channel']), widget.api.identity?.role),
              channel: text(row['channel']),
              row: row,
              onTap: () async {
                await Navigator.push<void>(
                  context,
                  MaterialPageRoute(
                    settings: chatRouteSettings,
                    builder: (_) => ChatScreen(
                      api: widget.api,
                      orderId: text(row['orderId']),
                      channel: text(row['channel']),
                      title: titleOf(row),
                    ),
                  ),
                );
                await load();
              },
            ),
        ],
      ),
    ),
  );
}

class _InboxTile extends StatelessWidget {
  const _InboxTile({
    required this.title,
    required this.peer,
    required this.channel,
    required this.row,
    required this.onTap,
  });
  final String title, channel;
  final ChatParty peer;
  final Json row;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final last = row['last'] is Map
        ? Map<String, Object?>.from(row['last'] as Map)
        : null;
    final unread = integer(row['unread']);
    final who = last == null
        ? ''
        : last['fromStaff'] == true
        ? '${tr('دعم طيارك')}: '
        : last['mine'] == true
        ? '${tr('أنت')}: '
        : '';
    final preview = last == null
        ? tr('لسه مفيش رسايل.')
        : '$who${text(last['body'])}';
    final (_, time) = last == null
        ? ('', '')
        : splitCairo(text(last['createdAtCairo']));
    return Card(
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        onTap: onTap,
        minTileHeight: 72,
        leading: CircleAvatar(
          backgroundColor: tayarakRedSoft,
          foregroundColor: tayarakRed,
          child: Icon(partyIcon(peer, channel)),
        ),
        title: Text(
          title,
          style: TextStyle(
            fontWeight: unread > 0 ? FontWeight.w900 : FontWeight.w700,
          ),
        ),
        subtitle: Text(preview, maxLines: 1, overflow: TextOverflow.ellipsis),
        trailing: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            if (time.isNotEmpty)
              Text(
                time,
                style: const TextStyle(fontSize: 11, color: tayarakMuted),
              ),
            if (unread > 0)
              Badge.count(
                count: unread,
                backgroundColor: tayarakRed,
                textColor: Colors.white,
              )
            else if (row['closed'] == true)
              Icon(
                Icons.lock_outline,
                size: 16,
                color: tayarakMuted,
                semanticLabel: tr('مقفولة'),
              ),
          ],
        ),
      ),
    );
  }
}

/// The way into an order-anything request's customer ↔ Rider conversation,
/// with its unread count. Shown by the request screens while the service says
/// the conversation is open (`canChat`).
class AnythingChatTile extends StatefulWidget {
  const AnythingChatTile({
    super.key,
    required this.api,
    required this.orderId,
    required this.code,
  });
  final TayarakApi api;
  final String orderId, code;
  @override
  State<AnythingChatTile> createState() => _AnythingChatTileState();
}

class _AnythingChatTileState extends State<AnythingChatTile> {
  int unread = 0;

  @override
  void initState() {
    super.initState();
    unawaited(count());
  }

  /// The unread count is a hint only: if it cannot be read, the tile stays.
  Future<void> count() async {
    try {
      final page = await widget.api.myChats(orderId: widget.orderId);
      final row = objects(page['items']).where(
        (row) =>
            row['orderId'] == widget.orderId &&
            row['channel'] == anythingChatChannel,
      );
      if (mounted) {
        setState(() => unread = row.isEmpty ? 0 : integer(row.first['unread']));
      }
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final peer = peerOf(anythingChatChannel, widget.api.identity?.role);
    final title = anythingChatTitle(peer, widget.code);
    return LinkTile(
      icon: Icons.chat_bubble_outline,
      title: peer == ChatParty.rider ? tr('كلّم المندوب') : tr('كلّم العميل'),
      subtitle: unread > 0
          ? tr('{count} رسالة جديدة', {'count': '$unread'})
          : peer == ChatParty.rider
          ? tr('اسأله عن الحاجات أو الفاتورة أو هو فين')
          : tr('اسأله لو حاجة مش موجودة أو عن العنوان'),
      trailing: unread > 0
          ? Badge.count(
              count: unread,
              backgroundColor: tayarakRed,
              textColor: Colors.white,
            )
          : null,
      onTap: () async {
        await Navigator.push<void>(
          context,
          MaterialPageRoute(
            settings: chatRouteSettings,
            builder: (_) => ChatScreen(
              api: widget.api,
              orderId: widget.orderId,
              channel: anythingChatChannel,
              title: title,
            ),
          ),
        );
        await count();
      },
    );
  }
}
