import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// What the app around the shared chat does with an invoice: it has the cart and the order pages. Without one (the Rider
/// app, a page on its own) an invoice is shown and nothing can be done with it.
abstract interface class InvoiceActions {
  /// Puts the whole invoice in the cart. Null when it is there; otherwise why not, in the customer's words.
  Future<String?> putInCart(PharmacyInvoice invoice);
  void openCart();

  /// The cart and its confirmation on a sheet over this page, so the customer orders without leaving the chat. True when
  /// the order was made.
  Future<bool> orderHere();
  void openOrder(String orderId);
}

class InvoiceActionsScope extends InheritedWidget {
  const InvoiceActionsScope({
    super.key,
    required this.actions,
    required super.child,
  });
  final InvoiceActions actions;
  static InvoiceActions? maybeOf(BuildContext context) =>
      context.getInheritedWidgetOfExactType<InvoiceActionsScope>()?.actions;
  @override
  bool updateShouldNotify(InvoiceActionsScope old) => actions != old.actions;
}

/// The medicines on an invoice, one under the other, with what each came to.
class InvoiceLines extends StatelessWidget {
  const InvoiceLines(this.invoice, {super.key});
  final PharmacyInvoice invoice;
  @override
  Widget build(BuildContext context) => invoice.detailsDeleted
      ? Hint(tr('أسماء الأدوية اتمسحت بعد انتهاء مدة حفظها.'))
      : Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final line in invoice.lines)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    KvRow(
                      isolate(line.name),
                      line.unavailable
                          ? tr('مش متوفر')
                          : egp(line.totalPiasters),
                      color: line.unavailable ? tayarakMuted : null,
                    ),
                    if (!line.unavailable && (line.qty > 1 || line.substitute))
                      Text(
                        [
                          if (line.qty > 1)
                            tr('العدد {qty}', {'qty': line.qty}),
                          if (line.substitute) tr('بديل'),
                        ].join(' • '),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 12.5,
                        ),
                      ),
                  ],
                ),
              ),
          ],
        );
}

/// «فاتورة الصيدلية»: its number, the medicines, what they come to, and the one next step.
class InvoiceCard extends StatefulWidget {
  const InvoiceCard({
    super.key,
    required this.invoice,
    this.onChanged,
    this.onAgain,
    this.pharmacy = false,
  });
  final PharmacyInvoice invoice;

  /// After it went into the cart, or was ordered.
  final VoidCallback? onChanged;

  /// «محتاج نفس الأدوية تاني»: asks the pharmacy; an invoice itself is ordered once only.
  final VoidCallback? onAgain;

  /// Says whose it is, where the page around it does not.
  final bool pharmacy;
  @override
  State<InvoiceCard> createState() => _InvoiceCardState();
}

class _InvoiceCardState extends State<InvoiceCard> {
  bool busy = false;

  /// In the cart since this card was read.
  bool added = false;
  String? error;

  Future<void> add(InvoiceActions actions) async {
    setState(() {
      busy = true;
      error = null;
    });
    final problem = await actions.putInCart(widget.invoice);
    if (!mounted) return;
    setState(() {
      busy = false;
      error = problem;
      added = problem == null;
    });
    if (problem == null) widget.onChanged?.call();
  }

