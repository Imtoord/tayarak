import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/promotion_field.dart';
import 'package:tayarak_api/substitutions_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

class CustomerCheckoutReview extends StatefulWidget {
  const CustomerCheckoutReview({
    super.key,
    required this.api,
    required this.quote,
  });
  final TayarakApi api;
  final SandboxCustomerQuote quote;
  @override
  State<CustomerCheckoutReview> createState() => _CustomerCheckoutReviewState();
}

class _CustomerCheckoutReviewState extends State<CustomerCheckoutReview> {
  SandboxCheckoutReview? review;
  SandboxCheckoutCommand? pending;
  SandboxCheckoutReceipt? receipt;
  PromotionPreview? promotion;
  final choices = <String, CheckoutFundingMode>{};

  /// F10.9: what to do if a shop is missing an item. Asking first is the default.
  String preference = 'CONTACT_ME';
  String? error;
  bool busy = false, agreed = false;
  int generation = 0;
  late int revision;
  Timer? clock;
  bool get current =>
      widget.api.authenticated &&
      widget.api.identity?.role == 'CUSTOMER' &&
      widget.api.sessionRevision == revision;
  bool alive(TayarakApi api, int epoch, int turn, SandboxCustomerQuote quote) =>
      mounted &&
      widget.api == api &&
      widget.quote == quote &&
      revision == epoch &&
      generation == turn;
  @override
  void initState() {
    super.initState();
    revision = widget.api.sessionRevision;
    clock = Timer.periodic(const Duration(seconds: 15), (_) {
      if (mounted) setState(() {});
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => refresh());
  }

  void clear() {
    review = null;
    pending = null;
    receipt = null;
    choices.clear();
    agreed = false;
  }

  @override
  void didUpdateWidget(CustomerCheckoutReview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api || oldWidget.quote != widget.quote) {
      generation++;
      revision = widget.api.sessionRevision;
      clear();
      promotion = null;
      busy = false;
      error = null;
      WidgetsBinding.instance.addPostFrameCallback((_) => refresh());
    }
  }

