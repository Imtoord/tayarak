import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'message_text.dart';
import 'pharmacy_invoice_screen.dart';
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

/// The same where the pharmacy also sends invoices (PHARMACY_INVOICES.md).
String pharmacyInvoiceNotice(int days) => tr(
  'ابعت صورة الروشتة، والصيدلية ترد بفاتورة تضيفها للسلة وتطلبها. الصيدلية بس اللي بتشوف الروشتة. الرسايل والصور بتتمسح بعد {days} يوم.',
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

/// The day and the time of a message, in the app's own language and digits. The service's label is in Arabic, so it is
/// used only when the instant is missing.
(String, String) _messageMoment(Map<String, Object?> row) {
  final at = DateTime.tryParse('${row['createdAt']}');
  if (at == null) return splitCairo(text(row['createdAtCairo']));
  final local = cairoClock(at),
      hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  final minute = local.minute.toString().padLeft(2, '0');
  return (
    '${local.day}/${local.month}/${local.year}',
    '$hour:$minute ${local.hour < 12 ? tr('ص') : tr('م')}',
  );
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
    this.place,
    this.shop = false,
    this.photoFirst = false,
    this.quickReplies = const [],
  });
  final TayarakApi api;
  final String orderId, channel, title;

  /// The branch of the shop in the title, for the line under it.
  final String? place;

  /// A conversation with a shop that is not a pharmacy, known before the service says so (the page shows it at once).
  final bool shop;

  /// Opens the camera or gallery as soon as the conversation is read («روشتة» in the pharmacy list).
  final bool photoFirst;

  /// Short replies the app adds above the composer; a tap sends one as written, through the same path as a typed
  /// message. They follow the short list this package already offers for the two sides (the function of the same
  /// name at the top of this file); a reply that is in both is shown once.
  final List<String> quickReplies;

  static final _open = <String>[];

  /// Whether this conversation is the one on the screen now.
  static bool isOpen(String orderId, String channel) =>
      _open.isNotEmpty && _open.last == '$orderId/$channel';
  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

/// What the service lets people answer a message with (chat-common.ts).
const chatReactions = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/// What was chosen for one message.
enum _Act { reply, react, copy, share, call, copyPhone, report }

class _ChatScreenState extends State<ChatScreen> with WidgetsBindingObserver {
  final draft = TextEditingController();
  final writing = FocusNode();

  /// The message being answered, shown above the message box until it is sent or put away.
  Json? replying;
  List<Json> messages = [];
  Timer? timer;
  String? error, pendingKey, pendingText;

  /// A picture whose sending has no known result yet.
  List<int>? pendingPhoto;
  int? before;
  int unread = 0, peerRead = 0;
  bool busy = false, closed = true, allowed = false, foreground = true;
  bool held = false, moderated = false, staffCanRead = false;

  /// This pharmacy answers a prescription with an invoice to order (the service says).
  bool invoicesOpen = false;

  /// How long a pharmacy conversation keeps its messages (the service says; 30 days by default).
  int retentionDays = 30;

  /// `SHOP` for a shop that is not a pharmacy (the service's `kind`).
  late String? kind = widget.shop ? 'SHOP' : null;

  /// How the conversation looks: [shopChatChannel] for a shop, otherwise its own channel.
  String get shown => widget.channel == pharmacyChatChannel && kind == 'SHOP'
      ? shopChatChannel
      : widget.channel;

