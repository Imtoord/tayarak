part of 'tayarak_api.dart';

/// What people usually ask about. The service knows the same names.
Map<String, String> get supportTopics => {
  'LATE': tr('الطلب متأخر'),
  'ITEMS': tr('مشكلة في المنتجات'),
  'PAYMENT': tr('الفلوس والدفع'),
  'DELIVERY': tr('التوصيل أو المندوب'),
  'SHOP': tr('مشكلة مع محل'),
  'ACCOUNT': tr('حسابي'),
  'OTHER': tr('حاجة تانية'),
};

class SupportTicket {
  SupportTicket.fromJson(Json value)
    : id = text(value['id']),
      code = text(value['code']),
      topic = text(value['topic']),
      status = text(value['status']),
      version = integer(value['version']),
      orderCode = value['orderCode'] as String?,
      preview = value['preview'] is String ? value['preview'] as String : '',
      unread = value['unread'] == true,
      lastMessageAt = DateTime.parse(text(value['lastMessageAt'])) {
    if (!supportTopics.containsKey(topic) ||
        !const ['OPEN', 'WAITING', 'RESOLVED'].contains(status)) {
      throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
    }
  }
  final String id, code, topic, status, preview;
  final String? orderCode;
  final int version;
  final bool unread;
  final DateTime lastMessageAt;
  String get title => orderCode == null
      ? supportTopics[topic]!
      : tr('{topic} • طلب {order}', {
          'topic': supportTopics[topic],
          'order': orderCode,
        });
}

class SupportMessage {
  SupportMessage.fromJson(Json value)
    : id = text(value['id']),
      body = text(value['body']),
      fromStaff = value['fromStaff'] == true,
      at = DateTime.parse(text(value['createdAt']));
  final String id, body;
  final bool fromStaff;
  final DateTime at;
}

class SupportThread {
  SupportThread.fromJson(Json value)
    : ticket = SupportTicket.fromJson(value),
      messages = objects(value['messages'])
          .map(SupportMessage.fromJson)
          .toList();
  final SupportTicket ticket;
  final List<SupportMessage> messages;
}

extension SupportCalls on TayarakApi {
  Future<Page<SupportTicket>> supportTickets({String? before}) async {
    final page = jsonObject(
      await _request('GET', 'support/tickets', query: {'before': ?before}),
    );
    return Page(
      objects(page['items']).map(SupportTicket.fromJson).toList(),
      page['nextBefore'] as String?,
    );
  }

  Future<SupportThread> supportTicket(String id) async =>
      SupportThread.fromJson(
        jsonObject(
          await _request('GET', 'support/tickets/${Uri.encodeComponent(id)}'),
        ),
      );

  Future<SupportTicket> openSupport({
    required String topic,
    required String message,
    required String key,
    String? orderId,
    String? regionId,
  }) => _explain(
    _request(
      'POST',
      'support/tickets',
      key: key,
      body: {
        'topic': topic,
        'message': message,
        'orderId': ?orderId,
        'regionId': ?regionId,
      },
    ).then((value) => SupportTicket.fromJson(jsonObject(value))),
    {409: tr('عندك 5 طلبات مساعدة مفتوحة. كمّل في واحد منهم أو اقفله الأول.')},
  );

  Future<void> replySupport(String id, String message, String key) async =>
      _explain(
        _request(
          'POST',
          'support/tickets/${Uri.encodeComponent(id)}/messages',
          key: key,
          body: {'message': message},
        ),
        {409: tr('طلب المساعدة ده قديم. افتح طلب جديد.')},
      );

  Future<void> resolveSupport(SupportTicket ticket) async => _request(
    'PATCH',
    'support/tickets/${Uri.encodeComponent(ticket.id)}',
    key: mutationKey(),
    body: {'expectedVersion': ticket.version, 'status': 'RESOLVED'},
  );
}
