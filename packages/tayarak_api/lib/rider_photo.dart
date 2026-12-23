/// The signed-in Rider's own photo, as customers see it while the Rider carries their order.
library;

import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// The Rider's photo in a 44-point circle, or [fallback] while there is none. It is read once with the session and
/// kept only in memory.
class OwnRiderPhoto extends StatefulWidget {
  const OwnRiderPhoto({super.key, required this.api, required this.fallback});
  final TayarakApi api;
  final IconData fallback;
  @override
  State<OwnRiderPhoto> createState() => _OwnRiderPhotoState();
}

class _OwnRiderPhotoState extends State<OwnRiderPhoto> {
  late final Future<Uint8List?> photo = widget.api.ownRiderPhoto();
  @override
  Widget build(BuildContext context) => FutureBuilder<Uint8List?>(
    future: photo,
    builder: (context, shot) {
      final box = DecoratedBox(
        decoration: const BoxDecoration(
          color: tayarakRedSoft,
          shape: BoxShape.circle,
        ),
        child: SizedBox.square(
          dimension: 44,
          // Half the disc, whatever its size: 44 in a list, 122 on «حسابي».
          child: FractionallySizedBox(
            widthFactor: 0.54,
            heightFactor: 0.54,
            child: FittedBox(child: Icon(widget.fallback, color: tayarakRed)),
          ),
        ),
      );
      final bytes = shot.data;
      if (bytes == null) return ExcludeSemantics(child: box);
      return ClipOval(
        child: Image.memory(
          bytes,
          width: 44,
          height: 44,
          fit: BoxFit.cover,
          semanticLabel: tr('صورتك اللي العميل بيشوفها'),
          errorBuilder: (_, _, _) => ExcludeSemantics(child: box),
        ),
      );
    },
  );
}