  /// Somebody stopped messages in this conversation; only the side that did can bring them back.
  bool blocked = false, blockedByMe = false;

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
    unawaited(
      load().then((_) {
        if (mounted && widget.photoFirst) unawaited(sendPhoto());
      }),
    );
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
    writing.dispose();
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
        final next = page['nextBefore'] as int?;
        if (older) {
          messages = [...rows, ...messages];
          before = next;
        } else {
          // The newest page: the older messages already on the screen stay above it, with their own way further back.
          // When it does not reach them (many came at once) it stands alone, so nothing is missing in between.
          final first = next == null
              ? 0
              : messages.indexWhere((m) => m['id'] == rows.first['id']);
          final kept = first < 0 ? <Json>[] : messages.sublist(0, first);
          messages = [...kept, ...rows];
          if (kept.isEmpty) before = next;
        }
        closed = page['closed'] == true;
        blocked = page['blocked'] == true;
        // An older service does not say whose block it is: the button stays, as before.
        blockedByMe = blocked && page['blockedByMe'] != false;
        held = page['held'] == true;
        moderated = page['moderated'] == true;
        staffCanRead = page['staffCanRead'] == true;
        if (page['retentionDays'] case final int days when days > 0) {
          retentionDays = days;
        }
        invoicesOpen = page['invoicesOpen'] == true;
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
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(20, 0, 20, 6),
              child: Semantics(
                header: true,
                child: Text(
                  tr('إيه المشكلة في الرسالة؟'),
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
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
                contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                title: Text(
                  shown,
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                trailing: const Icon(
                  Icons.chevron_right,
                  color: tayarakMuted,
                  size: 20,
                ),
                onTap: () => Navigator.pop(context, sent),
              ),
            const SizedBox(height: 8),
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

  /// Words can always be copied and shared. Answering and reacting need an open conversation and a service that knows
  /// them (an older one sends no `reactions`); only the other side's messages are reported.
  bool _canAnswer(Json row) =>
      allowed && !closed && pendingKey == null && row.containsKey('reactions');
  bool _canReport(Json row) => row['mine'] != true && row['fromStaff'] != true;
  bool _hasActions(Json row) =>
      _canAnswer(row) || _canReport(row) || row['kind'] != 'PHOTO';

  /// A tap (or a long press) on a message: everything that can be done with it.
  Future<void> messageActions(Json row) async {
    final id = text(row['id']), body = text(row['body']);
    final words = row['kind'] != 'PHOTO';
    final phones = words
        ? {for (final phone in phonesIn(body)) phone.dial}.take(3).toList()
        : const <String>[];
    final mine = _reactionsOf(row)
        .where((r) => r['mine'] == true)
        .map((r) => text(r['emoji']))
        .firstOrNull;
    final chosen = await showModalBottomSheet<(_Act, String)>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => _MessageSheet(
        phones: phones,
        words: words,
        answer: _canAnswer(row),
        report: _canReport(row),
        reaction: mine,
      ),
    );
    if (chosen == null || !mounted) return;
    final (act, value) = chosen;
    switch (act) {
      case _Act.reply:
        // The conversation may have closed while the sheet was open.
        if (!allowed || closed || pendingKey != null) return;
        setState(() => replying = row);
        writing.requestFocus();
      case _Act.react:
        await react(id, value == mine ? null : value);
      case _Act.copy:
        await copyWords(context, body, tr('الرسالة اتنسخت.'));
      case _Act.share:
        await shareWords(context, body);
      case _Act.call:
        await dialPhone(context, value);
      case _Act.copyPhone:
        await copyWords(context, value, tr('الرقم اتنسخ.'));
      case _Act.report:
        await report(id);
    }
  }

  Future<void> react(String id, String? emoji) async {
    try {
      final page = await widget.api.reactChat(
        widget.orderId,
        widget.channel,
        id,
        emoji,
      );
      if (!mounted) return;
      setState(() {
        messages = [
          for (final row in messages)
            row['id'] == id ? {...row, 'reactions': page['reactions']} : row,
        ];
        error = null;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) {
        setState(() => error = tr('التفاعل متسجلش. جرّب تاني.'));
      }
    }
  }

  /// Who wrote a message, as this person calls them.
  String _author(Json row) => row['fromStaff'] == true
      ? tr('دعم طيارك')
      : row['mine'] == true
      ? tr('أنت')
      : partyName(partyOfRole(text(row['senderRole'])) ?? peer, shown);

  /// Asks the pharmacy for the same medicines once more: a new invoice, with the prices of today.
  Future<void> again(Json row) => send(
    tr('محتاج نفس أدوية الفاتورة {number} تاني.', {
      'number': text(jsonObject(row['invoice'])['number']),
    }),
  );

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
    // A retry is the same message, so it answers the same one: nothing changes this while it is unconfirmed.
    final answered = replying == null ? null : text(replying!['id']);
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
          replyTo: answered,
        );
      } else {
        await widget.api.sendChat(
          widget.orderId,
          widget.channel,
          message,
          pendingKey!,
          replyTo: answered,
        );
      }
      if (!mounted) return;
      if (quick == null && photo == null) draft.clear();
      replying = null;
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
      ? blockedByMe
            ? tr('الرسايل متوقفة في المحادثة دي.')
            : tr('الطرف التاني وقّف الرسايل في المحادثة دي.')
      : tr('المحادثة مقفولة دلوقتي. لو محتاج حاجة، كلّم المساعدة.');

