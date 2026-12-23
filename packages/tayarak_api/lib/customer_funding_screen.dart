import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';

import 'funding_money.dart';
import 'l10n.dart';
import 'ui.dart';
export 'funding_money.dart' show parseFundingEgp;

class _Command {
  _Command(this.kind, this.target, this.body) : key = mutationKey();
  final String kind, target, key;
  final Json body;
}

class CustomerFundingScreen extends StatefulWidget {
  const CustomerFundingScreen({
    super.key,
    required this.api,
    required this.vendorOrderId,
  });
  final TayarakApi api;
  final String vendorOrderId;
  @override
  State<CustomerFundingScreen> createState() => _CustomerFundingScreenState();
}

class _CustomerFundingScreenState extends State<CustomerFundingScreen> {
  Json? view;
  List<Json> claims = [];
  String? before, error, mode, notice;
  bool busy = false, agreed = false;
  _Command? pending;
  final amount = TextEditingController();
  static Map<String, String> get labels => {
    'RIDER_COD': tr('المندوب يدفع للمحل، وإنت تدفع له عند الاستلام'),
    'CUSTOMER_DIRECT': tr('العميل يدفع للمحل مباشرة'),
    'PLATFORM_MERCHANT': tr('تدفع لطيارك، وطيارك تدفع للمحل'),
    'PLATFORM_RIDER': tr('تدفع لطيارك، وطيارك ترد للمندوب'),
  };
  static Map<String, String> get parties => {
    'RIDER': tr('المندوب'),
    'CUSTOMER': tr('العميل'),
    'MERCHANT': tr('المحل'),
    'PLATFORM': tr('المنصة'),
  };
  static Map<String, String> get states => {
    'SUBMITTED': tr('مستنية تأكيد اللي استلم'),
    'VERIFICATION_PENDING': tr('عند المراجعة المالية'),
    'REJECTED': tr('مرفوضة'),
    'WITHDRAWN': tr('اتسحبت'),
    'CONFIRMED': tr('اتأكدت'),
  };
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      work(refresh);
    });
  }

  @override
  void dispose() {
    amount.dispose();
    super.dispose();
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) return;
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
          amount.clear();
          view = null;
          claims = [];
          before = null;
          agreed = false;
          if ([400, 401, 403, 404, 409, 429, 503].contains(e.status)) {
            pending = null;
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = tr('التحديث مااشتغلش. جرّب تاني.');
          amount.clear();
          view = null;
          claims = [];
          before = null;
          agreed = false;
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

  Future<void> refresh() async {
    final data = await widget.api.fundingSnapshot(widget.vendorOrderId);
    if (data['isSandbox'] != true) {
      throw ApiException(503, tr('الدفع التجريبي مش متاح.'));
    }
    final snap = jsonObject(data['snapshot']);
    if (snap['currency'] != 'EGP') {
      throw ApiException(502, tr('عملة التمويل غير مدعومة.'));
    }
    final total = integer(snap['goodsPiasters']);
    integer(snap['orderVersion']);
    text(data['termsVersion']);
    final options = objects(data['options'])
        .where((o) => labels.containsKey(o['mode']))
        .toList();
    if (options.isEmpty) {
      throw ApiException(502, tr('اتجاهات التمويل غير متاحة.'));
    }
    final intent = data['intent'] == null ? null : jsonObject(data['intent']);
    if (intent != null && intent['currency'] != 'EGP') {
      throw ApiException(502, tr('عملة التمويل غير مدعومة.'));
    }
    final page = intent != null && intent['consent'] != null
        ? await widget.api.fundingClaims(text(intent['id']))
        : null;
    if (mounted) {
      setState(() {
        view = data;
        mode = intent == null
            ? text(options.first['mode'])
            : text(intent['mode']);
        agreed = false;
        claims = page == null ? [] : objects(page['items']);
        before = page?['nextBefore'] as String?;
        amount.text =
            '${total ~/ 100}.${(total % 100).toString().padLeft(2, '0')}';
      });
    }
  }

  Future<void> execute() async {
    final c = pending;
    if (c == null) return;
    if (c.kind == 'consent') {
      await widget.api.proposeFunding(c.target, c.body, c.key);
    } else if (c.kind == 'claim') {
      await widget.api.submitFundingClaim(c.target, c.body, c.key);
    } else {
      await widget.api.withdrawFundingClaim(
        c.target,
        integer(c.body['expectedVersion']),
        c.key,
      );
    }
    if (!mounted) return;
    pending = null;
    await refresh();
    if (mounted) {
      setState(() {
        notice = tr('اتسجل. ده مش إثبات دفع لحد ما اللي استلم يأكد.');
      });
    }
  }

  Future<void> propose() async {
    final data = view;
    if (data == null || !agreed || mode == null) return;
    final option = objects(data['options'])
            .firstWhere((o) => o['mode'] == mode),
        snap = jsonObject(data['snapshot']);
    pending = _Command('consent', widget.vendorOrderId, {
      'mode': mode,
      'rail': text(option['rail']),
      'expectedOrderVersion': integer(snap['orderVersion']),
      'expectedGoodsPiasters': integer(snap['goodsPiasters']),
      'termsVersion': text(data['termsVersion']),
      'consent': true,
    });
    await execute();
  }

  void validateAndClaim() {
    if (busy || pending != null) {
      return;
    }
    try {
      if (parseFundingEgp(amount.text) <= 0) {
        throw ApiException(400, tr('اكتب مبلغ أكبر من صفر.'));
      }
    } on ApiException catch (e) {
      setState(() {
        error = e.message;
      });
      return;
    }
    work(claim);
  }

  Future<void> claim() async {
    final data = view;
    if (data == null) return;
    final intent = jsonObject(data['intent']),
        option = objects(data['options'])
            .firstWhere((o) => o['mode'] == intent['mode']);
    final flow = const {
      'MERCHANT': 'CUSTOMER_TO_MERCHANT',
      'PLATFORM': 'CUSTOMER_TO_PLATFORM',
      'RIDER': 'CUSTOMER_TO_RIDER',
    }[option['customerGoodsPayee']];
    if (flow == null) throw ApiException(502, tr('المستفيد محتاج تحديث.'));
    final value = parseFundingEgp(amount.text);
    if (value <= 0) {
      throw ApiException(400, tr('اكتب مبلغ أكبر من صفر.'));
    }
    pending = _Command('claim', text(intent['id']), {
      'flow': flow,
      'amountPiasters': value,
      'evidenceToken': 'sandbox_${mutationKey()}',
    });
    await execute();
  }

  @override
  Widget build(BuildContext context) {
    final data = view,
        intent = data?['intent'] == null ? null : jsonObject(data!['intent']);
    final options = data == null
        ? <Json>[]
        : objects(data['options'])
              .where((o) => labels.containsKey(o['mode']))
              .toList();
    final selected = options.where((o) => o['mode'] == mode).firstOrNull;
    final locked = busy || pending != null;
    return Directionality(
      textDirection: appTextDirection,
      child: Scaffold(
        appBar: tayarakBar(
          context,
          title: tr('دفع منتجات المحل'),
          actions: [
            TextButton(
              onPressed: locked ? null : () => work(refresh),
              child: Text(tr('تحديث')),
            ),
          ],
        ),
        body: PageBody(
          children: [
            if (busy)
              LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
            Hint(
              tr(
                'سجّل لما تدفع، واللي استلم هيأكد. رسوم التوصيل لوحدها. كله تجريبي ومفيش فلوس بتتحرك من هنا.',
              ),
            ),
            if (error != null) Notice(error!),
            if (notice != null) Notice(notice!, tone: Tone.info),
            if (pending != null && !busy)
              Notice(
                tr('الرد ماوصلش. أكّد نفس الخطوة تاني ومش هتتكرر.'),
                tone: Tone.warning,
                action: FilledButton(
                  onPressed: busy ? null : () => work(execute),
                  child: Text(tr('أكّد نفس الخطوة تاني')),
                ),
              ),
            if (data != null) ...[
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const PicBox(
                      icon: Icons.storefront_outlined,
                      size: 46,
                      radius: 12,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            tr('المحل: {shop} • {branch}', {
                              'shop': text(
                                jsonObject(data['merchant'])['vendorName'],
                              ),
                              'branch': text(
                                jsonObject(data['merchant'])['label'],
                              ),
                            }),
                            style: const TextStyle(
                              fontSize: 15,
                              height: 1.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          Text(
                            tr('قيمة البضاعة: {amount}', {
                              'amount': egp(
                                integer(
                                  jsonObject(data['snapshot'])['goodsPiasters'],
                                ),
                              ),
                            }),
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 13.5,
                              height: 1.5,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const Band(space: 8),
              if (intent == null) ...[
                GroupTitle(tr('اختار طريقة الدفع')),
                TayarakSelect<String>(
                  key: ValueKey('funding-$mode'),
                  initialValue: mode,
                  hint: tr('اختار طريقة الدفع'),
                  options: [
                    for (final o in options)
                      SelectOption(text(o['mode']), labels[o['mode']]!),
                  ],
                  onChanged: locked
                      ? null
                      : (v) => setState(() {
                          mode = v;
                          agreed = false;
                        }),
                ),
                if (selected != null) ...[
                  const SizedBox(height: 10),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(
                        Icons.payments_outlined,
                        size: 20,
                        color: tayarakMuted,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          tr('هتدفع لـ: {party}', {
                            'party':
                                parties[selected['customerGoodsPayee']] ??
                                tr('غير متاح'),
                          }),
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(
                        Icons.storefront_outlined,
                        size: 20,
                        color: tayarakMuted,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          tr('اللي بيدفع للمحل: {party}', {
                            'party':
                                parties[selected['merchantInitialPayer']] ??
                                tr('غير متاح'),
                          }),
                        ),
                      ),
                    ],
                  ),
                ],
                CheckboxListTile(
                  value: agreed,
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  onChanged: locked
                      ? null
                      : (v) => setState(() => agreed = v ?? false),
                  title: Text(
                    tr('راجعت المبلغ وهدفع لمين، وموافق.'),
                    style: const TextStyle(fontSize: 14),
                  ),
                ),
                FilledButton(
                  onPressed: busy || !agreed || pending != null
                      ? null
                      : () => work(propose),
                  child: Text(tr('حفظ طريقة الدفع')),
                ),
              ] else ...[
                GroupTitle(labels[intent['mode']] ?? tr('اتجاه محتاج مراجعة')),
                Text(
                  tr(
                    'بعد ما تسجّل، اللي استلم منك هيأكد، وبعده المراجعة المالية.',
                  ),
                  style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
                ),
                if (intent['consent'] != null) ...[
                  const SizedBox(height: 12),
                  TextField(
                    controller: amount,
                    enabled: !busy && pending == null,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    inputFormatters: [latinDigits],
                    maxLength: 12,
                    decoration: InputDecoration(
                      labelText: tr('المبلغ بالجنيه'),
                      prefixIcon: const Icon(Icons.payments_outlined),
                    ),
                  ),
                  FilledButton(
                    onPressed: locked ? null : validateAndClaim,
                    child: Text(tr('أنا دفعت المبلغ ده')),
                  ),
                ],
                if (claims.isNotEmpty) const Band(),
                for (final row in claims)
                  Panel(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 10,
                          runSpacing: 4,
                          children: [
                            Text(
                              egp(integer(row['amountPiasters'])),
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            StatusChip(
                              states[row['state']] ?? tr('حدّث الحالة'),
                              tone: switch (row['state']) {
                                'CONFIRMED' => Tone.success,
                                'REJECTED' => Tone.danger,
                                'WITHDRAWN' => Tone.neutral,
                                _ => Tone.warning,
                              },
                            ),
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          tr('القاهرة: {time}', {
                            'time': serverMoment(
                              row['createdAt'],
                              text(row['createdAtCairo']),
                            ),
                          }),
                          style: const TextStyle(
                            color: tayarakMuted,
                            fontSize: 12.5,
                          ),
                        ),
                        if (row['canWithdraw'] == true &&
                            [
                              'SUBMITTED',
                              'VERIFICATION_PENDING',
                            ].contains(row['state']))
                          Align(
                            alignment: AlignmentDirectional.centerStart,
                            child: TextButton(
                              onPressed: locked
                                  ? null
                                  : () => work(() async {
                                      pending = _Command(
                                        'withdraw',
                                        text(row['id']),
                                        {
                                          'expectedVersion': integer(
                                            row['version'],
                                          ),
                                        },
                                      );
                                      await execute();
                                    }),
                              child: Text(tr('سجّلتها غلط، اسحبها')),
                            ),
                          ),
                      ],
                    ),
                  ),
                if (before != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: FilledButton.tonal(
                      onPressed: locked
                          ? null
                          : () => work(() async {
                              final page = await widget.api.fundingClaims(
                                text(intent['id']),
                                before: before,
                              );
                              if (mounted) {
                                setState(() {
                                  claims = [
                                    ...claims,
                                    ...objects(page['items']),
                                  ];
                                  before = page['nextBefore'] as String?;
                                });
                              }
                            }),
                      child: Text(tr('أقدم')),
                    ),
                  ),
              ],
            ],
          ],
        ),
      ),
    );
  }
}
