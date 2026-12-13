import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'chat.dart';
import 'pharmacy_code.dart';

/// The pharmacies that serve this area. Medicines never come from a catalogue here: the pharmacy writes the invoice
/// in the conversation, the system issues a short code, and the customer types it so the lines join their basket.
class PharmaciesScreen extends StatefulWidget {
  const PharmaciesScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<PharmaciesScreen> createState() => _PharmaciesScreenState();
}

class _PharmaciesScreenState extends State<PharmaciesScreen> {
  List<Pharmacy>? rows;
  String? error;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final value = await widget.api.pharmacies();
      if (mounted) setState(() => rows = value);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) {
        setState(() => error = tr('تعذّر الاتصال. جرّب تاني.'));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> openCode() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => PharmacyCodeScreen(api: widget.api, onAdded: load),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(tr('صيدلية')),
      actions: [
        IconButton(
          tooltip: tr('تحديث'),
          onPressed: busy ? null : load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: PageBody(
      children: [
        Text(
          tr(
            'الصيدلية هي اللي بتبيع، وطيارك بيوصل. الفاتورة بتيجي من الصيدلية بكود.',
          ),
          style: const TextStyle(color: tayarakMuted, height: 1.5),
        ),
        const SizedBox(height: 12),
        FilledButton.icon(
          onPressed: openCode,
          icon: const Icon(Icons.redeem_outlined),
          label: Text(tr('عندي كود من صيدلية')),
        ),
        if (error != null) ...[
          const SizedBox(height: 12),
          Notice(error!, tone: Tone.danger),
        ],
        if (rows == null && busy)
          const Padding(
            padding: EdgeInsets.only(top: 24),
            child: LinearProgressIndicator(),
          ),
        if (rows != null && rows!.isEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 24),
            child: EmptyState(
              icon: Icons.local_pharmacy_outlined,
              title: tr('مفيش صيدليات في منطقتك لسه'),
              message: tr('أول ما تنضم صيدلية لمنطقتك هتلاقيها هنا.'),
            ),
          ),
        for (final pharmacy in rows ?? const <Pharmacy>[])
          ListTile(
            contentPadding: const EdgeInsets.symmetric(vertical: 6),
            leading: const CircleAvatar(
              backgroundColor: Color(0xFFFDEEF1),
              child: Icon(Icons.local_pharmacy_outlined, color: tayarakRed),
            ),
            title: Text(pharmacy.name),
            subtitle: Text(
              pharmacy.addressText == null
                  ? pharmacy.label
                  : '${pharmacy.label} • ${pharmacy.addressText}',
            ),
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => ConversationScreen(
                  api: widget.api,
                  vendorId: pharmacy.vendorId,
                  title: pharmacy.name,
                ),
              ),
            ),
            trailing: StatusChip(
              pharmacy.openNow ? tr('مفتوح') : tr('مقفول'),
              tone: pharmacy.openNow ? Tone.success : Tone.warning,
            ),
          ),
      ],
    ),
  );
}