  @override
  Widget build(BuildContext context) {
    // The answered message above an answer: who wrote it and its words.
    (String, String)? quotedOf(Object? value) {
      if (value is! Map) return null;
      final row = Map<String, Object?>.from(value);
      return (_author(row), _words(row));
    }

    final rows = <Widget>[];
    String? day;
    for (final row in messages) {
      final (date, time) = _messageMoment(row);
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
          card: row['invoice'] is Map
              ? InvoiceCard(
                  invoice: PharmacyInvoice.fromJson(jsonObject(row['invoice'])),
                  onChanged: () => unawaited(load(quiet: true)),
                  onAgain:
                      me == ChatParty.customer &&
                          invoicesOpen &&
                          !closed &&
                          !busy &&
                          pendingKey == null
                      ? () => again(row)
                      : null,
                )
              : null,
          time: time,
          author: _author(row),
          quote: quotedOf(row['replyTo']),
          reactions: _reactionsOf(row),
          read: mine && integer(row['sequence']) <= peerRead,
          onActions: busy || !_hasActions(row)
              ? null
              : () => messageActions(row),
        ),
      );
    }
    // The short list for the two sides, then what the app adds; each reply once.
    final replies = <String>{
      ...quickReplies(me, peer, shown),
      ...widget.quickReplies,
    }.toList();
    final pharmacy = shown == pharmacyChatChannel;
    final asking = pharmacy || shown == shopChatChannel;
    final code = orderCode(widget.orderId), role = partyName(peer, shown);
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: widget.title,
        // Which order, unless the title the app gave already says it.
        subtitle: asking
            ? widget.place ?? tr('سؤال من غير طلب')
            : widget.title.contains(code)
            ? null
            : tr('طلب {code}', {'code': code}),
        // Who is on the other side, unless the title is exactly that. Under the title: a shop's name needs its line.
        besideSubtitle: widget.title == role
            ? null
            : Semantics(
                label: asking
                    ? tr('محادثة بينك وبين {peer} • من غير طلب', {'peer': role})
                    : tr('محادثة بينك وبين {peer} • طلب {code}', {
                        'peer': partyName(peer),
                        'code': code,
                      }),
                excludeSemantics: true,
                child: _RoleChip(role),
              ),
        line: true,
        actions: [
          DiscButton(
            icon: Icons.refresh,
            tooltip: tr('تحديث الرسايل'),
            onPressed: busy ? null : load,
          ),
          if (allowed && !held && !moderated && blocked == blockedByMe)
            PopupMenuButton<bool>(
              tooltip: tr('خيارات المحادثة'),
              enabled: !busy,
              onSelected: setBlocked,
              icon: const Icon(Icons.more_vert, color: tayarakInk),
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
          // The message box is at the foot: the app's own bar stays off, however the page was opened.
          const OwnsFoot(),
          if (busy) const LinearProgressIndicator(minHeight: 2),
          Expanded(
            child: ListView(
              reverse: true,
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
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
                      invoicesOpen
                          ? pharmacyInvoiceNotice(retentionDays)
                          : pharmacyChatNotice(retentionDays)
                    else if (shown == shopChatChannel)
                      shopChatNotice(retentionDays)
                    else
                      tr(
                        'متبعتش بيانات طبية أو أرقام بطاقات. الرسايل مش إثبات دفع أو تسليم.',
                      ),
                    if (staffCanRead)
                      tr('دعم طيارك ممكن يراجع المحادثة للأمان والجودة.'),
                    if (messages.isNotEmpty)
                      tr(
                        'اضغط على أي رسالة علشان ترد عليها أو تنسخها أو تبلّغ عنها.',
                      ),
                  ].join(' '),
                ),
              ],
            ),
          ),
          if (error != null)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Semantics(
                liveRegion: true,
                child: Text(
                  error!,
                  style: const TextStyle(color: errorInk, fontSize: 13.5),
                  semanticsLabel: error,
                ),
              ),
            ),
          if (allowed && closed)
            _ClosedBar(
              text: closedReason(),
              action: blockedByMe && !held && !moderated
                  ? TextButton(
                      onPressed: busy ? null : () => setBlocked(false),
                      child: Text(tr('رجّع الرسايل')),
                    )
                  : null,
            ),
          if (allowed && !closed)
            _Composer(
              draft: draft,
              focus: writing,
              quote: quotedOf(replying),
              onUnquote: () => setState(() => replying = null),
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

List<Json> _reactionsOf(Json row) =>
    row['reactions'] is List ? objects(row['reactions']) : const [];

/// A message in a few words; a picture's body is only the word an older app shows for it.
String _words(Json row) =>
    row['kind'] == 'PHOTO' ? tr('صورة') : text(row['body']);

/// The sheet of one message: reactions in a row, then what else can be done with it.
class _MessageSheet extends StatelessWidget {
  const _MessageSheet({
    required this.phones,
    required this.words,
    required this.answer,
    required this.report,
    required this.reaction,
  });
  final List<String> phones;
  final bool words, answer, report;

  /// This person's reaction now.
  final String? reaction;
  @override
  Widget build(BuildContext context) {
    Widget row(
      _Act act,
      IconData icon,
      String label, {
      String value = '',
      String? note,
      Color color = tayarakInk,
    }) => ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 20),
      leading: Icon(icon, color: color),
      title: Text(
        label,
        style: TextStyle(
          color: color,
          fontSize: 14.5,
          fontWeight: FontWeight.w700,
        ),
      ),
      subtitle: note == null
          ? null
          : Text(
              note,
              style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
            ),
      onTap: () => Navigator.pop(context, (act, value)),
    );
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.only(bottom: 8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (answer)
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                  children: [
                    for (final emoji in chatReactions)
                      Semantics(
                        button: true,
                        selected: emoji == reaction,
                        label: tr('تفاعل {emoji}', {'emoji': emoji}),
                        excludeSemantics: true,
                        onTap: () =>
                            Navigator.pop(context, (_Act.react, emoji)),
                        child: InkWell(
                          onTap: () =>
                              Navigator.pop(context, (_Act.react, emoji)),
                          customBorder: const CircleBorder(),
                          child: Container(
                            width: 48,
                            height: 48,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: emoji == reaction
                                  ? tayarakRedSoft
                                  : tayarakCanvas,
                              shape: BoxShape.circle,
                              border: emoji == reaction
                                  ? Border.all(color: tayarakRed, width: 1.5)
                                  : null,
                            ),
                            child: Text(
                              emoji,
                              textScaler: TextScaler.noScaling,
                              style: const TextStyle(fontSize: 24, height: 1.2),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            if (answer) row(_Act.reply, Icons.reply, tr('رد على الرسالة')),
            // Direction marks keep a + in front of the number inside Arabic words.
            for (final phone in phones) ...[
              row(
                _Act.call,
                Icons.call_outlined,
                tr('اتصل بـ {phone}', {'phone': '\u2066$phone\u2069'}),
                value: phone,
              ),
              row(
                _Act.copyPhone,
                Icons.dialpad,
                tr('انسخ الرقم {phone}', {'phone': '\u2066$phone\u2069'}),
                value: phone,
              ),
            ],
            if (words) ...[
              row(_Act.copy, Icons.copy_outlined, tr('انسخ الرسالة')),
              row(_Act.share, Icons.share_outlined, tr('شارك الرسالة')),
            ],
            if (report)
              row(
                _Act.report,
                Icons.flag_outlined,
                tr('الإبلاغ عن الرسالة'),
                note: tr('الدعم هيراجعها، والطرف التاني مش هيعرف مين بلّغ.'),
                color: tayarakDeepRed,
              ),
          ],
        ),
      ),
    );
  }
}

