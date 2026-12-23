/// «الدعم» (design v5): reached from «حسابي» and from each order, instead of a tab of its own. Writing to Tayarak,
/// the returns and reports, and short answers to the usual questions.
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'customer_design.dart';

List<(String, String)> get helpTopics => [
  (
    tr('عايز ألغي طلبي'),
    tr(
      'افتح «طلباتي» ودوس «تابع الطلب»، وبعدين «التفاصيل»، واختار «إلغاء الطلب». الإلغاء بيشمل كل المحلات. لو المندوب استلم حاجة من المحل، خدمة العملاء بتراجع طلبك.',
    ),
  ),
  (
    tr('المنتج وصل تالف أو ناقص'),
    tr(
      'افتح «طلباتي» ودوس «تفاصيل الطلب» عند الطلب اللي وصل، واختار «رجّع منتجات». خدمة العملاء هتراجع وتقولك إزاي البضاعة وفلوسك يرجعوا. لو مش لاقيها، كلّم طيارك من هنا.',
    ),
  ),
  (
    tr('إزاي أكلم المحل أو المندوب؟'),
    tr(
      'افتح «طلباتي» ودوس «تابع الطلب». لو المحادثة مفتوحة في منطقتك، هتلاقي «كلّم المحل»، و«كلّم المندوب» بعد ما ياخد الطلب.',
    ),
  ),
  (
    tr('سعر التوصيل بيتحسب إزاي؟'),
    tr(
      'السعر بيطلع من عنوانك والمحلات ووسيلة التوصيل، وبيظهر لك قبل أي تأكيد.',
    ),
  ),
];

class CustomerHelpScreen extends StatelessWidget {
  const CustomerHelpScreen({super.key, required this.api});
  final TayarakApi api;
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
          for (final (question, answer) in helpTopics)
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
                  question,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                children: [
                  Text(answer, style: const TextStyle(color: tayarakInk)),
                ],
              ),
            ),
        ],
      ),
    ),
  );
}
