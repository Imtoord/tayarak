import 'dart:async';

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart' show removeThisAddress;
import 'package:tayarak_api/map/place_pin.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'cart_ui.dart' show motion;
import 'connected_customer.dart' show ApiWork, sessionLost;
import 'map_tiles.dart';
import 'phone_place.dart';
import 'saved_area.dart';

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
    if (!await agreeToRemove(context, address) || !mounted) return;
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

/// Asks before a saved address goes.
Future<bool> agreeToRemove(
  BuildContext context,
  CustomerAddress address,
) async =>
    await showDialog<bool>(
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
    ) ??
    false;

/// Returns the id of the saved address, or [removeThisAddress] when the customer asked to remove it.
class AddressForm extends StatefulWidget {
  const AddressForm({
    super.key,
    required this.api,
    this.current,
    this.removable = false,
    this.samplePoints = TayarakApi.showDemoNotes,
    this.showMap,
  });
  final TayarakApi api;
  final CustomerAddress? current;

  /// Opened from the cart, where this form is also the place to remove the address. The page that opened it does it.
  final bool removable;

  /// Whether to draw the map; by default only when the build has a basemap.
  final bool? showMap;

  /// Offers the demo's made-up points, one of them chosen from the start. A real customer always chooses the place:
  /// the Rider drives to this point.
  final bool samplePoints;
  @override
  State<AddressForm> createState() => _AddressFormState();
}

class _AddressFormState extends State<AddressForm> with ApiWork {
  final form = GlobalKey<FormState>();

  /// The three parts that «حفظ» may have to bring into view.
  final placeKey = GlobalKey(),
      labelKey = GlobalKey(),
      detailsKey = GlobalKey();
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
  bool get showMap => widget.showMap ?? basemapEnabled;
  bool mapReady = false;

  /// The customer moved the map with their fingers: from then on it never moves by itself.
  bool touched = false;

  /// While nothing is known about the customer's place the map shows the whole country, not some town.
  static const egypt = LatLng(26.8, 30.8);

  /// The customer's chosen region, at once when the app has read it already.
  late Region? region = SavedArea.of(widget.api).region;

  /// Its middle, where the map opens with no point yet.
  LatLng? get area {
    final lat = region?.centerLat, lng = region?.centerLng;
    return lat == null || lng == null ? null : LatLng(lat, lng);
  }

  /// The point is in another town than the area the customer orders in: the phone read a wrong place, or they are away
  /// from home. The service refuses such an address; here it is said before the rest is typed.
  bool get far =>
      real != null && area != null && const Distance()(area!, real!) > 50000;
  void backToArea() {
    setState(() => real = rough = error = null);
    if (mapReady) map.move(area!, 13);
  }

  Timer? again;
  @override
  void initState() {
    super.initState();
    if (area == null) openOverArea();
  }

  Future<void> openOverArea() async {
    bool wanted() => mounted && real == null && !touched;
    if (!wanted()) return;
    try {
      final id = (await widget.api.cart()).regionId;
      if (id == null) return;
      final regions = await widget.api.regions();
      if (!mounted) return;
      setState(() => region = regions.where((r) => r.id == id).firstOrNull);
      if (wanted() && mapReady && area != null) map.move(area!, 13);
    } catch (_) {
      // The map works without it. A weak network may bring it in a few seconds, while it still helps.
      if (wanted() && widget.api.authenticated) {
        again = Timer(const Duration(seconds: 5), openOverArea);
      }
    }
  }

  void showPoint(LatLng point) {
    if (mapReady) map.move(point, 17);
  }

  /// One position, once, when the customer asks. The app never tracks the customer.
  Future<void> here() => work(() async {
    final found = await phonePlace(
      refused: tr('من غير إذن الموقع، حط الدبوس على الخريطة.'),
    );
    if (!mounted) return;
    setState(() {
      real = found.at;
      rough = found.rough;
    });
    showPoint(real!);
  });

  /// How many metres off the phone's own position may be, when it is too far off to be the door.
  int? rough;
  String? key, sent;
  @override
  void dispose() {
    again?.cancel();
    label.dispose();
    details.dispose();
    super.dispose();
  }

