/// Personal ride (مشوار شخصي, docs/production/PERSONAL_RIDE.md): what the app says about a ride, the page that chooses one
/// point, and a ride in a list. Asking for a ride is ride_request.dart; following it is ride_follow.dart.
///
/// The fare is paid in cash to the Rider at the end. Nothing here invents a price, a position or an arrival time: what
/// the service does not send is shown as not known yet.
library;

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/place_pin.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork;
import 'map_tiles.dart';
import 'phone_place.dart';
import 'ride_follow.dart';
import 'ride_frame.dart';

export 'ride_follow.dart' show CustomerRideScreen, RideAgain;
export 'ride_frame.dart' show rideVehicleIcon, rideVehicleLabel;

/// What is happening with a ride, in the words of its page and of its bar on the home.
String rideStageText(String stage) => switch (stage) {
  'SEARCHING' => tr('بندوّر على أقرب مندوب'),
  'ASSIGNED' => tr('المندوب جايلك'),
  'ARRIVED' => tr('المندوب وصل ومستنيك'),
  'STARTED' => tr('في الطريق للوجهة'),
  'COMPLETED' => tr('وصلت بالسلامة'),
  _ => tr('المشوار اتلغى'),
};

/// Whole minutes, at least one.
String rideMinutes(int seconds) => tr('حوالي {time}', {
  'time': minutesText((seconds / 60).ceil().clamp(1, 9999)),
});

Map<String, String> get rideStageLabels => {
  'SEARCHING': tr('بندوّر على مندوب'),
  'ASSIGNED': tr('المندوب جايلك'),
  'ARRIVED': tr('المندوب وصل'),
  'STARTED': tr('في الطريق'),
  'COMPLETED': tr('المشوار خلص'),
  'CANCELLED': tr('المشوار اتلغى'),
};

Tone rideStageTone(String stage) => switch (stage) {
  'COMPLETED' => Tone.success,
  'CANCELLED' => Tone.neutral,
  'ARRIVED' => Tone.warning,
  _ => Tone.info,
};

// ---- Choosing one point -------------------------------------------------------------------------------------

/// [at] is in another town than the customer's area, where the service refuses the trip.
bool outOfTown(LatLng? center, LatLng at) =>
    center != null && const Distance()(center, at) > 50000;

class RidePointPicker extends StatefulWidget {
  const RidePointPicker({
    super.key,
    required this.api,
    required this.isPickup,
    this.current,
    this.center,
    this.near,
    this.showMap,
  });
  final TayarakApi api;
  final bool isPickup;
  final RidePoint? current;

  /// The middle of the customer's area.
  final LatLng? center;

  /// Where the ride starts, while its end is chosen: the map opens there.
  final LatLng? near;
  final bool? showMap;
  @override
  State<RidePointPicker> createState() => _RidePointPickerState();
}

class _RidePointPickerState extends State<RidePointPicker> with ApiWork {
  final map = MapController();

  late final words = TextEditingController(
    text: widget.current?.text == RidePoint.pinOnly
        ? null
        : widget.current?.text,
  );
  late LatLng? point = widget.current == null
      ? null
      : LatLng(widget.current!.latitude, widget.current!.longitude);

  /// How many metres off the phone's own position may be, when it is too far off to be the place.
  int? rough;
  List<CustomerAddress> saved = [];
  bool mapReady = false;

  bool get maps => widget.showMap ?? basemapEnabled;

