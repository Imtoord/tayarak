import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'customer_checkout_review.dart';

class CustomerQuotePreview extends StatefulWidget {
  const CustomerQuotePreview({super.key, required this.api});
  final TayarakApi api;
  @override
  State<CustomerQuotePreview> createState() => _CustomerQuotePreviewState();
}

class _CustomerQuotePreviewState extends State<CustomerQuotePreview> {
  SandboxQuoteCapabilities? capabilities;
  SandboxCustomerQuote? quote;
  SandboxQuoteCommand? pending;
  Cart? cart;
  QuoteVehicle? vehicle;
  SyntheticQuoteDestination destination = SyntheticQuoteDestination.first;
  bool agreed = false, busy = false, openingFunding = false;
  String? error;
  late int revision;
  Timer? clock;
  bool get current =>
      widget.api.authenticated &&
      widget.api.identity?.role == 'CUSTOMER' &&
      widget.api.sessionRevision == revision;

  @override
  void initState() {
    super.initState();
    revision = widget.api.sessionRevision;
    clock = Timer.periodic(const Duration(seconds: 15), (_) {
      if (mounted && (quote != null || !current)) setState(() {});
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => refresh());
  }

  @override
  void didUpdateWidget(CustomerQuotePreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) {
      clear();
      busy = false;
      revision = widget.api.sessionRevision;
      WidgetsBinding.instance.addPostFrameCallback((_) => refresh());
    }
  }

  void clear() {
    capabilities = null;
    cart = null;
    quote = null;
    pending = null;
    vehicle = null;
    agreed = false;
    openingFunding = false;
  }

