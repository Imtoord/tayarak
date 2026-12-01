import 'dart:async';

import 'package:tayarak_api/delivery_screen.dart';

import 'customer_quote_preview.dart';

import 'package:tayarak_api/customer_funding_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';

String statusLabel(String status) =>
    const {
      'DRAFT': 'مسودة',
      'PENDING_CONFIRMATION': 'بانتظار تأكيد المحلات',
      'CONFIRMED': 'الطلب اتأكد',
      'PICKING_UP': 'جاري الاستلام من المحلات',
      'OUT_FOR_DELIVERY': 'في الطريق ليك',
      'DELIVERED': 'تم التسليم',
      'CANCELLATION_REQUESTED': 'طلب الإلغاء قيد المتابعة',
      'CANCELLED': 'تم الإلغاء',
      'DISPUTED': 'قيد حل نزاع',
      'REQUESTED': 'اتسجل الطلب',
      'PROCESSING': 'قيد المراجعة',
      'RESOLVED': 'تمت المراجعة',
      'PENDING': 'بانتظار المحل',
      'ACCEPTED': 'المحل وافق',
      'PREPARING': 'جاري التجهيز',
      'READY': 'جاهز للاستلام',
      'PICKED_UP': 'تم الاستلام',
      'RETURN_REQUESTED': 'طلب إرجاع',
      'RETURNED': 'تم إرجاع المنتجات',
    }[status] ??
    'الحالة محتاجة تحديث';

mixin ApiWork<T extends StatefulWidget> on State<T> {
  bool busy = false;
  String? error;
  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.message;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          error = 'حصلت مشكلة. حدّث البيانات وجرب تاني.';
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }

  Widget stateNotice() => Column(
    children: [
      if (busy) const LinearProgressIndicator(),
      if (error != null)
        Padding(
          padding: const EdgeInsets.all(12),
          child: Text(
            error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
            semanticsLabel: error,
          ),
        ),
    ],
  );
}

class CustomerAccount extends StatefulWidget {
  const CustomerAccount({super.key, required this.api, this.onRegionSelected});
  final TayarakApi api;
  final ValueChanged<String>? onRegionSelected;
  @override
  State<CustomerAccount> createState() => _CustomerAccountState();
}

