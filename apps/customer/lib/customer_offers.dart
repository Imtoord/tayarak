import 'dart:async';

import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/promotion_field.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_store.dart';
import 'cart_ui.dart';
import 'connected_customer.dart';

/// The «عروض» tab (owner, 17 December 2026; docs/production/OFFERS.md): the region's shop deals and discount codes.
///
/// - A deal is a product a shop put on offer: a tap opens a sheet to add one or more to the cart at the product's own
///   price (the struck-out price is only what it cost before). A product with add-ons opens its shop on it instead.
/// - A discount is a promotion code: a tap explains it and opens the shop (or the shops list), and keeps the code for
///   the checkout's code field. Codes show only while real orders accept them (owner decision D12).
///
/// Nothing here prices anything: the cart, the delivery price and the order work exactly as from the shop page.
class CustomerOffersPage extends StatefulWidget {
  const CustomerOffersPage({
    super.key,
    required this.api,
    required this.region,
    required this.onSignIn,
    required this.onBrowseShops,
  });
  final TayarakApi api;

  /// The region's name as the home shows it; a change reloads the offers.
  final String? region;
  final VoidCallback onSignIn;

  /// The region's shops (and the region choice when none is chosen yet).
  final VoidCallback onBrowseShops;
  @override
  State<CustomerOffersPage> createState() => _CustomerOffersPageState();
}

class _CustomerOffersPageState extends State<CustomerOffersPage> {
  RegionOffers? offers;
  bool loading = false, noRegion = false;
  String? error;
  int _asked = 0;

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void didUpdateWidget(CustomerOffersPage old) {
    super.didUpdateWidget(old);
    if (old.region != widget.region || old.api != widget.api) load();
  }

  Future<void> load() async {
    if (!widget.api.authenticated) return;
    final asked = ++_asked;
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final cart = await widget.api.cart();
      CartStore.of(widget.api).replace(cart);
      final id = cart.regionId;
      final next = id == null
          ? const RegionOffers.empty()
          : await widget.api.regionOffers(id);
      if (mounted && asked == _asked) {
        setState(() {
          offers = next;
          noRegion = id == null;
        });
      }
    } on ApiException catch (e) {
      if (mounted && asked == _asked) setState(() => error = e.message);
    } catch (_) {
      if (mounted && asked == _asked) {
        setState(() => error = tr('حصلت مشكلة. حدّث البيانات وجرب تاني.'));
      }
    } finally {
      if (mounted && asked == _asked) setState(() => loading = false);
    }
  }

  void openShop(Branch branch, {String? productId}) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => CustomerProducts(
        api: widget.api,
        branch: branch,
        productId: productId,
      ),
    ),
  );

  Future<void> openDeal(OfferDeal deal) => showDealSheet(
    context,
    widget.api,
    deal,
    onOpenShop: () => openShop(deal.branch, productId: deal.product.id),
  );

  Future<void> openDiscount(OfferDiscount discount) => showDiscountSheet(
    context,
    widget.api,
    discount,
    onOrder: () {
      final branch = discount.branch;
      if (branch == null) {
        widget.onBrowseShops();
      } else {
        openShop(branch);
      }
    },
  );

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.paddingOf(context).bottom;
    final found = offers;
    final List<Widget> children;
    if (!widget.api.authenticated) {
      children = [
        EmptyState(
          icon: Icons.local_offer_outlined,
          title: tr('عروض المحلات'),
          message: tr('سجّل دخولك علشان تشوف عروض المحلات في منطقتك.'),
          action: FilledButton(
            onPressed: widget.onSignIn,
            child: Text(tr('تسجيل الدخول')),
          ),
        ),
      ];
    } else if (found == null && loading) {
      children = [
        const Padding(
          padding: EdgeInsets.all(48),
          child: Center(child: CircularProgressIndicator()),
        ),
      ];
    } else if (found == null && error != null) {
      children = [
        Notice(
          error!,
          action: OutlinedButton(onPressed: load, child: Text(tr('جرّب تاني'))),
        ),
      ];
    } else if (noRegion) {
      children = [
        EmptyState(
          icon: Icons.location_on_outlined,
          title: tr('اختار منطقتك الأول'),
          message: tr('العروض بتختلف من منطقة للتانية.'),
          action: FilledButton(
            onPressed: widget.onBrowseShops,
            child: Text(tr('اختار المنطقة')),
          ),
        ),
      ];
    } else if (found == null || found.isEmpty) {
      children = [
        EmptyState(
          icon: Icons.local_offer_outlined,
          title: tr('مفيش عروض دلوقتي'),
          message: tr('أول ما محل في منطقتك يعمل عرض هيظهر هنا.'),
          action: OutlinedButton(
            onPressed: widget.onBrowseShops,
            child: Text(tr('تصفّح المحلات')),
          ),
        ),
      ];
    } else {
      children = [
        if (error != null) Notice(error!),
        if (found.discounts.isNotEmpty) ...[
          _Heading(tr('أكواد خصم')),
          for (final discount in found.discounts)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: DiscountCard(
                discount: discount,
                onTap: () => openDiscount(discount),
              ),
            ),
        ],
        if (found.deals.isNotEmpty) ...[
          _Heading(tr('عروض المحلات')),
          for (final deal in found.deals)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: DealCard(
                api: widget.api,
                deal: deal,
                onTap: () => openDeal(deal),
              ),
            ),
        ],
      ];
    }
    return CartMessages(
      api: widget.api,
      child: RefreshIndicator(
        onRefresh: load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(16, 4, 16, 110 + bottom),
          children: children,
        ),
      ),
    );
  }
}