  /// Moves the page until [part] shows over the bar at the foot, after the bar has grown by what it says.
  void bring(GlobalKey part) =>
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final box = part.currentContext?.findRenderObject() as RenderBox?;
        if (!mounted || box == null) return;
        box.showOnScreen(
          rect: (Offset.zero & box.size).inflate(8),
          duration: motion(context, 250),
          curve: Curves.easeOut,
        );
      });

  Future<void> save() async {
    form.currentState!.validate();
    final noLabel = required(label.text) != null,
        noDetails = required(details.text) != null;
    if (noLabel || noDetails) {
      setState(
        () => error = noLabel && noDetails
            ? tr('اكتب اسم العنوان، والشارع والعمارة والدور والشقة.')
            : noLabel
            ? tr('اكتب اسم العنوان.')
            : tr('اكتب الشارع والعمارة والدور والشقة.'),
      );
      return bring(noLabel ? labelKey : detailsKey);
    }
    await work(() async {
      if (real == null && !widget.samplePoints) {
        bring(placeKey);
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
    // One piece, not a lazy list: every field is checked and can be brought into view, and the map keeps its streets
    // while it is scrolled away.
    body: PageBody(
      children: [
        Form(
          key: form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              GroupTitle(key: placeKey, tr('المكان على الخريطة')),
              if (phonePlaceSupported) ...[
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
              if (showMap)
                SizedBox(
                  height: 260,
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(16),
                    child: Semantics(
                      label: tr('الخريطة'),
                      child: FlutterMap(
                        mapController: map,
                        options: MapOptions(
                          initialCenter: real ?? area ?? egypt,
                          initialZoom: real != null
                              ? 17
                              : (area != null ? 13 : 5),
                          // North stays up: nothing on the page turns the map back.
                          interactionOptions: const InteractionOptions(
                            flags:
                                InteractiveFlag.all & ~InteractiveFlag.rotate,
                          ),
                          onMapReady: () {
                            mapReady = true;
                            if (real == null && area != null && !touched) {
                              map.move(area!, 13);
                            }
                          },
                          onPositionChanged: (_, byHand) =>
                              touched = touched || byHand,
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
                                placePin(real!, label: tr('مكان العنوان')),
                              ],
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              if (far)
                Notice(
                  tr('المكان ده بعيد عن منطقة التوصيل بتاعتك ({area}).', {
                    'area': region!.name,
                  }),
                  tone: Tone.warning,
                  action: TextButton(
                    onPressed: busy ? null : backToArea,
                    child: Text(tr('ارجع لمنطقتي')),
                  ),
                )
              else if (real != null && rough != null)
                Notice(
                  tr(
                    'المكان تقريبي (ممكن يفرق {n} متر). دوس على الخريطة على باب البيت بالظبط.',
                    {'n': rough},
                  ),
                  tone: Tone.warning,
                )
              else if (real != null)
                Hint(
                  tr(
                    'المكان متحدد. لو مش مظبوط، دوس على الخريطة في المكان الصح.',
                  ),
                  icon: Icons.check_circle_outline,
                  tone: Tone.success,
                )
              else if (!widget.samplePoints && showMap)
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
                        onTap: busy
                            ? null
                            : () => setState(() => point = place),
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
                      onTap: busy
                          ? null
                          : () => setState(() {
                              label.text = name;
                              error = null;
                            }),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              TextFormField(
                key: labelKey,
                controller: label,
                onChanged: (_) => setState(() => error = null),
                maxLength: 40,
                buildCounter: lateCounter,
                textInputAction: TextInputAction.next,
                decoration: InputDecoration(
                  labelText: tr('اسم العنوان'),
                  hintText: tr('أو اكتب اسم تاني'),
                ),
                autovalidateMode: recheck,
                validator: required,
              ),
              const SizedBox(height: 12),
              TextFormField(
                key: detailsKey,
                controller: details,
                onChanged: (_) {
                  if (error != null) setState(() => error = null);
                },
                maxLength: 400,
                buildCounter: lateCounter,
                minLines: 3,
                maxLines: 6,
                decoration: InputDecoration(
                  labelText: tr('الشارع والعمارة والدور والشقة'),
                  helperText: tr('المندوب بيشوفه بعد ما يقبل الطلب بس.'),
                  hintText: tr('وعلامة مميزة لو في'),
                ),
                autovalidateMode: recheck,
                validator: required,
              ),
              if (widget.current case final current? when widget.removable)
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: TextButton.icon(
                    style: TextButton.styleFrom(
                      padding: const EdgeInsetsDirectional.only(end: 12),
                    ),
                    onPressed: busy
                        ? null
                        : () async {
                            final agreed = await agreeToRemove(
                              context,
                              current,
                            );
                            if (agreed && context.mounted) {
                              Navigator.pop(context, removeThisAddress);
                            }
                          },
                    icon: const Icon(Icons.delete_outline, size: 20),
                    label: Text(tr('امسح العنوان')),
                  ),
                ),
            ],
          ),
        ),
      ],
    ),
    // The answer to «حفظ» shows right over it, where the customer is looking.
    bottomNavigationBar: BottomBar(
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
  );
}
