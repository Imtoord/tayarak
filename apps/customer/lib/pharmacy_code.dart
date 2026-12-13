import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

/// The code a pharmacy hands over after it writes the invoice. The customer types it here and the pharmacy's lines
/// join the same basket, at the pharmacy's prices, on the same order and the same rider.
class PharmacyCodeScreen extends StatefulWidget {
  const PharmacyCodeScreen({
    super.key,
    required this.api,
    required this.onAdded,
  });
  final TayarakApi api;

  /// Called once the lines are in the basket, so the basket behind this screen can reload.
  final VoidCallback onAdded;
  @override
  State<PharmacyCodeScreen> createState() => _PharmacyCodeScreenState();
}

class _PharmacyCodeScreenState extends State<PharmacyCodeScreen> {
  final code = TextEditingController();
  bool busy = false, done = false;
  String? error;

  @override
  void dispose() {
    code.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.api.redeemPharmacyCode(
        code.text,
        DateTime.now().microsecondsSinceEpoch.toString(),
      );
      widget.onAdded();
      if (mounted) {
        setState(() => done = true);
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) {
        setState(() => error = tr('مش عارفين نضيف الكود دلوقتي. جرّب تاني.'));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('كود الصيدلية'))),
    body: PageBody(
      children: [
        const SizedBox(height: 8),
        Text(
          done
              ? tr('أصناف الصيدلية بقت في سلتك.')
              : tr('اكتب الكود اللي بعته لك الصيدلية.'),
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 14),
        if (!done) ...[
          TextField(
            key: const Key('pharmacy-code'),
            controller: code,
            enabled: !busy,
            autofocus: true,
            textCapitalization: TextCapitalization.characters,
            keyboardType: TextInputType.visiblePassword,
            maxLength: 12,
            decoration: InputDecoration(
              labelText: tr('الكود'),
              border: const OutlineInputBorder(),
            ),
            onChanged: (_) => setState(() {}),
            onSubmitted: (_) => submit(),
          ),
          const SizedBox(height: 6),
          FilledButton.icon(
            onPressed: busy || code.text.trim().isEmpty ? null : submit,
            icon: const Icon(Icons.redeem_outlined),
            label: Text(busy ? tr('بنجرّب الكود…') : tr('ضيف للسلة')),
          ),
        ],
        if (error != null) ...[
          const SizedBox(height: 12),
          Notice(error!, tone: Tone.danger),
        ],
        if (done) ...[
          const SizedBox(height: 12),
          Notice(
            tr('الطلب واحد، والمندوب واحد، ورسوم التوصيل مرة واحدة.'),
            tone: Tone.success,
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: () => Navigator.maybePop(context),
            child: Text(tr('ارجع للسلة')),
          ),
        ],
        const SizedBox(height: 18),
        Text(
          tr(
            'الصيدلية هي اللي بتبيع، وطيارك بيوصل. الروشتة لازم تكون مرفوعة للصيدلية.',
          ),
          style: const TextStyle(color: tayarakMuted, height: 1.5),
        ),
      ],
    ),
  );
}
