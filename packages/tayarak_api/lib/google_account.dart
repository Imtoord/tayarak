/// «كمّل بحساب Google» on the sign-in and sign-up screens of both apps (docs/production/GOOGLE_SIGN_IN.md).
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// Asks the phone for a Google account. The service checks the token; this side trusts nothing in it.
abstract class GoogleAccounts {
  /// The phone's own Google accounts; tests put a stand-in here.
  static GoogleAccounts device = _DeviceGoogle();

  bool get available;

  /// A fresh ID token for the service's client ID; null when the person closed the account list.
  Future<String?> token(String serverClientId);
}

/// Android gives Google three seconds to answer. On a slow phone the first press after a restart can miss that while
/// Google's service is still loading, and the next one works, so it is asked once more before the person is told.
@visibleForTesting
Future<T> askTwice<T>(Future<T> Function() ask) async {
  try {
    return await ask();
  } on GoogleSignInException catch (e) {
    if (e.code != GoogleSignInExceptionCode.unknownError &&
        e.code != GoogleSignInExceptionCode.interrupted) {
      rethrow;
    }
    return ask();
  }
}

/// Only for looking at the pages in a local browser window: the button is there, and says that it needs a phone.
const _googlePreview = kIsWeb && bool.fromEnvironment('GOOGLE_PREVIEW');

class _DeviceGoogle implements GoogleAccounts {
  Future<void>? _ready;

  @override
  bool get available =>
      _googlePreview ||
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  @override
  Future<String?> token(String serverClientId) async {
    if (_googlePreview) {
      throw ApiException(0, tr('زرار جوجل بيشتغل على موبايل أندرويد بس.'));
    }
    final google = GoogleSignIn.instance;
    try {
      // The plugin wants this once in the life of the app.
      await (_ready ??= google.initialize(serverClientId: serverClientId));
      final account = await askTwice(google.authenticate);
      final token = account.authentication.idToken;
      // The session is Tayarak's own: Google is forgotten here, so the next tap shows the account list again.
      unawaited(google.signOut().catchError((Object _) {}));
      if (token == null) throw _failed();
      return token;
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled) return null;
      throw _failed();
    } on ApiException {
      rethrow;
    } catch (_) {
      _ready = null;
      throw _failed();
    }
  }

  static ApiException _failed() => ApiException(
    0,
    tr('جوجل ما فتحش. جرّب تاني، أو ادخل برقم موبايلك أو بالإيميل.'),
  );
}

/// The account's Google token where a password would be asked, for a person who has none.
Future<String> googleProof(TayarakApi api) async {
  final id = await api.googleClientId(orThrow: true);
  if (id == null) {
    throw ApiException(
      0,
      tr(
        'الدخول بجوجل واقف دلوقتي. من شاشة الدخول اختار «نسيت كلمة المرور» علشان تعمل كلمة مرور، وبعدها كمّل بيها.',
      ),
    );
  }
  final token = await GoogleAccounts.device.token(id);
  if (token == null) {
    throw ApiException(0, tr('لازم تأكد بحساب جوجل علشان نكمّل. جرّب تاني.'));
  }
  return token;
}

/// «أو» and the Google button. Draws nothing until the service says that Google sign-in is on.
class GoogleEntry extends StatefulWidget {
  const GoogleEntry({
    super.key,
    required this.api,
    required this.rider,
    required this.busy,
    required this.run,
    required this.onAnswer,
    this.first = false,
  });

  /// Over the form it saves, rather than under the button it stands in for.
  final bool first;
  final TayarakApi api;
  final bool rider, busy;

  /// Runs one step at a time and shows its problem, as the screen's other buttons do.
  final Future<void> Function(Future<void> Function() action) run;
  final Future<void> Function(GoogleAnswer answer) onAnswer;
  @override
  State<GoogleEntry> createState() => _GoogleEntryState();
}

class _GoogleEntryState extends State<GoogleEntry> {
  String? clientId;

  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  @override
  void didUpdateWidget(GoogleEntry old) {
    super.didUpdateWidget(old);
    // The phone was offline when the screen opened: any later step is a good moment to ask again.
    if (clientId == null && old.busy && !widget.busy) unawaited(load());
  }

  Future<void> load() async {
    if (!GoogleAccounts.device.available) return;
    final id = _googlePreview ? 'preview' : await widget.api.googleClientId();
    if (mounted && id != null) setState(() => clientId = id);
  }

  Future<void> start() async {
    final token = await GoogleAccounts.device.token(clientId!);
    if (token == null) return;
    final answer = await widget.api.googleSignIn(token, rider: widget.rider);
    if (mounted) await widget.onAnswer(answer);
  }

