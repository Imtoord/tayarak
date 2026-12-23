import 'package:flutter/foundation.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork, sessionLost;
import 'map_tiles.dart';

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
        title: Text(tr('نمسح «{address}»؟', {'address': address.label})),
        content: Text(tr('طلباتك القديمة هتفضل زي ما هي.')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('رجوع')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('امسح العنوان')),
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
    appBar: AppBar(title: Text(tr('عناويني'))),
    bottomNavigationBar: !widget.api.authenticated
        ? null
        : OwnsFoot(
            child: SafeArea(
              minimum: const EdgeInsets.fromLTRB(16, 8, 16, 12),
              child: OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                  foregroundColor: tayarakDeepRed,
                  side: const BorderSide(color: tayarakRed, width: 1.5),
                ),
                onPressed: busy ? null : edit,
                icon: const Icon(Icons.add_location_alt_outlined),
                label: Text(tr('ضيف عنوان')),
              ),
            ),
          ),
    body: !widget.api.authenticated
        ? sessionLost(context)
        : PageBody(
            onRefresh: load,
            children: [
              stateNotice(),
              if (rows?.isEmpty ?? false)
                EmptyState(
                  icon: Icons.home_outlined,
                  title: tr('لسه مفيش عناوين'),
                  message: tr('ضيف عنوانك مرة واحدة واختاره في كل طلب.'),
                ),
              for (final address in rows ?? <CustomerAddress>[])
                Container(
                  margin: const EdgeInsets.only(bottom: 12),
                  padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 4, 12),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: tayarakLine),
                  ),
                  child: Row(
                    children: [
                      Container(
                        width: 48,
                        height: 48,
                        decoration: BoxDecoration(
                          color: tayarakCanvas,
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: const Icon(
                          Icons.place_outlined,
                          color: tayarakInk,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              address.label,
                              style: const TextStyle(
                                fontSize: 15.5,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            Text(
                              address.details,
                              style: const TextStyle(
                                color: tayarakMuted,
                                fontSize: 13,
                              ),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        tooltip: tr('تعديل {address}', {
                          'address': address.label,
                        }),
                        color: tayarakMuted,
                        onPressed: busy ? null : () => edit(address),
                        icon: const Icon(Icons.edit_outlined),
                      ),
                      IconButton(
                        tooltip: tr('مسح {address}', {
                          'address': address.label,
                        }),
                        color: tayarakMuted,
                        onPressed: busy ? null : () => remove(address),
                        icon: const Icon(Icons.delete_outline),
                      ),
                    ],
                  ),
                ),
            ],
          ),
  );
}

/// Returns the id of the saved address.
class AddressForm extends StatefulWidget {
  const AddressForm({
    super.key,
    required this.api,
    this.current,
    this.samplePoints = TayarakApi.showDemoNotes,
  });
  final TayarakApi api;
  final CustomerAddress? current;

  /// Offers the demo's made-up points, one of them chosen from the start. A real customer always chooses the place:
  /// the Rider drives to this point.
  final bool samplePoints;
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

  /// A real point (roadmap F4d): the phone's position once, or a pin on the map. It replaces the sample points. A
  /// saved address keeps its own.
  late LatLng? real =
      widget.current == null ||
          widget.samplePoints &&
              SyntheticQuoteDestination.values.any(
                (p) =>
                    p.latitude == widget.current!.latitude &&
                    p.longitude == widget.current!.longitude,
              )
      ? null
      : LatLng(widget.current!.latitude, widget.current!.longitude);
  final map = MapController();
  bool mapReady = false;

  /// Where the map opens with no point yet: the customer's chosen region, never a far-away default.
  LatLng? area;
  @override
  void initState() {
    super.initState();
    if (real == null) openOverArea();
  }

  Future<void> openOverArea() async {
    try {
      final region = (await widget.api.cart()).regionId;
      if (region == null) return;
      final match = (await widget.api.regions()).where((r) => r.id == region);
      if (match.isEmpty || match.first.centerLat == null) return;
      final center = LatLng(match.first.centerLat!, match.first.centerLng!);
      if (!mounted || real != null) return;
      setState(() => area = center);
      if (mapReady) map.move(center, 13);
    } catch (_) {
      // The map still works; the customer can move it or use the GPS.
    }
  }

  void showPoint(LatLng point) {
    if (mapReady) map.move(point, 17);
  }

