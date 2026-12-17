/// The cart as one round button that floats over every page. It is dragged anywhere and rests at the nearer side,
/// the way a phone's assistive button does, and it opens the cart even when the cart is empty.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/chat_screen.dart' show chatRouteSettings;
import 'package:tayarak_api/ui.dart';

import 'cart_store.dart';
import 'cart_ui.dart';
import 'connected_customer.dart';

/// Given to the cart and the steps that confirm an order: the button stays away from them.
const withoutFloatingCart = RouteSettings(name: 'without-floating-cart');

/// Whose cart it is, and which page is on top. It lives above the navigator, so a page change never rebuilds it.
class FloatingCartController extends NavigatorObserver with ChangeNotifier {
  /// Where a product that was just added flies to.
  final buttonKey = GlobalKey(debugLabel: 'floating cart');
  final _routes = <Route<dynamic>>[];
  TayarakApi? _api;
  ValueChanged<String>? _onRegionSelected;

  /// The button's corner once the customer has moved it.
  Offset? place;
  bool _closed = false, _opened = false;

  TayarakApi? get api => _api;

  /// The home calls this on every build: a null [api] (signed out) takes the button away.
  void attach(TayarakApi? api, {ValueChanged<String>? onRegionSelected}) {
    _onRegionSelected = onRegionSelected;
    if (_api == api) return;
    _api = api;
    _tell();
  }

  /// The start-up picture has gone.
  void opened() {
    _opened = true;
    _tell();
  }

  /// Not over the cart itself, a checkout step, a chat, a dialog or a sheet.
  bool get visible {
    final top = _routes.lastOrNull;
    return _opened &&
        _api != null &&
        top is PageRoute &&
        top.settings.name != withoutFloatingCart.name &&
        top.settings.name != chatRouteSettings.name;
  }

  Future<void> open() async {
    final api = _api;
    if (api == null) return;
    await navigator?.push(
      MaterialPageRoute<void>(
        settings: withoutFloatingCart,
        builder: (_) =>
            CustomerCart(api: api, onRegionSelected: _onRegionSelected),
      ),
    );
    if (api.authenticated) await CartStore.of(api).load();
  }

  // Routes change while the navigator builds, so the button hears about it after the frame.
  void _tell() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (!_closed) notifyListeners();
  });

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _routes.add(route);
    _tell();
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _routes.remove(route);
    _tell();
  }

  @override
  void didRemove(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _routes.remove(route);
    _tell();
  }

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) {
    final at = oldRoute == null ? -1 : _routes.indexOf(oldRoute);
    if (at >= 0) _routes.removeAt(at);
    if (newRoute != null) {
      _routes.insert(at >= 0 ? at : _routes.length, newRoute);
    }
    _tell();
  }

  @override
  void dispose() {
    _closed = true;
    super.dispose();
  }
}

class FloatingCartScope extends InheritedWidget {
  const FloatingCartScope({
    super.key,
    required this.controller,
    required super.child,
  });
  final FloatingCartController controller;

  /// Null where a page is shown without the app around it (most tests).
  static FloatingCartController? maybeOf(BuildContext context) =>
      context.getInheritedWidgetOfExactType<FloatingCartScope>()?.controller;
  @override
  bool updateShouldNotify(FloatingCartScope old) =>
      controller != old.controller;
}

/// [child] is the app's navigator; the button lies over it.
class FloatingCartLayer extends StatelessWidget {
  const FloatingCartLayer({
    super.key,
    required this.controller,
    required this.child,
  });
  final FloatingCartController controller;
  final Widget child;
  @override
  Widget build(BuildContext context) => FloatingCartScope(
    controller: controller,
    child: Stack(
      children: [
        Positioned.fill(child: child),
        Positioned.fill(
          child: ListenableBuilder(
            listenable: controller,
            builder: (context, _) {
              final api = controller.api;
              return api == null || !controller.visible
                  ? const SizedBox.shrink()
                  : FloatingCartButton(controller: controller, api: api);
            },
          ),
        ),
      ],
    ),
  );
}

class FloatingCartButton extends StatefulWidget {
  const FloatingCartButton({
    super.key,
    required this.controller,
    required this.api,
  });
  final FloatingCartController controller;
  final TayarakApi api;
  @override
  State<FloatingCartButton> createState() => _FloatingCartButtonState();
}

class _FloatingCartButtonState extends State<FloatingCartButton> {
  static const size = 56.0, edge = 10.0;

