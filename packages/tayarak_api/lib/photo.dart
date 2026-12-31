import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

// One way to take, shrink and show a private photo, for every screen that has one (docs/production/MEDIA.md).

/// Sizes tried in turn, longest side first, then the quality. The service takes 200–1600 pixels a side and 400 KB.
const _sides = [1280, 1024, 800];
const _qualities = [78, 68, 58, 48];

/// What a photo should weigh when it leaves the phone: quick on a weak connection, and still clear on a screen.
const photoTarget = 200000;

/// Makes a camera or gallery photo ready to send: turned upright, at most 1280 pixels a side, saved as a JPEG of about
/// [photoTarget] bytes or less, without camera details or GPS position. Null when it cannot be read or is too small.
/// [longest] keeps more detail where text must stay readable, such as a receipt.
Uint8List? smallPhoto(List<int> photo, {int longest = 1280}) {
  img.Image? decoded;
  try {
    decoded = img.decodeImage(Uint8List.fromList(photo));
  } catch (_) {
    return null;
  }
  if (decoded == null) return null;
  // Phones often store the picture sideways with a note to turn it; the service drops that note, so turn it here.
  final upright = img.bakeOrientation(decoded);
  Uint8List? out;
  final largest = math.max(upright.width, upright.height);
  for (final side in {
    longest,
    ..._sides.where((s) => s < longest && s < largest),
  }) {
    final scale = math.min(1.0, side / largest);
    final width = (upright.width * scale).round();
    final height = (upright.height * scale).round();
    if (math.min(width, height) < 200) break;
    final sized = scale == 1
        ? img.Image.from(upright)
        : img.copyResize(
            upright,
            width: width,
            height: height,
            interpolation: img.Interpolation.average,
          );
    // A see-through picture has no background of its own: white, not black, behind it.
    final flat = sized.hasAlpha
        ? img.compositeImage(
            img.Image(width: width, height: height)
              ..clear(img.ColorRgb8(255, 255, 255)),
            sized,
          )
        : sized;
    flat.exif = img.ExifData();
    for (final quality in _qualities) {
      out = img.encodeJpg(flat, quality: quality);
      if (out.length <= photoTarget) return out;
    }
  }
  return out != null && out.length <= 390000 ? out : null;
}

Uint8List? _receipt(List<int> photo) => smallPhoto(photo, longest: 1600);
Uint8List? _usual(List<int> photo) => smallPhoto(photo);

/// Takes a photo, or lets the person pick one, and shrinks it off the main thread. Null when they changed their mind.
typedef PhotoPick = Future<List<int>?> Function(BuildContext context);

class Photos {
  Photos._();

  /// Tests replace these; the app uses the phone's camera and gallery.
  static PhotoPick choose = _choose;
  static PhotoPick camera = (_) => shoot();

  static Future<List<int>?> _choose(BuildContext context) async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: Text(tr('صوّر دلوقتي')),
              onTap: () => Navigator.pop(context, ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: Text(tr('اختار من الصور')),
              onTap: () => Navigator.pop(context, ImageSource.gallery),
            ),
          ],
        ),
      ),
    );
    return source == null ? null : shoot(source: source);
  }

  /// [receipt] keeps small print readable.
  static Future<List<int>?> shoot({
    ImageSource source = ImageSource.camera,
    bool receipt = false,
  }) async {
    // The plugin shrinks first, so a 50-megapixel photo is never decoded whole in Dart.
    final shot = await ImagePicker().pickImage(
      source: source,
      maxWidth: 1600,
      maxHeight: 1600,
      imageQuality: 92,
    );
    if (shot == null) return null;
    final small = await compute(
      receipt ? _receipt : _usual,
      await shot.readAsBytes(),
    );
    if (small == null) {
      throw ApiException(400, tr('الصورة مش مقروءة. صوّرها تاني.'));
    }
    return small;
  }
}

/// A private photo as a small square that opens to its full size. It is read with the session and kept only in memory.
class PrivatePhoto extends StatefulWidget {
  const PrivatePhoto({
    super.key,
    required this.read,
    required this.label,
    this.deleted = false,
    this.width = 88,
    this.height = 88,
  });
  final Future<List<int>> Function() read;
  final String label;

  /// The keeping period ended: the service has only the record that there was a photo.
  final bool deleted;
  final double width, height;
  @override
  State<PrivatePhoto> createState() => _PrivatePhotoState();
}

class _PrivatePhotoState extends State<PrivatePhoto>
    with AutomaticKeepAliveClientMixin {
  Uint8List? bytes;
  bool failed = false;
  @override
  bool get wantKeepAlive => bytes != null;

  @override
  void initState() {
    super.initState();
    if (!widget.deleted) load();
  }

  Future<void> load() async {
    if (failed) setState(() => failed = false);
    try {
      final read = Uint8List.fromList(await widget.read());
      if (mounted) setState(() => bytes = read);
    } catch (_) {
      if (mounted) setState(() => failed = true);
    }
    if (mounted) updateKeepAlive();
  }

  void open() => showDialog<void>(
    context: context,
    builder: (context) => Dialog(
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: InteractiveViewer(
              maxScale: 5,
              child: Image.memory(bytes!, semanticLabel: widget.label),
            ),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(tr('رجوع')),
          ),
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final shown = bytes;
    // The same press for a finger and for a screen reader.
    final press = widget.deleted
        ? null
        : shown != null
        ? open
        : failed
        ? load
        : null;
    return Semantics(
      container: true,
      button: !widget.deleted,
      label: widget.deleted
          ? tr('الصورة اتمسحت')
          : failed
          ? tr('الصورة محمّلتش. اضغط تجرّب تاني.')
          : widget.label,
      excludeSemantics: true,
      onTap: press,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(14),
        child: Material(
          color: tayarakTint,
          child: InkWell(
            onTap: press,
            child: SizedBox(
              width: widget.width,
              height: widget.height,
              child: shown != null
                  ? Image.memory(
                      shown,
                      fit: BoxFit.cover,
                      cacheWidth:
                          (widget.width *
                                  MediaQuery.devicePixelRatioOf(context))
                              .round(),
                      gaplessPlayback: true,
                    )
                  : Icon(
                      widget.deleted
                          ? Icons.hide_image_outlined
                          : failed
                          ? Icons.refresh
                          : Icons.photo_outlined,
                      color: tayarakMuted,
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The photos of one step (a delivery, a return) in a row, with a heading.
class PhotoRow extends StatelessWidget {
  const PhotoRow({
    super.key,
    required this.api,
    required this.photos,
    required this.title,
  });
  final TayarakApi api;
  final List<OrderPhoto> photos;
  final String title;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: const TextStyle(fontWeight: FontWeight.w800)),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final photo in photos)
              PrivatePhoto(
                key: ValueKey(photo.id),
                read: () => api.orderPhoto(photo.id),
                label: title,
                deleted: photo.deleted,
              ),
          ],
        ),
      ],
    ),
  );
}
