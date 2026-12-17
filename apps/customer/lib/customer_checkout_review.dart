import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/promotion_field.dart';
import 'package:tayarak_api/substitutions_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';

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
      appBar: AppBar(title: Text(tr('الدفع وتأكيد الطلب'))),
      body: !current
          ? Center(child: Text(tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.')))
          : Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 680),
                child: ListView(
                  padding: const EdgeInsets.all(20),
                  children: [
                    Container(
                      padding: const EdgeInsets.all(20),
                      decoration: BoxDecoration(
                        color: const Color(0xFFE60012),
                        borderRadius: BorderRadius.circular(24),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            tr('راجع وأكّد'),
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 23,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          SizedBox(height: 8),
                          Text(
                            tr(
                              'طلب تجريبي: المحلات والمندوب بيشوفوه في النظام، ومفيش فلوس أو بضاعة حقيقية.',
                            ),
                            style: TextStyle(color: Colors.white),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 16),
                    if (busy) const LinearProgressIndicator(),
                    if (busy && pending != null) Text(tr('بنسجّل طلبك…')),
                    if (error != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        child: Text(
                          error!,
                          semanticsLabel: error,
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                      ),
                    if (pending != null && !busy) ...[
                      Text(
                        tr(
                          'الرد ماوصلش، وممكن الطلب اتسجّل. أكّد نفس الطلب تاني ومش هيتكرر. لو خرجت، بص على طلباتك الأول.',
                        ),
                      ),
                      FilledButton(
                        onPressed: execute,
                        child: Text(tr('أكّد نفس الطلب تاني')),
                      ),
                    ],
                    if (receipt case final done?) ...[
                      Card(
                        color: const Color(0xFFFFEED3),
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              const Icon(
                                Icons.check_circle_outline,
                                color: Color(0xFFE60012),
                                size: 44,
                              ),
                              Text(
                                done.vendorCount == 1
                                    ? tr('طلبك وصل للمحل')
                                    : tr('طلبك وصل للمحلات'),
                                style: TextStyle(
                                  fontSize: 24,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(
                                tr('{count} محل • {amount}', {
                                  'count': done.vendorCount,
                                  'amount': egp(done.totalPiasters),
                                }),
                              ),
                              Text(
                                done.vendorCount == 1
                                    ? tr(
                                        'المحل هيبدأ يجهّز، وإحنا بندوّر على مندوب. طلب تجريبي من غير فلوس حقيقية.',
                                      )
                                    : tr(
                                        'المحلات هتبدأ تجهّز، وإحنا بندوّر على مندوب. طلب تجريبي من غير فلوس حقيقية.',
                                      ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      FilledButton(
                        onPressed: () => Navigator.of(context).pop(done),
                        child: Text(tr('تابع طلبك')),
                      ),
                    ],
                    if (review case final view?) ...[
                      Text(
                        tr('التوصيل إلى: {destination}', {
                          'destination': view.destination,
                        }),
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      Text(
                        tr('وسيلة التوصيل: {vehicle}', {
                          'vehicle': view.quote.vehicle.label,
                        }),
                      ),
                      const SizedBox(height: 12),
                      Text(
                        tr('هتدفع لكل محل إزاي؟'),
                        style: TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      Text(
                        tr(
                          'الأسهل: المندوب يدفع للمحل، وإنت تدفع له كاش لما توصلك البضاعة. رسوم التوصيل لوحدها.',
                        ),
                      ),
                      for (final branch in view.branches)
                        Card(
                          child: Padding(
                            padding: const EdgeInsets.all(16),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Text(
                                  branch.label,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.bold,
                                    fontSize: 19,
                                  ),
                                ),
                                if (branch.vendorName != branch.label)
                                  Text(branch.vendorName),
                                Text(
                                  tr('منتجات المحل: {amount}', {
                                    'amount': egp(branch.goodsPiasters),
                                  }),
                                ),
                                const SizedBox(height: 12),
                                DropdownButtonFormField<CheckoutFundingMode>(
                                  key: ValueKey(
                                    '${view.quote.id}-${branch.id}',
                                  ),
                                  initialValue: choices[branch.id],
                                  isExpanded: true,
                                  itemHeight: null,
                                  selectedItemBuilder: (context) => [
                                    for (final mode in view.modes)
                                      Align(
                                        alignment:
                                            AlignmentDirectional.centerStart,
                                        heightFactor: 1,
                                        child: Text(
                                          mode.shortLabel,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ),
                                  ],
                                  decoration: InputDecoration(
                                    labelText: tr('طريقة الدفع'),
                                    border: OutlineInputBorder(),
                                  ),
                                  items: [
                                    for (final mode in view.modes)
                                      DropdownMenuItem(
                                        value: mode,
                                        child: Padding(
                                          padding: const EdgeInsets.symmetric(
                                            vertical: 8,
                                          ),
                                          child: Text(
                                            mode.label,
                                            maxLines: 4,
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ),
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
                                const SizedBox(height: 8),
                                Text(choices[branch.id]!.label),
                              ],
                            ),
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
                      const SizedBox(height: 12),
                      Card(
                        color: const Color(0xFFFFEED3),
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Text(
                                tr('المنتجات: {amount}', {
                                  'amount': egp(view.quote.goodsPiasters),
                                }),
                              ),
                              Text(
                                tr('التوصيل: {amount}', {
                                  'amount': egp(view.quote.deliveryPiasters),
                                }),
                              ),
                              if (promotion case final p?)
                                Text(
                                  tr('خصم الكود {code}: − {amount}', {
                                    'code': p.code,
                                    'amount': egp(p.discountPiasters),
                                  }),
                                  key: const ValueKey('promotion-discount'),
                                  style: const TextStyle(
                                    color: Color(0xFF1B7F3B),
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              const Divider(),
                              Text(
                                tr('الإجمالي: {amount}', {
                                  'amount': egp(
                                    view.quote.totalPiasters -
                                        (promotion?.discountPiasters ?? 0),
                                  ),
                                }),
                                style: const TextStyle(
                                  fontSize: 23,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(
                                tr(
                                  'رسوم التوصيل للمندوب، وتمن المنتجات للمحلات.',
                                ),
                              ),
                              Text(
                                expired
                                    ? tr(
                                        'انتهت صلاحية السعر. ارجع واحسب التوصيل تاني.',
                                      )
                                    : tr(
                                        'هنراجع السعر والكميات تاني وقت التأكيد.',
                                      ),
                              ),
                            ],
                          ),
                        ),
                      ),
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
                        onChanged: locked || expired
                            ? null
                            : (value) => setState(() {
                                agreed = value == true;
                              }),
                        title: Text(
                          tr(
                            'راجعت المبالغ وطريقة الدفع لكل محل، وعارف إن ده طلب تجريبي.',
                          ),
                        ),
                      ),
                      FilledButton.icon(
                        onPressed: locked || expired || !agreed
                            ? null
                            : execute,
                        icon: const Icon(Icons.science_outlined),
                        label: Text(tr('تأكيد الطلب التجريبي')),
                      ),
                    ],
                    if (receipt == null)
                      OutlinedButton(
                        onPressed: busy || pending != null ? null : refresh,
                        child: Text(tr('تحديث')),
                      ),
                    const SizedBox(height: 12),
                    FilledButton(
                      onPressed: null,
                      child: Text(tr('الطلب والدفع الحقيقي لسه مقفولين')),
                    ),
                    const SizedBox(height: 24),
                  ],
                ),
              ),
            ),
    );
  }
}