class _CustomerAccountState extends State<CustomerAccount> with ApiWork {
  final phone = TextEditingController(), password = TextEditingController();
  final form = GlobalKey<FormState>();
  @override
  void dispose() {
    phone.dispose();
    password.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListView(
    padding: const EdgeInsets.all(24),
    children: [
      const Text(
        'حسابي',
        style: TextStyle(fontSize: 28, fontWeight: FontWeight.w900),
      ),
      const SizedBox(height: 16),
      const Text(
        'تصفح المحلات والسلة وطلباتك من حسابك. تأكيد الشراء والدفع الحقيقي لسه غير مفعّلين.',
        style: TextStyle(height: 1.9),
      ),
      stateNotice(),
      if (!widget.api.authenticated)
        Form(
          key: form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const SizedBox(height: 20),
              TextFormField(
                controller: phone,
                textDirection: TextDirection.ltr,
                keyboardType: TextInputType.phone,
                autofillHints: const [AutofillHints.telephoneNumber],
                decoration: const InputDecoration(
                  labelText: 'رقم الموبايل بكود الدولة',
                  hintText: '+20…',
                  border: OutlineInputBorder(),
                ),
                validator: (value) =>
                    RegExp(r'^\+[1-9]\d{7,14}$').hasMatch(value ?? '')
                    ? null
                    : 'اكتب رقم صحيح بكود الدولة',
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: password,
                obscureText: true,
                enableSuggestions: false,
                autocorrect: false,
                autofillHints: const [AutofillHints.password],
                decoration: const InputDecoration(
                  labelText: 'كلمة المرور',
                  border: OutlineInputBorder(),
                ),
                validator: (value) => (value?.length ?? 0) >= 15
                    ? null
                    : 'كلمة المرور لازم تكون ١٥ حرف على الأقل',
              ),
              const SizedBox(height: 18),
              FilledButton(
                onPressed: busy
                    ? null
                    : () {
                        if (form.currentState!.validate()) {
                          work(() async {
                            await widget.api.login(
                              phone.text.trim(),
                              password.text,
                              requiredRole: 'CUSTOMER',
                            );
                            password.clear();
                          });
                        }
                      },
                child: const Text('تسجيل الدخول'),
              ),
              const Text(
                'الحسابات بيوفرها مسؤول الخدمة حاليًا. مفيش حسابات أو كلمات مرور افتراضية.',
                style: TextStyle(fontSize: 12),
              ),
            ],
          ),
        )
      else ...[
        const SizedBox(height: 20),
        OutlinedButton.icon(
          onPressed: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => NotificationsScreen(
                api: widget.api,
                onOrder: (context, id) async {
                  await Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) =>
                          CustomerOrderDetail(api: widget.api, orderId: id),
                    ),
                  );
                },
              ),
            ),
          ),
          icon: const Icon(Icons.notifications_outlined),
          label: const Text('إشعارات الطلبات'),
        ),
        Text(
          'أهلاً ${widget.api.identity!.name}',
          style: const TextStyle(fontSize: 23, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 16),
        FilledButton.icon(
          onPressed: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CustomerMarket(
                api: widget.api,
                onRegionSelected: widget.onRegionSelected,
              ),
            ),
          ),
          icon: const Icon(Icons.storefront_outlined),
          label: const Text('المحلات والسلة'),
        ),
        OutlinedButton.icon(
          onPressed: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CustomerOrders(api: widget.api),
            ),
          ),
          icon: const Icon(Icons.receipt_long_outlined),
          label: const Text('طلباتي وحالة الإلغاء'),
        ),
        TextButton(
          onPressed: busy
              ? null
              : () => work(() async {
                  await widget.api.logout();
                }),
          child: const Text('تسجيل الخروج'),
        ),
      ],
    ],
  );
}

Widget sessionLost(BuildContext context) => Center(
  child: Padding(
    padding: const EdgeInsets.all(24),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.lock_outline, size: 48),
        const SizedBox(height: 12),
        const Text('الجلسة انتهت. ارجع لحسابك وسجّل دخولك من جديد.'),
        TextButton(
          onPressed: () =>
              Navigator.popUntil(context, (route) => route.isFirst),
          child: const Text('الرجوع للحساب'),
        ),
      ],
    ),
  ),
);

class CustomerMarket extends StatefulWidget {
  const CustomerMarket({super.key, required this.api, this.onRegionSelected});
  final TayarakApi api;
  final ValueChanged<String>? onRegionSelected;
  @override
  State<CustomerMarket> createState() => _CustomerMarketState();
}