  @override
  void dispose() {
    generation++;
    clock?.cancel();
    clear();
    super.dispose();
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy || !current) return;
    final api = widget.api,
        epoch = revision,
        turn = generation,
        quote = widget.quote;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (alive(api, epoch, turn, quote)) {
        review = null;
        choices.clear();
        agreed = false;
        receipt = null;
        // A503 may follow a legitimate commit if the lab gate closes before
        // publication. Keep that frozen write; authority loss clears privacy.
        if (e.status >= 400 && e.status < 500) pending = null;
        error = e.message;
      }
    } catch (_) {
      if (alive(api, epoch, turn, quote)) {
        review = null;
        choices.clear();
        agreed = false;
        receipt = null;
        error = tr('الرد ماوصلش. أكّد نفس الطلب تاني.');
      }
    } finally {
      if (alive(api, epoch, turn, quote)) {
        setState(() {
          busy = false;
          if (!current) clear();
        });
      }
    }
  }

  Future<void> refresh() async {
    if (pending != null || receipt != null) return;
    await work(() async {
      final api = widget.api,
          epoch = revision,
          turn = generation,
          quote = widget.quote;
      setState(clear);
      final next = await api.sandboxCheckoutReview(quote);
      if (!alive(api, epoch, turn, quote) || !current) return;
      setState(() {
        review = next;
        for (final branch in next.branches) {
          choices[branch.id] = CheckoutFundingMode.riderCod;
        }
      });
    });
  }

  Future<void> execute() async {
    if (receipt != null ||
        (pending == null &&
            (!agreed || review == null || widget.quote.expired))) {
      return;
    }
    await work(() async {
      final api = widget.api,
          epoch = revision,
          turn = generation,
          quote = widget.quote;
      pending ??= SandboxCheckoutCommand(
        review!,
        choices,
        promotion: promotion,
        substitutionPreference: preference,
      );
      final result = await api.sandboxCheckout(pending!);
      // A code chosen on «عروض» was used by this order.
      if (pending!.promotion != null) ChosenPromotion.forget(api);
      if (!alive(api, epoch, turn, quote) || !current) return;
      setState(() {
        pending = null;
        receipt = result;
        review = null;
        choices.clear();
        agreed = false;
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    if (!current) clear();
    final locked = busy || pending != null || receipt != null;
    final expired = widget.quote.expired;
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: tr('الدفع وتأكيد الطلب'),
        actions: [
          if (current && receipt == null)
            DiscButton(
              icon: Icons.refresh,
              tooltip: tr('تحديث'),
              onPressed: busy || pending != null ? null : refresh,
            ),
        ],
      ),
      body: PageBody(
        children: !current
            ? [Notice(tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.'))]
            : [
                if (busy)
                  LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
                if (receipt == null)
                  StepHeading(
                    tr('راجع وأكّد'),
                    message: tr(
                      'طلب تجريبي: المحلات والمندوب بيشوفوه في النظام، ومفيش فلوس أو بضاعة حقيقية.',
                    ),
                  ),
                if (busy && pending != null)
                  Hint(tr('بنسجّل طلبك…'), icon: Icons.hourglass_empty),
                if (error != null) Notice(error!),
                if (pending != null && !busy)
                  Notice(
                    tr(
                      'الرد ماوصلش، وممكن الطلب اتسجّل. أكّد نفس الطلب تاني ومش هيتكرر. لو خرجت، بص على طلباتك الأول.',
                    ),
                    tone: Tone.warning,
                    action: TextButton(
                      onPressed: execute,
                      child: Text(tr('أكّد نفس الطلب تاني')),
                    ),
                  ),
                if (receipt case final done?) ...[
                  EmptyState(
                    icon: Icons.check_circle_outline,
                    title: done.vendorCount == 1
                        ? tr('طلبك وصل للمحل')
                        : tr('طلبك وصل للمحلات'),
                    message: done.vendorCount == 1
                        ? tr(
                            'المحل هيبدأ يجهّز، وإحنا بندوّر على مندوب. طلب تجريبي من غير فلوس حقيقية.',
                          )
                        : tr(
                            'المحلات هتبدأ تجهّز، وإحنا بندوّر على مندوب. طلب تجريبي من غير فلوس حقيقية.',
                          ),
                  ),
                  KvRow(
                    shopsText(done.vendorCount),
                    egp(done.totalPiasters),
                    total: true,
                  ),
                  const SizedBox(height: 8),
                  FilledButton(
                    onPressed: () => Navigator.of(context).pop(done),
                    child: Text(tr('تابع طلبك')),
                  ),
                ],
                if (review case final view?) ...[
                  KvRow(tr('التوصيل إلى'), view.destination),
                  KvRow(tr('وسيلة التوصيل'), view.quote.vehicle.label),
                  const Band(space: 10),
                  GroupTitle(tr('هتدفع لكل محل إزاي؟')),
                  Text(
                    tr(
                      'الأسهل: المندوب يدفع للمحل، وإنت تدفع له كاش لما توصلك البضاعة. رسوم التوصيل لوحدها.',
                    ),
                    style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
                  ),
                  for (final branch in view.branches)
                    Panel(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            branch.label,
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 16,
                            ),
                          ),
                          if (branch.vendorName != branch.label)
                            Text(
                              branch.vendorName,
                              style: const TextStyle(color: tayarakMuted),
                            ),
                          KvRow(tr('منتجات المحل'), egp(branch.goodsPiasters)),
                          const SizedBox(height: 8),
                          TayarakSelect<CheckoutFundingMode>(
                            key: ValueKey('${view.quote.id}-${branch.id}'),
                            initialValue: choices[branch.id],
                            decoration: InputDecoration(
                              labelText: tr('طريقة الدفع'),
                            ),
                            options: [
                              for (final mode in view.modes)
                                SelectOption(
                                  mode,
                                  mode.label,
                                  short: mode.shortLabel,
                                ),
                            ],
                            onChanged: locked
                                ? null
                                : (value) {
                                    if (value != null) {
                                      setState(() {
                                        choices[branch.id] = value;
                                        agreed = false;
                                      });
                                    }
                                  },
                          ),
                          const SizedBox(height: 6),
                          Text(
                            choices[branch.id]!.label,
                            style: const TextStyle(
                              color: tayarakMuted,
                              fontSize: 13,
                            ),
                          ),
                        ],
                      ),
                    ),
                  PromotionCodeField(
                    key: ValueKey('promotion-${widget.quote.id}'),
                    enabled: !locked && !expired,
                    // A code chosen on «عروض» is written and checked at once (docs/production/OFFERS.md).
                    initialCode: ChosenPromotion.of(widget.api),
                    onRemoved: () => ChosenPromotion.forget(widget.api),
                    preview: (code) => widget.api.promotionPreview(
                      code,
                      quoteId: widget.quote.id,
                    ),
                    onChanged: (value) => setState(() {
                      promotion = value;
                      agreed = false;
                    }),
                  ),
                  const Band(space: 12),
                  KvRow(tr('المنتجات'), egp(view.quote.goodsPiasters)),
                  KvRow(tr('التوصيل'), egp(view.quote.deliveryPiasters)),
                  if (promotion case final p?)
                    KvRow(
                      tr('خصم الكود {code}', {'code': p.code}),
                      '− ${egp(p.discountPiasters)}',
                      key: const ValueKey('promotion-discount'),
                      color: successInk,
                    ),
                  const DashedLine(),
                  KvRow(
                    tr('الإجمالي'),
                    egp(
                      view.quote.totalPiasters -
                          (promotion?.discountPiasters ?? 0),
                    ),
                    total: true,
                  ),
                  Text(
                    tr('رسوم التوصيل للمندوب، وتمن المنتجات للمحلات.'),
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
                  if (expired)
                    Notice(
                      tr('انتهت صلاحية السعر. ارجع واحسب التوصيل تاني.'),
                      tone: Tone.warning,
                    )
                  else
                    Hint(tr('هنراجع السعر والكميات تاني وقت التأكيد.')),
                  SubstitutionPreferencePicker(
                    value: preference,
                    enabled: !locked,
                    onChanged: (value) => setState(() {
                      preference = value;
                      agreed = false;
                    }),
                  ),
                  CheckboxListTile(
                    value: agreed,
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    onChanged: locked || expired
                        ? null
                        : (value) => setState(() {
                            agreed = value == true;
                          }),
                    title: Text(
                      tr(
                        'راجعت المبالغ وطريقة الدفع لكل محل، وعارف إن ده طلب تجريبي.',
                      ),
                      style: const TextStyle(fontSize: 14, height: 1.5),
                    ),
                  ),
                  FilledButton.icon(
                    onPressed: locked || expired || !agreed ? null : execute,
                    icon: const Icon(Icons.science_outlined),
                    label: Text(tr('تأكيد الطلب التجريبي')),
                  ),
                ],
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: null,
                  child: Text(tr('الطلب والدفع الحقيقي لسه مقفولين')),
                ),
              ],
      ),
    );
  }
}