/// The answered message, small, above an answer or above the message box.
class _Quote extends StatelessWidget {
  const _Quote({
    required this.quote,
    required this.background,
    required this.bar,
    required this.ink,
  });
  final (String, String) quote;
  final Color background, bar, ink;
  @override
  Widget build(BuildContext context) {
    final (author, words) = quote;
    return Semantics(
      label: tr('رد على {author}: {words}', {'author': author, 'words': words}),
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsetsDirectional.fromSTEB(10, 5, 10, 6),
        decoration: BoxDecoration(
          color: background,
          border: BorderDirectional(start: BorderSide(color: bar, width: 3)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              author,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: ink,
                fontSize: 12,
                height: 1.4,
                fontWeight: FontWeight.w800,
              ),
            ),
            Text(
              readablePhones(words),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: ink, fontSize: 12.5, height: 1.45),
            ),
          ],
        ),
      ),
    );
  }
}

/// What people answered a message with, under it: each one once, with how many when more than one did.
class _Reactions extends StatelessWidget {
  const _Reactions(this.rows);
  final List<Json> rows;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 3),
    child: Wrap(
      spacing: 4,
      runSpacing: 4,
      children: [
        for (final row in rows)
          Semantics(
            label: tr('تفاعل {emoji}', {
              'emoji': '${row['emoji']} ${row['count']}',
            }),
            excludeSemantics: true,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
              decoration: ShapeDecoration(
                color: row['mine'] == true ? tayarakRedSoft : tayarakSurface,
                shape: StadiumBorder(
                  side: BorderSide(
                    color: row['mine'] == true ? tayarakRed : tayarakLine,
                  ),
                ),
              ),
              child: Text(
                integer(row['count']) > 1
                    ? '${row['emoji']} ${row['count']}'
                    : text(row['emoji']),
                style: const TextStyle(
                  color: tayarakInk,
                  fontSize: 13,
                  height: 1.4,
                ),
              ),
            ),
          ),
      ],
    ),
  );
}

