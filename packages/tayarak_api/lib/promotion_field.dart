/// The promotion code field at checkout review: asks the service what the code takes off, then shows the discount
/// on its own line, or the reason in Arabic when the code cannot be used.
library;

import 'package:material_ui/material_ui.dart';

import 'tayarak_api.dart';
import 'l10n.dart';

/// A code the customer took from the «عروض» tab, waiting for the checkout's code field (docs/production/OFFERS.md).
/// Kept in memory only, for the session that chose it; a new sign-in starts without one.
class ChosenPromotion {
  static final _codes = Expando<(int, String)>('chosen promotion');

  /// The code for this session, if one is waiting.
  static String? of(TayarakApi api) {
    final chosen = _codes[api];
    return chosen != null && chosen.$1 == api.sessionRevision
        ? chosen.$2
        : null;
  }

  static void remember(TayarakApi api, String code) =>
      _codes[api] = (api.sessionRevision, code.trim().toUpperCase());

  /// After the order took it, or the customer removed it.
  static void forget(TayarakApi api) => _codes[api] = null;
}

class PromotionCodeField extends StatefulWidget {
  const PromotionCodeField({
    super.key,
    required this.preview,
    required this.onChanged,
    this.enabled = true,
    this.initialCode,
    this.onRemoved,
  });

  /// A code chosen earlier (ChosenPromotion): written in the field and checked at once.
  final String? initialCode;

  /// The customer took the code out.
  final VoidCallback? onRemoved;

  /// Usually `api.promotionPreview(code, quoteId: quote.id)`.
  final Future<PromotionPreview> Function(String code) preview;

  /// The usable code, or null when there is none (refused, removed or failed).
  final ValueChanged<PromotionPreview?> onChanged;
  final bool enabled;
  @override
  State<PromotionCodeField> createState() => _PromotionCodeFieldState();
}

class _PromotionCodeFieldState extends State<PromotionCodeField> {
  final controller = TextEditingController();
  PromotionPreview? result;
  String? error;
  bool busy = false;
  int turn = 0;
  bool get applied => result?.eligible == true;

  @override
  void initState() {
    super.initState();
    final code = widget.initialCode?.trim();
    if (code != null && code.isNotEmpty) {
      controller.text = code;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && widget.enabled) apply();
      });
    }
  }

  @override
  void dispose() {
    turn++;
    controller.dispose();
    super.dispose();
  }

  Future<void> apply() async {
    final code = controller.text.trim();
    if (busy || !widget.enabled) return;
    if (code.isEmpty) {
      setState(() => error = tr('اكتب الكود الأول.'));
      return;
    }
    final mine = ++turn;
    setState(() {
      busy = true;
      error = null;
      result = null;
    });
    widget.onChanged(null);
    try {
      final next = await widget.preview(code);
      if (!mounted || mine != turn) return;
      setState(() => result = next);
      widget.onChanged(next.eligible ? next : null);
    } on ApiException catch (e) {
      if (mounted && mine == turn) setState(() => error = e.message);
    } catch (_) {
      if (mounted && mine == turn) {
        setState(() => error = tr('الرد ماوصلش. جرّب تاني.'));
      }
    } finally {
      if (mounted && mine == turn) setState(() => busy = false);
    }
  }

  void remove() {
    turn++;
    controller.clear();
    widget.onRemoved?.call();
    setState(() {
      result = null;
      error = null;
      busy = false;
    });
    widget.onChanged(null);
  }

  @override
  Widget build(BuildContext context) {
    final failure = Theme.of(context).colorScheme.error;
    final done = result;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: TextField(
                controller: controller,
                enabled: widget.enabled && !busy && !applied,
                textCapitalization: TextCapitalization.characters,
                textDirection: TextDirection.ltr,
                maxLength: 32,
                autocorrect: false,
                enableSuggestions: false,
                onSubmitted: (_) => apply(),
                decoration: InputDecoration(
                  labelText: tr('كود الخصم'),
                  hintText: tr('لو معاك كود اكتبه هنا'),
                  border: OutlineInputBorder(),
                  counterText: '',
                ),
              ),
            ),
            const SizedBox(width: 8),
            SizedBox(
              height: 56,
              child: applied
                  ? OutlinedButton(
                      onPressed: widget.enabled ? remove : null,
                      child: Text(tr('شيل الكود')),
                    )
                  : FilledButton(
                      onPressed: widget.enabled && !busy ? apply : null,
                      child: Text(tr('تطبيق')),
                    ),
            ),
          ],
        ),
        if (busy) const LinearProgressIndicator(),
        if (done != null && done.eligible)
          Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                done.deliveryNeedsQuote
                    ? tr(
                        'الكود {code} اتطبّق. الخصم على التوصيل هيتحسب مع سعر التوصيل.',
                        {'code': done.code},
                      )
                    : tr('الكود {code} اتطبّق: خصم {amount}.', {
                        'code': done.code,
                        'amount': egp(done.discountPiasters),
                      }),
              ),
            ),
          ),
        if (done != null && !done.eligible)
          Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(done.message, style: TextStyle(color: failure)),
            ),
          ),
        if (error != null)
          Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(error!, style: TextStyle(color: failure)),
            ),
          ),
      ],
    );
  }
}
