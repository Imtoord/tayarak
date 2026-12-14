import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/photo.dart';

/// A photo of a parcel problem: the sender takes one now or picks one already taken, and it is shrunk before sending.
Future<List<int>?> pickParcelPhoto(BuildContext context) =>
    Photos.choose(context);