class _CustomerMarketState extends State<CustomerMarket> with ApiWork {
  List<Region> regions = [];
  List<Branch> branches = [];
  String? regionId, cursor;
  bool more = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final areas = await widget.api.regions();
    final cart = await widget.api.cart();
    final selected = areas.any((r) => r.id == cart.regionId)
        ? cart.regionId
        : null;
    final shops = selected == null
        ? <Branch>[]
        : await widget.api.branches(selected);
    if (mounted) {
      setState(() {
        regions = areas;
        regionId = selected;
        branches = shops;
        more = shops.length == 50;
        cursor = shops.isEmpty ? null : shops.last.id;
      });
      if (selected != null) {
        widget.onRegionSelected?.call(
          areas.firstWhere((area) => area.id == selected).name,
        );
      }
    }
  });
  Future<void> select(String id) => work(() async {
    await widget.api.createCart(id, mutationKey());
    final shops = await widget.api.branches(id);
    if (mounted) {
      setState(() {
        regionId = id;
        branches = shops;
        more = shops.length == 50;
        cursor = shops.isEmpty ? null : shops.last.id;
      });
      widget.onRegionSelected?.call(
        regions.firstWhere((area) => area.id == id).name,
      );
    }
  });
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('محلات طيارك'),
      actions: [
        IconButton(
          tooltip: 'السلة',
          icon: const Icon(Icons.shopping_bag_outlined),
          onPressed: () => Navigator.push(
            context,
            MaterialPageRoute<void>(
              builder: (_) => CustomerCart(api: widget.api),
            ),
          ),
        ),
      ],
    ),
    body: !widget.api.authenticated
        ? sessionLost(context)
        : ListView(
            padding: const EdgeInsets.all(20),
            children: [
              const Text(
                'المحلات المعروضة جاية من الخدمة. شراء الأدوية والطلب الحقيقي مش متاحين حاليًا.',
              ),
              stateNotice(),
              const SizedBox(height: 16),
              DropdownButtonFormField<String>(
                key: ValueKey('$regionId-$busy'),
                initialValue: regionId,
                isExpanded: true,
                decoration: const InputDecoration(
                  labelText: 'منطقة الخدمة',
                  border: OutlineInputBorder(),
                ),
                items: regions
                    .map(
                      (r) => DropdownMenuItem(value: r.id, child: Text(r.name)),
                    )
                    .toList(),
                onChanged: busy
                    ? null
                    : (value) {
                        if (value != null) {
                          select(value);
                        }
                      },
              ),
              if (regions.isEmpty && !busy) ...[
                const Padding(
                  padding: EdgeInsets.all(20),
                  child: Text('لسه مفيش مناطق خدمة متاحة للحساب.'),
                ),
                OutlinedButton(
                  onPressed: load,
                  child: const Text('إعادة المحاولة'),
                ),
              ],
              if (regionId != null && branches.isEmpty && !busy)
                const Padding(
                  padding: EdgeInsets.all(24),
                  child: Text('لسه مفيش محلات بمنتجات متاحة في المنطقة دي.'),
                ),
              ...branches.map(
                (branch) => Card(
                  child: ListTile(
                    contentPadding: const EdgeInsets.all(14),
                    leading: const CircleAvatar(
                      child: Icon(Icons.storefront_outlined),
                    ),
                    title: Text(branch.vendorName),
                    subtitle: Text(branch.label),
                    trailing: const Icon(Icons.chevron_left),
                    onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) =>
                            CustomerProducts(api: widget.api, branch: branch),
                      ),
                    ),
                  ),
                ),
              ),
              if (more)
                OutlinedButton(
                  onPressed: busy
                      ? null
                      : () => work(() async {
                          final next = await widget.api.branches(
                            regionId!,
                            cursor: cursor,
                          );
                          if (mounted) {
                            setState(() {
                              branches = [...branches, ...next];
                              more = next.length == 50;
                              cursor = next.isEmpty ? null : next.last.id;
                            });
                          }
                        }),
                  child: const Text('محلات أكتر'),
                ),
            ],
          ),
  );
}

class CustomerProducts extends StatefulWidget {
  const CustomerProducts({super.key, required this.api, required this.branch});
  final TayarakApi api;
  final Branch branch;
  @override
  State<CustomerProducts> createState() => _CustomerProductsState();
}

