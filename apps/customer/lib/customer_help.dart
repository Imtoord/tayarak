/// «الدعم» (design v5): reached from «حسابي» and from each order, instead of a tab of its own. Writing to Tayarak,
/// the returns and reports, and short answers to the usual questions.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart';
import 'customer_design.dart';
import 'order_tracking.dart';

/// Which of the customer's orders an answer is about: it opens them itself.
enum HelpOrders { none, moving, returnable }

List<({String question, String answer, HelpOrders orders})> get helpTopics => [
  (
    question: tr('عايز ألغي طلبي'),
    answer: tr(
      'افتح «طلباتي» ودوس على الطلب، وانزل لآخر الصفحة هتلاقي «إلغاء الطلب». الإلغاء بيشمل كل المحلات. لو المندوب استلم حاجة من المحل، هتلاقي مكانه «اطلب إلغاء من الدعم»، وخدمة العملاء بتراجع طلبك.',
    ),
    orders: HelpOrders.moving,
  ),
  (
    question: tr('المنتج وصل تالف أو ناقص'),
    answer: tr(
      'افتح «طلباتي» ودوس على الطلب اللي وصل، واختار «رجّع منتجات». خدمة العملاء هتراجع وتقولك إزاي البضاعة وفلوسك يرجعوا. لو مش لاقيها، كلّم طيارك من هنا.',
    ),
    orders: HelpOrders.returnable,
  ),
  (
    question: tr('إزاي أكلم المحل أو المندوب؟'),
    answer: tr(
      'افتح «طلباتي» ودوس على الطلب. لو المحادثة مفتوحة في منطقتك، هتلاقي «كلّم المحل»، و«كلّم المندوب» بعد ما ياخد الطلب.',
    ),
    orders: HelpOrders.moving,
  ),
  (
    question: tr('سعر التوصيل بيتحسب إزاي؟'),
    answer: tr(
      'السعر بيطلع من عنوانك والمحلات ووسيلة التوصيل، وبيظهر لك قبل أي تأكيد.',
    ),
    orders: HelpOrders.none,
  ),
];

class CustomerHelpScreen extends StatefulWidget {
  const CustomerHelpScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<CustomerHelpScreen> createState() => _CustomerHelpScreenState();
}

class _CustomerHelpScreenState extends State<CustomerHelpScreen> {
  TayarakApi get api => widget.api;

  /// The customer's own orders, so an answer about an order can open it. The answers stand without them.
  List<LiveCustomerOrder> orders = const [];
  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  Future<void> load() async {
    if (!api.authenticated) return;
    try {
      final rows = await api.liveCustomerOrders();
      if (mounted) setState(() => orders = rows);
    } catch (_) {
      // The answers say where to press.
    }
  }

  List<LiveCustomerOrder> about(HelpOrders kind) => switch (kind) {
    HelpOrders.none => const [],
    HelpOrders.moving => movingOrders(orders),
    HelpOrders.returnable =>
      orders.where((order) => order.returnsOpen).take(3).toList(),
  };

  /// One of the customer's orders under an answer: a press opens its page.
  Widget orderRow(LiveCustomerOrder order) => LinkTile(
    icon: Icons.receipt_long_outlined,
    title: order.shopsLine.isEmpty
        ? tr('طلبك')
        : tr('طلبك من {shop}', {'shop': order.shopsLine}),
    subtitle: tr('{state} • رقم {code}', {
      'state': customerOrderState(order),
      'code': orderCode(order.id),
    }),
    onTap: () async {
      await openOrderTracking(context, api, order.id, known: order);
      if (mounted) unawaited(load());
    },
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('الدعم'))),
    body: SafeArea(
      top: false,
      child: ListView(
        padding: EdgeInsets.only(
          bottom:
              24 +
              FootBarScope.roomOf(context) +
              MediaQuery.paddingOf(context).bottom,
        ),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
            child: Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: tayarakCanvas,
                borderRadius: BorderRadius.circular(18),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const LetterAvatar(icon: Icons.support_agent, size: 48),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              tr('فريق طيارك معاك'),
                              style: const TextStyle(
                                fontSize: 17,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            Text(
                              tr('اكتب مشكلتك وتابع الرد'),
                              style: const TextStyle(color: tayarakMuted),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  if (api.authenticated)
                    FilledButton.icon(
                      onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => SupportScreen(api: api),
                        ),
                      ),
                      icon: const Icon(Icons.chat_outlined),
                      label: Text(tr('كلّم طيارك')),
                    )
                  else
                    Text(
                      tr('سجّل دخولك علشان تكتب لطيارك وتتابع الرد.'),
                      style: const TextStyle(color: tayarakMuted),
                    ),
                ],
              ),
            ),
          ),
          if (api.authenticated) ...[
            const SizedBox(height: 6),
            ListRow(
              icon: Icons.assignment_return_outlined,
              title: tr('المرتجعات والبلاغات'),
              subtitle: tr('تابع رد المحل والإدارة'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => ReturnsScreen(api: api),
                ),
              ),
            ),
          ],
          const GreyBand(margin: 8),
          SectionTitle(
            tr('أسئلة بتتكرر'),
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
          ),
          for (final topic in helpTopics)
            Theme(
              data: Theme.of(context)
                  .copyWith(dividerColor: Colors.transparent),
              child: ExpansionTile(
                tilePadding: const EdgeInsets.symmetric(horizontal: 16),
                childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
                expandedAlignment: AlignmentDirectional.centerStart,
                iconColor: tayarakInk,
                collapsedIconColor: tayarakMuted,
                title: Text(
                  topic.question,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                children: [
                  Text(topic.answer, style: const TextStyle(color: tayarakInk)),
                  for (final order in about(topic.orders)) orderRow(order),
                ],
              ),
            ),
        ],
      ),
    ),
  );
}
