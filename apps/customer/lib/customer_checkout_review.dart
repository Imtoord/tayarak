import 'dart:async';

import 'package:material_ui/material_ui.dart';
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
  final choices = <String, CheckoutFundingMode>{};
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
        error = 'النتيجة مش مؤكدة. أعد نفس الطلب التجريبي قبل أي محاولة جديدة.';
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
      pending ??= SandboxCheckoutCommand(review!, choices);
      final result = await api.sandboxCheckout(pending!);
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
      appBar: AppBar(title: const Text('مراجعة تمويل الطلب التجريبي')),
      body: !current
          ? const Center(
              child: Text('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.'),
            )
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
                      child: const Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'طيارك • كل محل واضح قدامك',
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 23,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          SizedBox(height: 8),
                          Text(
                            'دي تجربة داخل المختبر فقط. إنشاء الطلب مش شراء أو دفع حقيقي، ومفيش فلوس هتتحول أو منتجات هتتسلّم.',
                            style: TextStyle(color: Colors.white),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 16),
                    if (busy) const LinearProgressIndicator(),
                    if (busy && pending != null)
                      const Text('جاري تسجيل الطلب التجريبي…'),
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
                      const Text(
                        'النتيجة مش مؤكدة. ممكن الطلب اتسجّل بالفعل؛ أعد نفس الطلب من غير تغيير الاختيارات. لو خرجت، راجع طلباتك التجريبية قبل أي محاولة جديدة.',
                      ),
                      FilledButton(
                        onPressed: execute,
                        child: const Text('إعادة نفس الطلب التجريبي'),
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
                              const Text(
                                'اتسجّل طلبك التجريبي',
                                style: TextStyle(
                                  fontSize: 24,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(
                                '${done.vendorCount} محل • ${egp(done.totalPiasters)}',
                              ),
                              const Text(
                                'اتحفظت موافقة تمويل كل محل. ده مش إثبات دفع أو استلام، ومفيش تحويل مالي اتعمل.',
                              ),
                            ],
                          ),
                        ),
                      ),
                      FilledButton(
                        onPressed: () => Navigator.of(context).pop(done),
                        child: const Text('عرض الطلبات التجريبية'),
                      ),
                    ],
                    if (review case final view?) ...[
                      Text(
                        'نقطة مصطنعة: ${view.destination}',
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      Text('وسيلة التوصيل: ${view.quote.vehicle.label}'),
                      const SizedBox(height: 12),
                      const Text(
                        'تمويل منتجات كل محل',
                        style: TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      const Text(
                        'الاختيار الافتراضي: المندوب يدفع للمحل والعميل يعوضه عند التسليم. باقي الاختيارات مسارات تجريبية فقط، والدفع الحقيقي مش متاح.',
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
                                  'منتجات المحل: ${egp(branch.goodsPiasters)}',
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
                                  decoration: const InputDecoration(
                                    labelText: 'طريقة تمويل منتجات المحل',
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
                      Card(
                        color: const Color(0xFFFFEED3),
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Text(
                                'المنتجات: ${egp(view.quote.goodsPiasters)}',
                              ),
                              Text(
                                'التوصيل التجريبي: ${egp(view.quote.deliveryPiasters)}',
                              ),
                              const Divider(),
                              Text(
                                'الإجمالي التجريبي: ${egp(view.quote.totalPiasters)}',
                                style: const TextStyle(
                                  fontSize: 23,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              const Text(
                                'التوصيل منفصل عن ثمن المنتجات. اختيار مسار التمويل مش تأكيد دفع أو تحقق بنكي.',
                              ),
                              Text(
                                expired
                                    ? 'انتهت صلاحية السعر. ارجع واطلب معاينة جديدة.'
                                    : 'السعر والصلاحية بيتراجعوا على الخدمة قبل تسجيل الطلب.',
                              ),
                            ],
                          ),
                        ),
                      ),
                      CheckboxListTile(
                        value: agreed,
                        contentPadding: EdgeInsets.zero,
                        onChanged: locked || expired
                            ? null
                            : (value) => setState(() {
                                agreed = value == true;
                              }),
                        title: const Text(
                          'راجعت طريقة تمويل ومبلغ منتجات كل محل، وموافق على تسجيل الموافقات وإنشاء طلب تجريبي فقط من غير دفع أو شراء حقيقي.',
                        ),
                      ),
                      FilledButton.icon(
                        onPressed: locked || expired || !agreed
                            ? null
                            : execute,
                        icon: const Icon(Icons.science_outlined),
                        label: const Text('إنشاء الطلب التجريبي'),
                      ),
                    ],
                    if (receipt == null)
                      OutlinedButton(
                        onPressed: busy || pending != null ? null : refresh,
                        child: const Text('تحديث مراجعة التمويل'),
                      ),
                    const SizedBox(height: 12),
                    const FilledButton(
                      onPressed: null,
                      child: Text('تأكيد الشراء الحقيقي غير مفعّل'),
                    ),
                    const SizedBox(height: 24),
                  ],
                ),
              ),
            ),
    );
  }
}