/// A few grey words beside a name: who it is («المحل») or which order.
class _RoleChip extends StatelessWidget {
  const _RoleChip(this.label);
  final String label;
  @override
  Widget build(BuildContext context) => MediaQuery.withClampedTextScaling(
    maxScaleFactor: 1.3,
    child: DecoratedBox(
      decoration: BoxDecoration(
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(9),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
        child: Text(
          label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
            fontSize: 11.5,
            height: 1.5,
            color: tayarakMuted,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
    ),
  );
}

/// How many messages wait to be read: white on a red disc.
class _CountBadge extends StatelessWidget {
  const _CountBadge(this.count);
  final int count;
  @override
  Widget build(BuildContext context) => Semantics(
    label: tr('{count} رسالة جديدة', {'count': '$count'}),
    excludeSemantics: true,
    child: Container(
      constraints: const BoxConstraints(minWidth: 22, minHeight: 22),
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: const ShapeDecoration(
        color: tayarakRed,
        shape: StadiumBorder(),
      ),
      // Centred without growing: at the end of a list row the badge stays as wide as its number.
      child: Center(
        widthFactor: 1,
        heightFactor: 1,
        child: Text(
          '$count',
          textScaler: TextScaler.noScaling,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 12,
            height: 1.3,
            fontWeight: FontWeight.w800,
          ),
        ),
      ),
    ),
  );
}

class _DayDivider extends StatelessWidget {
  const _DayDivider(this.date);
  final String date;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Center(child: StatusChip(date)),
  );
}

/// One message: mine red at the start side, the other side's grey at the end side, support's in soft gold in the
/// middle with its name on it.
/// As wide as its words; a card is laid out inside a set width instead, because it cannot be measured first.
class _BubbleWidth extends StatelessWidget {
  const _BubbleWidth({required this.card, required this.child});
  final bool card;
  final Widget child;
  @override
  Widget build(BuildContext context) => card
      ? SizedBox(
          width: math.min(MediaQuery.sizeOf(context).width * .76 - 26, 330),
          child: child,
        )
      : IntrinsicWidth(child: child);
}

class _Bubble extends StatelessWidget {
  const _Bubble({
    super.key,
    required this.row,
    required this.photo,
    this.card,
    required this.time,
    required this.author,
    required this.read,
    required this.quote,
    required this.reactions,
    required this.onActions,
  });
  final Json row;
  final Widget? photo;

  /// A pharmacy's invoice, in place of its words.
  final Widget? card;
  final String time, author;
  final bool read;

