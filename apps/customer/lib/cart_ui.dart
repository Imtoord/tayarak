import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_store.dart';
import 'customer_design.dart';

/// Short, calm motion; none at all when the phone asks for less motion.
Duration motion(BuildContext context, int ms) =>
    MediaQuery.maybeDisableAnimationsOf(context) == true
    ? Duration.zero
    : Duration(milliseconds: ms);

/// The round «+» that adds a product: white with a soft shadow on a picture, outlined elsewhere. 34 points to look
/// at, 48 to touch.
class PlusButton extends StatelessWidget {
  const PlusButton({
    super.key,
    required this.tooltip,
    required this.onPressed,
    this.floating = true,
  });
  final String tooltip;
  final VoidCallback? onPressed;
  final bool floating;
  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: tooltip,
    onPressed: onPressed,
    style: IconButton.styleFrom(
      fixedSize: const Size.square(36),
      minimumSize: const Size.square(36),
      padding: EdgeInsets.zero,
      tapTargetSize: MaterialTapTargetSize.padded,
      backgroundColor: Colors.white,
      disabledBackgroundColor: Colors.white,
      foregroundColor: tayarakRed,
      disabledForegroundColor: tayarakMuted,
      elevation: floating ? 3 : 0,
      shadowColor: const Color(0x44000000),
      side: floating ? null : const BorderSide(color: tayarakLine),
    ),
    icon: const Icon(Icons.add, size: 24),
  );
}

/// «+» for a product whose size or add-ons are chosen on its page first, with how many the cart has of it.
class ChooseButton extends StatelessWidget {
  const ChooseButton({
    super.key,
    required this.qty,
    required this.name,
    required this.onPressed,
  });
  final int qty;
  final String name;
  final VoidCallback? onPressed;
  @override
  Widget build(BuildContext context) => Stack(
    clipBehavior: Clip.none,
    children: [
      PlusButton(
        tooltip: qty > 0
            ? tr('في السلة {count} • ضيف تاني', {'count': qty})
            : tr('اختار وضيف {name}', {'name': name}),
        onPressed: onPressed,
      ),
      if (qty > 0)
        PositionedDirectional(
          top: 2,
          end: 2,
          child: IgnorePointer(
            child: Container(
              constraints: const BoxConstraints(minWidth: 18),
              padding: const EdgeInsets.symmetric(horizontal: 4),
              decoration: BoxDecoration(
                color: tayarakRed,
                borderRadius: BorderRadius.circular(9),
              ),
              child: Text(
                '$qty',
                textAlign: TextAlign.center,
                textScaler: TextScaler.noScaling,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 11.5,
                  height: 1.5,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
          ),
        ),
    ],
  );
}

/// «+» while the product is not in the cart; a white «+ n −» pill once it is (the bin at one). Every target is at
/// least 48 points; the pill itself is 36 high.
class QtyStepper extends StatelessWidget {
  const QtyStepper({
    super.key,
    required this.qty,
    required this.name,
    required this.onSet,
    this.enabled = true,
    this.canAdd = true,
    this.addTooltip,
    this.floating = false,
    this.quiet = false,
    this.min = 0,
  });
  final int qty;
  final String name;
  final ValueChanged<int> onSet;
  final bool enabled;

  /// False keeps «+» off while fewer or none still works: a cart line that cannot grow until it is reviewed.
  final bool canAdd;

  /// Over a product picture: white with a shadow instead of a thin edge.
  final bool floating;

  /// On the cart page: a grey pill with dark signs, so that the one red thing there is the order's button.
  final bool quiet;

  /// The least it goes down to: 0 shows the bin at one (the cart), 1 keeps «−» (a sheet's count).
  final int min;

  /// The add tooltip; also used for "+" once the product is in the cart.
  final String? addTooltip;
  static const size = 48.0;

  @override
  Widget build(BuildContext context) {
    final add = addTooltip ?? tr('إضافة {name} للسلة', {'name': name});
    final Widget child;
    if (qty == 0) {
      child = PlusButton(
        key: const ValueKey('add'),
        tooltip: add,
        floating: floating,
        onPressed: enabled ? () => onSet(1) : null,
      );
    } else {
      final bin = qty == 1 && min == 0;
      child = Stack(
        key: const ValueKey('stepper'),
        alignment: Alignment.center,
        children: [
          Positioned.fill(
            top: quiet ? 4 : 6,
            bottom: quiet ? 4 : 6,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: quiet ? tayarakTint : Colors.white,
                borderRadius: BorderRadius.circular(20),
                border: floating || quiet
                    ? null
                    : Border.all(color: tayarakLine),
                boxShadow: floating
                    ? const [
                        BoxShadow(
                          color: Color(0x33000000),
                          blurRadius: 8,
                          offset: Offset(0, 2),
                        ),
                      ]
                    : null,
              ),
            ),
          ),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              _round(
                Icons.add,
                addTooltip ?? tr('زيادة {name}', {'name': name}),
                canAdd ? () => onSet(qty + 1) : null,
              ),
              AnimatedSwitcher(
                duration: motion(context, 180),
                transitionBuilder: (child, animation) => SlideTransition(
                  position: Tween(
                    begin: const Offset(0, .5),
                    end: Offset.zero,
                  ).animate(animation),
                  child: FadeTransition(opacity: animation, child: child),
                ),
                child: ConstrainedBox(
                  key: ValueKey(qty),
                  constraints: const BoxConstraints(minWidth: 18),
                  child: Text(
                    '$qty',
                    textAlign: TextAlign.center,
                    semanticsLabel: tr('الكمية {qty}', {'qty': qty}),
                    style: const TextStyle(
                      color: tayarakInk,
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ),
              _round(
                bin ? Icons.delete_outline : Icons.remove,
                bin
                    ? tr('حذف {name}', {'name': name})
                    : tr('تقليل {name}', {'name': name}),
                qty > min ? () => onSet(qty - 1) : null,
              ),
            ],
          ),
        ],
      );
    }
    return AnimatedSwitcher(
      duration: motion(context, 220),
      switchInCurve: Curves.easeOutBack,
      transitionBuilder: (child, animation) =>
          ScaleTransition(scale: animation, child: child),
      child: child,
    );
  }

  Widget _round(IconData icon, String tooltip, VoidCallback? tap) => SizedBox(
    width: size,
    height: size,
    child: IconButton(
      tooltip: tooltip,
      color: quiet ? tayarakInk : tayarakRed,
      disabledColor: quiet ? tayarakField : tayarakMuted,
      onPressed: enabled ? tap : null,
      icon: Icon(icon, size: 21),
    ),
  );
}

/// The red bar at the bottom of a shop's page: how many, «شوف السلة» and the total, one tap to open the cart. While
/// it is on a page, the app's own floating bar stays away from that page.
class CartBar extends StatelessWidget {
  const CartBar({
    super.key,
    required this.api,
    required this.onOpen,
    this.countKey,
  });
  final TayarakApi api;
  final VoidCallback onOpen;