  static bool get gpsSupported =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// One position, once, when the customer asks. The app never tracks the customer.
  Future<void> here() => work(() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw ApiException(0, tr('شغّل الـ GPS من إعدادات الموبايل.'));
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      throw ApiException(0, tr('من غير إذن الموقع، حط الدبوس على الخريطة.'));
    }
    final p = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        timeLimit: Duration(seconds: 20),
      ),
    );
    if (p.isMocked) throw ApiException(0, tr('الموقع ده مش حقيقي.'));
    if (!mounted) return;
    setState(() {
      real = LatLng(p.latitude, p.longitude);
      rough = p.accuracy > 60 ? p.accuracy.round() : null;
    });
    showPoint(real!);
  });

  /// How many metres off the phone's own position may be, when it is too far off to be the door.
  int? rough;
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
      if (real == null && !widget.samplePoints) {
        throw ApiException(
          0,
          tr(
            'قبل ما تحفظ، حدد المكان: دوس على الخريطة أو استخدم مكانك دلوقتي.',
          ),
        );
      }
      final values = (plainMessage(label.text), plainMessage(details.text));
      final body = '$values$point$real';
      // The same words keep their key, so a lost answer never saves two.
      if (body != sent) key = mutationKey();
      sent = body;
      final id = await widget.api.saveAddress(
        current: widget.current,
        label: values.$1,
        details: values.$2,
        latitude: real?.latitude ?? point.latitude,
        longitude: real?.longitude ?? point.longitude,
        key: key!,
      );
      if (mounted) Navigator.pop(context, id);
    });
  }

  static String? required(String? value) =>
      plainMessage(value ?? '').isEmpty ? tr('الخانة دي مطلوبة') : null;
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        widget.current == null ? tr('عنوان جديد') : tr('تعديل العنوان'),
      ),
    ),
    body: Form(
      key: form,
      child: PageBody(
        children: [
          GroupTitle(tr('المكان على الخريطة')),
          if (gpsSupported) ...[
            FilledButton.icon(
              onPressed: busy ? null : here,
              icon: const Icon(Icons.my_location),
              label: Text(tr('استخدم مكاني دلوقتي')),
            ),
            const SizedBox(height: 6),
            Text(
              tr('بناخد موقعك مرة واحدة بس لما تدوس، ومش بنتابعه بعد كده.'),
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
            const SizedBox(height: 10),
          ],
          if (basemapEnabled)
            SizedBox(
              height: 260,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: FlutterMap(
                  mapController: map,
                  options: MapOptions(
                    initialCenter:
                        real ?? area ?? const LatLng(30.0444, 31.2357),
                    initialZoom: real != null ? 17 : (area != null ? 13 : 11),
                    onMapReady: () {
                      mapReady = true;
                      if (real == null && area != null) map.move(area!, 13);
                    },
                    onTap: busy
                        ? null
                        : (_, p) => setState(() {
                            real = p;
                            rough = null;
                            error = null;
                          }),
                  ),
                  children: [
                    ...basemap(),
                    if (real != null)
                      MarkerLayer(
                        markers: [
                          Marker(
                            point: real!,
                            width: 40,
                            height: 40,
                            child: Icon(
                              Icons.location_on,
                              size: 40,
                              color: tayarakRed,
                              semanticLabel: tr('مكان العنوان'),
                            ),
                          ),
                        ],
                      ),
                  ],
                ),
              ),
            ),
          if (real != null && rough != null)
            Notice(
              tr(
                'المكان تقريبي (ممكن يفرق {n} متر). دوس على الخريطة على باب البيت بالظبط.',
                {'n': rough},
              ),
              tone: Tone.warning,
            )
          else if (real != null)
            Hint(
              tr('المكان متحدد. لو مش مظبوط، دوس على الخريطة في المكان الصح.'),
              icon: Icons.check_circle_outline,
              tone: Tone.success,
            )
          else if (!widget.samplePoints && basemapEnabled)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                tr('دوس على الخريطة في المكان بالظبط.'),
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
            ),
          if (real == null && widget.samplePoints) ...[
            Text(
              tr(
                'لو مفيش GPS أو خريطة: نقط تجريبية للمعاينة بس، مش لطلب حقيقي.',
              ),
              style: TextStyle(color: tayarakMuted),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              children: [
                for (final place in SyntheticQuoteDestination.values)
                  ChoicePill(
                    label: place.label,
                    selected: point == place,
                    onTap: busy ? null : () => setState(() => point = place),
                  ),
              ],
            ),
          ],
          const Band(),
          GroupTitle(tr('اسم العنوان')),
          Wrap(
            spacing: 8,
            children: [
              for (final (name, icon) in [
                (tr('البيت'), Icons.home_outlined),
                (tr('الشغل'), Icons.work_outline),
                (tr('بيت العيلة'), Icons.people_outline),
              ])
                ChoicePill(
                  label: name,
                  icon: icon,
                  selected: label.text.trim() == name,
                  onTap: busy ? null : () => setState(() => label.text = name),
                ),
            ],
          ),
          const SizedBox(height: 8),
          TextFormField(
            controller: label,
            onChanged: (_) => setState(() {}),
            maxLength: 40,
            buildCounter: lateCounter,
            textInputAction: TextInputAction.next,
            decoration: InputDecoration(
              labelText: tr('اسم العنوان'),
              hintText: tr('أو اكتب اسم تاني'),
            ),
            validator: required,
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: details,
            maxLength: 400,
            buildCounter: lateCounter,
            minLines: 3,
            maxLines: 6,
            decoration: InputDecoration(
              labelText: tr('الشارع والعمارة والدور والشقة'),
              helperText: tr('المندوب بيشوفه بعد ما يقبل الطلب بس.'),
              hintText: tr('وعلامة مميزة لو في'),
            ),
            validator: required,
          ),
        ],
      ),
    ),
    // The answer to «حفظ» shows right over it, where the customer is looking.
    bottomNavigationBar: OwnsFoot(
      child: SafeArea(
        minimum: const EdgeInsets.fromLTRB(16, 8, 16, 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            stateNotice(),
            FilledButton(
              onPressed: busy ? null : save,
              child: Text(tr('حفظ العنوان')),
            ),
          ],
        ),
      ),
    ),
  );
}