  /// Who wrote the answered message, and its words.
  final (String, String)? quote;
  final List<Json> reactions;
  final VoidCallback? onActions;
  @override
  Widget build(BuildContext context) {
    final staff = row['fromStaff'] == true;
    final mine = row['mine'] == true && !staff;
    final body = text(row['body']);
    final background = staff
        ? tayarakGoldSoft
        : mine
        ? tayarakRed
        : tayarakCanvas;
    final ink = mine ? Colors.white : tayarakInk;
    final radius = BorderRadiusDirectional.only(
      topStart: const Radius.circular(18),
      topEnd: const Radius.circular(18),
      bottomStart: Radius.circular(mine ? 6 : 18),
      bottomEnd: Radius.circular(mine || staff ? 18 : 6),
    );
    final status = mine ? (read ? tr('اتقرت') : tr('اتبعتت')) : '';
    final picture = photo != null && !staff;
    return Align(
      alignment: staff
          ? Alignment.center
          : mine
          ? AlignmentDirectional.centerStart
          : AlignmentDirectional.centerEnd,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: MediaQuery.sizeOf(context).width * (staff ? 0.9 : 0.76),
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: staff
                ? CrossAxisAlignment.center
                : mine
                ? CrossAxisAlignment.start
                : CrossAxisAlignment.end,
            children: [
              _Tappable(
                onTap: onActions,
                radius: radius,
                child: Semantics(
                  // Who wrote it is said, not drawn: the side and the colour show it to the eye.
                  label: staff ? null : author,
                  child: Container(
                    constraints: const BoxConstraints(
                      minWidth: 64,
                      minHeight: 48,
                    ),
                    padding: picture
                        ? const EdgeInsets.all(5)
                        : const EdgeInsets.fromLTRB(13, 9, 13, 7),
                    decoration: BoxDecoration(
                      color: background,
                      borderRadius: radius,
                    ),
                    child: _BubbleWidth(
                      card: card != null,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (staff)
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Icon(
                                  Icons.verified_user_outlined,
                                  size: 14,
                                  color: warningInk,
                                ),
                                const SizedBox(width: 4),
                                Flexible(
                                  child: Text(
                                    author,
                                    style: const TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                      color: warningInk,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          if (quote != null)
                            Padding(
                              padding: EdgeInsets.only(
                                top: staff ? 4 : 0,
                                bottom: 5,
                              ),
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(10),
                                child: _Quote(
                                  quote: quote!,
                                  // Darker than the red, so the white words stay easy to read.
                                  background: mine
                                      ? const Color(0x33000000)
                                      : tayarakSurface,
                                  bar: mine ? Colors.white : tayarakRed,
                                  ink: mine ? Colors.white : tayarakInk,
                                ),
                              ),
                            ),
                          if (card != null)
                            card!
                          else if (photo != null)
                            Align(
                              alignment: AlignmentDirectional.centerStart,
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(14),
                                child: photo,
                              ),
                            )
                          else
                            MessageText(
                              body,
                              linkColor: mine ? Colors.white : tayarakDeepRed,
                              style: TextStyle(
                                color: ink,
                                fontSize: 14.5,
                                height: 1.5,
                              ),
                            ),
                          Padding(
                            padding: EdgeInsets.only(
                              top: 2,
                              left: picture ? 8 : 0,
                              right: picture ? 8 : 0,
                            ),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.end,
                              children: [
                                Flexible(
                                  child: Text(
                                    time,
                                    style: TextStyle(
                                      fontSize: 11,
                                      height: 1.4,
                                      color: mine ? Colors.white : tayarakMuted,
                                    ),
                                  ),
                                ),
                                if (mine) ...[
                                  const SizedBox(width: 4),
                                  Icon(
                                    read ? Icons.done_all : Icons.done,
                                    size: 15,
                                    color: Colors.white,
                                    semanticLabel: status,
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              if (reactions.isNotEmpty) _Reactions(reactions),
            ],
          ),
        ),
      ),
    );
  }
}

/// A message with something to do with it: a tap or a long press offers it.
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
          hint: tr('اضغط علشان ترد على الرسالة أو تنسخها'),
          child: Material(
            type: MaterialType.transparency,
            child: InkWell(
              onTap: onTap,
              onLongPress: onTap,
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
    padding: const EdgeInsets.symmetric(vertical: 32),
    child: Column(
      children: [
        DecoratedBox(
          decoration: const BoxDecoration(
            color: tayarakCanvas,
            shape: BoxShape.circle,
          ),
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Icon(
              partyIcon(peer, channel),
              size: 34,
              color: tayarakMuted,
            ),
          ),
        ),
        const SizedBox(height: 12),
        Text(
          tr('لسه مفيش رسايل.'),
          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16.5),
        ),
        const SizedBox(height: 2),
        Text(
          tr('ابدأ برسالة قصيرة، أو اختار رد جاهز من تحت.'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
        ),
      ],
    ),
  );
}

/// What this conversation is for and what never to send in it: small grey words above the first message.
class _Notice extends StatelessWidget {
  const _Notice({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 2),
          child: Icon(Icons.lock_outline, size: 15, color: tayarakMuted),
        ),
        const SizedBox(width: 6),
        Expanded(
          child: Text(
            text,
            style: const TextStyle(
              fontSize: 12.5,
              height: 1.6,
              color: tayarakMuted,
            ),
          ),
        ),
      ],
    ),
  );
}

/// No more messages here, and why: a quiet grey strip where the composer would be.
class _ClosedBar extends StatelessWidget {
  const _ClosedBar({required this.text, this.action});
  final String text;
  final Widget? action;
  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: Container(
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 6, 16, 12),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      decoration: BoxDecoration(
        color: tayarakCanvas,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Padding(
                padding: EdgeInsets.only(top: 2),
                child: Icon(Icons.lock_outline, size: 18, color: tayarakMuted),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  text,
                  style: const TextStyle(fontSize: 13.5, height: 1.6),
                ),
              ),
            ],
          ),
          if (action != null)
            Align(alignment: AlignmentDirectional.centerEnd, child: action),
        ],
      ),
    ),
  );
}

