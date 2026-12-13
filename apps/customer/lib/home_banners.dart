import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart';

/// The region's banners at the top of the home, one at a time; [fallback] while there are none, the customer is
/// signed out, or they cannot load. A banner that names a shop opens it. Nothing moves by itself: the customer
/// swipes or uses the dots, so nothing changes while someone is reading.
class HomeBanners extends StatefulWidget {
  const HomeBanners({
    super.key,
    required this.api,
    required this.region,
    required this.fallback,
  });
  final TayarakApi api;

  /// The region's name as the home shows it; a change reloads the banners.
  final String? region;
  final Widget fallback;
  @override
  State<HomeBanners> createState() => _HomeBannersState();
}

class _HomeBannersState extends State<HomeBanners> {
  List<HomeBanner> banners = const [];
  int page = 0;
  final pages = PageController();

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void didUpdateWidget(HomeBanners old) {
    super.didUpdateWidget(old);
    if (old.region != widget.region) load();
  }

  @override
  void dispose() {
    pages.dispose();
    super.dispose();
  }

  Future<void> load() async {
    if (!widget.api.authenticated || widget.region == null) {
      if (banners.isNotEmpty && mounted) setState(() => banners = const []);
      return;
    }
    try {
      final id = (await widget.api.cart()).regionId;
      final found = id == null
          ? const <HomeBanner>[]
          : await widget.api.banners(id);
      if (mounted) {
        setState(() {
          banners = found;
          page = 0;
        });
      }
    } on ApiException catch (_) {
      // The fixed picture stays; banners are a bonus, never a reason for an error on the home.
    }
  }

  void open(HomeBanner banner) {
    final shop = banner.shop;
    if (shop == null) return;
    Navigator.push(
      context,
      MaterialPageRoute<void>(
        builder: (_) => CustomerProducts(api: widget.api, branch: shop),
      ),
    );
  }

  Widget picture(HomeBanner banner) => LayoutBuilder(
    builder: (context, box) {
      final small =
          box.maxWidth.isFinite &&
          box.maxWidth * MediaQuery.devicePixelRatioOf(context) <= 560;
      return Image.network(
        widget.api.bannerPictureUrl(banner, small: small).toString(),
        fit: BoxFit.cover,
        excludeFromSemantics: true,
        errorBuilder: (_, _, _) => const ColoredBox(color: Color(0xFFFFF1EA)),
        frameBuilder: (_, child, frame, now) => ColoredBox(
          color: const Color(0xFFFFF1EA),
          child: AnimatedOpacity(
            opacity: frame == null && !now ? 0 : 1,
            duration: const Duration(milliseconds: 180),
            child: SizedBox.expand(child: child),
          ),
        ),
      );
    },
  );

  @override
  Widget build(BuildContext context) {
    if (banners.isEmpty) return widget.fallback;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(18),
          child: AspectRatio(
            // The shape the portal asks for and crops to (apps/admin globals.css, .banner-card).
            aspectRatio: 8 / 3,
            child: PageView.builder(
              controller: pages,
              itemCount: banners.length,
              onPageChanged: (index) => setState(() => page = index),
              itemBuilder: (context, index) {
                final banner = banners[index];
                return Semantics(
                  button: banner.shop != null,
                  label: banner.shop == null
                      ? banner.title
                      : tr('{title}، افتح {shop}', {
                          'title': banner.title,
                          'shop': banner.shop!.vendorName,
                        }),
                  excludeSemantics: true,
                  child: InkWell(
                    onTap: banner.shop == null ? null : () => open(banner),
                    child: picture(banner),
                  ),
                );
              },
            ),
          ),
        ),
        if (banners.length > 1)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                for (var i = 0; i < banners.length; i++)
                  Semantics(
                    button: true,
                    selected: i == page,
                    label: tr('بانر {n} من {all}', {
                      'n': '${i + 1}',
                      'all': '${banners.length}',
                    }),
                    child: InkResponse(
                      radius: 22,
                      onTap: () => pages.animateToPage(
                        i,
                        duration: const Duration(milliseconds: 250),
                        curve: Curves.easeOut,
                      ),
                      child: SizedBox(
                        width: 24,
                        height: 44,
                        child: Center(
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 200),
                            width: i == page ? 18 : 8,
                            height: 8,
                            decoration: BoxDecoration(
                              color: i == page
                                  ? tayarakRed
                                  : const Color(0xFFE5D5D0),
                              borderRadius: BorderRadius.circular(4),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}