  /// «اطلبها دلوقتي»: into the cart when it is not there yet, then the confirmation over this page. Closed without
  /// ordering, it stays in the cart.
  Future<void> orderNow(InvoiceActions actions, {required bool inCart}) async {
    setState(() {
      busy = true;
      error = null;
    });
    final problem = inCart ? null : await actions.putInCart(widget.invoice);
    if (!mounted) return;
    if (problem != null) {
      setState(() {
        busy = false;
        error = problem;
      });
      return;
    }
    setState(() => added = true);
    final placed = await actions.orderHere();
    if (!mounted) return;
    setState(() => busy = false);
    if (placed) {
      ScaffoldMessenger.maybeOf(context)
        ?..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(tr('طلبك اتسجّل.'))));
    }
    widget.onChanged?.call();
  }

  @override
  void didUpdateWidget(InvoiceCard old) {
    super.didUpdateWidget(old);
    // A newer answer of the service says itself whether it is in the cart.
    if (!identical(old.invoice, widget.invoice)) added = false;
  }

  @override
  Widget build(BuildContext context) {
    final invoice = widget.invoice,
        actions = InvoiceActionsScope.maybeOf(context);
    final (label, tone) = switch (invoice.state) {
      InvoiceState.waiting => (null, Tone.info),
      InvoiceState.preparing => (tr('اتطلبت'), Tone.info),
      InvoiceState.onTheWay => (tr('في الطريق'), Tone.info),
      InvoiceState.delivered => (tr('وصلت'), Tone.success),
      InvoiceState.cancelled => (tr('ملغية'), Tone.neutral),
    };
    final waiting = invoice.state == InvoiceState.waiting;
    final inCart = waiting && (invoice.inCart || added);
    return Semantics(
      container: true,
      label: tr('فاتورة الصيدلية رقم {number}', {'number': invoice.number}),
      child: Panel(
        margin: EdgeInsets.zero,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              runSpacing: 4,
              children: [
                Text(
                  tr('فاتورة الصيدلية'),
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (label != null) StatusChip(label, tone: tone),
              ],
            ),
            if (widget.pharmacy)
              Text(
                isolate(invoice.pharmacyName),
                style: const TextStyle(fontSize: 13.5),
              ),
            Text(
              tr('رقم {number}', {'number': isolate(invoice.number)}),
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
            const DashedLine(space: 6),
            InvoiceLines(invoice),
            const DashedLine(space: 6),
            TotalLine(
              tr('ثمن الأدوية {amount}', {
                'amount': egp(invoice.totalPiasters),
              }),
              amount: egp(invoice.totalPiasters),
            ),
            if (invoice.note case final note?)
              Text(
                tr('ملاحظة الصيدلية: {note}', {'note': isolate(note)}),
                style: const TextStyle(fontSize: 13),
              ),
            if (error case final error?) Notice(error),
            if (invoice.replacedByNumber case final number?)
              Hint(
                tr('الصيدلية بعتت بدالها فاتورة رقم {number}.', {
                  'number': isolate(number),
                }),
              ),
            if (actions != null && waiting) ...[
              const SizedBox(height: 8),
              FilledButton(
                onPressed: busy
                    ? null
                    : () => orderNow(actions, inCart: inCart),
                child: Text(busy ? tr('ثواني…') : tr('اطلبها دلوقتي')),
              ),
              const SizedBox(height: 8),
              inCart
                  ? OutlinedButton.icon(
                      onPressed: busy ? null : actions.openCart,
                      icon: const Icon(Icons.check_circle_outline, size: 20),
                      label: Text(tr('في السلة • شوف السلة')),
                    )
                  : OutlinedButton(
                      onPressed: busy ? null : () => add(actions),
                      child: Text(tr('ضيفها للسلة')),
                    ),
              const SizedBox(height: 4),
              Text(
                tr('وكمّل من أي محل تاني في نفس الطلب.'),
                textAlign: TextAlign.center,
                style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
              ),
            ],
            if (invoice.orderId case final order? when actions != null) ...[
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () => actions.openOrder(order),
                child: Text(tr('افتح الطلب')),
              ),
            ],
            if (!waiting && widget.onAgain != null)
              TextButton(
                onPressed: widget.onAgain,
                child: Text(tr('محتاج نفس الأدوية تاني')),
              ),
          ],
        ),
      ),
    );
  }
}

/// «معاك رقم فاتورة؟»: the number from the pharmacy, then the invoice under it, ready for the cart.
class InvoiceNumberBox extends StatefulWidget {
  const InvoiceNumberBox({super.key, required this.api});
  final TayarakApi api;
  @override
  State<InvoiceNumberBox> createState() => _InvoiceNumberBoxState();
}

class _InvoiceNumberBoxState extends State<InvoiceNumberBox> {
  final number = TextEditingController();
  PharmacyInvoice? found;
  String? error;
  bool busy = false;

  @override
  void dispose() {
    number.dispose();
    super.dispose();
  }

