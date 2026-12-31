/// The cart as one red bar at the bottom of every page (design v5, owner 19 December 2026): how many, «شوف السلة»
/// and the total. It shows while the cart has something in it, sits above the home's tabs, and stays away from the
/// cart itself, the checkout, chats, sheets, the keyboard and every page that has a button or a cart bar of its own at
/// the bottom. A short message on a page shows above it.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/chat_screen.dart' show chatRouteSettings;
import 'package:tayarak_api/pharmacy_invoice_screen.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_store.dart';
import 'cart_ui.dart';
import 'connected_customer.dart';
import 'customer_design.dart';
import 'order_tracking.dart';

/// Given to the cart and the steps that confirm an order: the button stays away from them.
const withoutFloatingCart = RouteSettings(name: 'without-floating-cart');

/// Whose cart it is, and which page is on top. It lives above the navigator, so a page change never rebuilds it.
class FloatingCartController extends NavigatorObserver
    with ChangeNotifier
    implements FootBar, InvoiceActions {
  /// Where a product that was just added flies to.
  final buttonKey = GlobalKey(debugLabel: 'floating cart');
  final _routes = <Route<dynamic>>[];
  TayarakApi? _api;
  ValueChanged<String>? _onRegionSelected;

  /// Pages with something of their own at the bottom (their main button, a shop's cart bar, a chat's message box), and
  /// how many such parts say so now: the floating bar stays off them.
  final _owned = <Route<dynamic>, int>{};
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

  /// Not over the cart itself, a checkout step, a chat, a dialog, a sheet or a page with its own bottom button.
  bool _free(Route<dynamic>? page) =>
      _api != null &&
      page is PageRoute &&
      !_owned.containsKey(page) &&
      page.settings.name != withoutFloatingCart.name &&
      page.settings.name != chatRouteSettings.name;

  bool get visible => _opened && _free(_routes.lastOrNull);

  /// The bar lies on the page on top, or will once the sheet over that page is closed.
  bool get underMessages =>
      _opened &&
      _free(_routes.whereType<PageRoute<dynamic>>().lastOrNull) &&
      CartStore.of(_api!).count > 0;

  /// The home's tabs leave their own room, above their tab bar.
  @override
  bool covers(Route<dynamic>? page) =>
      _free(page) && page != _routes.firstOrNull;

  /// The home (the first page) is on top: the bar sits above its tabs.
  bool get onHome => _routes.length == 1;

  @override
  void own(Route<dynamic> page) {
    _owned[page] = (_owned[page] ?? 0) + 1;
    _tell();
  }

  @override
  void release(Route<dynamic> page) {
    final left = (_owned[page] ?? 0) - 1;
    left > 0 ? _owned[page] = left : _owned.remove(page);
    _tell();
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

  // A pharmacy's invoice in a chat or found by its number (docs/production/PHARMACY_INVOICES.md).
  @override
  Future<String?> putInCart(PharmacyInvoice invoice) async => _api == null
      ? tr('سجّل دخولك من جديد.')
      : CartStore.of(_api!)
            .setInvoice(invoice.id, inCart: true, regionId: invoice.regionId);
  @override
  void openCart() => unawaited(open());
  @override
  Future<bool> orderHere() async {
    final api = _api, context = navigator?.context;
    if (api == null || context == null) return false;
    final placed = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      clipBehavior: Clip.antiAlias,
      builder: (_) => FractionallySizedBox(
        heightFactor: .94,
        child: CustomerCart(api: api, onSheet: true),
      ),
    );
    return placed != null;
  }

  @override
  void openOrder(String orderId) {
    final api = _api;
    if (api == null) return;
    unawaited(
      navigator?.push<void>(
        MaterialPageRoute(
          settings: withoutFloatingCart,
          builder: (_) => CustomerOrderTracking(api: api, orderId: orderId),
        ),
      ),
    );
  }

  // Routes change while the navigator builds, so the button hears about it after the frame.
  void _tell() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (!_closed) notifyListeners();
  });

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    // The first page of another navigator: the app started again (a change of language). A navigator that is thrown
    // away does not say that its pages are gone, and the start-up picture shows once more.
    if (_routes.isNotEmpty && _routes.last.navigator != route.navigator) {
      _routes.clear();
      _owned.clear();
      _opened = false;
    }
    _routes.add(route);
    _tell();
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _routes.remove(route);
    _owned.remove(route);
    _tell();
  }

  @override
  void didRemove(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _routes.remove(route);
    _owned.remove(route);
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
        Positioned.fill(
          child: FootBarScope(
            bar: controller,
            child: InvoiceActionsScope(
              actions: controller,
              child: _PageMessages(bar: controller, child: child),
            ),
          ),
        ),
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

/// The short messages of the pages. The red bar lies over the pages, so one shown where the bar is sits above it.
class _PageMessages extends ScaffoldMessenger {
  const _PageMessages({required this.bar, required super.child});
  final FloatingCartController bar;
  @override
  ScaffoldMessengerState createState() => _PageMessagesState();
}

class _PageMessagesState extends ScaffoldMessengerState {
  @override
  ScaffoldFeatureController<SnackBar, SnackBarClosedReason> showSnackBar(
    SnackBar snackBar, {
    AnimationStyle? snackBarAnimationStyle,
  }) => super.showSnackBar(
    (widget as _PageMessages).bar.underMessages
        // The app's messages have words, at most an action, and the theme's look.
        ? SnackBar(
            key: snackBar.key,
            content: snackBar.content,
            action: snackBar.action,
            duration: snackBar.duration,
            behavior: SnackBarBehavior.floating,
            margin: EdgeInsets.fromLTRB(
              15,
              5,
              15,
              10 + FootBarScope.heightOf(context),
            ),
          )
        : snackBar,
    snackBarAnimationStyle: snackBarAnimationStyle,
  );
}

/// The height of the home's tab bar, which the floating cart bar sits above.
const homeTabsHeight = 66.0;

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
  late final store = CartStore.of(widget.api);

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
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    // Above the home's tabs on the home, above the phone's own bar elsewhere. Away while the keyboard is open: the
    // line being written is right above the keys.
    final typing = media.viewInsets.bottom > 0;
    final bottom =
        (widget.controller.onHome ? homeTabsHeight : 0) +
        media.padding.bottom +
        10;
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final count = typing ? 0 : store.count;
        return Stack(
          children: [
            AnimatedPositionedDirectional(
              duration: motion(context, 220),
              curve: Curves.easeOutCubic,
              start: 12,
              end: 12,
              bottom: count == 0 ? -90 : bottom,
              child: count == 0
                  ? const SizedBox.shrink()
                  : Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 696),
                        child: RedCartBar(
                          count: count,
                          totalPiasters: store.total,
                          countKey: widget.controller.buttonKey,
                          onTap: widget.controller.open,
                        ),
                      ),
                    ),
            ),
          ],
        );
      },
    );
  }
}
