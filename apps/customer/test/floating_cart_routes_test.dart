// QA 2026-12-17: the floating cart covered the chat's quick replies and messages. It stays off chat pages.
import 'package:tayarak_customer/floating_cart.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart' show chatRouteSettings;
import 'package:tayarak_api/tayarak_api.dart';

void main() {
  testWidgets(
    'the floating cart shows on pages, not on the cart, checkout or a chat',
    (tester) async {
      final cart = FloatingCartController()
        ..attach(TayarakApi(base: Uri.parse('https://synthetic.example/api/')))
        ..opened();
      addTearDown(cart.dispose);
      MaterialPageRoute<void> page([RouteSettings? settings]) =>
          MaterialPageRoute<void>(
            settings: settings,
            builder: (_) => const SizedBox(),
          );
      cart.didPush(page(), null);
      expect(cart.visible, isTrue);
      cart.didPush(page(chatRouteSettings), null);
      expect(cart.visible, isFalse, reason: 'a chat');
      cart.didPush(page(withoutFloatingCart), null);
      expect(cart.visible, isFalse, reason: 'the cart or a checkout step');
      await tester.pump();
    },
  );
}