  Future<void> find() async {
    if (busy) return;
    if (number.text.trim().isEmpty) {
      setState(() => error = tr('اكتب رقم الفاتورة اللي الصيدلية بعتته.'));
      return;
    }
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      busy = true;
      error = null;
      found = null;
    });
    try {
      final invoice = await widget.api.findInvoice(number.text);
      if (mounted) setState(() => found = invoice);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) {
        setState(() => error = tr('تعذّر تنفيذ الخطوة. جرّب تاني.'));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  /// The same invoice after a step on its card: in the cart, or ordered.
  Future<void> reread(String id) async {
    try {
      final invoice = await widget.api.pharmacyInvoice(id);
      if (mounted && found?.id == id) setState(() => found = invoice);
    } catch (_) {
      // The card keeps what it knows; the service checks again with every step.
    }
  }

  @override
  Widget build(BuildContext context) => Panel(
    color: tayarakCanvas,
    edge: tayarakCanvas,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          tr('معاك رقم فاتورة؟'),
          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 8),
        TextField(
          controller: number,
          textDirection: TextDirection.ltr,
          textInputAction: TextInputAction.search,
          autocorrect: false,
          maxLength: 20,
          onSubmitted: (_) => find(),
          decoration: InputDecoration(
            labelText: tr('رقم الفاتورة'),
            hintText: 'RX-000000',
            counterText: '',
          ),
        ),
        const SizedBox(height: 8),
        FilledButton(
          onPressed: busy ? null : find,
          child: Text(busy ? tr('ثواني…') : tr('هات الفاتورة')),
        ),
        const SizedBox(height: 4),
        Text(
          tr('الرقم بيفتح عند صاحب الفاتورة بس.'),
          style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
        ),
        if (error case final error?) Notice(error),
        if (found case final invoice?) ...[
          const SizedBox(height: 10),
          InvoiceCard(
            invoice: invoice,
            pharmacy: true,
            onChanged: () => unawaited(reread(invoice.id)),
          ),
        ],
      ],
    ),
  );
}

/// «شوف الأدوية»: the invoice of a cart or an order, read when it is asked for, on a sheet.
Future<void> showInvoice(BuildContext context, TayarakApi api, String id) =>
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => _InvoiceSheet(api: api, id: id),
    );

class _InvoiceSheet extends StatefulWidget {
  const _InvoiceSheet({required this.api, required this.id});
  final TayarakApi api;
  final String id;
  @override
  State<_InvoiceSheet> createState() => _InvoiceSheetState();
}

class _InvoiceSheetState extends State<_InvoiceSheet> {
  PharmacyInvoice? invoice;
  String? error;

  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  Future<void> load() async {
    if (error != null) setState(() => error = null);
    try {
      final read = await widget.api.pharmacyInvoice(widget.id);
      if (mounted) setState(() => invoice = read);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) {
        setState(() => error = tr('تعذّر تنفيذ الخطوة. جرّب تاني.'));
      }
    }
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    child: ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * .8,
      ),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (invoice case final invoice?) ...[
              Semantics(
                header: true,
                child: Text(
                  tr('فاتورة رقم {number}', {
                    'number': isolate(invoice.number),
                  }),
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Text(
                '${isolate(invoice.pharmacyName)} • ${medicinesText(invoice.lines.where((l) => !l.unavailable).length)}',
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
              const SizedBox(height: 8),
              InvoiceLines(invoice),
              const DashedLine(space: 6),
              TotalLine(
                tr('ثمن الأدوية {amount}', {
                  'amount': egp(invoice.totalPiasters),
                }),
                amount: egp(invoice.totalPiasters),
              ),
              if (invoice.note case final note?)
                Text(
                  tr('ملاحظة الصيدلية: {note}', {'note': isolate(note)}),
                  style: const TextStyle(fontSize: 13),
                ),
            ] else if (error case final error?) ...[
              Notice(error),
              OutlinedButton(onPressed: load, child: Text(tr('جرّب تاني'))),
            ] else
              const LoadingState(),
          ],
        ),
      ),
    ),
  );
}