  @override
  Widget build(BuildContext context) {
    if (clientId == null) return const SizedBox.shrink();
    final button = GoogleButton(
      onPressed: widget.busy ? null : () => widget.run(start),
    );
    Widget or(String words) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        children: [
          const Expanded(child: Divider(height: 1)),
          Container(
            constraints: const BoxConstraints(maxWidth: 240),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Text(words, style: const TextStyle(color: tayarakMuted)),
          ),
          const Expanded(child: Divider(height: 1)),
        ],
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: widget.first
          ? [
              button,
              const SizedBox(height: 6),
              Text(
                tr('أسرع: من غير كلمة مرور'),
                textAlign: TextAlign.center,
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
              or(tr('أو اكتب بياناتك')),
            ]
          : [or(tr('أو')), button],
    );
  }
}

/// Google's button as its branding guide draws it: white, a #747775 line, #1F1F1F words and the four-colour G, which
/// is never recoloured (https://developers.google.com/identity/branding-guidelines).
class GoogleButton extends StatelessWidget {
  const GoogleButton({super.key, required this.onPressed});
  final VoidCallback? onPressed;
  @override
  Widget build(BuildContext context) => OutlinedButton(
    key: const ValueKey('google'),
    onPressed: onPressed,
    style: OutlinedButton.styleFrom(
      backgroundColor: Colors.white,
      foregroundColor: const Color(0xFF1F1F1F),
      side: const BorderSide(color: Color(0xFF747775)),
      padding: const EdgeInsets.symmetric(horizontal: 12),
    ),
    child: Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        const SizedBox.square(
          dimension: 20,
          child: CustomPaint(painter: GoogleLogoPainter()),
        ),
        const SizedBox(width: 10),
        Flexible(child: Text(tr('كمّل بحساب Google'))),
      ],
    ),
  );
}

/// The Google "G" in its standard colours, on a 48-unit square.
class GoogleLogoPainter extends CustomPainter {
  const GoogleLogoPainter();
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 48, size.height / 48);
    void fill(int color, Path path) => canvas.drawPath(
      path..close(),
      Paint()
        ..color = Color(color)
        ..isAntiAlias = true,
    );
    fill(
      0xFFEA4335,
      Path()
        ..moveTo(24, 9.5)
        ..relativeCubicTo(3.54, 0, 6.71, 1.22, 9.21, 3.6)
        ..relativeLineTo(6.85, -6.85)
        ..cubicTo(35.9, 2.38, 30.47, 0, 24, 0)
        ..cubicTo(14.62, 0, 6.51, 5.38, 2.56, 13.22)
        ..relativeLineTo(7.98, 6.19)
        ..cubicTo(12.43, 13.72, 17.74, 9.5, 24, 9.5),
    );
    fill(
      0xFF4285F4,
      Path()
        ..moveTo(46.98, 24.55)
        ..relativeCubicTo(0, -1.57, -.15, -3.09, -.38, -4.55)
        ..lineTo(24, 20)
        ..relativeLineTo(0, 9.02)
        ..relativeLineTo(12.94, 0)
        ..relativeCubicTo(-.58, 2.96, -2.26, 5.48, -4.78, 7.18)
        ..relativeLineTo(7.73, 6)
        ..relativeCubicTo(4.51, -4.18, 7.09, -10.36, 7.09, -17.65),
    );
    fill(
      0xFFFBBC05,
      Path()
        ..moveTo(10.53, 28.59)
        ..relativeCubicTo(-.48, -1.45, -.76, -2.99, -.76, -4.59)
        ..relativeCubicTo(0, -1.6, .27, -3.14, .76, -4.59)
        ..relativeLineTo(-7.98, -6.19)
        ..cubicTo(.92, 16.46, 0, 20.12, 0, 24)
        ..relativeCubicTo(0, 3.88, .92, 7.54, 2.56, 10.78),
    );
    fill(
      0xFF34A853,
      Path()
        ..moveTo(24, 48)
        ..relativeCubicTo(6.48, 0, 11.93, -2.13, 15.89, -5.81)
        ..relativeLineTo(-7.73, -6)
        ..relativeCubicTo(-2.15, 1.45, -4.92, 2.3, -8.16, 2.3)
        ..relativeCubicTo(-6.26, 0, -11.57, -4.22, -13.47, -9.91)
        ..relativeLineTo(-7.98, 6.19)
        ..cubicTo(6.51, 42.62, 14.62, 48, 24, 48),
    );
  }

  @override
  bool shouldRepaint(GoogleLogoPainter old) => false;
}