  bool get far => point != null && outOfTown(widget.center, point!);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => loadSaved());
  }

  @override
  void dispose() {
    words.dispose();
    map.dispose();
    super.dispose();
  }

  /// Saved addresses are a shortcut; without them the map and the phone's position still work.
  Future<void> loadSaved() async {
    try {
      final rows = await widget.api.addresses();
      if (mounted) setState(() => saved = rows);
    } catch (_) {}
  }

  void show(LatLng at) {
    if (mapReady) map.move(at, 17);
  }

  /// Another place than the saved address that was chosen: its words do not describe it.
  void moveTo(LatLng at, {int? rough}) => setState(() {
    if (saved.any((address) => address.text == words.text)) words.clear();
    point = at;
    this.rough = rough;
    error = null;
  });

  /// One position, once, when the customer asks. The app never follows the customer.
  Future<void> here() => work(() async {
    final found = await phonePlace(
      refused: tr(
        'من غير إذن الموقع، حط الدبوس على الخريطة أو اختار عنوان محفوظ.',
      ),
    );
    if (!mounted) return;
    moveTo(found.at, rough: found.rough);
    show(found.at);
  });

  void useSaved(CustomerAddress address) {
    setState(() {
      point = LatLng(address.latitude, address.longitude);
      rough = null;
      words.text = address.text;
      error = null;
    });
    show(point!);
  }

  bool isAt(CustomerAddress address) =>
      point?.latitude == address.latitude &&
      point?.longitude == address.longitude;

  void done() {
    if (point == null) {
      setState(
        () => error = tr('حدد المكان على الخريطة أو اختار عنوان محفوظ.'),
      );
      return;
    }
    final said = plainMessage(words.text);
    Navigator.pop(
      context,
      RidePoint(
        // The pin is the place; the words only help the Rider find it.
        said.isEmpty ? RidePoint.pinOnly : said,
        point!.latitude,
        point!.longitude,
      ),
    );
  }

  Widget? get placeState => far
      ? Notice(
          tr('المكان ده بعيد عن منطقتك. اختار مكان جوّه منطقة الخدمة.'),
          tone: Tone.warning,
        )
      : rough != null
      ? Notice(
          tr(
            'المكان تقريبي (ممكن يفرق {n} متر). دوس على الخريطة في المكان بالظبط.',
            {'n': rough},
          ),
          tone: Tone.warning,
        )
      : point != null
      ? Hint(
          maps
              ? tr('المكان متحدد. لو مش مظبوط، دوس على الخريطة في المكان الصح.')
              : tr('المكان متحدد.'),
          icon: Icons.check_circle_outline,
          tone: Tone.success,
        )
      : maps
      ? Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text(
            tr('دوس على الخريطة في المكان بالظبط.'),
            style: const TextStyle(color: tayarakMuted, fontSize: 13),
          ),
        )
      : null;

  @override
  Widget build(BuildContext context) {
    final color = widget.isPickup ? rideStart : rideEnd;
    final name = widget.isPickup ? tr('نقطة الركوب') : tr('الوجهة');
    return Scaffold(
      appBar: AppBar(title: Text(name)),
      body: PageBody(
        children: [
          if (phonePlaceSupported) ...[
            // Most rides start where the customer stands.
            widget.isPickup
                ? FilledButton.icon(
                    onPressed: busy ? null : here,
                    icon: const Icon(Icons.my_location),
                    label: Text(tr('استخدم مكاني دلوقتي')),
                  )
                : OutlinedButton.icon(
                    onPressed: busy ? null : here,
                    icon: const Icon(Icons.my_location),
                    label: Text(tr('استخدم مكاني دلوقتي')),
                  ),
            const SizedBox(height: 6),
            Text(
              tr(
                'بنقرا موقعك لما تفتح صفحة المشوار أو تدوس هنا بس، ومش بنتابعه.',
              ),
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
          ],
          if (saved.isNotEmpty) ...[
            const SizedBox(height: 10),
            GroupTitle(tr('عناويني المحفوظة')),
            Wrap(
              spacing: 8,
              children: [
                for (final address in saved)
                  ChoicePill(
                    label: address.label,
                    icon: Icons.place_outlined,
                    selected: isAt(address),
                    onTap: busy ? null : () => useSaved(address),
                  ),
              ],
            ),
          ],
          if (maps) ...[
            const SizedBox(height: 10),
            SizedBox(
              height: 280,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: Semantics(
                  label: tr('الخريطة'),
                  child: FlutterMap(
                    mapController: map,
                    options: MapOptions(
                      initialCenter:
                          point ??
                          widget.near ??
                          widget.center ??
                          const LatLng(30.0444, 31.2357),
                      initialZoom: point != null
                          ? 17
                          : widget.near != null
                          ? 14.5
                          : (widget.center != null ? 13 : 11),
                      // North stays up: nothing on the page turns the map back.
                      interactionOptions: const InteractionOptions(
                        flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
                      ),
                      onMapReady: () => mapReady = true,
                      onTap: busy ? null : (_, at) => moveTo(at),
                    ),
                    children: [
                      ...basemap(),
                      if (point != null)
                        MarkerLayer(
                          markers: [
                            placePin(point!, label: name, color: color),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ],
          ?placeState,
          if (!maps && !phonePlaceSupported && saved.isEmpty)
            Notice(
              tr('ضيف عنوان من «عناويني» الأول علشان تختاره هنا.'),
              tone: Tone.info,
            ),
          const SizedBox(height: 12),
          TextField(
            controller: words,
            maxLength: 200,
            buildCounter: lateCounter,
            minLines: 1,
            maxLines: 3,
            decoration: InputDecoration(
              labelText: tr('وصف للمندوب (اختياري)'),
              hintText: widget.isPickup
                  ? tr('مثلاً: قدام الصيدلية، جنب البوابة')
                  : tr('مثلاً: اسم الشارع أو علامة مميزة'),
            ),
          ),
        ],
      ),
      // What is still missing shows right over the button, where the customer is looking.
      bottomNavigationBar: BottomBar(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            stateNotice(),
            FilledButton(
              onPressed: busy ? null : done,
              child: Text(
                widget.isPickup ? tr('تأكيد نقطة الركوب') : tr('تأكيد الوجهة'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ---- My rides -----------------------------------------------------------------------------------------------

/// One ride in a list: its state and fare, from and to, and when; a tap opens it.
class RideCard extends StatelessWidget {
  const RideCard({
    super.key,
    required this.api,
    required this.ride,
    required this.onBack,
    this.onAgain,
  });
  final TayarakApi api;
  final RideSummary ride;
  final RideAgain? onAgain;

  /// Called after the ride's page closes, to read the list again.
  final VoidCallback onBack;
  @override
  Widget build(BuildContext context) => Card(
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: () async {
        await Navigator.push<void>(
          context,
          MaterialPageRoute(
            builder: (_) =>
                CustomerRideScreen(api: api, rideId: ride.id, onAgain: onAgain),
          ),
        );
        if (context.mounted) onBack();
      },
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              runSpacing: 4,
              children: [
                StatusChip(
                  rideStageLabels[ride.stage] ?? ride.stage,
                  tone: rideStageTone(ride.stage),
                ),
                Text(
                  egp(ride.farePiasters),
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 16,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              tr('من: {place}', {'place': isolate(ride.pickup.shown)}),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            Text(
              tr('إلى: {place}', {'place': isolate(ride.destination.shown)}),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            if (ride.createdAt != null)
              Text(
                cairoMoment(ride.createdAt!),
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
          ],
        ),
      ),
    ),
  );
}