class _CustomerProductsState extends State<CustomerProducts> with ApiWork {
  List<Product> products = [];
  Cart? cart;
  bool more = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final rows = await widget.api.products(widget.branch.id);
    final current = await widget.api.cart();
    if (mounted) {
      setState(() {
        products = rows;
        cart = current;
        more = rows.length == 50;
      });
    }
  });
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(widget.branch.vendorName),
      actions: [
        IconButton(
          tooltip: 'السلة',
          icon: const Icon(Icons.shopping_bag_outlined),
          onPressed: () async {
            await Navigator.push(
              context,
              MaterialPageRoute<void>(
                builder: (_) => CustomerCart(api: widget.api),
              ),
            );
            if (mounted) {
              load();
            }
          },
        ),
      ],
    ),
    body: !widget.api.authenticated
        ? sessionLost(context)
        : ListView(
            padding: const EdgeInsets.all(20),
            children: [
              Text(
                widget.branch.label,
                style: const TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.bold,
                ),
              ),
              stateNotice(),
              if (error != null)
                OutlinedButton(
                  onPressed: busy ? null : load,
                  child: const Text('تحديث المنتجات'),
                ),
              if (products.isEmpty && !busy)
                const Padding(
                  padding: EdgeInsets.all(24),
                  child: Text('مفيش منتجات متاحة دلوقتي.'),
                ),
              ...products.map(
                (product) => Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Row(
                      children: [
                        const CircleAvatar(
                          child: Icon(Icons.shopping_basket_outlined),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                product.name,
                                style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(egp(product.piasters)),
                            ],
                          ),
                        ),
                        IconButton(
                          tooltip: 'إضافة ${product.name} للسلة',
                          onPressed: busy || cart?.id == null
                              ? null
                              : () => work(() async {
                                  final fresh = await widget.api.cart();
                                  final existing = fresh.lines.where(
                                    (line) => line.id == product.id,
                                  );
                                  final qty = existing.isEmpty
                                      ? 1
                                      : existing.first.qty + 1;
                                  if (existing.isNotEmpty &&
                                      existing.first.priceChanged) {
                                    throw const ApiException(
                                      409,
                                      'السعر اتغيّر. افتح السلة وراجع السعر الجديد الأول.',
                                    );
                                  }
                                  final updated = await widget.api.setLine(
                                    product.id,
                                    qty,
                                    fresh.version,
                                    mutationKey(),
                                  );
                                  if (mounted) {
                                    setState(() {
                                      cart = updated;
                                    });
                                    ScaffoldMessenger.of(this.context)
                                        .showSnackBar(
                                          SnackBar(
                                            content: Text(
                                              'اتضاف ${product.name} للسلة',
                                            ),
                                          ),
                                        );
                                  }
                                }),
                          icon: const Icon(Icons.add_circle_outline),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              if (more)
                OutlinedButton(
                  onPressed: busy
                      ? null
                      : () => work(() async {
                          final next = await widget.api.products(
                            widget.branch.id,
                            cursor: products.last.id,
                          );
                          if (mounted) {
                            setState(() {
                              products = [...products, ...next];
                              more = next.length == 50;
                            });
                          }
                        }),
                  child: const Text('منتجات أكتر'),
                ),
            ],
          ),
  );
}

class CustomerCart extends StatefulWidget {
  const CustomerCart({super.key, required this.api});
  final TayarakApi api;
  @override
  State<CustomerCart> createState() => _CustomerCartState();
}

