import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'funding_money.dart';

class _RiderCommand {
  _RiderCommand(
    this.target,
    this.body, {
    this.withdraw = false,
    this.acknowledge = false,
  }) : key = mutationKey();
  final String target, key;
  final Json body;
  final bool withdraw, acknowledge;
}

class RiderFundingScreen extends StatefulWidget {
  const RiderFundingScreen({super.key, required this.api, this.vendorOrderId});
  final TayarakApi api;

  /// Opens this shop's payment directly when the Rider stands in front of it.
  final String? vendorOrderId;
  @override
  State<RiderFundingScreen> createState() => _RiderFundingScreenState();
}

class _RiderFundingScreenState extends State<RiderFundingScreen> {
  List<Json> rows = [], claims = [];
  Json? selected;
  String? before, claimBefore, error, notice, ackConsent;
  bool busy = false;
  _RiderCommand? pending;
  final amount = TextEditingController();
  static const modes = {
    'RIDER_COD': 'إنت تدفع للمحل، والعميل يرد لك',
    'PLATFORM_RIDER': 'إنت تدفع للمحل، وطيارك ترد لك',
    'CUSTOMER_DIRECT': 'العميل بيدفع للمحل بنفسه',
    'PLATFORM_MERCHANT': 'طيارك بتدفع للمحل',
  };
  static const states = {
    'SUBMITTED': 'مستنية تأكيد اللي استلم',
    'VERIFICATION_PENDING': 'عند المراجعة المالية',
    'REJECTED': 'مرفوضة',
    'WITHDRAWN': 'اتسحبت',
    'CONFIRMED': 'اتأكدت',
  };
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      work(() async {
        await load();
        final here = rows
            .where((row) => row['vendorOrderId'] == widget.vendorOrderId)
            .firstOrNull;
        if (here != null && mounted) await open(here);
      });
    });
  }

  @override
  void dispose() {
    amount.dispose();
    super.dispose();
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) {
      return;
    }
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
          rows = [];
          claims = [];
          selected = null;
          ackConsent = null;
          before = null;
          claimBefore = null;
          amount.clear();
          ackConsent = null;
          if ([400, 401, 403, 404, 409, 429, 503].contains(e.status)) {
            pending = null;
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = 'التحديث مااشتغلش. جرّب تاني.';
          rows = [];
          claims = [];
          selected = null;
          ackConsent = null;
          before = null;
          claimBefore = null;
          amount.clear();
          ackConsent = null;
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

  Future<void> load({bool older = false}) async {
    final data = await widget.api.riderFunding(before: older ? before : null);
    if (data['isSandbox'] != true || data['paymentInstructions'] != false) {
      throw const ApiException(503, 'عرض تجريبي فقط، مش تعليمات دفع.');
    }
    final items = objects(data['items']);
    for (final row in items) {
      if (row['isSandbox'] != true || row['currency'] != 'EGP') {
        throw const ApiException(502, 'بيانات تمويل غير صالحة.');
      }
      integer(row['expectedPiasters']);
      text(row['id']);
    }
    if (mounted) {
      setState(() {
        rows = older ? [...rows, ...items] : items;
        before = data['nextBefore'] as String?;
        if (!older) {
          selected = null;
          ackConsent = null;
          claims = [];
          claimBefore = null;
        }
      });
    }
  }

  Future<void> open(Json row, {bool older = false}) async {
    final page = await widget.api.fundingClaims(
      text(row['id']),
      before: older ? claimBefore : null,
    );
    if (mounted) {
      setState(() {
        selected = row;
        ackConsent = null;
        claims = older
            ? [...claims, ...objects(page['items'])]
            : objects(page['items']);
        claimBefore = page['nextBefore'] as String?;
        if (!older) {
          final value = integer(row['expectedPiasters']);
          amount.text =
              '${value ~/ 100}.${(value % 100).toString().padLeft(2, '0')}';
        }
      });
    }
  }

  Future<void> execute() async {
    final c = pending;
    if (c == null) {
      return;
    }
    if (c.withdraw) {
      await widget.api.withdrawFundingClaim(
        c.target,
        integer(c.body['expectedVersion']),
        c.key,
      );
    } else if (c.acknowledge) {
      await widget.api.acknowledgeFundingClaim(c.target, c.body, c.key);
    } else {
      await widget.api.submitFundingClaim(c.target, c.body, c.key);
    }
    if (!mounted) {
      return;
    }
    pending = null;
    final shop = selected?['id'];
    await load();
    final same = rows.where((row) => row['id'] == shop).firstOrNull;
    // Stay on this shop, so the Rider sees what happens next.
    if (same != null && mounted) await open(same);
    if (mounted) {
      setState(() {
        notice = 'اتسجل.';
      });
    }
  }

  void submit() {
    if (busy || pending != null || selected == null) {
      return;
    }
    int value;
    try {
      value = parseFundingEgp(amount.text);
      if (value <= 0) {
        throw const ApiException(400, 'المبلغ لازم يكون موجب.');
      }
    } on ApiException catch (e) {
      setState(() {
        error = e.message;
      });
      return;
    }
    work(() async {
      pending = _RiderCommand(text(selected!['id']), {
        'flow': 'RIDER_TO_MERCHANT',
        'amountPiasters': value,
        'evidenceToken': 'sandbox_${mutationKey()}',
      });
      await execute();
    });
  }

  @override
  Widget build(BuildContext context) => Directionality(
    textDirection: TextDirection.rtl,
    child: Scaffold(
      appBar: AppBar(title: const Text('فلوس بضاعة طلباتك')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'سجّل اللي دفعته للمحل، وأكّد اللي استلمته من العميل. ده تمن البضاعة بس، وأجرتك في «حسابي مع طيارك».',
          ),
          OutlinedButton(
            onPressed: busy || pending != null
                ? null
                : () => work(() => load()),
            child: const Text('تحديث'),
          ),
          if (busy) const LinearProgressIndicator(),
          if (error != null) Text(error!),
          if (notice != null) Text(notice!),
          if (pending != null && !busy) ...[
            const Text('الرد ماوصلش. أكّد نفس الخطوة تاني ومش هتتكرر.'),
            FilledButton(
              onPressed: () => work(execute),
              child: const Text('أكّد نفس الخطوة تاني'),
            ),
          ],
          if (rows.isEmpty && !busy)
            const Text('مفيش طلبات معاك محتاجة دفع بضاعة.'),
          for (final row in rows)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      '${text(row['merchantName'])} • ${text(row['branchLabel'])}',
                    ),
                    Text(modes[row['mode']] ?? 'خطة محتاجة مراجعة'),
                    Text(
                      'تمن البضاعة: ${egp(integer(row['expectedPiasters']))}',
                    ),
                    OutlinedButton(
                      onPressed: busy || pending != null
                          ? null
                          : () => work(() => open(row)),
                      child: const Text('تسجيل الدفع ومتابعته'),
                    ),
                  ],
                ),
              ),
            ),
          if (before != null)
            OutlinedButton(
              onPressed: busy || pending != null
                  ? null
                  : () => work(() => load(older: true)),
              child: const Text('أقدم'),
            ),
          if (selected != null) ...[
            Text(text(selected!['merchantName'])),
            if ([
              'RIDER_COD',
              'PLATFORM_RIDER',
            ].contains(selected!['mode'])) ...[
              TextField(
                controller: amount,
                enabled: !busy && pending == null,
                maxLength: 12,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: const InputDecoration(
                  labelText: 'المبلغ اللي دفعته بالجنيه',
                ),
              ),
              FilledButton(
                onPressed: busy || pending != null ? null : submit,
                child: const Text('دفعت للمحل'),
              ),
            ] else
              const Text('مش مطلوب منك تدفع للمحل ده.'),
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
                      if (row['acknowledgedByPayee'] == true)
                        const Text('اللي استلم أكّد. فاضل المراجعة المالية.'),
                      if (row['canAcknowledge'] == true &&
                          row['flow'] == 'CUSTOMER_TO_RIDER' &&
                          [
                            'SUBMITTED',
                            'VERIFICATION_PENDING',
                          ].contains(row['state'])) ...[
                        CheckboxListTile(
                          value: ackConsent == row['id'],
                          onChanged: busy || pending != null
                              ? null
                              : (v) => setState(
                                  () => ackConsent = v == true
                                      ? text(row['id'])
                                      : null,
                                ),
                          title: const Text(
                            'استلمت تمن البضاعة ده من العميل. رسوم التوصيل مش منه.',
                          ),
                        ),
                        OutlinedButton(
                          onPressed:
                              busy || pending != null || ackConsent != row['id']
                              ? null
                              : () => work(() async {
                                  pending = _RiderCommand(text(row['id']), {
                                    'expectedVersion': integer(row['version']),
                                    'amountPiasters': integer(
                                      row['amountPiasters'],
                                    ),
                                    'acknowledge': true,
                                  }, acknowledge: true);
                                  await execute();
                                }),
                          child: const Text('استلمت من العميل'),
                        ),
                      ],
                      if (row['canWithdraw'] == true &&
                          [
                            'SUBMITTED',
                            'VERIFICATION_PENDING',
                          ].contains(row['state']))
                        TextButton(
                          onPressed: busy || pending != null
                              ? null
                              : () => work(() async {
                                  pending = _RiderCommand(text(row['id']), {
                                    'expectedVersion': integer(row['version']),
                                  }, withdraw: true);
                                  await execute();
                                }),
                          child: const Text('سجّلتها غلط، اسحبها'),
                        ),
                    ],
                  ),
                ),
              ),
            if (claimBefore != null)
              OutlinedButton(
                onPressed: busy || pending != null
                    ? null
                    : () => work(() => open(selected!, older: true)),
                child: const Text('أقدم'),
              ),
          ],
        ],
      ),
    ),
  );
}