  @override
  void dispose() {
    clock?.cancel();
    clear();
    super.dispose();
  }

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy || !current) return;
    final api = widget.api, epoch = revision;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted && widget.api == api && revision == epoch) {
        quote = null;
        agreed = false;
        if (e.status >= 400 && e.status < 500 || e.status == 503) {
          clear();
        }
        error = e.message;
      }
    } catch (_) {
      if (mounted && widget.api == api && revision == epoch) {
        quote = null;
        agreed = false;
        error = 'النتيجة مش مؤكدة. أعد نفس طلب المعاينة.';
      }
    } finally {
      if (mounted && widget.api == api && revision == epoch) {
        setState(() {
          busy = false;
          if (!current) clear();
        });
      }
    }
  }

  Future<void> refresh() async {
    if (pending != null) return;
    await work(() async {
      final api = widget.api, epoch = revision;
      setState(clear);
      final nextCart = await api.cart();
      final next = await api.sandboxQuoteCapabilities();
      if (!mounted || widget.api != api || revision != epoch || !current) {
        return;
      }
      if (next.enabled && next.cartVersion != nextCart.version) {
        throw const ApiException(409, 'السلة اتغيّرت. حدّثها قبل المعاينة.');
      }
      setState(() {
        cart = nextCart;
        capabilities = next;
        vehicle = next.vehicles.isEmpty ? null : next.vehicles.first;
      });
    });
  }

  Future<void> request() async {
    if (pending == null &&
        (!agreed ||
            cart == null ||
            vehicle == null ||
            capabilities?.enabled != true)) {
      return;
    }
    await work(() async {
      final api = widget.api, epoch = revision;
      pending ??= SandboxQuoteCommand(
        cartVersion: cart!.version,
        vehicle: vehicle!,
        destination: destination,
        goodsPiasters: cart!.totalPiasters,
        vendorCount: cart!.lines.map((l) => l.branchId).toSet().length,
      );
      setState(() {
        quote = null;
      });
      final result = await api.sandboxQuote(pending!);
      if (!mounted || widget.api != api || revision != epoch || !current) {
        return;
      }
      // A known response consumes the local command before any later refresh.
      setState(() {
        pending = null;
        quote = result;
        agreed = false;
      });
    });
  }

  Future<void> openFundingReview() async {
    final quoted = quote, api = widget.api, epoch = revision;
    if (quoted == null ||
        quoted.expired ||
        busy ||
        pending != null ||
        openingFunding ||
        !current ||
        capabilities?.sandboxCheckoutEnabled != true) {
      return;
    }
    setState(() {
      openingFunding = true;
    });
    final created = await Navigator.of(context).push<SandboxCheckoutReceipt>(
      MaterialPageRoute(
        builder: (_) => CustomerCheckoutReview(api: api, quote: quoted),
      ),
    );
    if (!mounted || widget.api != api || revision != epoch || !current) return;
    setState(() {
      openingFunding = false;
    });
    if (created != null) {
      Navigator.of(context).pop(created);
    } else {
      await refresh();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!current) clear();
    final locked = busy || pending != null || openingFunding;
    final ready =
        capabilities?.enabled == true && cart?.lines.isNotEmpty == true;
    final groups = <String, List<CartLine>>{};
    for (final line in cart?.lines ?? <CartLine>[]) {
      (groups[line.branchId] ??= []).add(line);
    }
    return Scaffold(
      appBar: AppBar(title: const Text('مراجعة التوصيل التجريبي')),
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
                            'طيارك • راجعها براحتك',
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 24,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          SizedBox(height: 8),
                          Text(
                            'معاينة تجريبية فقط. مفيش شراء أو دفع أو حجز منتجات. المسار مصطنع ومش تقدير لتوصيل حقيقي.',
                            style: TextStyle(color: Colors.white),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 20),
                    if (busy) const LinearProgressIndicator(),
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
                    if (busy && pending != null)
                      const Text('جاري حساب معاينة التوصيل…'),
                    if (pending != null && !busy) ...[
                      const Text(
                        'نتيجة المعاينة مش مؤكدة. الاختيارات مقفولة لحد إعادة نفس الطلب؛ مفيش طلب شراء اتعمل.',
                      ),
                      FilledButton(
                        onPressed: busy ? null : request,
                        child: const Text('إعادة نفس طلب المعاينة'),
                      ),
                    ],
                    if (capabilities != null && !ready)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 16),
                        child: Text(
                          'المعاينة مش متاحة للسلة دي حاليًا. راجع المنتجات وإعدادات الخدمة التجريبية.',
                        ),
                      ),
                    for (final group in groups.values)
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                group.first.branchLabel,
                                style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              for (final line in group)
                                Text(
                                  '${line.name} × ${line.qty} • ${egp(line.qty * line.observedPiasters)}',
                                ),
                            ],
                          ),
                        ),
                      ),
                    if (ready) ...[
                      const SizedBox(height: 16),
                      const Text(
                        'نقطة التسليم التجريبية',
                        style: TextStyle(
                          fontSize: 19,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      const Text(
                        'اختيار نقطة مصطنعة للتجربة. مش عنوانك ومش موقع جهازك.',
                      ),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final point in SyntheticQuoteDestination.values)
                            ChoiceChip(
                              label: Text(point.label),
                              selected: destination == point,
                              onSelected: locked
                                  ? null
                                  : (_) => setState(() {
                                      destination = point;
                                      quote = null;
                                      agreed = false;
                                    }),
                            ),
                        ],
                      ),
                      const SizedBox(height: 20),
                      const Text(
                        'وسيلة التوصيل',
                        style: TextStyle(
                          fontSize: 19,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      const Text(
                        'الوسائل مُعدّة للخدمة؛ ملاءمة السلة والمسار تتراجع وقت حساب المعاينة.',
                      ),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final v in capabilities!.vehicles)
                            ChoiceChip(
                              label: Text(v.label),
                              selected: vehicle == v,
                              onSelected: locked
                                  ? null
                                  : (_) => setState(() {
                                      vehicle = v;
                                      quote = null;
                                      agreed = false;
                                    }),
                            ),
                        ],
                      ),
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        value: agreed,
                        onChanged: locked
                            ? null
                            : (v) => setState(() {
                                agreed = v == true;
                              }),
                        title: const Text(
                          'موافق أبعت النقطة المصطنعة لحساب معاينة تجريبية فقط.',
                        ),
                      ),
                      FilledButton.icon(
                        onPressed: locked || !agreed ? null : request,
                        icon: const Icon(Icons.delivery_dining),
                        label: const Text('احسب معاينة التوصيل'),
                      ),
                    ],
                    if (quote case final q?)
                      Card(
                        color: const Color(0xFFFFEED3),
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Text(
                                q.expired
                                    ? 'انتهت صلاحية المعاينة'
                                    : 'معاينة السعر • مش فاتورة شراء',
                                style: const TextStyle(
                                  fontSize: 21,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text('${q.vendors} محل • ${q.vehicle.label}'),
                              Text('المنتجات: ${egp(q.goodsPiasters)}'),
                              Text(
                                'التوصيل التجريبي: ${egp(q.deliveryPiasters)}',
                              ),
                              const Divider(),
                              Text(
                                'الإجمالي التجريبي: ${egp(q.totalPiasters)}',
                                style: const TextStyle(
                                  fontSize: 22,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(
                                q.expired
                                    ? 'حدّث السلة واطلب معاينة جديدة.'
                                    : 'متبقي تقريبًا ${(q.expiresAt.difference(DateTime.now().toUtc()).inSeconds / 60).ceil()} دقيقة. السعر والصلاحية بيتراجعوا على الخدمة.',
                              ),
                            ],
                          ),
                        ),
                      ),
                    if (quote != null &&
                        !quote!.expired &&
                        capabilities?.sandboxCheckoutEnabled == true)
                      FilledButton.icon(
                        onPressed: locked ? null : openFundingReview,
                        icon: const Icon(Icons.science_outlined),
                        label: const Text('مراجعة تمويل طلب تجريبي'),
                      ),
                    const SizedBox(height: 16),
                    OutlinedButton(
                      onPressed: locked ? null : refresh,
                      child: const Text('تحديث السلة والمعاينة'),
                    ),
                    const FilledButton(
                      onPressed: null,
                      child: Text('تأكيد الطلب غير مفعّل حاليًا'),
                    ),
                    const SizedBox(height: 24),
                  ],
                ),
              ),
            ),
    );
  }
}