class _CustomerCartState extends State<CustomerCart> with ApiWork {
  Cart? cart;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final value = await widget.api.cart();
    if (mounted) {
      setState(() {
        cart = value;
      });
    }
  });
  Future<void> change(CartLine line, int qty) => work(() async {
    final value = await widget.api.setLine(
      line.id,
      qty,
      cart!.version,
      mutationKey(),
    );
    if (mounted) {
      setState(() {
        cart = value;
      });
    }
  });
  Future<void> reviewDelivery() async {
    final api = widget.api, epoch = widget.api.sessionRevision;
    final created = await Navigator.of(context).push<SandboxCheckoutReceipt>(
      MaterialPageRoute(builder: (_) => CustomerQuotePreview(api: api)),
    );
    if (!mounted) return;
    setState(() {
      cart = null;
    });
    if (widget.api != api ||
        !api.authenticated ||
        api.sessionRevision != epoch) {
      return;
    }
    await load();
    if (created != null &&
        mounted &&
        api.authenticated &&
        api.sessionRevision == epoch) {
      await Navigator.of(
        context,
      ).push<void>(MaterialPageRoute(builder: (_) => CustomerOrders(api: api)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final groups = <String, List<CartLine>>{};
    for (final line in cart?.lines ?? <CartLine>[]) {
      (groups[line.branchId] ??= []).add(line);
    }
    return Scaffold(
      appBar: AppBar(
        title: const Text('سلتك • كل المحلات مع بعض'),
        actions: [
          IconButton(
            tooltip: 'تحديث السلة',
            onPressed: busy ? null : load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: !widget.api.authenticated
          ? sessionLost(context)
          : ListView(
              padding: const EdgeInsets.all(20),
              children: [
                stateNotice(),
                if (groups.isEmpty && !busy)
                  const Padding(
                    padding: EdgeInsets.all(30),
                    child: Text('السلة لسه فاضية. ضيف احتياجاتك من المحلات.'),
                  ),
                for (final group in groups.entries)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            group.value.first.branchLabel,
                            style: const TextStyle(
                              fontSize: 19,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          for (final line in group.value)
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(line.name),
                                Text(
                                  '${line.qty} × ${egp(line.observedPiasters)}',
                                ),
                                if (!line.available)
                                  const Text(
                                    'المنتج مش متاح بالكمية دي. احذفه أو حدّث السلة.',
                                  ),
                                if (line.priceChanged)
                                  Text(
                                    'السعر اتغيّر إلى ${egp(line.currentPiasters)}. راجعه قبل تحديث الكمية.',
                                  ),
                                if (line.priceChanged)
                                  OutlinedButton(
                                    onPressed: busy
                                        ? null
                                        : () => change(line, line.qty),
                                    child: const Text(
                                      'الموافقة على السعر الجديد',
                                    ),
                                  ),
                                Row(
                                  children: [
                                    IconButton(
                                      tooltip: 'تقليل ${line.name}',
                                      onPressed: busy || line.priceChanged
                                          ? null
                                          : () => change(line, line.qty - 1),
                                      icon: const Icon(
                                        Icons.remove_circle_outline,
                                      ),
                                    ),
                                    Text('${line.qty}'),
                                    IconButton(
                                      tooltip: 'زيادة ${line.name}',
                                      onPressed: busy || line.priceChanged
                                          ? null
                                          : () => change(line, line.qty + 1),
                                      icon: const Icon(
                                        Icons.add_circle_outline,
                                      ),
                                    ),
                                    const Spacer(),
                                    TextButton(
                                      onPressed: busy
                                          ? null
                                          : () => change(line, 0),
                                      child: const Text('حذف'),
                                    ),
                                  ],
                                ),
                                const Divider(),
                              ],
                            ),
                          Text(
                            'منتجات المحل: ${egp(group.value.fold<int>(0, (sum, line) => sum + line.qty * line.observedPiasters))}',
                          ),
                        ],
                      ),
                    ),
                  ),
                if (cart != null && groups.isNotEmpty) ...[
                  Text(
                    'إجمالي المنتجات: ${egp(cart!.totalPiasters)}',
                    style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'التوصيل لسه مش محسوب. مفيش إجمالي نهائي أو تأكيد شراء قبل مراجعة السعر والعنوان ووسيلة التوصيل.',
                  ),
                  const SizedBox(height: 16),
                  OutlinedButton.icon(
                    onPressed:
                        busy ||
                            cart!.lines.any(
                              (l) => !l.available || l.priceChanged,
                            )
                        ? null
                        : reviewDelivery,
                    icon: const Icon(Icons.delivery_dining),
                    label: const Text('مراجعة التوصيل التجريبي'),
                  ),
                  const FilledButton(
                    onPressed: null,
                    child: Text('تأكيد الطلب غير مفعّل حاليًا'),
                  ),
                ],
                if (error != null)
                  OutlinedButton(
                    onPressed: busy ? null : load,
                    child: const Text('تحديث السلة قبل المحاولة'),
                  ),
              ],
            ),
    );
  }
}

class CustomerOrders extends StatefulWidget {
  const CustomerOrders({super.key, required this.api});
  final TayarakApi api;
  @override
  State<CustomerOrders> createState() => _CustomerOrdersState();
}

