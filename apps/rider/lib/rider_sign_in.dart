import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/splash.dart';
import 'package:tayarak_api/ui.dart';

/// The signed-out page: the app's mark and name on the launcher icon's colour, the sign-in form, and at the foot the
/// way in for somebody who has no account yet.
class RiderSignInPage extends StatelessWidget {
  const RiderSignInPage({
    super.key,
    required this.actions,
    required this.form,
    required this.join,
    this.notice,
  });
  final List<Widget> actions;
  final Widget form, join;

  /// What the app has to say before the person signs in, for example that the session ended.
  final Widget? notice;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, room) => SingleChildScrollView(
      child: ConstrainedBox(
        constraints: BoxConstraints(minHeight: room.maxHeight),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                RiderSignInHeader(actions: actions),
                Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 560),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(20, 2, 20, 16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [?notice, form],
                      ),
                    ),
                  ),
                ),
              ],
            ),
            DecoratedBox(
              decoration: const BoxDecoration(
                border: Border(top: BorderSide(color: tayarakLine)),
              ),
              child: SafeArea(top: false, child: join),
            ),
          ],
        ),
      ),
    ),
  );
}

class RiderSignInHeader extends StatelessWidget {
  const RiderSignInHeader({super.key, required this.actions});
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) {
    // A small phone keeps room for the form.
    final small = MediaQuery.sizeOf(context).height < 700;
    return BrandHeader(
      colors: SplashColors.rider,
      bend: small ? 22 : 34,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              children: actions,
            ),
          ),
          Center(
            child: TayarakMark(
              colors: SplashColors.rider,
              height: small ? 68 : 100,
            ),
          ),
          const SizedBox(height: 4),
          Semantics(
            header: true,
            child: Text(
              tr('طيارك'),
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: small ? 30 : 37,
                height: 1.3,
                fontWeight: FontWeight.w900,
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Text(
              tr('أهلاً بيك يا كابتن، وصّل واكسب كل يوم'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: Color(0xFFD9D5DF), fontSize: 15),
            ),
          ),
        ],
      ),
    );
  }
}
