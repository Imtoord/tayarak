/// «ادعي صحابك» and «رصيدي»: the customer's own code (copied, never shared through a plugin), a friend's code field
/// before the first order, and the personal credits with their expiry. Nothing here names another customer.
library;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'ui.dart';

(String, Tone) creditState(ReferralCredit credit) => switch (credit.state) {
  'AVAILABLE' => ('متاح', Tone.success),
  'USED' => ('اتستخدم', Tone.neutral),
  'EXPIRED' => ('خلصت صلاحيته', Tone.neutral),
  _ => ('اتلغى', Tone.warning),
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
      if (mounted) setState(() => error = 'حصلت مشكلة. جرّب تاني.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  List<Widget> notices() => [
    if (busy) const LinearProgressIndicator(semanticsLabel: 'جاري التحديث'),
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
    ).showSnackBar(const SnackBar(content: Text('الكود اتنسخ. ابعته لصحابك.')));
  }

  Future<void> attach() async {
    final code = friend.text.trim();
    if (sending) return;
    if (code.isEmpty) {
      setState(() => attachError = 'اكتب كود صاحبك الأول.');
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
      setState(() => done = 'تمام! الكود اتسجّل على حسابك.');
      friend.clear();
      await load();
    } on ApiException catch (e) {
      if (mounted) setState(() => attachError = e.message);
    } catch (_) {
      if (mounted) setState(() => attachError = 'الرد ماوصلش. جرّب تاني.');
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = summary;
    return Scaffold(
      appBar: AppBar(title: const Text('ادعي صحابك')),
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
                    const Text(
                      'كود الدعوة بتاعك',
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                    const SizedBox(height: 10),
                    Semantics(
                      label: 'كود الدعوة ${s.code.split('').join(' ')}',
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
                      label: const Text('انسخ الكود'),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      s.referredCount == 0
                          ? 'لسه محدش استخدم كودك.'
                          : '${s.referredCount} من صحابك استخدموا كودك، و${s.rewardedCount} منهم اتصرفلك عنهم رصيد.',
                    ),
                    const SizedBox(height: 6),
                    Text(
                      s.rewardsEnabled
                          ? 'لما أول طلب لصاحبك يتسلّم، كل واحد فيكم بياخد رصيد خصم حسب الحملة الشغالة في منطقتكم.'
                          : 'رصيد الدعوات لسه مش متاح. الكود شغال، وهنبلّغك لما الرصيد يبدأ.',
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
                      const Text(
                        'معاك كود من صاحبك؟',
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 16,
                        ),
                      ),
                      const SizedBox(height: 4),
                      const Text(
                        'اكتبه قبل أول طلب. ينفع مرة واحدة بس.',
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
                          labelText: 'كود صاحبك',
                          errorText: attachError,
                        ),
                        onSubmitted: (_) => attach(),
                      ),
                      FilledButton(
                        onPressed: sending ? null : attach,
                        child: Text(sending ? 'لحظة...' : 'سجّل الكود'),
                      ),
                    ],
                  ),
                ),
              )
            else if (s.hasReferrer)
              const Notice('حسابك عليه كود صاحبك.', tone: Tone.info),
            const SizedBox(height: 8),
            LinkTile(
              icon: Icons.account_balance_wallet_outlined,
              title: 'رصيدي',
              subtitle: s.credits.isEmpty
                  ? 'لسه مفيش رصيد'
                  : '${s.credits.where((c) => c.usable).length} متاح',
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
      appBar: AppBar(title: const Text('رصيدي')),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (s != null && s.credits.isEmpty)
            const EmptyState(
              icon: Icons.account_balance_wallet_outlined,
              title: 'لسه مفيش رصيد',
              message: 'ادعي صحابك، ولما أول طلب ليهم يتسلّم هيظهر رصيدك هنا.',
            ),
          if (s != null && s.credits.isNotEmpty) ...[
            const Text(
              'كل رصيد خصم على المنتجات لمرة واحدة، ليك إنت بس. اكتب الكود في خانة كود الخصم وإنت بتراجع الطلب.',
              style: TextStyle(color: tayarakMuted),
            ),
            if (!s.realOrdersEnabled)
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Notice(
                  'الرصيد بيتستخدم على الطلبات التجريبية بس دلوقتي.',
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
                    'خصم ${egp(credit.amountPiasters)}',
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
                  ? 'علشان صاحبك استلم أول طلب بكودك'
                  : 'علشان سجّلت بكود صاحبك',
            ),
            Text(
              credit.usable
                  ? 'صالح لحد ${cairoMoment(credit.expiresAt)}'
                  : 'كان صالح لحد ${cairoMoment(credit.expiresAt)}',
              style: const TextStyle(color: tayarakMuted),
            ),
            if (credit.minGoodsPiasters > 0)
              Text(
                'لطلب منتجاته ${egp(credit.minGoodsPiasters)} أو أكتر',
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
                        const SnackBar(content: Text('كود الخصم اتنسخ.')),
                      );
                    },
                    icon: const Icon(Icons.copy),
                    label: const Text('انسخ'),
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
