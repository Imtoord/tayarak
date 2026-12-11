import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';

/// A photo of a parcel problem: the sender takes one now or picks one already taken. The service accepts 200–1600 px
/// a side and 400 KB, and strips camera and place details; a phone photo at this size and quality fits.
Future<List<int>?> pickParcelPhoto(BuildContext context) async {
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
  if (source == null) return null;
  final shot = await ImagePicker().pickImage(
    source: source,
    maxWidth: 1600,
    maxHeight: 1600,
    imageQuality: 70,
  );
  return shot?.readAsBytes();
}
