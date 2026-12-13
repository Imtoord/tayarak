/// «ادعي صحابك» and «رصيدي»: the customer's own code (copied, never shared through a plugin), a friend's code field
/// before the first order, and the personal credits with their expiry. Nothing here names another customer.
library;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';
import 'l10n.dart';

(String, Tone) creditState(ReferralCredit credit) => switch (credit.state) {
  'AVAILABLE' => (tr('متاح'), Tone.success),
  'USED' => (tr('اتستخدم'), Tone.neutral),
  'EXPIRED' => (tr('خلصت صلاحيته'), Tone.neutral),
  _ => (tr('اتلغى'), Tone.warning),
};

mixin _Load<T extends StatefulWidget> on State<T> {
  TayarakApi get api;
  ReferralSummary? summary;
  bool busy = false;
  String? error;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() async {
    if (!mounted || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final next = await api.referral();
      if (mounted) setState(() => summary = next);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  List<Widget> notices() => [
    if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
    if (error != null) Notice(error!),
  ];
}

class ReferralScreen extends StatefulWidget {
  const ReferralScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<ReferralScreen> createState() => _ReferralScreenState();
}

class _ReferralScreenState extends State<ReferralScreen>
    with _Load<ReferralScreen> {
  @override
  TayarakApi get api => widget.api;
  final friend = TextEditingController();
  String? sent, key, attachError, done;
  bool sending = false;

  @override
  void dispose() {
    friend.dispose();
    super.dispose();
  }

  Future<void> copy(String code) async {
    await Clipboard.setData(ClipboardData(text: code));
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(tr('الكود اتنسخ. ابعته لصحابك.'))));
  }

  Future<void> attach() async {
    final code = friend.text.trim();
    if (sending) return;
    if (code.isEmpty) {
      setState(() => attachError = tr('اكتب كود صاحبك الأول.'));
      return;
    }
    // The same words keep the same key, so a retry after a lost answer is not a second attempt.
    if (code != sent) key = null;
    sent = code;
    key ??= mutationKey();
    setState(() {
      sending = true;
      attachError = null;
    });
    try {
      await api.attachReferral(code, key!);
      if (!mounted) return;
      setState(() => done = tr('تمام! الكود اتسجّل على حسابك.'));
      friend.clear();
      await load();
    } on ApiException catch (e) {
      if (mounted) setState(() => attachError = e.message);
    } catch (_) {
      if (mounted) setState(() => attachError = tr('الرد ماوصلش. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = summary;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('ادعي صحابك')),
        actions: barActions(context),
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (done != null) Notice(done!, tone: Tone.success),
          if (s != null) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      tr('كود الدعوة بتاعك'),
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                    const SizedBox(height: 10),
                    Semantics(
                      label: tr('كود الدعوة {code}', {
                        'code': s.code.split('').join(' '),
                      }),
                      excludeSemantics: true,
                      child: SelectableText(
                        s.code,
                        textAlign: TextAlign.center,
                        textDirection: TextDirection.ltr,
                        style: const TextStyle(
                          fontSize: 28,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 4,
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    FilledButton.icon(
                      onPressed: () => copy(s.code),
                      icon: const Icon(Icons.copy),
                      label: Text(tr('انسخ الكود')),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      s.referredCount == 0
                          ? tr('لسه محدش استخدم كودك.')
                          : tr(
                              '{referred} من صحابك استخدموا كودك، و{rewarded} منهم اتصرفلك عنهم رصيد.',
                              {
                                'referred': s.referredCount,
                                'rewarded': s.rewardedCount,
                              },
                            ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      s.rewardsEnabled
                          ? tr(
                              'لما أول طلب لصاحبك يتسلّم، كل واحد فيكم بياخد رصيد خصم حسب الحملة الشغالة في منطقتكم.',
                            )
                          : tr(
                              'رصيد الدعوات لسه مش متاح. الكود شغال، وهنبلّغك لما الرصيد يبدأ.',
                            ),
                      style: const TextStyle(color: tayarakMuted),
                    ),
                  ],
                ),
              ),
            ),
            if (s.canAttach)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        tr('معاك كود من صاحبك؟'),
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 16,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        tr('اكتبه قبل أول طلب. ينفع مرة واحدة بس.'),
                        style: TextStyle(color: tayarakMuted),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: friend,
                        enabled: !sending,
                        textDirection: TextDirection.ltr,
                        textCapitalization: TextCapitalization.characters,
                        maxLength: 14,
                        decoration: InputDecoration(
                          labelText: tr('كود صاحبك'),
                          errorText: attachError,
                        ),
                        onSubmitted: (_) => attach(),
                      ),
                      FilledButton(
                        onPressed: sending ? null : attach,
                        child: Text(sending ? tr('لحظة...') : tr('سجّل الكود')),
                      ),
                    ],
                  ),
                ),
              )
            else if (s.hasReferrer)
              Notice(tr('حسابك عليه كود صاحبك.'), tone: Tone.info),
            const SizedBox(height: 8),
            LinkTile(
              icon: Icons.account_balance_wallet_outlined,
              title: tr('رصيدي'),
              subtitle: s.credits.isEmpty
                  ? tr('لسه مفيش رصيد')
                  : tr('{count} متاح', {
                      'count': s.credits.where((c) => c.usable).length,
                    }),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => CreditsScreen(api: api),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class CreditsScreen extends StatefulWidget {
  const CreditsScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<CreditsScreen> createState() => _CreditsScreenState();
}

class _CreditsScreenState extends State<CreditsScreen>
    with _Load<CreditsScreen> {
  @override
  TayarakApi get api => widget.api;

  @override
  Widget build(BuildContext context) {
    final s = summary;
    return Scaffold(
      appBar: AppBar(title: Text(tr('رصيدي')), actions: barActions(context)),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (s != null && s.credits.isEmpty)
            EmptyState(
              icon: Icons.account_balance_wallet_outlined,
              title: tr('لسه مفيش رصيد'),
              message: tr(
                'ادعي صحابك، ولما أول طلب ليهم يتسلّم هيظهر رصيدك هنا.',
              ),
            ),
          if (s != null && s.credits.isNotEmpty) ...[
            Text(
              tr(
                'كل رصيد خصم على المنتجات لمرة واحدة، ليك إنت بس. اكتب الكود في خانة كود الخصم وإنت بتراجع الطلب.',
              ),
              style: TextStyle(color: tayarakMuted),
            ),
            if (!s.realOrdersEnabled)
              Padding(
                padding: EdgeInsets.only(top: 8),
                child: Notice(
                  tr('الرصيد بيتستخدم على الطلبات التجريبية بس دلوقتي.'),
                  tone: Tone.info,
                ),
              ),
            const SizedBox(height: 8),
          ],
          for (final credit in s?.credits ?? <ReferralCredit>[]) tile(credit),
        ],
      ),
    );
  }

  Widget tile(ReferralCredit credit) {
    final (label, tone) = creditState(credit);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    tr('خصم {amount}', {'amount': egp(credit.amountPiasters)}),
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 16,
                    ),
                  ),
                ),
                StatusChip(label, tone: tone),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              credit.reason == 'YOU_INVITED'
                  ? tr('علشان صاحبك استلم أول طلب بكودك')
                  : tr('علشان سجّلت بكود صاحبك'),
            ),
            Text(
              credit.usable
                  ? tr('صالح لحد {time}', {
                      'time': cairoMoment(credit.expiresAt),
                    })
                  : tr('كان صالح لحد {time}', {
                      'time': cairoMoment(credit.expiresAt),
                    }),
              style: const TextStyle(color: tayarakMuted),
            ),
            if (credit.minGoodsPiasters > 0)
              Text(
                tr('لطلب منتجاته {amount} أو أكتر', {
                  'amount': egp(credit.minGoodsPiasters),
                }),
                style: const TextStyle(color: tayarakMuted),
              ),
            if (credit.usable) ...[
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: SelectableText(
                      credit.code,
                      textDirection: TextDirection.ltr,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                  TextButton.icon(
                    onPressed: () async {
                      await Clipboard.setData(ClipboardData(text: credit.code));
                      if (!mounted) return;
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(content: Text(tr('كود الخصم اتنسخ.'))),
                      );
                    },
                    icon: const Icon(Icons.copy),
                    label: Text(tr('انسخ')),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
