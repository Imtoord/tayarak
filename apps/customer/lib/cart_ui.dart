import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_store.dart';

/// Short, calm motion; none at all when the phone asks for less motion.
Duration motion(BuildContext context, int ms) =>
    MediaQuery.maybeDisableAnimationsOf(context) == true
    ? Duration.zero
    : Duration(milliseconds: ms);

/// The cart icon with a red counter. It bounces when a unit is added anywhere in the app.
class CartIconButton extends StatefulWidget {
  const CartIconButton({
    super.key,
    required this.api,
    required this.onOpen,
    this.target,
    this.light = false,
  });
  final TayarakApi api;
  final VoidCallback onOpen;

  /// Where flying products land.
  final GlobalKey? target;

  /// White icon, for a red header.
  final bool light;
  @override
  State<CartIconButton> createState() => _CartIconButtonState();
}

class _CartIconButtonState extends State<CartIconButton> {
  late final store = CartStore.of(widget.api);
  @override
  void initState() {
    super.initState();
    // After the first frame: loading notifies listeners, which must not happen during a build.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted &&
          store.cart == null &&
          !store.loading &&
          widget.api.authenticated) {
        unawaited(store.load());
      }
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      final count = store.count;
      return Semantics(
        button: true,
        label: count == 0
            ? tr('السلة')
            : tr('السلة، فيها {count}', {'count': count}),
        excludeSemantics: true,
        child: IconButton(
          key: widget.target,
          tooltip: tr('السلة'),
          onPressed: widget.onOpen,
          icon: TweenAnimationBuilder<double>(
            key: ValueKey(store.bumps),
            tween: Tween(begin: store.bumps == 0 ? 1 : 1.35, end: 1),
            duration: motion(context, 420),
            curve: Curves.elasticOut,
            builder: (context, scale, child) =>
                Transform.scale(scale: scale, child: child),
            child: Badge(
              isLabelVisible: count > 0,
              backgroundColor: tayarakRed,
              textColor: Colors.white,
              offset: const Offset(-9, -9),
              label: Text(
                count > 99 ? '99+' : '$count',
                style: const TextStyle(
                  fontWeight: FontWeight.w900,
                  fontSize: 10,
                  height: 1.1,
                ),
              ),
              child: Icon(
                count > 0 ? Icons.shopping_bag : Icons.shopping_bag_outlined,
                color: widget.light ? Colors.white : null,
              ),
            ),
          ),
        ),
      );
    },
  );
}

/// "+" while the product is not in the cart; a red "− n +" pill once it is. Every target is at least 48 px.
class QtyStepper extends StatelessWidget {
  const QtyStepper({
    super.key,
    required this.qty,
    required this.name,
    required this.onSet,
    this.enabled = true,
    this.addTooltip,
    this.expand = false,
    this.square = false,
    this.pale = false,
  });
  final int qty;
  final String name;
  final ValueChanged<int> onSet;
  final bool enabled;

  /// Full width, with "ضيف للسلة" written on the add button (a product card).
  final bool expand;

  /// Draws the add button as the board's rounded square instead of a circle.
  final bool square;

  /// The board's cart stepper: a pale pill with ink glyphs, not the filled red one.
  final bool pale;

  /// The add tooltip; also used for "+" once the product is in the cart.
  final String? addTooltip;
  static const size = 48.0;

