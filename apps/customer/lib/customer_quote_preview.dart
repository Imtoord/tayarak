import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'customer_addresses.dart';
import 'customer_checkout_review.dart';

import 'package:tayarak_api/ui.dart';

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
  List<CustomerAddress> addresses = [];
  DeliveryPlace destination = SyntheticQuoteDestination.first;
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
        error = tr('الرد ماوصلش. احسب تاني.');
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
        throw ApiException(409, tr('السلة اتغيّرت. حدّثها الأول.'));
      }
      // Saved addresses are a convenience: the order can go on without them.
      var saved = <CustomerAddress>[];
      try {
        saved = await api.addresses();
      } on ApiException catch (_) {}
      if (!mounted || widget.api != api || revision != epoch || !current) {
        return;
      }
      setState(() {
        keepAddresses(saved);
        cart = nextCart;
        capabilities = next;
        vehicle = next.online.firstOrNull ?? next.vehicles.firstOrNull;
      });
    });
  }

  /// Keeps the choice if it still exists; otherwise the last one used.
  void keepAddresses(List<CustomerAddress> saved, [String? preferred]) {
    final chosen =
        preferred ??
        switch (destination) {
          CustomerAddress(:final id) => id,
          _ => null,
        };
    addresses = saved;
    destination =
        saved.where((row) => row.id == chosen).firstOrNull ??
        saved.firstOrNull ??
        (destination is SyntheticQuoteDestination
            ? destination
            : SyntheticQuoteDestination.first);
  }

  Future<void> addAddress() async {
    final id = await Navigator.push<String>(
      context,
      MaterialPageRoute(builder: (_) => AddressForm(api: widget.api)),
    );
    if (id == null || !mounted) return;
    await work(() async {
      final saved = await widget.api.addresses();
      if (mounted) choose(() => keepAddresses(saved, id));
    });
  }

  /// Another place needs another price and a new consent.
  void choose(VoidCallback change) => setState(() {
    change();
    quote = null;
    agreed = false;
  });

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
      if (destination case CustomerAddress(:final id)) {
        // The order exists already, so a failure here changes nothing.
        unawaited(api.addressUsed(id).catchError((Object _) {}));
      }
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
    // The rows below the confirm button are the API's own numbers: the goods total from the cart
    // lines, the fee from the quote when one exists. Nothing here is typed in.
    final goods = (cart?.lines ?? const <CartLine>[]).fold<int>(
      0,
      (sum, line) => sum + line.qty * line.observedPiasters,
    );
    final fee = quote != null && !quote!.expired
        ? quote!.deliveryPiasters
        : null;
    final groups = <String, List<CartLine>>{};
    for (final line in cart?.lines ?? <CartLine>[]) {
      (groups[line.branchId] ??= []).add(line);
    }
    return Scaffold(
      appBar: AppBar(title: Text(tr('العنوان والتوصيل'))),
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
                        color: tayarakRed,
                        borderRadius: BorderRadius.circular(24),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            tr('فاضل خطوتين'),
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 24,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          SizedBox(height: 8),
                          Text(
                            tr(
                              'اختار هتستلم فين وبإيه، وهنقولك سعر التوصيل قبل ما تأكد. نسخة تجريبية، والمسافات مش حقيقية.',
                            ),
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
                    if (busy && pending != null) Text(tr('بنحسب التوصيل…')),
                    if (pending != null && !busy) ...[
                      Text(
                        tr(
                          'الرد ماوصلش. احسب تاني بنفس الاختيارات، ومفيش طلب اتعمل لسه.',
                        ),
                      ),
                      FilledButton(
                        onPressed: busy ? null : request,
                        child: Text(tr('احسب تاني')),
                      ),
                    ],
                    if (capabilities != null && !ready)
                      Padding(
                        padding: EdgeInsets.symmetric(vertical: 16),
                        child: Text(
                          tr(
                            'التوصيل مش متاح للسلة دي دلوقتي. راجع المنتجات أو جرّب بعد شوية.',
                          ),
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
                      Text(
                        tr('هتستلم فين؟'),
                        style: TextStyle(
                          fontSize: 19,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      if (addresses.isEmpty) ...[
                        Text(tr('نقط تجريبية. التطبيق مش بياخد موقع جهازك.')),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            for (final point
                                in SyntheticQuoteDestination.values)
                              ChoiceChip(
                                label: Text(point.label),
                                selected: destination == point,
                                onSelected: locked
                                    ? null
                                    : (_) => choose(() => destination = point),
                              ),
                          ],
                        ),
                      ] else
                        RadioGroup<DeliveryPlace>(
                          groupValue: destination,
                          onChanged: (value) {
                            if (!locked && value != null) {
                              choose(() => destination = value);
                            }
                          },
                          child: Column(
                            children: [
                              for (final address in addresses)
                                Card(
                                  clipBehavior: Clip.antiAlias,
                                  child: RadioListTile<DeliveryPlace>(
                                    value: address,
                                    enabled: !locked,
                                    title: Text(
                                      address.label,
                                      style: const TextStyle(
                                        fontWeight: FontWeight.bold,
                                      ),
                                    ),
                                    subtitle: Text(address.details),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      // Both are address-level actions, so they sit together beside the address
                      // block rather than beside the totals.
                      Wrap(
                        spacing: 8,
                        children: [
                          TextButton.icon(
                            onPressed: locked ? null : addAddress,
                            icon: const Icon(Icons.add_location_alt_outlined),
                            label: Text(tr('ضيف عنوان')),
                          ),
                          TextButton.icon(
                            onPressed: locked ? null : refresh,
                            icon: const Icon(Icons.refresh_rounded),
                            label: Text(tr('تحديث السلة')),
                          ),
                        ],
                      ),
                      const SizedBox(height: 20),
                      Text(
                        tr('وسيلة التوصيل'),
                        style: TextStyle(
                          fontSize: 19,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      Text(tr('السعر والحمولة بيختلفوا حسب الوسيلة.')),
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
                      if (vehicle != null &&
                          !capabilities!.online.contains(vehicle))
                        Padding(
                          padding: const EdgeInsets.only(top: 10),
                          child: Text(
                            tr(
                              'مفيش {vehicle} متصل دلوقتي. ممكن تستنى أكتر، أو اختار وسيلة تانية.',
                              {'vehicle': vehicle!.label},
                            ),
                            style: const TextStyle(color: Color(0xFF7A4B00)),
                          ),
                        ),
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        value: agreed,
                        onChanged: locked
                            ? null
                            : (v) => setState(() {
                                agreed = v == true;
                              }),
                        title: Text(
                          tr(
                            'موافق إن العنوان يتبعت لحساب التوصيل، وللمندوب اللي هيوصّل.',
                          ),
                        ),
                      ),
                      FilledButton.icon(
                        onPressed: locked || !agreed ? null : request,
                        icon: const Icon(Icons.delivery_dining),
                        label: Text(tr('احسب سعر التوصيل')),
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
                                    ? tr('السعر خلص وقته')
                                    : tr('سعر طلبك'),
                                style: const TextStyle(
                                  fontSize: 21,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(
                                tr('{count} محل • {vehicle}', {
                                  'count': q.vendors,
                                  'vehicle': q.vehicle.label,
                                }),
                              ),
                              Text(
                                tr('المنتجات: {amount}', {
                                  'amount': egp(q.goodsPiasters),
                                }),
                              ),
                              Text(
                                tr('التوصيل: {amount}', {
                                  'amount': egp(q.deliveryPiasters),
                                }),
                              ),
                              const Divider(),
                              Text(
                                tr('الإجمالي: {amount}', {
                                  'amount': egp(q.totalPiasters),
                                }),
                                style: const TextStyle(
                                  fontSize: 22,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(
                                q.expired
                                    ? tr(
                                        'احسب التوصيل تاني علشان تاخد سعر جديد.',
                                      )
                                    : tr(
                                        'متبقي تقريبًا {minutes} دقيقة. السعر ثابت لحد ما الوقت يخلص.',
                                        {
                                          'minutes':
                                              (q.expiresAt
                                                          .difference(
                                                            serviceNow(),
                                                          )
                                                          .inSeconds /
                                                      60)
                                                  .ceil(),
                                        },
                                      ),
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
                        label: Text(tr('كمّل لطريقة الدفع')),
                      ),
                    const SizedBox(height: 12),
                    // His checkout rows, on checkout only: the fee explains the total it produces
                    // instead of competing with it. No window is printed until dispatch has real
                    // ones, so the row holds its place with a dash.
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
                        child: Row(
                          children: [
                            const Icon(Icons.schedule_rounded, size: 22),
                            const SizedBox(width: 12),
                            Expanded(child: Text(tr('موعد التوصيل'))),
                            const SizedBox(width: 8),
                            const Flexible(
                              child: Text(
                                '—',
                                textAlign: TextAlign.end,
                                style: TextStyle(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 8),
                    if (fee == null)
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _moneyRow(tr('مالي المنتجات'), egp(goods)),
                              const SizedBox(height: 6),
                              _moneyRow(
                                tr('رسوم التوصيل'),
                                fee == null ? '—' : egp(fee),
                              ),
                              const Divider(height: 20),
                              _moneyRow(
                                tr('الإجمالي النهائي'),
                                fee == null ? '—' : egp(goods + fee),
                                bold: true,
                              ),
                            ],
                          ),
                        ),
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

/// One row of the checkout summary: the label on the right, its API value on the left.
Widget _moneyRow(String label, String value, {bool bold = false}) => Row(
  children: [
    Expanded(
      child: Text(
        label,
        style: TextStyle(
          fontSize: bold ? 19 : 15,
          fontWeight: bold ? FontWeight.w800 : FontWeight.w500,
        ),
      ),
    ),
    const SizedBox(width: 12),
    Flexible(
      child: Text(
        value,
        textAlign: TextAlign.end,
        style: TextStyle(
          fontSize: bold ? 19 : 15,
          fontWeight: bold ? FontWeight.w800 : FontWeight.w600,
        ),
      ),
    ),
  ],
);
