/// A shop's logo in lists and its cover at the top of its page (docs/production/MEDIA.md).
library;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// The shop's logo in a 44-point rounded square, or [fallback] (the category icon) while it has none.
class ShopLogo extends StatelessWidget {
  const ShopLogo({
    super.key,
    required this.api,
    required this.branch,
    required this.fallback,
    this.size = 44,
  });
  final TayarakApi api;
  final Branch branch;
  final IconData fallback;
  final double size;
  @override
  Widget build(BuildContext context) {
    final box = DecoratedBox(
      decoration: BoxDecoration(
        color: const Color(0xFFFFEFEA),
        borderRadius: BorderRadius.circular(14),
      ),
      child: SizedBox.square(
        dimension: size,
        child: Icon(fallback, color: tayarakRed),
      ),
    );
    final logo = branch.logo;
    if (logo == null) return ExcludeSemantics(child: box);
    return ClipRRect(
      borderRadius: BorderRadius.circular(14),
      child: Image.network(
        api.shopPictureUrl(logo, small: true).toString(),
        width: size,
        height: size,
        fit: BoxFit.cover,
        semanticLabel: tr('لوجو {name}', {'name': branch.vendorName}),
        errorBuilder: (_, _, _) => ExcludeSemantics(child: box),
      ),
    );
  }
}

/// The shop's cover across the top of its page; nothing while it has none or it does not load.
class ShopCover extends StatelessWidget {
  const ShopCover({super.key, required this.api, required this.branch});
  final TayarakApi api;
  final Branch branch;
  @override
  Widget build(BuildContext context) {
    final cover = branch.cover;
    if (cover == null) return const SizedBox.shrink();
    return LayoutBuilder(
      builder: (context, box) {
        // The small copy is 480 pixels wide; a wide phone needs the full one.
        final small =
            box.maxWidth.isFinite &&
            box.maxWidth * MediaQuery.devicePixelRatioOf(context) <= 560;
        return ClipRRect(
          borderRadius: BorderRadius.circular(18),
          child: AspectRatio(
            aspectRatio: 8 / 3,
            child: Image.network(
              api.shopPictureUrl(cover, small: small).toString(),
              fit: BoxFit.cover,
              semanticLabel: tr('صورة غلاف {name}', {
                'name': branch.vendorName,
              }),
              errorBuilder: (_, _, _) => const SizedBox.shrink(),
              frameBuilder: (_, child, frame, now) => ColoredBox(
                color: const Color(0xFFFFF1EA),
                child: AnimatedOpacity(
                  opacity: frame == null && !now ? 0 : 1,
                  duration: const Duration(milliseconds: 180),
                  child: SizedBox.expand(child: child),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
