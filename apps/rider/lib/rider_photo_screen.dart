import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/ui.dart';

import 'rider_anything.dart' show PhotoSource;

// The Rider's own photo (docs/production/MEDIA.md): the customer sees it only while the Rider carries their order, so
// they know who is at the door. A photo the Rider takes here waits for staff of the region, who compare it with the
// Rider they met at onboarding; the photo in use stays until they approve it.

/// The side of the square photo the app sends. The service accepts 200–1600 pixels a side and 400 KB; at this side
/// and quality a face photo is usually 60–150 KB, a tenth of what the camera made.
const faceSide = 800;

/// Quality tried in turn until the photo fits under [_most] bytes; a busy background can need a lower one.
const _qualities = [85, 75, 65, 55];
const _most = 380000;

/// A photo straight from the front camera: at most 1600 pixels a side, so it decodes quickly on the phone.
Future<List<int>?> selfiePhoto() async {
  final shot = await ImagePicker().pickImage(
    source: ImageSource.camera,
    preferredCameraDevice: CameraDevice.front,
    maxWidth: 1600,
    maxHeight: 1600,
    imageQuality: 95,
  );
  return shot?.readAsBytes();
}

/// Makes a camera photo ready for the service: turned upright as the camera recorded it, the centred square, at
/// most [faceSide] pixels a side, and saved again as a JPEG without camera details or GPS position. Null when it is
/// not a readable photo or is too small to show a face.
Uint8List? squareFace(List<int> photo) {
  img.Image? decoded;
  try {
    decoded = img.decodeJpg(Uint8List.fromList(photo), maxPixels: 12000000);
  } catch (_) {
    return null;
  }
  if (decoded == null) return null;
  // Phones often store the picture sideways with a note to turn it; the service drops that note, so turn it here.
  final upright = img.bakeOrientation(decoded);
  final side = math.min(upright.width, upright.height);
  if (side < 200) return null;
  var square = img.copyCrop(
    upright,
    x: (upright.width - side) ~/ 2,
    y: (upright.height - side) ~/ 2,
    width: side,
    height: side,
  );
  if (side > faceSide) {
    square = img.copyResize(
      square,
      width: faceSide,
      height: faceSide,
      interpolation: img.Interpolation.average,
    );
  }
  square.exif = img.ExifData();
  for (final quality in _qualities) {
    final out = img.encodeJpg(square, quality: quality);
    if (out.length <= _most || quality == _qualities.last) return out;
  }
  return null;
}

/// [squareFace] on a background isolate, so the screen stays smooth while a large photo is decoded.
Future<Uint8List?> prepareFace(List<int> photo) => compute(squareFace, photo);

class RiderPhotoScreen extends StatefulWidget {
  const RiderPhotoScreen({
    super.key,
    required this.api,
    this.photo = selfiePhoto,
    this.prepare = prepareFace,
  });
  final TayarakApi api;
  final PhotoSource photo;

  /// Turns the camera photo into what is sent; off the main thread in the app, inline in tests.
  final Future<Uint8List?> Function(List<int> photo) prepare;
  @override
  State<RiderPhotoScreen> createState() => _RiderPhotoScreenState();
}

class _RiderPhotoScreenState extends State<RiderPhotoScreen> {
  RiderPhotoStatus? status;
  Uint8List? inUse, waiting;
  bool busy = false, loaded = false;
  String? error;

  /// The prepared photo not sent yet and its key: sending it again after an unknown result is the same photo.
  Uint8List? unsent;
  String? unsentKey;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> run(Future<void> Function() action) async {
    if (!mounted || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> load() => run(() async {
    final value = await widget.api.riderPhotoStatus();
    final shown = value.inUse ? await widget.api.ownRiderPhoto() : null;
    final sent = value.waitingSince != null
        ? await widget.api.ownWaitingRiderPhoto()
        : null;
    if (!mounted) return;
    setState(() {
      status = value;
      inUse = shown;
      waiting = sent;
      loaded = true;
    });
  });

  Future<void> take() => run(() async {
    final shot = await widget.photo();
    if (shot == null || !mounted) return;
    final ready = await widget.prepare(shot);
    if (ready == null) {
      throw ApiException(
        400,
        tr('الصورة مش واضحة أو صغيرة. صوّر تاني في نور كويس.'),
      );
    }
    unsent = ready;
    unsentKey = mutationKey();
    await _send();
  });

  Future<void> sendAgain() => run(_send);

  Future<void> _send() async {
    final bytes = unsent, key = unsentKey;
    if (bytes == null || key == null) return;
    await widget.api.submitRiderPhoto(bytes, key);
    unsent = null;
    unsentKey = null;
    final value = await widget.api.riderPhotoStatus();
    if (!mounted) return;
    setState(() {
      status = value;
      waiting = bytes;
    });
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(tr('صورتك اتبعتت ومستنية المراجعة.'))),
    );
  }