/// A ready reply: one tap sends it.
class _ReplyPill extends StatelessWidget {
  const _ReplyPill(this.label, this.onTap);
  final String label;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    enabled: onTap != null,
    child: InkWell(
      onTap: onTap,
      customBorder: const StadiumBorder(),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
        child: Center(
          widthFactor: 1,
          child: DecoratedBox(
            decoration: const ShapeDecoration(
              color: tayarakSurface,
              shape: StadiumBorder(side: BorderSide(color: tayarakField)),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
              child: Text(
                label,
                style: TextStyle(
                  color: onTap == null ? tayarakMuted : tayarakInk,
                  fontSize: 13.5,
                  height: 1.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ),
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
    required this.focus,
    required this.quote,
    required this.onUnquote,
  });
  final FocusNode focus;

  /// The message being answered.
  final (String, String)? quote;
  final VoidCallback onUnquote;
  final VoidCallback onPhoto;
  final TextEditingController draft;
  final bool busy, pending;
  final List<String> replies;
  final ValueChanged<String> onQuick;
  final VoidCallback onSend;
  @override
  Widget build(BuildContext context) {
    OutlineInputBorder pill(Color color, [double width = 1]) =>
        OutlineInputBorder(
          borderRadius: BorderRadius.circular(24),
          borderSide: BorderSide(color: color, width: width),
        );
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (replies.isNotEmpty)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: SingleChildScrollView(
              key: const ValueKey('quick-replies'),
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsetsDirectional.fromSTEB(16, 0, 8, 4),
              child: Row(
                children: [
                  for (final reply in replies)
                    Padding(
                      padding: const EdgeInsetsDirectional.only(end: 8),
                      child: _ReplyPill(
                        reply,
                        busy ? null : () => onQuick(reply),
                      ),
                    ),
                ],
              ),
            ),
          ),
        DecoratedBox(
          decoration: const BoxDecoration(
            color: tayarakSurface,
            border: Border(top: BorderSide(color: tayarakLine)),
          ),
          child: SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (pending)
                    Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsetsDirectional.fromSTEB(
                        12,
                        10,
                        4,
                        2,
                      ),
                      decoration: BoxDecoration(
                        color: tayarakGoldSoft,
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Icon(
                                Icons.sync_problem,
                                color: warningInk,
                                size: 20,
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  tr(
                                    'مش متأكدين إن الرسالة وصلت. ابعتها تاني ومش هتتكرر.',
                                  ),
                                  style: const TextStyle(
                                    color: warningInk,
                                    fontSize: 13.5,
                                    height: 1.6,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                            ],
                          ),
                          Align(
                            alignment: AlignmentDirectional.centerEnd,
                            child: TextButton(
                              onPressed: busy ? null : onSend,
                              child: Text(tr('ابعت نفس الرسالة تاني')),
                            ),
                          ),
                        ],
                      ),
                    ),
                  if (quote != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Row(
                        children: [
                          Expanded(
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(10),
                              child: _Quote(
                                quote: quote!,
                                background: tayarakCanvas,
                                bar: tayarakRed,
                                ink: tayarakInk,
                              ),
                            ),
                          ),
                          const SizedBox(width: 4),
                          DiscButton(
                            icon: Icons.close,
                            tooltip: tr('إلغاء الرد'),
                            onPressed: busy || pending ? null : onUnquote,
                          ),
                        ],
                      ),
                    ),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      DiscButton(
                        icon: Icons.photo_camera_outlined,
                        tooltip: tr('ابعت صورة'),
                        onPressed: busy || pending ? null : onPhoto,
                      ),
                      const SizedBox(width: 4),
                      Expanded(
                        child: TextField(
                          controller: draft,
                          focusNode: focus,
                          enabled: !busy && !pending,
                          maxLength: 1000,
                          minLines: 1,
                          maxLines: 4,
                          decoration: InputDecoration(
                            // The grey words inside the pill are the field's name: they leave when typing starts.
                            labelText: tr('اكتب رسالة…'),
                            floatingLabelBehavior: FloatingLabelBehavior.never,
                            counterText: '',
                            isDense: true,
                            filled: true,
                            fillColor: tayarakCanvas,
                            contentPadding: const EdgeInsets.symmetric(
                              horizontal: 16,
                              vertical: 12,
                            ),
                            border: pill(tayarakLine),
                            enabledBorder: pill(tayarakLine),
                            disabledBorder: pill(tayarakLine),
                            focusedBorder: pill(tayarakRed, 1.5),
                          ),
                        ),
                      ),
                      const SizedBox(width: 4),
                      DiscButton(
                        icon: Icons.arrow_upward_rounded,
                        tooltip: tr('إرسال'),
                        fill: tayarakRed,
                        color: Colors.white,
                        onPressed:
                            busy || pending || plainMessage(draft.text).isEmpty
                            ? null
                            : onSend,
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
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

  /// The same words as [titleOf], in two parts for a row: the name, and the small chip beside it that says which
  /// order it is about (or that there is none).
  (String, String) nameOf(Json row) {
    final channel = text(row['channel']);
    final peer = peerOf(channel, widget.api.identity?.role);
    final shop = row['shopName'];
    final code = orderCode(text(row['orderId']));
    final named = peer == ChatParty.shop && shop is String && shop.isNotEmpty;
    if (channel == anythingChatChannel) {
      return (partyName(peer), tr('اطلب أي حاجة {code}', {'code': code}));
    }
    if (channel == pharmacyChatChannel && row['kind'] == 'SHOP') {
      return named
          ? (shop, tr('قبل الطلب'))
          : (partyName(peer, shopChatChannel), tr('من غير طلب'));
    }
    if (channel == pharmacyChatChannel) {
      return named
          ? (shop, tr('صيدلية'))
          : (partyName(peer, pharmacyChatChannel), tr('من غير طلب'));
    }
    return (named ? shop : partyName(peer), tr('طلب {code}', {'code': code}));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: tayarakBar(context, title: tr('محادثاتي')),
    body: PageBody(
      onRefresh: load,
      children: [
        if (items == null && error == null) const LoadingState(),
        if (error != null) Notice(error!),
        if (items != null && items!.isEmpty && error == null)
          EmptyState(
            icon: Icons.forum_outlined,
            title: tr('مفيش محادثات مفتوحة دلوقتي.'),
            message: tr('المحادثة بتظهر هنا لما يكون عندك طلب شغال.'),
          ),
        for (final row in items ?? const <Json>[])
          _InboxTile(
            name: nameOf(row).$1,
            about: nameOf(row).$2,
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
        if (items?.isNotEmpty ?? false)
          Padding(
            padding: const EdgeInsets.only(top: 20, bottom: 8),
            child: Text(
              tr('رسايل الطلب بتتقفل بعد ما الطلب يخلص.'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
            ),
          ),
      ],
    ),
  );
}

/// One conversation in the list: who, about what, the last words, when, and how many are new.
class _InboxTile extends StatelessWidget {
  const _InboxTile({
    required this.name,
    required this.about,
    required this.peer,
    required this.channel,
    required this.row,
    required this.onTap,
  });
  final String name, about, channel;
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
        // The word the service keeps for a picture is Arabic; the app writes its own.
        : '$who${last['kind'] == 'PHOTO' ? tr('صورة') : text(last['body'])}';
    final (_, time) = last == null ? ('', '') : _messageMoment(last);
    final (ink, fill) = switch (peer) {
      ChatParty.rider => (infoInk, infoSoft),
      ChatParty.shop => (warningInk, tayarakGoldSoft),
      ChatParty.customer => (successInk, successSoft),
    };
    return MergeSemantics(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Row(
            children: [
              Container(
                width: 52,
                height: 52,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: fill, shape: BoxShape.circle),
                child: Icon(partyIcon(peer, channel), color: ink, size: 24),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 6,
                      runSpacing: 2,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          name,
                          style: TextStyle(
                            fontSize: 14.5,
                            height: 1.5,
                            fontWeight: unread > 0
                                ? FontWeight.w800
                                : FontWeight.w700,
                          ),
                        ),
                        _RoleChip(about),
                      ],
                    ),
                    Text(
                      preview,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.6,
                        color: unread > 0 ? tayarakInk : tayarakMuted,
                        fontWeight: unread > 0
                            ? FontWeight.w700
                            : FontWeight.w500,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  if (time.isNotEmpty)
                    Text(
                      time,
                      style: const TextStyle(
                        fontSize: 11.5,
                        height: 1.5,
                        color: tayarakMuted,
                      ),
                    ),
                  if (unread > 0)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: _CountBadge(unread),
                    )
                  else if (row['closed'] == true)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Icon(
                        Icons.lock_outline,
                        size: 16,
                        color: tayarakMuted,
                        semanticLabel: tr('مقفولة'),
                      ),
                    ),
                ],
              ),
            ],
          ),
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
      trailing: unread > 0 ? _CountBadge(unread) : null,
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
