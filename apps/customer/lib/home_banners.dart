import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart';

/// The region's banners at the top of the home, one at a time; the built-in [fallbacks] take turns the same way
/// while there are none, the customer is signed out, or they cannot load. A banner that names a shop opens it. With more than one banner the strip moves
/// to the next every [every] (owner, 17 December 2026: every two seconds) and starts again after the last. It holds
/// still while a finger is on it and for a moment after, and never moves by itself when the phone asks for less
/// motion or a screen reader is on, so nobody loses what they are reading.
class HomeBanners extends StatefulWidget {
  const HomeBanners({
    super.key,
    required this.api,
    required this.region,
    required this.fallbacks,
    this.every = const Duration(seconds: 2),
  });
  final TayarakApi api;

  /// How long each banner stays before the next.
  final Duration every;

  /// The region's name as the home shows it; a change reloads the banners.
  final String? region;

  /// Built-in cards (owner, 18 December 2026: the home strip always moves, even before staff add banners).
  final List<Widget> fallbacks;
  @override
  State<HomeBanners> createState() => _HomeBannersState();
}

class _HomeBannersState extends State<HomeBanners> {
  List<HomeBanner> banners = const [];
  int page = 0;
  final pages = PageController();
  Timer? timer;

  /// Until when the strip holds still after the customer touched it.
  DateTime holdUntil = DateTime.fromMillisecondsSinceEpoch(0);
  bool touching = false;

  @override
  void initState() {
    super.initState();
    play();
    load();
  }

  @override
  void didUpdateWidget(HomeBanners old) {
    super.didUpdateWidget(old);
    if (old.region != widget.region) load();
  }

  @override
  void dispose() {
    timer?.cancel();
    pages.dispose();
    super.dispose();
  }

  Future<void> load() async {
    if (!widget.api.authenticated || widget.region == null) {
      if (banners.isNotEmpty && mounted) {
        setState(() {
          banners = const [];
          page = 0;
        });
        play();
      }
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
        play();
      }
    } on ApiException catch (_) {
      // The fixed picture stays; banners are a bonus, never a reason for an error on the home.
    }
  }

  /// Starts or stops the timer for the banners now shown.
  void play() {
    timer?.cancel();
    timer = null;
    if (count < 2) return;
    timer = Timer.periodic(widget.every, (_) => next());
  }

  void next() {
    if (!mounted || touching || !pages.hasClients) return;
    final media = MediaQuery.maybeOf(context);
    if ((media?.disableAnimations ?? false) ||
        (media?.accessibleNavigation ?? false)) {
      return;
    }
    if (DateTime.now().isBefore(holdUntil)) return;
    final to = (page + 1) % count;
    // Back to the first without running past every banner in between.
    if (to == 0) {
      pages.jumpToPage(0);
    } else {
      pages.animateToPage(
        to,
        duration: const Duration(milliseconds: 450),
        curve: Curves.easeInOut,
      );
    }
  }

  /// How many cards take turns now: the staff banners, or the built-in ones while there are none.
  int get count => banners.isEmpty ? widget.fallbacks.length : banners.length;

  void hold() => holdUntil = DateTime.now().add(widget.every * 2);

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
        errorBuilder: (_, _, _) => const ColoredBox(color: tayarakRedSoft),
        frameBuilder: (_, child, frame, now) => ColoredBox(
          color: tayarakRedSoft,
          child: AnimatedOpacity(
            opacity: frame == null && !now ? 0 : 1,
            duration: const Duration(milliseconds: 180),
            child: SizedBox.expand(child: child),
          ),
        ),
      );
    },
  );

  /// The words staff wrote for the picture, at its start side over a soft shade so they read on any picture.
  Widget? words(HomeBanner banner) {
    final caption = banner.caption, badge = banner.badge;
    if ((caption == null || caption.isEmpty) &&
        (badge == null || badge.isEmpty)) {
      return null;
    }
    return DecoratedBox(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: AlignmentDirectional.centerStart,
          end: AlignmentDirectional.centerEnd,
          colors: [Color(0x99000000), Color(0x00000000)],
          stops: [0, 0.75],
        ),
      ),
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(16, 10, 16, 10),
        child: Align(
          alignment: AlignmentDirectional.centerStart,
          child: FractionallySizedBox(
            widthFactor: 0.68,
            alignment: AlignmentDirectional.centerStart,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (caption != null && caption.isNotEmpty)
                  Text(
                    caption,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 17,
                      height: 1.35,
                      fontWeight: FontWeight.w900,
                      shadows: [
                        Shadow(color: Color(0x66000000), blurRadius: 6),
                      ],
                    ),
                  ),
                if (badge != null && badge.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: tayarakRed,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      badge,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 13.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// One staff banner: its picture and words; a banner that names a shop opens it.
  Widget bannerCard(HomeBanner banner) => Semantics(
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
      child: Stack(
        fit: StackFit.expand,
        children: [picture(banner), ?words(banner)],
      ),
    ),
  );

  Widget dots() => Row(
    mainAxisAlignment: MainAxisAlignment.center,
    children: [
      for (var i = 0; i < count; i++)
        AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          margin: const EdgeInsets.symmetric(horizontal: 3),
          width: i == page ? 14 : 6,
          height: 6,
          decoration: BoxDecoration(
            color: i == page ? tayarakRed : const Color(0x55000000),
            borderRadius: BorderRadius.circular(3),
          ),
        ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    final own = banners.isEmpty;
    if (own && widget.fallbacks.isEmpty) return const SizedBox.shrink();
    if (own && widget.fallbacks.length == 1) return widget.fallbacks.single;
    final strip = Listener(
      onPointerDown: (_) => touching = true,
      onPointerUp: (_) {
        touching = false;
        hold();
      },
      onPointerCancel: (_) {
        touching = false;
        hold();
      },
      child: PageView.builder(
        controller: pages,
        itemCount: count,
        onPageChanged: (index) => setState(() => page = index),
        itemBuilder: (context, index) =>
            own ? widget.fallbacks[index] : bannerCard(banners[index]),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(18),
          child: own
              ? Stack(
                  children: [
                    // The tallest card, drawn unseen, sets the height, so any text size or language fits.
                    for (final card in widget.fallbacks)
                      ExcludeSemantics(
                        child: IgnorePointer(
                          child: Opacity(opacity: 0, child: card),
                        ),
                      ),
                    Positioned.fill(child: strip),
                    // Small dots inside the card show there is more; they add no height to the home.
                    if (count > 1)
                      PositionedDirectional(
                        bottom: 6,
                        end: 0,
                        start: 0,
                        child: ExcludeSemantics(child: dots()),
                      ),
                  ],
                )
              // The shape the portal asks for and crops to (apps/admin globals.css, .banner-card).
              : AspectRatio(aspectRatio: 8 / 3, child: strip),
        ),
        if (!own && count > 1)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                for (var i = 0; i < count; i++)
                  Semantics(
                    button: true,
                    selected: i == page,
                    label: tr('بانر {n} من {all}', {
                      'n': '${i + 1}',
                      'all': '$count',
                    }),
                    child: InkResponse(
                      radius: 22,
                      onTap: () {
                        hold();
                        pages.animateToPage(
                          i,
                          duration: const Duration(milliseconds: 250),
                          curve: Curves.easeOut,
                        );
                      },
                      child: SizedBox(
                        width: 24,
                        height: 44,
                        child: Center(
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 200),
                            width: i == page ? 18 : 8,
                            height: 8,
                            decoration: BoxDecoration(
                              color: i == page ? tayarakRed : tayarakLine,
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
