import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'rider_kit.dart';
import 'tayarak_api.dart';
import 'funding_money.dart';
import 'ui.dart';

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

  /// What the open records of paying the shop already add up to (a rejected or withdrawn one does not count).
  int get recordedPiasters => claims
      .where(
        (row) =>
            row['flow'] == 'RIDER_TO_MERCHANT' &&
            !['REJECTED', 'WITHDRAWN'].contains(row['state']),
      )
      .fold(0, (sum, row) => sum + integer(row['amountPiasters']));
  Json? selected;
  String? before, claimBefore, error, notice, ackConsent;
  bool busy = false;
  _RiderCommand? pending;
  final amount = TextEditingController();
  static Map<String, String> get modes => {
    'RIDER_COD': tr('إنت تدفع للمحل، والعميل يرد لك'),
    'PLATFORM_RIDER': tr('إنت تدفع للمحل، وطيارك ترد لك'),
    'CUSTOMER_DIRECT': tr('العميل بيدفع للمحل بنفسه'),
    'PLATFORM_MERCHANT': tr('طيارك بتدفع للمحل'),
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
          error = tr('التحديث مااشتغلش. جرّب تاني.');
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
      throw ApiException(503, tr('عرض تجريبي فقط، مش تعليمات دفع.'));
    }
    final items = objects(data['items']);
    for (final row in items) {
      if (row['isSandbox'] != true || row['currency'] != 'EGP') {
        throw ApiException(502, tr('بيانات تمويل غير صالحة.'));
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
        notice = tr('اتسجل.');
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
        throw ApiException(400, tr('المبلغ لازم يكون موجب.'));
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

  Tone tone(Object? state) => switch (state) {
    'CONFIRMED' => Tone.success,
    'REJECTED' => Tone.danger,
    'WITHDRAWN' => Tone.neutral,
    _ => Tone.warning,
  };

  /// One shop whose goods this Rider pays for, or is paid back for.
  Widget shop(Json row, bool locked) => Panel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        KitRow(
          icon: Icons.storefront_outlined,
          title: [
            text(row['merchantName']),
            ?branchNote(text(row['merchantName']), text(row['branchLabel'])),
          ].join(' • '),
          subtitle: modes[row['mode']] ?? tr('خطة محتاجة مراجعة'),
        ),
        KvRow(
          tr('تمن البضاعة'),
          egp(integer(row['expectedPiasters'])),
          total: true,
        ),
        if (selected?['id'] != row['id']) ...[
          const SizedBox(height: 8),
          OutlinedButton(
            onPressed: locked ? null : () => work(() => open(row)),
            child: Text(tr('تسجيل الدفع ومتابعته')),
          ),
        ],
      ],
    ),
  );

  Widget claim(Json row, bool locked) => Panel(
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
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
            ),
            StatusChip(
              states[row['state']] ?? tr('حدّث الحالة'),
              tone: tone(row['state']),
            ),
          ],
        ),
        const SizedBox(height: 2),
        Text(
          serverMoment(row['createdAt'], text(row['createdAtCairo'])),
          style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
        ),
        if (row['acknowledgedByPayee'] == true)
          Hint(
            tr('اللي استلم أكّد. فاضل المراجعة المالية.'),
            icon: Icons.check_circle_outline,
            tone: Tone.success,
          ),
        if (row['canAcknowledge'] == true &&
            row['flow'] == 'CUSTOMER_TO_RIDER' &&
            ['SUBMITTED', 'VERIFICATION_PENDING'].contains(row['state'])) ...[
          ConsentRow(
            value: ackConsent == row['id'],
            text: tr('استلمت تمن البضاعة ده من العميل. رسوم التوصيل مش منه.'),
            onChanged: locked
                ? null
                : (v) =>
                      setState(() => ackConsent = v ? text(row['id']) : null),
          ),
          FilledButton(
            onPressed: locked || ackConsent != row['id']
                ? null
                : () => work(() async {
                    pending = _RiderCommand(text(row['id']), {
                      'expectedVersion': integer(row['version']),
                      'amountPiasters': integer(row['amountPiasters']),
                      'acknowledge': true,
                    }, acknowledge: true);
                    await execute();
                  }),
            child: Text(tr('استلمت من العميل')),
          ),
        ],
        if (row['canWithdraw'] == true &&
            ['SUBMITTED', 'VERIFICATION_PENDING'].contains(row['state']))
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton(
              onPressed: locked
                  ? null
                  : () => work(() async {
                      pending = _RiderCommand(text(row['id']), {
                        'expectedVersion': integer(row['version']),
                      }, withdraw: true);
                      await execute();
                    }),
              child: Text(tr('سجّلتها غلط، اسحبها')),
            ),
          ),
      ],
    ),
  );

  /// What the Rider does for the open shop: write the amount, or read that nothing is left to do.
  List<Widget> payment(Json shop, bool locked) => [
    SectionTitle(text(shop['merchantName'])),
    if (!['RIDER_COD', 'PLATFORM_RIDER'].contains(shop['mode']))
      Hint(tr('مش مطلوب منك تدفع للمحل ده.'))
    else if (recordedPiasters >= integer(shop['expectedPiasters']))
      Hint(
        tr('دفعك للمحل اتسجل. لو فيه غلط اسحب التسجيل وسجّل من جديد.'),
        icon: Icons.check_circle_outline,
        tone: Tone.success,
      )
    else ...[
      TextField(
        controller: amount,
        enabled: !locked,
        maxLength: 12,
        buildCounter: lateCounter,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        inputFormatters: [latinDigits],
        decoration: InputDecoration(
          labelText: tr('المبلغ اللي دفعته بالجنيه'),
          prefixIcon: const Icon(Icons.payments_outlined),
        ),
      ),
      const SizedBox(height: 10),
      bigButton(tr('دفعت للمحل'), onPressed: locked ? null : submit),
    ],
  ];

  @override
  Widget build(BuildContext context) {
    final locked = busy || pending != null;
    return Directionality(
      textDirection: appTextDirection,
      child: Scaffold(
        appBar: riderBar(
          context,
          tr('فلوس بضاعة طلباتك'),
          actions: [
            RoundAction(
              icon: Icons.refresh,
              tooltip: tr('تحديث'),
              size: 48,
              onPressed: locked ? null : () => work(() => load()),
            ),
          ],
        ),
        body: KitPage(
          children: [
            if (busy)
              LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
            Hint(
              tr(
                'سجّل اللي دفعته للمحل، وأكّد اللي استلمته من العميل. ده تمن البضاعة بس، وأجرتك في «حسابي مع طيارك».',
              ),
            ),
            if (error != null) Notice(error!),
            if (notice != null) Notice(notice!, tone: Tone.success),
            if (pending != null && !busy)
              Notice(
                tr('الرد ماوصلش. أكّد نفس الخطوة تاني ومش هتتكرر.'),
                tone: Tone.warning,
                action: TextButton(
                  onPressed: () => work(execute),
                  child: Text(tr('أكّد نفس الخطوة تاني')),
                ),
              ),
            if (rows.isEmpty && !busy && error == null && pending == null)
              QuietState(
                icon: Icons.payments_outlined,
                title: tr('مفيش حاجة تدفعها'),
                message: tr('مفيش طلبات معاك محتاجة دفع بضاعة.'),
              ),
            for (final row in rows) ...[
              shop(row, locked),
              if (selected?['id'] == row['id']) ...[
                ...payment(row, locked),
                for (final row in claims) claim(row, locked),
                if (claimBefore != null)
                  plainButton(
                    tr('أقدم'),
                    onPressed: locked
                        ? null
                        : () => work(() => open(selected!, older: true)),
                  ),
                const KitBand(),
              ],
            ],
            if (before != null)
              plainButton(
                tr('أقدم'),
                onPressed: locked ? null : () => work(() => load(older: true)),
              ),
          ],
        ),
      ),
    );
  }
}
