import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork, sessionLost;

class CustomerAddresses extends StatefulWidget {
  const CustomerAddresses({super.key, required this.api});
  final TayarakApi api;
  @override
  State<CustomerAddresses> createState() => _CustomerAddressesState();
}

class _CustomerAddressesState extends State<CustomerAddresses> with ApiWork {
  List<CustomerAddress>? rows;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final next = await widget.api.addresses();
    if (mounted) setState(() => rows = next);
  });
  Future<void> edit([CustomerAddress? current]) async {
    final saved = await Navigator.push<String>(
      context,
      MaterialPageRoute(
        builder: (_) => AddressForm(api: widget.api, current: current),
      ),
    );
    if (saved != null && mounted) await load();
  }

  Future<void> remove(CustomerAddress address) async {
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('نمسح «${address.label}»؟'),
        content: const Text('طلباتك القديمة هتفضل زي ما هي.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('رجوع'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('امسح العنوان'),
          ),
        ],
      ),
    );
    if (agreed != true || !mounted) return;
    await work(() async {
      await widget.api.removeAddress(address.id);
      if (mounted) {
        setState(
          () => rows = rows?.where((row) => row.id != address.id).toList(),
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('عناويني')),
    body: !widget.api.authenticated
        ? sessionLost(context)
        : PageBody(
            onRefresh: load,
            children: [
              FilledButton.icon(
                onPressed: busy ? null : edit,
                icon: const Icon(Icons.add_location_alt_outlined),
                label: const Text('ضيف عنوان'),
              ),
              stateNotice(),
              if (rows?.isEmpty ?? false)
                const EmptyState(
                  icon: Icons.home_outlined,
                  title: 'لسه مفيش عناوين',
                  message: 'ضيف عنوانك مرة واحدة واختاره في كل طلب.',
                ),
              for (final address in rows ?? <CustomerAddress>[])
                Card(
                  child: ListTile(
                    contentPadding: const EdgeInsetsDirectional.fromSTEB(
                      16,
                      8,
                      6,
                      8,
                    ),
                    leading: const Icon(
                      Icons.place_outlined,
                      color: tayarakRed,
                    ),
                    title: Text(
                      address.label,
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                    subtitle: Text(address.details),
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        IconButton(
                          tooltip: 'تعديل ${address.label}',
                          onPressed: busy ? null : () => edit(address),
                          icon: const Icon(Icons.edit_outlined),
                        ),
                        IconButton(
                          tooltip: 'مسح ${address.label}',
                          onPressed: busy ? null : () => remove(address),
                          icon: const Icon(Icons.delete_outline),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
  );
}

/// Returns the id of the saved address.
class AddressForm extends StatefulWidget {
  const AddressForm({super.key, required this.api, this.current});
  final TayarakApi api;
  final CustomerAddress? current;
  @override
  State<AddressForm> createState() => _AddressFormState();
}

class _AddressFormState extends State<AddressForm> with ApiWork {
  final form = GlobalKey<FormState>();
  late final label = TextEditingController(text: widget.current?.label);
  late final details = TextEditingController(text: widget.current?.details);
  late SyntheticQuoteDestination point = SyntheticQuoteDestination.values
      .firstWhere(
        (place) =>
            place.latitude == widget.current?.latitude &&
            place.longitude == widget.current?.longitude,
        orElse: () => SyntheticQuoteDestination.first,
      );
  String? key, sent;
  @override
  void dispose() {
    label.dispose();
    details.dispose();
    super.dispose();
  }

  Future<void> save() async {
    if (!form.currentState!.validate()) return;
    await work(() async {
      final values = (plainMessage(label.text), plainMessage(details.text));
      final body = '$values$point';
      // The same words keep their key, so a lost answer never saves two.
      if (body != sent) key = mutationKey();
      sent = body;
      final id = await widget.api.saveAddress(
        current: widget.current,
        label: values.$1,
        details: values.$2,
        latitude: point.latitude,
        longitude: point.longitude,
        key: key!,
      );
      if (mounted) Navigator.pop(context, id);
    });
  }

  static String? required(String? value) =>
      plainMessage(value ?? '').isEmpty ? 'الخانة دي مطلوبة' : null;
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(widget.current == null ? 'عنوان جديد' : 'تعديل العنوان'),
    ),
    body: Form(
      key: form,
      child: PageBody(
        children: [
          TextFormField(
            controller: label,
            maxLength: 40,
            textInputAction: TextInputAction.next,
            decoration: const InputDecoration(
              labelText: 'اسم العنوان',
              hintText: 'البيت، الشغل…',
            ),
            validator: required,
          ),
          const SizedBox(height: 8),
          TextFormField(
            controller: details,
            maxLength: 400,
            minLines: 3,
            maxLines: 6,
            decoration: const InputDecoration(
              labelText: 'الشارع والعمارة والدور والشقة',
              helperText: 'المندوب بيشوفه بعد ما يقبل الطلب بس.',
              hintText: 'وعلامة مميزة لو في',
            ),
            validator: required,
          ),
          const SizedBox(height: 14),
          const Text(
            'المكان على الخريطة',
            style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
          ),
          const Text(
            'نقط تجريبية لحد ما الخريطة الحقيقية تتفعّل. التطبيق مش بياخد موقع جهازك.',
            style: TextStyle(color: tayarakMuted),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            children: [
              for (final place in SyntheticQuoteDestination.values)
                ChoiceChip(
                  label: Text(place.label),
                  selected: point == place,
                  onSelected: busy
                      ? null
                      : (_) => setState(() => point = place),
                ),
            ],
          ),
          stateNotice(),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: busy ? null : save,
            child: const Text('حفظ العنوان'),
          ),
        ],
      ),
    ),
  );
}