  /// The button first rests on the edge of the home's bottom bar, clear of the sections above it.
  static const bar = 78.0;
  late final store = CartStore.of(widget.api);
  bool dragging = false;

  @override
  void initState() {
    super.initState();
    if (store.cart == null && !store.loading && widget.api.authenticated) {
      WidgetsBinding.instance.addPostFrameCallback(
        (_) => unawaited(store.load()),
      );
    }
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final media = MediaQuery.of(context);
      final lowest = media.viewInsets.bottom > media.padding.bottom
          ? media.viewInsets.bottom
          : media.padding.bottom;
      final area = Rect.fromLTRB(
        edge,
        media.padding.top + edge,
        (box.maxWidth - size - edge).clamp(edge, double.infinity),
        (box.maxHeight - lowest - size - edge).clamp(
          media.padding.top + edge,
          double.infinity,
        ),
      );
      final wanted =
          widget.controller.place ??
          Offset(
            Directionality.of(context) == TextDirection.rtl
                ? area.left
                : area.right,
            area.bottom - bar + edge,
          );
      // A keyboard or a turned phone moves it back inside the screen.
      final at = Offset(
        wanted.dx.clamp(area.left, area.right),
        wanted.dy.clamp(area.top, area.bottom),
      );
      return Stack(
        children: [
          AnimatedPositioned(
            duration: dragging ? Duration.zero : motion(context, 220),
            curve: Curves.easeOutCubic,
            left: at.dx,
            top: at.dy,
            width: size,
            height: size,
            child: button(context, area, at),
          ),
        ],
      );
    },
  );

  Widget button(BuildContext context, Rect area, Offset at) =>
      ListenableBuilder(
        listenable: store,
        builder: (context, _) {
          final count = store.count;
          return Semantics(
            button: true,
            label: count == 0
                ? tr('السلة')
                : tr('السلة، فيها {count}', {'count': count}),
            onTap: widget.controller.open,
            excludeSemantics: true,
            child: GestureDetector(
              key: widget.controller.buttonKey,
              onTap: widget.controller.open,
              onPanStart: (_) => setState(() {
                dragging = true;
                widget.controller.place = at;
              }),
              onPanUpdate: (move) => setState(() {
                final next = (widget.controller.place ?? at) + move.delta;
                widget.controller.place = Offset(
                  next.dx.clamp(area.left, area.right),
                  next.dy.clamp(area.top, area.bottom),
                );
              }),
              onPanEnd: (_) => rest(area, at),
              onPanCancel: () => rest(area, at),
              child: AnimatedScale(
                scale: dragging ? 1.08 : 1,
                duration: motion(context, 140),
                child: TweenAnimationBuilder<double>(
                  key: ValueKey(store.bumps),
                  tween: Tween(begin: store.bumps == 0 ? 1 : 1.25, end: 1),
                  duration: motion(context, 420),
                  curve: Curves.elasticOut,
                  builder: (context, scale, child) =>
                      Transform.scale(scale: scale, child: child),
                  child: face(count),
                ),
              ),
            ),
          );
        },
      );

  void rest(Rect area, Offset at) => setState(() {
    dragging = false;
    final here = widget.controller.place ?? at;
    widget.controller.place = Offset(
      here.dx < area.center.dx ? area.left : area.right,
      here.dy,
    );
  });

  Widget face(int count) => Stack(
    clipBehavior: Clip.none,
    children: [
      const Positioned.fill(
        child: Material(
          color: tayarakRed,
          elevation: 6,
          shadowColor: Color(0x88503038),
          shape: CircleBorder(side: BorderSide(color: Colors.white, width: 2)),
          child: Icon(
            Icons.shopping_cart_rounded,
            color: Colors.white,
            size: 27,
          ),
        ),
      ),
      if (count > 0)
        PositionedDirectional(
          top: -2,
          start: -2,
          child: Container(
            constraints: const BoxConstraints(minWidth: 22, minHeight: 22),
            padding: const EdgeInsets.symmetric(horizontal: 5),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: tayarakGold,
              borderRadius: BorderRadius.circular(11),
              border: Border.all(color: Colors.white, width: 1.5),
            ),
            child: Text(
              count > 99 ? '99+' : '$count',
              textScaler: TextScaler.noScaling,
              style: const TextStyle(
                color: tayarakInk,
                fontSize: 12,
                height: 1.3,
                fontWeight: FontWeight.w900,
              ),
            ),
          ),
        ),
    ],
  );
}
