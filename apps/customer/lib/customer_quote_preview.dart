import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'customer_addresses.dart';
import 'customer_checkout_review.dart';
import 'floating_cart.dart';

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
        settings: withoutFloatingCart,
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
        capabilities?.enabled == true &&
        cart?.lines.isNotEmpty == true &&
        // A pharmacy's invoice is only for real orders.
        cart!.invoices.isEmpty;
    final groups = <String, List<CartLine>>{};
    for (final line in cart?.lines ?? <CartLine>[]) {
      (groups[line.branchId] ??= []).add(line);
    }
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: tr('العنوان والتوصيل'),
        actions: [
          if (current)
            DiscButton(
              icon: Icons.refresh,
              tooltip: tr('تحديث السلة'),
              onPressed: locked ? null : refresh,
            ),
        ],
      ),
      body: PageBody(
        children: !current
            ? [Notice(tr('الجلسة اتغيّرت. ارجع وسجّل دخولك من جديد.'))]
            : [
                if (busy)
                  LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
                StepHeading(
                  tr('فاضل خطوتين'),
                  message: tr(
                    'اختار هتستلم فين وبإيه، وهنقولك سعر التوصيل قبل ما تأكد. نسخة تجريبية، والمسافات مش حقيقية.',
                  ),
                ),
                if (error != null) Notice(error!),
                if (busy && pending != null)
                  Hint(tr('بنحسب التوصيل…'), icon: Icons.hourglass_empty),
                if (pending != null && !busy)
                  Notice(
                    tr(
                      'الرد ماوصلش. احسب تاني بنفس الاختيارات، ومفيش طلب اتعمل لسه.',
                    ),
                    tone: Tone.warning,
                    action: TextButton(
                      onPressed: request,
                      child: Text(tr('احسب تاني')),
                    ),
                  ),
                if (capabilities != null && !ready)
                  Notice(
                    tr(
                      'التوصيل مش متاح للسلة دي دلوقتي. راجع المنتجات أو جرّب بعد شوية.',
                    ),
                    tone: Tone.warning,
                  ),
                for (final group in groups.values)
                  Panel(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          group.first.branchLabel,
                          style: const TextStyle(
                            fontSize: 15.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        for (final line in group)
                          KvRow(
                            '${line.name} × ${line.qty}',
                            egp(line.qty * line.observedPiasters),
                          ),
                      ],
                    ),
                  ),
                if (ready) ...[
                  const Band(space: 10),
                  GroupTitle(tr('هتستلم فين؟')),
                  if (addresses.isEmpty) ...[
                    Text(
                      tr('نقط تجريبية. التطبيق مش بياخد موقع جهازك.'),
                      style: const TextStyle(color: tayarakMuted, fontSize: 13),
                    ),
                    Wrap(
                      spacing: 8,
                      children: [
                        for (final point in SyntheticQuoteDestination.values)
                          ChoicePill(
                            label: point.label,
                            icon: Icons.location_on_outlined,
                            selected: destination == point,
                            onTap: locked
                                ? null
                                : () => choose(() => destination = point),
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
                            Panel(
                              padding: EdgeInsets.zero,
                              color: destination == address
                                  ? tayarakRedSoft
                                  : tayarakSurface,
                              edge: destination == address
                                  ? tayarakRed
                                  : tayarakLine,
                              child: RadioListTile<DeliveryPlace>(
                                value: address,
                                enabled: !locked,
                                title: Text(
                                  address.label,
                                  style: const TextStyle(
                                    fontSize: 15,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                subtitle: Text(address.details),
                              ),
                            ),
                        ],
                      ),
                    ),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: TextButton.icon(
                      onPressed: locked ? null : addAddress,
                      icon: const Icon(Icons.add_location_alt_outlined),
                      label: Text(tr('ضيف عنوان')),
                    ),
                  ),
                  const Band(space: 10),
                  GroupTitle(tr('وسيلة التوصيل')),
                  Text(
                    tr('السعر والحمولة بيختلفوا حسب الوسيلة.'),
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
                  Wrap(
                    spacing: 8,
                    children: [
                      for (final v in capabilities!.vehicles)
                        ChoicePill(
                          label: v.label,
                          icon: vehicleIcons[v.code],
                          selected: vehicle == v,
                          onTap: locked
                              ? null
                              : () => setState(() {
                                  vehicle = v;
                                  quote = null;
                                  agreed = false;
                                }),
                        ),
                    ],
                  ),
                  if (vehicle != null &&
                      !capabilities!.online.contains(vehicle))
                    Hint(
                      tr(
                        'مفيش {vehicle} متصل دلوقتي. ممكن تستنى أكتر، أو اختار وسيلة تانية.',
                        {'vehicle': vehicle!.label},
                      ),
                      tone: Tone.warning,
                    ),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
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
                      style: const TextStyle(fontSize: 14, height: 1.5),
                    ),
                  ),
                  FilledButton.icon(
                    onPressed: locked || !agreed ? null : request,
                    icon: const Icon(Icons.delivery_dining),
                    label: Text(tr('احسب سعر التوصيل')),
                  ),
                ],
                if (quote case final q?) ...[
                  const Band(),
                  GroupTitle(q.expired ? tr('السعر خلص وقته') : tr('سعر طلبك')),
                  Text(
                    '${shopsText(q.vendors)} • ${q.vehicle.label}',
                    style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
                  ),
                  KvRow(tr('المنتجات'), egp(q.goodsPiasters)),
                  KvRow(tr('التوصيل'), egp(q.deliveryPiasters)),
                  const DashedLine(),
                  KvRow(tr('الإجمالي'), egp(q.totalPiasters), total: true),
                  Hint(
                    q.expired
                        ? tr('احسب التوصيل تاني علشان تاخد سعر جديد.')
                        : tr(
                            'متبقي تقريبًا {time}. السعر ثابت لحد ما الوقت يخلص.',
                            {
                              'time': minutesText(
                                (q.expiresAt
                                            .difference(serviceNow())
                                            .inSeconds /
                                        60)
                                    .ceil(),
                              ),
                            },
                          ),
                    icon: Icons.schedule,
                    tone: q.expired ? Tone.warning : Tone.neutral,
                  ),
                ],
                if (quote != null &&
                    !quote!.expired &&
                    capabilities?.sandboxCheckoutEnabled == true) ...[
                  const SizedBox(height: 8),
                  FilledButton.icon(
                    onPressed: locked ? null : openFundingReview,
                    icon: const Icon(Icons.science_outlined),
                    label: Text(tr('كمّل لطريقة الدفع')),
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
