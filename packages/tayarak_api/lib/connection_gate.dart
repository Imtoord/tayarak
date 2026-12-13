import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// Shown instead of the app while the API cannot be reached, and kept in place until it can be.
///
/// Without this, a cold start on a bad network ends in a blank screen: the first request fails, the
/// error has nowhere to go, and the person holding the phone sees nothing at all. The gate answers the
/// question they actually have ("is it me or is it the app?") and gives them the one action that helps.
class ConnectionGate extends StatefulWidget {
  const ConnectionGate({
    super.key,
    required this.child,
    this.ping,
    this.retryAfter = const Duration(seconds: 6),
    this.enabled = true,
  });

  /// What to show once the API answers.
  final Widget child;

  /// A cheap "is the API there" check. Defaults to [TayarakApi.ping] against the configured base.
  final Future<bool> Function()? ping;

  /// How long to wait before trying again on its own, so a customer who walked into a lift does not
  /// have to press anything when they walk out of it.
  final Duration retryAfter;

  /// Off in a debug build: a developer, and a widget test, want the app's own error, not a gate that hides it.
  final bool enabled;

  @override
  State<ConnectionGate> createState() => _ConnectionGateState();
}

enum _Gate { checking, online, offline }

class _ConnectionGateState extends State<ConnectionGate> {
  _Gate _gate = _Gate.checking;
  Timer? _again;
  bool _asking = false;

  @override
  void initState() {
    super.initState();
    if (widget.enabled) unawaited(_check());
  }

  @override
  void dispose() {
    _again?.cancel();
    super.dispose();
  }

  Future<bool> _ping() async {
    final ping = widget.ping;
    if (ping != null) return ping();
    final api = TayarakApi.configured();
    try {
      return await api.ping();
    } finally {
      api.close();
    }
  }

  Future<void> _check() async {
    if (_asking) return;
    _asking = true;
    final reachable = await _ping().catchError((Object _) => false);
    _asking = false;
    if (!mounted) return;
    if (reachable) {
      _again?.cancel();
      _again = null;
      setState(() => _gate = _Gate.online);
      return;
    }
    setState(() => _gate = _Gate.offline);
    _again?.cancel();
    _again = Timer(widget.retryAfter, () {
      if (mounted) unawaited(_check());
    });
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.enabled || _gate == _Gate.online) return widget.child;
    return _Screen(
      checking: _gate == _Gate.checking,
      onRetry: _asking
          ? null
          : () {
              setState(() => _gate = _Gate.checking);
              unawaited(_check());
            },
    );
  }
}

class _Screen extends StatelessWidget {
  const _Screen({required this.checking, required this.onRetry});

  final bool checking;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      backgroundColor: tayarakCanvas,
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 76,
                  height: 76,
                  decoration: BoxDecoration(
                    color: tayarakRed.withValues(alpha: 0.08),
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    checking ? Icons.sync_rounded : Icons.wifi_off_rounded,
                    size: 34,
                    color: tayarakRed,
                  ),
                ),
                const SizedBox(height: 22),
                Text(
                  checking ? tr('بنجهّز طيارك…') : tr('مش قادرين نوصل بتيارك'),
                  textAlign: TextAlign.center,
                  style: theme.textTheme.titleLarge?.copyWith(
                    fontWeight: FontWeight.w700,
                    color: tayarakInk,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  checking
                      ? tr('ثانية واحدة.')
                      : tr(
                          'اتأكد إن النت شغال، وجرّب تاني. إحنا كمان بنحاول لوحدنا.',
                        ),
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: tayarakMuted,
                    height: 1.6,
                  ),
                ),
                const SizedBox(height: 26),
                if (checking)
                  const SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2.4),
                  )
                else
                  FilledButton(
                    onPressed: onRetry,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(148, 48),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    child: Text(tr('جرّب تاني')),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