  /// Where a product added on this page flies to (a key of the page's own).
  final GlobalKey? countKey;

  @override
  Widget build(BuildContext context) => OwnsFoot(child: _bar());

  Widget _bar() {
    final store = CartStore.of(api);
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final count = store.count;
        // Takes no room at all while the cart is empty; grows in from the bottom with the first unit.
        return AnimatedSwitcher(
          duration: motion(context, 260),
          switchInCurve: Curves.easeOutCubic,
          switchOutCurve: Curves.easeInCubic,
          transitionBuilder: (child, animation) => SizeTransition(
            sizeFactor: animation,
            alignment: Alignment.bottomCenter,
            child: FadeTransition(opacity: animation, child: child),
          ),
          child: count == 0
              ? const SizedBox(key: ValueKey('none'), width: double.infinity)
              : SafeArea(
                  key: const ValueKey('bar'),
                  minimum: const EdgeInsets.fromLTRB(12, 6, 12, 10),
                  child: RedCartBar(
                    count: count,
                    totalPiasters: store.total,
                    onTap: onOpen,
                    countKey: countKey,
                  ),
                ),
        );
      },
    );
  }
}

/// Shows the cart's refusals and lost replies as a short message on the screen that is on top.
class CartMessages extends StatefulWidget {
  const CartMessages({super.key, required this.api, required this.child});
  final TayarakApi api;
  final Widget child;
  @override
  State<CartMessages> createState() => _CartMessagesState();
}

class _CartMessagesState extends State<CartMessages> {
  StreamSubscription<String>? listening;
  @override
  void initState() {
    super.initState();
    listening = CartStore.of(widget.api).errors.listen((message) {
      if (!mounted || ModalRoute.of(context)?.isCurrent == false) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(message)));
    });
  }

  @override
  void dispose() {
    listening?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

/// The product's picture flies along a short arc into the cart; without one on screen ([to] is null) nothing moves.
void flyToCart(
  BuildContext context, {
  required GlobalKey from,
  required GlobalKey? to,
  required Widget picture,
}) {
  HapticFeedback.lightImpact();
  if (MediaQuery.maybeDisableAnimationsOf(context) == true) return;
  final overlay = Overlay.maybeOf(context, rootOverlay: true);
  final start = from.currentContext?.findRenderObject() as RenderBox?;
  final end = to?.currentContext?.findRenderObject() as RenderBox?;
  if (overlay == null ||
      start == null ||
      end == null ||
      !start.attached ||
      !end.attached) {
    return;
  }
  final a = start.localToGlobal(start.size.center(Offset.zero));
  final b = end.localToGlobal(end.size.center(Offset.zero));
  final side = math.min(start.size.shortestSide, 120.0);
  late OverlayEntry entry;
  entry = OverlayEntry(
    builder: (_) => _Flight(
      from: a,
      to: b,
      side: side,
      picture: picture,
      done: () => entry.remove(),
    ),
  );
  overlay.insert(entry);
}

class _Flight extends StatefulWidget {
  const _Flight({
    required this.from,
    required this.to,
    required this.side,
    required this.picture,
    required this.done,
  });
  final Offset from, to;
  final double side;
  final Widget picture;
  final VoidCallback done;
  @override
  State<_Flight> createState() => _FlightState();
}

class _FlightState extends State<_Flight> with SingleTickerProviderStateMixin {
  late final controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 650),
  )..forward().whenComplete(widget.done);
  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IgnorePointer(
    child: AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final t = Curves.easeInCubic.transform(controller.value);
        // A quadratic arc that rises above both ends.
        final top = math.min(widget.from.dy, widget.to.dy) - 90;
        final control = Offset((widget.from.dx + widget.to.dx) / 2, top);
        final p =
            widget.from * ((1 - t) * (1 - t)) +
            control * (2 * (1 - t) * t) +
            widget.to * (t * t);
        final side = widget.side * (1 - .78 * t);
        return Stack(
          children: [
            Positioned(
              left: p.dx - side / 2,
              top: p.dy - side / 2,
              width: side,
              height: side,
              child: Opacity(
                opacity: 1 - .4 * t,
                child: Material(
                  elevation: 8,
                  shape: const CircleBorder(),
                  clipBehavior: Clip.antiAlias,
                  child: widget.picture,
                ),
              ),
            ),
          ],
        );
      },
    ),
  );
}