class _CustomerOrdersState extends State<CustomerOrders> with ApiWork {
  List<OrderSummary> orders = [];
  String? cursor;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load([bool next = false]) => work(() async {
    final page = await widget.api.orders(cursor: next ? cursor : null);
    if (mounted) {
      setState(() {
        orders = next ? [...orders, ...page.items] : page.items;
        cursor = page.cursor;
      });
    }
  });
  Future<void> cancel(OrderSummary order) async {
    var reason = '';
    final form = GlobalKey<FormState>();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('طلب إلغاء الطلب بالكامل'),
        content: Form(
          key: form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'الطلب ده يشمل كل المحلات. طلب الإلغاء مش تأكيد استرداد فلوس؛ المرتجعات والمبالغ بتتراجع بشكل منفصل.',
              ),
              const SizedBox(height: 14),
              TextFormField(
                onChanged: (value) {
                  reason = value;
                },
                maxLength: 500,
                decoration: const InputDecoration(labelText: 'سبب الإلغاء'),
                validator: (value) =>
                    (value?.trim().isNotEmpty ?? false) ? null : 'اكتب السبب',
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('رجوع'),
          ),
          FilledButton(
            onPressed: () {
              if (form.currentState!.validate()) {
                Navigator.pop(context, true);
              }
            },
            child: const Text('إرسال طلب الإلغاء'),
          ),
        ],
      ),
    );
    final value = reason.trim();
    if (confirmed == true && mounted) {
      await work(() async {
        await widget.api.requestCancellation(order.id, value, mutationKey());
        final page = await widget.api.orders();
        if (mounted) {
          setState(() {
            orders = page.items;
            cursor = page.cursor;
          });
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('طلباتي'),
      actions: [
        IconButton(
          tooltip: 'تحديث الطلبات',
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: !widget.api.authenticated
        ? sessionLost(context)
        : ListView(
            padding: const EdgeInsets.all(20),
            children: [
              stateNotice(),
              if (orders.isEmpty && !busy)
                const Padding(
                  padding: EdgeInsets.all(30),
                  child: Text('لسه مفيش طلبات في حسابك.'),
                ),
              ...orders.map(
                (order) => Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          order.sandbox ? 'طلب تجريبي • SANDBOX' : 'طلبك',
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                        Text(statusLabel(order.status)),
                        Text(
                          '${order.vendors} محلات • منتجات ${egp(order.productsPiasters)}',
                        ),
                        if (order.cancellation != null)
                          Text(
                            'طلب الإلغاء: ${statusLabel(order.cancellation!)} • مش تأكيد استرداد',
                          ),
                        TextButton(
                          onPressed: () => Navigator.push(
                            context,
                            MaterialPageRoute<void>(
                              builder: (_) => CustomerOrderDetail(
                                api: widget.api,
                                orderId: order.id,
                              ),
                            ),
                          ),
                          child: const Text('تفاصيل الطلب وكل المحلات'),
                        ),
                        OutlinedButton(
                          onPressed: busy ? null : () => cancel(order),
                          child: const Text('طلب إلغاء الطلب بالكامل'),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              if (cursor != null)
                OutlinedButton(
                  onPressed: busy ? null : () => load(true),
                  child: const Text('طلبات أقدم'),
                ),
            ],
          ),
  );
}

class CustomerOrderDetail extends StatefulWidget {
  const CustomerOrderDetail({
    super.key,
    required this.api,
    required this.orderId,
  });
  final TayarakApi api;
  final String orderId;
  @override
  State<CustomerOrderDetail> createState() => _CustomerOrderDetailState();
}

class _CustomerOrderDetailState extends State<CustomerOrderDetail>
    with ApiWork {
  Json? order;
  int deliveryRefresh = 0, readEpoch = 0;
  late final TayarakApi pageApi;
  late final String? pageActor;
  late final int pageRevision;
  late final String pageOrder;
  Timer? sessionTimer;
  bool get currentPage =>
      identical(widget.api, pageApi) &&
      widget.orderId == pageOrder &&
      widget.api.authenticated &&
      widget.api.identity?.id == pageActor &&
      widget.api.identity?.role == 'CUSTOMER' &&
      widget.api.sessionRevision == pageRevision;
  void clearPrivate() {
    order = null;
    deliveryRefresh = 0;
    readEpoch++;
  }

  @override
  void initState() {
    super.initState();
    pageApi = widget.api;
    pageActor = widget.api.identity?.id;
    pageRevision = widget.api.sessionRevision;
    pageOrder = widget.orderId;
    sessionTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && !currentPage) {
        sessionTimer?.cancel();
        setState(clearPrivate);
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    if (!currentPage) {
      clearPrivate();
      throw const ApiException(401, 'الجلسة أو صفحة الطلب اتغيّرت.');
    }
    // A failed current-authority read must not leave an older private view.
    order = null;
    final epoch = ++readEpoch, result = await widget.api.order(pageOrder);
    if (!mounted || !currentPage || epoch != readEpoch) {
      clearPrivate();
      throw const ApiException(401, 'الجلسة أو صفحة الطلب اتغيّرت.');
    }
    if (mounted) {
      setState(() {
        order = result;
        deliveryRefresh++;
      });
    }
  });
  @override
  void dispose() {
    sessionTimer?.cancel();
    clearPrivate();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!currentPage) clearPrivate();
    return buildPage(context);
  }

  Widget buildPage(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('تفاصيل الطلب'),
      actions: [
        IconButton(
          tooltip: 'تحديث التفاصيل',
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: !currentPage
        ? sessionLost(context)
        : ListView(
            padding: const EdgeInsets.all(20),
            children: [
              stateNotice(),
              if (order != null) ...[
                Text(
                  statusLabel(text(order!['status'])),
                  style: const TextStyle(
                    fontSize: 23,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                if (order!['isSandbox'] == true)
                  const Text('SANDBOX • طلب تجريبي'),
                if (order!['isSandbox'] == true)
                  DeliveryEntry(
                    api: widget.api,
                    orderId: widget.orderId,
                    refreshToken: deliveryRefresh,
                    onReturned: load,
                  ),
                if (order!['isSandbox'] == true)
                  TextButton(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => ChatScreen(
                          api: widget.api,
                          orderId: widget.orderId,
                          channel: 'rider',
                          title: 'محادثة المندوب',
                        ),
                      ),
                    ),
                    child: const Text('محادثة المندوب • بعد قبول الطلب'),
                  ),
                const SizedBox(height: 14),
                ...objects(order!['vendorOrders']).map(
                  (child) => Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            child['branchLabel'] is String
                                ? child['branchLabel'] as String
                                : 'محل',
                            style: const TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          Text(statusLabel(text(child['status']))),
                          if (order!['isSandbox'] == true)
                            TextButton(
                              onPressed: () => Navigator.push(
                                context,
                                MaterialPageRoute(
                                  builder: (_) => ChatScreen(
                                    api: widget.api,
                                    orderId: widget.orderId,
                                    channel: text(child['id']),
                                    title: 'محادثة المحل',
                                  ),
                                ),
                              ),
                              child: const Text('محادثة المحل'),
                            ),
                          if (order!['isSandbox'] == true)
                            OutlinedButton(
                              onPressed: () => Navigator.push(
                                context,
                                MaterialPageRoute(
                                  builder: (_) => CustomerFundingScreen(
                                    api: widget.api,
                                    vendorOrderId: text(child['id']),
                                  ),
                                ),
                              ),
                              child: const Text(
                                'تمويل البضاعة والمطالبات • تجريبي',
                              ),
                            ),
                          for (final item in objects(child['items']))
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: Text(
                                '${text(item['productNameSnapshot'])} × ${integer(item['qty'])} • ${egp(integer(item['totalPiasters']))}',
                              ),
                            ),
                          const Divider(),
                          Text(
                            'منتجات المحل: ${egp(integer(child['itemTotalPiasters']))}',
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                Text(
                  'كل المنتجات: ${egp(integer(order!['productsTotalPiasters']))}',
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                const Text(
                  'ده إجمالي المنتجات المحفوظ في الطلب، ومش تأكيد دفع أو استرداد. تكلفة التوصيل والدفع بتتراجع بشكل منفصل.',
                ),
                for (final cancellation in objects(
                  order!['cancellations'] ?? [],
                ))
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(
                      'متابعة الإلغاء: ${statusLabel(text(cancellation['status']))} • مفيش وعد باسترداد تلقائي',
                    ),
                  ),
              ],
            ],
          ),
  );
}