class _Heading extends StatelessWidget {
  const _Heading(this.title);
  final String title;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 14, bottom: 10),
    child: Semantics(
      header: true,
      child: Text(
        title,
        style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900),
      ),
    ),
  );
}

/// "خصم 20% على المنتجات، لحد 50 ج.م": what the code takes off, in one line.
String discountHeadline(OfferDiscount discount) {
  final percent = discount.percentBps == null
      ? null
      : (discount.percentBps! / 100).toStringAsFixed(
          discount.percentBps! % 100 == 0 ? 0 : 2,
        );
  final amount = discount.amountPiasters == null
      ? null
      : egp(discount.amountPiasters!);
  final line = switch (discount.kind) {
    'PERCENT_GOODS' => tr('خصم {percent}% على المنتجات', {'percent': percent}),
    'DELIVERY_FEE' when amount != null => tr('خصم {amount} على التوصيل', {
      'amount': amount,
    }),
    'DELIVERY_FEE' => tr('خصم {percent}% على التوصيل', {'percent': percent}),
    _ => tr('خصم {amount} على المنتجات', {'amount': amount}),
  };
  return [
    line,
    if (discount.maxDiscountPiasters != null && percent != null)
      tr('لحد {amount}', {'amount': egp(discount.maxDiscountPiasters!)}),
  ].join(tr('، '));
}

/// Where the code works: one shop, or every shop of the region.
String discountWhere(OfferDiscount discount) => discount.branch == null
    ? tr('على كل المحلات في منطقتك')
    : tr('من {shop}', {'shop': isolate(discount.branch!.vendorName)});