  @override
  Widget build(BuildContext context) {
    final add = addTooltip ?? tr('إضافة {name} للسلة', {'name': name});
    final Widget child;
    if (qty == 0) {
      child = expand
          ? Tooltip(
              key: const ValueKey('add'),
              message: add,
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  minWidth: double.infinity,
                  minHeight: size,
                ),
                child: FilledButton.icon(
                  style: FilledButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  onPressed: enabled ? () => onSet(1) : null,
                  icon: const Icon(Icons.add_shopping_cart, size: 20),
                  label: FittedBox(
                    child: Text(
                      tr('ضيف للسلة'),
                      style: const TextStyle(fontWeight: FontWeight.w900),
                    ),
                  ),
                ),
              ),
            )
          : SizedBox(
              key: const ValueKey('add'),
              width: size,
              height: size,
              child: IconButton.filled(
                tooltip: add,
                onPressed: enabled ? () => onSet(1) : null,
                style: square
                    ? IconButton.styleFrom(
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      )
                    : null,
                icon: const Icon(Icons.add),
              ),
            );
    } else {
      child = Container(
        key: const ValueKey('stepper'),
        constraints: const BoxConstraints(minHeight: size),
        width: expand ? double.infinity : null,
        decoration: BoxDecoration(
          color: pale ? tayarakCanvas : (enabled ? tayarakRed : tayarakMuted),
          borderRadius: BorderRadius.circular(14),
        ),
        child: Row(
          mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            // The board draws the plus at the start of the pill and the minus at its end.
            _round(
              Icons.add,
              addTooltip ?? tr('زيادة {name}', {'name': name}),
              () => onSet(qty + 1),
              color: pale ? tayarakRed : null,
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
                constraints: const BoxConstraints(minWidth: 24),
                child: Text(
                  '$qty',
                  textAlign: TextAlign.center,
                  semanticsLabel: tr('الكمية {qty}', {'qty': qty}),
                  style: TextStyle(
                    color: pale ? tayarakInk : Colors.white,
                    fontSize: 17,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
            ),
            // His sheet draws a minus at every quantity; the words still say it removes at one.
            _round(
              Icons.remove,
              qty == 1
                  ? tr('حذف {name}', {'name': name})
                  : tr('تقليل {name}', {'name': name}),
              () => onSet(qty - 1),
            ),
          ],
        ),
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

  Widget _round(
    IconData icon,
    String tooltip,
    VoidCallback tap, {
    Color? color,
  }) => SizedBox(
    width: size,
    height: size,
    child: IconButton(
      tooltip: tooltip,
      color: color ?? (pale ? tayarakInk : Colors.white),
      disabledColor: pale ? tayarakMuted : Colors.white70,
      onPressed: enabled ? tap : null,
      icon: Icon(icon, size: 20),
    ),
  );
}

/// The red bar at the bottom: what is in the cart and its total, one tap to open it.
class CartBar extends StatelessWidget {
  const CartBar({super.key, required this.api, required this.onOpen});
  final TayarakApi api;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final store = CartStore.of(api);
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final count = store.count, shown = count > 0;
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
          child: !shown
              ? const SizedBox(key: ValueKey('none'), width: double.infinity)
              : KeyedSubtree(
                  key: const ValueKey('bar'),
                  child: Builder(
                    builder: (context) => IgnorePointer(
                      ignoring: !shown,
                      child: SafeArea(
                        minimum: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                        child: Material(
                          color: tayarakRed,
                          elevation: 6,
                          shadowColor: tayarakRed.withValues(alpha: .4),
                          borderRadius: BorderRadius.circular(18),
                          child: InkWell(
                            borderRadius: BorderRadius.circular(18),
                            onTap: onOpen,
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 16,
                                vertical: 14,
                              ),
                              child: Row(
                                children: [
                                  Container(
                                    constraints: const BoxConstraints(
                                      minWidth: 30,
                                    ),
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 3,
                                    ),
                                    decoration: BoxDecoration(
                                      color: Colors.white,
                                      borderRadius: BorderRadius.circular(10),
                                    ),
                                    child: Text(
                                      '$count',
                                      textAlign: TextAlign.center,
                                      style: const TextStyle(
                                        color: tayarakRed,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Text(
                                      tr('عرض السلة'),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 16,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                  ),
                                  Flexible(
                                    child: FittedBox(
                                      fit: BoxFit.scaleDown,
                                      alignment: AlignmentDirectional.centerEnd,
                                      child: Text(
                                        egp(store.total),
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontSize: 16,
                                          fontWeight: FontWeight.w900,
                                        ),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  const Icon(
                                    Icons.chevron_left,
                                    color: Colors.white,
                                    textDirection: TextDirection.ltr,
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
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

/// The product's picture flies along a short arc into the cart icon.
void flyToCart(
  BuildContext context, {
  required GlobalKey from,
  required GlobalKey to,
  required Widget picture,
}) {
  HapticFeedback.lightImpact();
  if (MediaQuery.maybeDisableAnimationsOf(context) == true) return;
  final overlay = Overlay.maybeOf(context, rootOverlay: true);
  final start = from.currentContext?.findRenderObject() as RenderBox?;
  final end = to.currentContext?.findRenderObject() as RenderBox?;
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
