import 'dart:async';

import 'package:url_launcher/url_launcher.dart';

/// «استلام من المحل»: opens the shop's point in the phone's maps app (or the browser). A phone without one does nothing.
void openShopMap(Uri uri) => unawaited(
  launchUrl(
    uri,
    mode: LaunchMode.externalApplication,
  ).then((_) {}, onError: (Object _) {}),
);