  Widget _circle(Uint8List? bytes, double size, String label) {
    final empty = DecoratedBox(
      decoration: const BoxDecoration(
        color: tayarakRedSoft,
        shape: BoxShape.circle,
      ),
      child: SizedBox.square(
        dimension: size,
        child: Icon(Icons.person_outline, size: size / 2, color: tayarakRed),
      ),
    );
    if (bytes == null) return ExcludeSemantics(child: empty);
    return ClipOval(
      child: Image.memory(
        bytes,
        width: size,
        height: size,
        fit: BoxFit.cover,
        semanticLabel: label,
        errorBuilder: (_, _, _) => ExcludeSemantics(child: empty),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final value = status;
    final refused = value?.refusedBecause;
    Widget tip(String text) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          const Icon(Icons.check_circle_outline, color: successInk),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
    return Scaffold(
      appBar: riderBar(context, tr('صورتي')),
      body: KitPage(
        bottom: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            bigButton(
              value?.waitingSince != null
                  ? tr('صوّر صورة تانية بدالها')
                  : tr('صوّر صورة جديدة'),
              icon: Icons.photo_camera_outlined,
              onPressed: busy ? null : take,
            ),
            if (unsent != null && !busy) ...[
              const SizedBox(height: 8),
              plainButton(
                tr('ابعت نفس الصورة تاني'),
                icon: Icons.refresh,
                onPressed: sendAgain,
              ),
            ],
          ],
        ),
        children: [
          if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
          if (error != null) Notice(error!),
          const SizedBox(height: 12),
          Center(
            child: Container(
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(color: tayarakLine, width: 2),
              ),
              child: _circle(inUse, 200, tr('صورتك اللي العميل بيشوفها')),
            ),
          ),
          const SizedBox(height: 12),
          if (value?.waitingSince != null)
            Center(
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 6,
                ),
                decoration: BoxDecoration(
                  color: tayarakGoldSoft,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    _circle(
                      waiting,
                      32,
                      tr('صورتك الجديدة اللي مستنية المراجعة'),
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        tr('صورتك الجديدة مستنية المراجعة'),
                        style: const TextStyle(
                          color: warningInk,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          const SizedBox(height: 8),
          Text(
            loaded && inUse == null
                ? tr('لسه مفيش صورة العميل يشوفها.')
                : tr('دي الصورة اللي العميل بيشوفها وانت شايل طلبه بس.'),
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w600),
          ),
          if (value?.waitingSince != null)
            Text(
              tr(
                'فريق طيارك بيقارنها بيك قبل ما تظهر للعملاء. لحد ما يوافقوا، الصورة القديمة هي اللي بتظهر.',
              ),
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
            ),
          if (refused != null)
            Notice(
              tr('اترفضت صورتك الأخيرة: {reason}. صوّر واحدة تانية.', {
                'reason': isolate(refused),
              }),
            ),
          const SizedBox(height: 16),
          RiderPanel(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  tr('علشان تتقبل من أول مرة'),
                  style: const TextStyle(
                    fontSize: 16.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 6),
                tip(tr('صوّر في نور كويس')),
                tip(tr('وشّك كله باين ومن قدام')),
                tip(tr('من غير نضارة شمس ولا كاب')),
                const SizedBox(height: 4),
                Text(
                  tr('هنقصّ الصورة مربع ونصغّرها قبل ما تتبعت.'),
                  style: const TextStyle(color: tayarakMuted, fontSize: 13),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
