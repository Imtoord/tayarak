import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';

int parseFundingEgp(String input) {
  final normalized = input
      .trim()
      .replaceAllMapped(RegExp('[٠-٩۰-۹]'), (m) {
        final c = m[0]!.codeUnitAt(0);
        return '${c >= 0x6f0 ? c - 0x6f0 : c - 0x660}';
      })
      .replaceAll('٫', '.');
  if (!RegExp(r'^\d{1,8}(?:\.\d{1,2})?$').hasMatch(normalized)) {
    throw const ApiException(
      400,
      'اكتب جنيه وقروش لحد رقمين بعد العلامة، بدون فواصل آلاف.',
    );
  }
  final p = normalized.split('.');
  final value =
      int.parse(p[0]) * 100 +
      int.parse(p.length == 1 ? '0' : p[1].padRight(2, '0'));
  if (value > 2147483647) {
    throw const ApiException(400, 'المبلغ أكبر من الحد المدعوم.');
  }
  return value;
}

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
  static const labels = {
    'RIDER_COD': 'المندوب يدفع للمحل • العميل يعوضه',
    'CUSTOMER_DIRECT': 'العميل يدفع للمحل مباشرة',
    'PLATFORM_MERCHANT': 'العميل للمنصة • المنصة للمحل',
    'PLATFORM_RIDER': 'العميل للمنصة • المنصة تعوض المندوب',
  };
  static const parties = {
    'RIDER': 'المندوب',
    'CUSTOMER': 'العميل',
    'MERCHANT': 'المحل',
    'PLATFORM': 'المنصة',
  };
  static const states = {
    'SUBMITTED': 'مطالبة غير متحققة',
    'VERIFICATION_PENDING': 'بانتظار تحقق مستقل',
    'REJECTED': 'مرفوضة',
    'WITHDRAWN': 'مسحوبة',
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
          error = 'تعذّر التحديث. أعد نفس الإجراء لو النتيجة مش مؤكدة.';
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
      throw const ApiException(503, 'شاشة تمويل تجريبية فقط.');
    }
    final snap = jsonObject(data['snapshot']);
    if (snap['currency'] != 'EGP') {
      throw const ApiException(502, 'عملة التمويل غير مدعومة.');
    }
    final total = integer(snap['goodsPiasters']);
    integer(snap['orderVersion']);
    text(data['termsVersion']);
    final options = objects(data['options'])
        .where((o) => labels.containsKey(o['mode']))
        .toList();
    if (options.isEmpty) {
      throw const ApiException(502, 'اتجاهات التمويل غير متاحة.');
    }
    final intent = data['intent'] == null ? null : jsonObject(data['intent']);
    if (intent != null && intent['currency'] != 'EGP') {
      throw const ApiException(502, 'عملة التمويل غير مدعومة.');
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
        notice = 'اتسجل الإجراء التجريبي. ده مش إثبات دفع أو استرداد.';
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
        throw const ApiException(400, 'المطالبة لازم تكون بمبلغ موجب.');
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
    if (flow == null) throw const ApiException(502, 'المستفيد محتاج تحديث.');
    final value = parseFundingEgp(amount.text);
    if (value <= 0) {
      throw const ApiException(400, 'المطالبة لازم تكون بمبلغ موجب.');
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
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(title: const Text('تمويل البضاعة • تجريبي')),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const Text(
              'تسجيل خيار أو مطالبة مش إثبات دفع. رسوم التوصيل منفصلة، ومفيش تحويلات حقيقية من الشاشة.',
            ),
            OutlinedButton(
              onPressed: busy || pending != null ? null : () => work(refresh),
              child: const Text('تحديث التمويل والمطالبات'),
            ),
            if (busy) const LinearProgressIndicator(),
            if (error != null) Text(error!),
            if (notice != null) Text(notice!),
            if (pending != null && !busy) ...[
              const Text(
                'النتيجة مش مؤكدة. أعد نفس الإجراء. لو قفلت الصفحة، حدّث الحالة قبل إجراء جديد.',
              ),
              FilledButton(
                onPressed: busy ? null : () => work(execute),
                child: const Text('إعادة تأكيد نفس الإجراء'),
              ),
            ],
            if (data != null) ...[
              Text(
                'المحل: ${text(jsonObject(data['merchant'])['vendorName'])} • ${text(jsonObject(data['merchant'])['label'])}',
              ),
              Text(
                'قيمة البضاعة: ${egp(integer(jsonObject(data['snapshot'])['goodsPiasters']))}',
              ),
              if (intent == null) ...[
                DropdownButton<String>(
                  isExpanded: true,
                  value: mode,
                  items: options
                      .map(
                        (o) => DropdownMenuItem(
                          value: text(o['mode']),
                          child: Text(
                            labels[o['mode']]!,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      )
                      .toList(),
                  onChanged: busy || pending != null
                      ? null
                      : (v) => setState(() {
                          mode = v;
                          agreed = false;
                        }),
                ),
                if (selected != null) ...[
                  Text(
                    'مستفيد دفع العميل: ${parties[selected['customerGoodsPayee']] ?? 'غير متاح'}',
                  ),
                  Text(
                    'اللي بيدفع للمحل أولًا: ${parties[selected['merchantInitialPayer']] ?? 'غير متاح'}',
                  ),
                ],
                CheckboxListTile(
                  value: agreed,
                  onChanged: busy || pending != null
                      ? null
                      : (v) => setState(() => agreed = v ?? false),
                  title: const Text(
                    'راجعت المبلغ والمستفيد، وموافق على اتجاه التمويل التجريبي',
                  ),
                ),
                FilledButton(
                  onPressed: busy || !agreed || pending != null
                      ? null
                      : () => work(propose),
                  child: const Text('تسجيل موافقة التمويل'),
                ),
              ] else ...[
                Text(labels[intent['mode']] ?? 'اتجاه محتاج مراجعة'),
                const Text(
                  'المطالبة مجرد ادعاء تجريبي بدون رفع إيصال أو تأكيد بنك.',
                ),
                if (intent['consent'] != null) ...[
                  TextField(
                    controller: amount,
                    enabled: !busy && pending == null,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    maxLength: 12,
                    decoration: const InputDecoration(
                      labelText: 'مبلغ المطالبة بالجنيه • لحد رقمين قروش',
                    ),
                  ),
                  OutlinedButton(
                    onPressed: busy || pending != null
                        ? null
                        : validateAndClaim,
                    child: const Text('تسجيل مطالبة غير متحققة'),
                  ),
                ],
                for (final row in claims)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(egp(integer(row['amountPiasters']))),
                          Text(states[row['state']] ?? 'حدّث الحالة'),
                          Text('القاهرة: ${text(row['createdAtCairo'])}'),
                          if (text(row['flow']).startsWith('CUSTOMER_') &&
                              [
                                'SUBMITTED',
                                'VERIFICATION_PENDING',
                              ].contains(row['state']))
                            TextButton(
                              onPressed: busy || pending != null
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
                              child: const Text('سحب المطالبة • مش استرداد'),
                            ),
                        ],
                      ),
                    ),
                  ),
                if (before != null)
                  OutlinedButton(
                    onPressed: busy || pending != null
                        ? null
                        : () => work(() async {
                            final page = await widget.api.fundingClaims(
                              text(intent['id']),
                              before: before,
                            );
                            if (mounted) {
                              setState(() {
                                claims = [...claims, ...objects(page['items'])];
                                before = page['nextBefore'] as String?;
                              });
                            }
                          }),
                    child: const Text('مطالبات أقدم'),
                  ),
              ],
            ],
          ],
        ),
      ),
    );
  }
}
