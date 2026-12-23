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

  /// A number that matters and what it counts, on a grey tile.
  Widget _stat(int value, String label) => Expanded(
    child: MergeSemantics(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: tayarakCanvas,
          borderRadius: BorderRadius.circular(14),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              '$value',
              style: const TextStyle(
                fontSize: 19,
                height: 1.3,
                fontWeight: FontWeight.w800,
              ),
            ),
            Text(
              label,
              style: const TextStyle(color: tayarakMuted, fontSize: 12),
            ),
          ],
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final s = summary;
    // At a large text size the friend's-code button goes under its field instead of beside it.
    final narrow = MediaQuery.textScalerOf(context).scale(10) > 13;
    final attachButton = FilledButton.tonal(
      onPressed: sending ? null : attach,
      style: FilledButton.styleFrom(minimumSize: const Size(64, 54)),
      child: Text(sending ? tr('لحظة...') : tr('سجّل الكود')),
    );
    final friendField = TextField(
      controller: friend,
      enabled: !sending,
      textDirection: TextDirection.ltr,
      textCapitalization: TextCapitalization.characters,
      inputFormatters: [latinDigits],
      maxLength: 14,
      decoration: InputDecoration(
        labelText: tr('كود صاحبك'),
        errorText: attachError,
        errorMaxLines: 3,
        counterText: '',
      ),
      onSubmitted: (_) => attach(),
    );
    return Scaffold(
      appBar: tayarakBar(context, title: tr('ادعي صحابك')),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (done != null) Notice(done!, tone: Tone.success),
          if (s != null) ...[
            // The code card: what the invitation gives, the code itself, and the button that copies it.
            Container(
              margin: const EdgeInsets.only(top: 4),
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                color: tayarakGoldSoft,
                borderRadius: BorderRadius.circular(22),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Icon(
                    Icons.card_giftcard_rounded,
                    size: 44,
                    color: warningInk,
                  ),
                  const SizedBox(height: 6),
                  if (s.rewardsEnabled)
                    Text(
                      tr('ادعي صاحبك وخدوا خصم انتوا الاتنين'),
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 18.5,
                        height: 1.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  Text(
                    s.rewardsEnabled
                        ? tr(
                            'لما أول طلب لصاحبك يتسلّم، كل واحد فيكم بياخد رصيد خصم حسب الحملة الشغالة في منطقتكم.',
                          )
                        : tr(
                            'رصيد الدعوات لسه مش متاح. الكود شغال، وهنبلّغك لما الرصيد يبدأ.',
                          ),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: warningInk, fontSize: 12.5),
                  ),
                  const SizedBox(height: 14),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      color: tayarakSurface,
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Column(
                      children: [
                        Text(
                          tr('كود الدعوة بتاعك'),
                          style: const TextStyle(
                            color: tayarakMuted,
                            fontSize: 12,
                          ),
                        ),
                        Semantics(
                          label: tr('كود الدعوة {code}', {
                            'code': s.code.split('').join(' '),
                          }),
                          excludeSemantics: true,
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: SelectableText(
                              s.code,
                              textAlign: TextAlign.center,
                              textDirection: TextDirection.ltr,
                              maxLines: 1,
                              style: const TextStyle(
                                fontSize: 27,
                                height: 1.4,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 4,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 10),
                  FilledButton.icon(
                    onPressed: () => copy(s.code),
                    style: FilledButton.styleFrom(
                      backgroundColor: tayarakInk,
                      foregroundColor: Colors.white,
                      minimumSize: const Size(64, 50),
                    ),
                    icon: const Icon(Icons.content_copy_rounded, size: 20),
                    label: Text(tr('انسخ الكود')),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            if (s.referredCount == 0)
              Text(
                tr('لسه محدش استخدم كودك.'),
                textAlign: TextAlign.center,
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              )
            else
              IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _stat(s.referredCount, tr('صحاب استخدموا كودك')),
                    const SizedBox(width: 8),
                    _stat(s.rewardedCount, tr('منهم اتصرفلك عنهم رصيد')),
                  ],
                ),
              ),
            if (s.canAttach) ...[
              const SizedBox(height: 14),
              GroupTitle(tr('معاك كود من صاحبك؟')),
              Text(
                tr('اكتبه قبل أول طلب. ينفع مرة واحدة بس.'),
                style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
              ),
              const SizedBox(height: 10),
              if (narrow) ...[
                friendField,
                const SizedBox(height: 8),
                attachButton,
              ] else
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: friendField),
                    const SizedBox(width: 8),
                    attachButton,
                  ],
                ),
            ] else if (s.hasReferrer)
              Notice(tr('حسابك عليه كود صاحبك.'), tone: Tone.info),
            const Band(),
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
      appBar: tayarakBar(context, title: tr('رصيدي')),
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
          if (s != null && s.credits.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Text(
                tr(
                  'كل رصيد خصم على المنتجات لمرة واحدة، ليك إنت بس. اكتب الكود في خانة كود الخصم وإنت بتراجع الطلب.',
                ),
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
            ),
          for (final credit in s?.credits ?? <ReferralCredit>[]) tile(credit),
          if (s != null && s.credits.isNotEmpty && !s.realOrdersEnabled)
            Hint(tr('الرصيد بيتستخدم على الطلبات التجريبية بس دلوقتي.')),
        ],
      ),
    );
  }

  /// One credit, drawn like a coupon: how much at the start, then why, until when, and its state.
  Widget tile(ReferralCredit credit) {
    final (label, tone) = creditState(credit);
    const quiet = TextStyle(color: tayarakMuted, fontSize: 12, height: 1.6);
    return Panel(
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: 76,
              child: MergeSemantics(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        egp(credit.amountPiasters),
                        style: TextStyle(
                          fontSize: 17,
                          height: 1.4,
                          fontWeight: FontWeight.w800,
                          color: credit.usable ? successInk : tayarakMuted,
                        ),
                      ),
                    ),
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(tr('خصم'), style: quiet),
                    ),
                  ],
                ),
              ),
            ),
            const Padding(
              padding: EdgeInsets.symmetric(horizontal: 10),
              child: VerticalDivider(width: 1, color: tayarakLine),
            ),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        credit.reason == 'YOU_INVITED'
                            ? tr('علشان صاحبك استلم أول طلب بكودك')
                            : tr('علشان سجّلت بكود صاحبك'),
                        style: TextStyle(
                          fontSize: 13.5,
                          height: 1.5,
                          fontWeight: FontWeight.w700,
                          color: credit.usable ? tayarakInk : tayarakMuted,
                        ),
                      ),
                      StatusChip(label, tone: tone),
                    ],
                  ),
                  const SizedBox(height: 2),
                  if (credit.minGoodsPiasters > 0)
                    Text(
                      tr('لطلب منتجاته {amount} أو أكتر', {
                        'amount': egp(credit.minGoodsPiasters),
                      }),
                      style: quiet,
                    ),
                  Text(
                    credit.usable
                        ? tr('صالح لحد {time}', {
                            'time': cairoMoment(credit.expiresAt),
                          })
                        : tr('كان صالح لحد {time}', {
                            'time': cairoMoment(credit.expiresAt),
                          }),
                    style: quiet,
                  ),
                  if (credit.usable)
                    Row(
                      children: [
                        Expanded(
                          child: SelectableText(
                            credit.code,
                            textDirection: TextDirection.ltr,
                            style: const TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                        TextButton.icon(
                          onPressed: () async {
                            await Clipboard.setData(
                              ClipboardData(text: credit.code),
                            );
                            if (!mounted) return;
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text(tr('كود الخصم اتنسخ.'))),
                            );
                          },
                          icon: const Icon(
                            Icons.content_copy_rounded,
                            size: 18,
                          ),
                          label: Text(tr('انسخ')),
                        ),
                      ],
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