class DiscountCard extends StatelessWidget {
  const DiscountCard({super.key, required this.discount, required this.onTap});
  final OfferDiscount discount;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final headline = discountHeadline(discount),
        where = discountWhere(discount);
    return Semantics(
      button: true,
      label: tr('{headline}، {where}', {'headline': headline, 'where': where}),
      excludeSemantics: true,
      child: Material(
        color: const Color(0xFFFFEDEA),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 76),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(
                children: [
                  CircleAvatar(
                    radius: 24,
                    backgroundColor: tayarakRed,
                    child: Icon(
                      discount.kind == 'DELIVERY_FEE'
                          ? Icons.delivery_dining_outlined
                          : Icons.percent_rounded,
                      color: Colors.white,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          headline,
                          style: const TextStyle(
                            fontSize: 15.5,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          where,
                          style: const TextStyle(color: tayarakMuted),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    keepArabic(discount.code),
                    textDirection: TextDirection.ltr,
                    style: const TextStyle(
                      color: tayarakDeepRed,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The new price, the struck-out old one and what it saves; wraps on narrow screens and large text.
class DealPrice extends StatelessWidget {
  const DealPrice({super.key, required this.product, this.large = false});
  final Product product;
  final bool large;
  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 8,
    runSpacing: 4,
    crossAxisAlignment: WrapCrossAlignment.center,
    children: [
      Text(
        egp(product.piasters),
        style: TextStyle(
          color: tayarakDeepRed,
          fontSize: large ? 20 : 16,
          fontWeight: FontWeight.w900,
        ),
      ),
      if (product.wasPiasters != null) ...[
        Text(
          egp(product.wasPiasters!),
          semanticsLabel: tr('بدل {amount}', {
            'amount': egp(product.wasPiasters!),
          }),
          style: const TextStyle(
            color: tayarakMuted,
            decoration: TextDecoration.lineThrough,
          ),
        ),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
          decoration: BoxDecoration(
            color: tayarakGold,
            borderRadius: BorderRadius.circular(10),
          ),
          child: Text(
            tr('وفّر {amount}', {'amount': egp(product.savingPiasters)}),
            style: const TextStyle(
              color: tayarakInk,
              fontSize: 12.5,
              fontWeight: FontWeight.w900,
            ),
          ),
        ),
      ],
    ],
  );
}

class DealCard extends StatelessWidget {
  const DealCard({
    super.key,
    required this.api,
    required this.deal,
    required this.onTap,
  });
  final TayarakApi api;
  final OfferDeal deal;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final product = deal.product, closed = deal.branch.closedLine();
    return Semantics(
      button: true,
      label: [
        tr('{name} من {shop}', {
          'name': product.name,
          'shop': deal.branch.vendorName,
        }),
        tr('بـ {price} بدل {was}', {
          'price': egp(product.piasters),
          'was': egp(product.wasPiasters!),
        }),
        ?closed,
      ].join(tr('، ')),
      excludeSemantics: true,
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(18),
          side: const BorderSide(color: tayarakLine),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(10),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox.square(
                  dimension: 92,
                  child: ProductPicture(
                    api: api,
                    imageId: product.imageId,
                    imageUrl: product.imageUrl,
                    thumbUrl: product.thumbUrl,
                    name: product.name,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        product.name,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 15.5,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      Text(
                        closed ?? deal.branch.vendorName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: tayarakMuted),
                      ),
                      const SizedBox(height: 6),
                      DealPrice(product: product),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A deal: how many, then into the cart at the product's own price. A product with add-ons opens its shop on it.
Future<void> showDealSheet(
  BuildContext context,
  TayarakApi api,
  OfferDeal deal, {
  required VoidCallback onOpenShop,
}) {
  final product = deal.product, branch = deal.branch, store = CartStore.of(api);
  final messenger = ScaffoldMessenger.of(context);
  final direction = Directionality.of(context), view = View.of(context);
  // Outside the builder: it runs again whenever the sheet's route rebuilds, and the quantity must survive it.
  var pick = 1;
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheet) {
      return StatefulBuilder(
        builder: (sheet, setSheet) {
          final canOrder = branch.openNow && store.cart?.id != null;
          final closed = branch.closedLine();
          return SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 420),
                      child: AspectRatio(
                        aspectRatio: 1.6,
                        child: ProductPicture(
                          api: api,
                          imageId: product.imageId,
                          imageUrl: product.imageUrl,
                          thumbUrl: product.thumbUrl,
                          name: product.name,
                          radius: 22,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    product.name,
                    style: const TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  Text(
                    tr('من {vendorName}', {'vendorName': branch.vendorName}),
                    style: const TextStyle(color: tayarakMuted),
                  ),
                  const SizedBox(height: 8),
                  DealPrice(product: product, large: true),
                  if (product.offerEndsAt != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text(
                        tr('العرض لحد {when}', {
                          'when': cairoMoment(product.offerEndsAt!),
                        }),
                        style: const TextStyle(color: tayarakMuted),
                      ),
                    ),
                  if (product.description != null) ...[
                    const SizedBox(height: 8),
                    Text(product.description!),
                  ],
                  if (closed != null) Notice(closed, tone: Tone.warning),
                  if (store.productQty(product.id) > 0)
                    Notice(
                      tr('في سلتك منه {count}', {
                        'count': store.productQty(product.id),
                      }),
                      tone: Tone.info,
                    ),
                  const SizedBox(height: 14),
                  if (product.hasOptions) ...[
                    Text(
                      tr('ليه اختيارات، هتختارها من صفحة المحل.'),
                      style: const TextStyle(color: tayarakMuted),
                    ),
                    const SizedBox(height: 8),
                    FilledButton.icon(
                      key: const ValueKey('deal-choose'),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size.fromHeight(52),
                      ),
                      onPressed: () {
                        Navigator.pop(sheet);
                        onOpenShop();
                      },
                      icon: const Icon(Icons.tune),
                      label: Text(tr('اختار وضيف')),
                    ),
                  ] else ...[
                    Row(
                      children: [
                        QtyStepper(
                          qty: pick,
                          name: product.name,
                          enabled: canOrder,
                          onSet: (value) => setSheet(
                            () => pick = value.clamp(1, deal.maxQty),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: FilledButton.icon(
                            key: const ValueKey('deal-add'),
                            style: FilledButton.styleFrom(
                              minimumSize: const Size.fromHeight(52),
                            ),
                            onPressed: !canOrder
                                ? null
                                : () async {
                                    Navigator.pop(sheet);
                                    final before = store.qtyOf(product.id);
                                    if (before == 0) {
                                      unawaited(
                                        api.funnelEvent(
                                          FunnelStep.cartAdded,
                                          branchId: branch.id,
                                        ),
                                      );
                                    }
                                    final added = tr('اتضاف {name} للسلة', {
                                      'name': product.name,
                                    });
                                    SemanticsService.sendAnnouncement(
                                      view,
                                      added,
                                      direction,
                                    );
                                    final ok = await store.setQty(
                                      product.id,
                                      before + pick,
                                      unitPiasters: product.piasters,
                                    );
                                    if (ok) {
                                      messenger
                                        ..hideCurrentSnackBar()
                                        ..showSnackBar(
                                          SnackBar(content: Text(added)),
                                        );
                                    }
                                  },
                            icon: const Icon(Icons.add_shopping_cart),
                            label: Text(
                              branch.openNow
                                  ? tr('ضيف للسلة • {amount}', {
                                      'amount': egp(pick * product.piasters),
                                    })
                                  : tr('المحل مقفول دلوقتي'),
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (pick >= deal.maxQty && deal.maxQty > 1)
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: Text(
                          tr('ده أقصى عدد متاح دلوقتي'),
                          style: const TextStyle(color: tayarakMuted),
                        ),
                      ),
                  ],
                  const SizedBox(height: 6),
                  TextButton.icon(
                    style: TextButton.styleFrom(
                      minimumSize: const Size.fromHeight(48),
                    ),
                    onPressed: () {
                      Navigator.pop(sheet);
                      onOpenShop();
                    },
                    icon: const Icon(Icons.storefront_outlined),
                    label: Text(tr('شوف المحل')),
                  ),
                ],
              ),
            ),
          );
        },
      );
    },
  );
}

/// A discount: what it takes off and where, the code to copy, and the shop to order from. The code is kept for the
/// checkout's code field; the discount itself is only ever worked out by the service at checkout.
Future<void> showDiscountSheet(
  BuildContext context,
  TayarakApi api,
  OfferDiscount discount, {
  required VoidCallback onOrder,
}) {
  final messenger = ScaffoldMessenger.of(context);
  Future<void> copy() async {
    await Clipboard.setData(ClipboardData(text: discount.code));
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(
            tr('الكود {code} اتنسخ. اكتبه في السلة قبل التأكيد.', {
              'code': discount.code,
            }),
          ),
        ),
      );
  }

  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheet) => SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              discountHeadline(discount),
              style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w900),
            ),
            const SizedBox(height: 10),
            _Fact(Icons.storefront_outlined, discountWhere(discount)),
            if (discount.minGoodsPiasters > 0)
              _Fact(
                Icons.shopping_bag_outlined,
                tr('لطلب من {amount}', {
                  'amount': egp(discount.minGoodsPiasters),
                }),
              ),
            if (discount.endsAt != null)
              _Fact(
                Icons.event_outlined,
                tr('لحد {when}', {'when': cairoMoment(discount.endsAt!)}),
              ),
            const SizedBox(height: 12),
            Semantics(
              button: true,
              label: tr('انسخ الكود {code}', {'code': discount.code}),
              excludeSemantics: true,
              child: OutlinedButton.icon(
                key: const ValueKey('discount-copy'),
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                  foregroundColor: tayarakDeepRed,
                ),
                onPressed: copy,
                icon: const Icon(Icons.copy_rounded),
                label: Text(
                  keepArabic(discount.code),
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w900,
                    letterSpacing: 1,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 6),
            Text(
              tr('الخصم بيتحسب وقت مراجعة الطلب وبيظهر في سطر لوحده.'),
              style: const TextStyle(color: tayarakMuted),
            ),
            const SizedBox(height: 14),
            FilledButton.icon(
              key: const ValueKey('discount-order'),
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(52),
              ),
              onPressed: () {
                ChosenPromotion.remember(api, discount.code);
                Navigator.pop(sheet);
                messenger
                  ..hideCurrentSnackBar()
                  ..showSnackBar(
                    SnackBar(
                      content: Text(
                        tr('حفظنا الكود {code} لمراجعة الطلب.', {
                          'code': discount.code,
                        }),
                      ),
                    ),
                  );
                onOrder();
              },
              icon: const Icon(Icons.storefront),
              label: Text(
                discount.branch == null
                    ? tr('تصفّح المحلات')
                    : tr('اطلب من المحل'),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

class _Fact extends StatelessWidget {
  const _Fact(this.icon, this.text);
  final IconData icon;
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: Row(
      children: [
        Icon(icon, color: tayarakRed, size: 22),
        const SizedBox(width: 10),
        Expanded(child: Text(text)),
      ],
    ),
  );
}
