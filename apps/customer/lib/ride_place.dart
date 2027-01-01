/// Choosing one place of a personal ride (docs/production/PERSONAL_RIDE.md), after the owner's words of 1 January 2027:
/// the customer writes the address and sees the places with that name while they write, or marks it on the map.
///
/// 1. The list: one field, and under it the saved addresses, the places of earlier rides and, while they write, the
///    streets and places of our own server (docs/production/PLACES.md).
/// 2. The map: the pin on what was chosen, its name, a few words for the Rider, and one button.
///
/// A place the customer rode to or saved needs no second look. A street does: its pin stands on its middle. What no list
/// knows stays in the customer's own words, with a pin they put themselves.
library;

import 'dart:async';

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/map/moving_marker.dart' show metersBetween;
import 'package:tayarak_api/map/place_pin.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork;
import 'customer_design.dart' show RoundIconButton;
import 'map_tiles.dart';
import 'phone_place.dart';
import 'ride_frame.dart';

/// [at] is in another town than the customer's area, where the service refuses the trip.
bool outOfTown(LatLng? center, LatLng at) =>
    center != null && const Distance()(center, at) > 50000;

/// What a found place is, as its icon and in a word.
(IconData, String?) placeKind(String kind) => switch (kind) {
  'STREET' => (Icons.signpost_outlined, tr('شارع')),
  'TOWN' => (Icons.location_city_outlined, tr('مدينة')),
  'VILLAGE' => (Icons.holiday_village_outlined, tr('قرية')),
  'AREA' => (Icons.map_outlined, tr('منطقة')),
  'STATION' => (Icons.directions_bus_outlined, tr('محطة')),
  'HEALTH' => (Icons.local_hospital_outlined, tr('مستشفى أو عيادة')),
  'PHARMACY' => (Icons.local_pharmacy_outlined, tr('صيدلية')),
  'SCHOOL' => (Icons.school_outlined, tr('مدرسة أو معهد')),
  'MOSQUE' => (Icons.mosque_outlined, tr('مسجد')),
  'CHURCH' => (Icons.church_outlined, tr('كنيسة')),
  'OFFICE' => (Icons.apartment_outlined, tr('مكتب أو مصلحة')),
  'BANK' => (Icons.account_balance_outlined, tr('بنك')),
  'FUEL' => (Icons.local_gas_station_outlined, tr('بنزينة')),
  'FOOD' => (Icons.restaurant_outlined, tr('أكل وشرب')),
  'SHOP' => (Icons.storefront_outlined, tr('محل')),
  'PARK' => (Icons.park_outlined, tr('نادي أو حديقة')),
  'HOTEL' => (Icons.hotel_outlined, tr('فندق')),
  _ => (Icons.place_outlined, null),
};

/// One spelling for the ways people type the same Arabic words.
String _plain(String text) => text
    .toLowerCase()
    .replaceAll(RegExp('[\u064b-\u065f\u0670\u0640]'), '')
    .replaceAll(RegExp('[\u0622\u0623\u0625]'), '\u0627')
    .replaceAll('\u0649', '\u064a')
    .replaceAll('\u0629', '\u0647');

class RidePointPicker extends StatefulWidget {
  const RidePointPicker({
    super.key,
    required this.api,
    required this.regionId,
    required this.isPickup,
    this.current,
    this.center,
    this.near,
    this.before = const [],
    this.showMap,
  });
  final TayarakApi api;
  final String regionId;
  final bool isPickup;
  final RidePoint? current;

  /// The middle of the customer's area.
  final LatLng? center;

  /// Where the ride starts, while its end is chosen: the map opens there, and distances count from it.
  final LatLng? near;

  /// The places of earlier rides, the newest first.
  final List<RidePoint> before;
  final bool? showMap;
  @override
  State<RidePointPicker> createState() => _RidePointPickerState();
}

class _RidePointPickerState extends State<RidePointPicker> with ApiWork {
  final query = TextEditingController(), note = TextEditingController();
  final field = FocusNode();

  /// The field changes its place on the page when the keyboard takes the height of a phone on its side. It has to stay the
  /// same field: a new one would close the keyboard, and the page would go back and forth.
  final fieldHome = GlobalKey();

  /// The list comes first where a place is asked for, and the map where one only has to be put right: where a ride
  /// starts is mostly where the phone is.
  late final bool listFirst = !widget.isPickup || widget.current == null;

  /// The list is open; otherwise the map with the place.
  late bool writing = listFirst;
  bool folded = false;

  LatLng? point;

  /// What [point] is called; null for a pin on a place without a name.
  String? name;

  /// The words for the Rider that came with [RidePointPicker.current]: they are about that place.
  String came = '';

  /// How far the pin may go from [nameAt] and still be at the place of that name. Null for the customer's own words,
  /// which go wherever they put the pin.
  double? nameReach;
  LatLng? nameAt;
  int nameAsked = 0;

  /// How many metres off the phone's own position may be, when it is too far off to be the place.
  int? rough;

  List<CustomerAddress> saved = [];

  // What was typed, and what the service found for it.
  Timer? wait;
  int asked = 0;
  String searched = '';
  List<FoundPlace> found = const [];
  bool looking = false, failed = false;

  bool get maps => widget.showMap ?? basemapEnabled;
  bool get far => point != null && outOfTown(widget.center, point!);
  String get title => widget.isPickup ? tr('نقطة الركوب') : tr('الوجهة');
  Color get color => widget.isPickup ? rideStart : rideEnd;
  IconData get icon =>
      widget.isPickup ? Icons.person_outline : Icons.outlined_flag;

  @override
  void initState() {
    super.initState();
    if (widget.current case final now?) {
      point = LatLng(now.latitude, now.longitude);
      if (now.text != RidePoint.pinOnly) {
        final (first, rest) = placeWords(now.text);
        name = first;
        note.text = came = rest ?? '';
        nameAt = point;
        nameReach = 25;
      }
    }
    WidgetsBinding.instance.addPostFrameCallback((_) => loadSaved());
  }

  @override
  void dispose() {
    wait?.cancel();
    query.dispose();
    note.dispose();
    field.dispose();
    super.dispose();
  }

  /// Saved addresses are a shortcut; without them the map and the phone's position still work.
  Future<void> loadSaved() async {
    try {
      final rows = await widget.api.addresses();
      if (mounted) setState(() => saved = rows);
    } catch (_) {}
  }

  // ---- Writing ----

  void typed(String text) {
    wait?.cancel();
    final words = text.trim();
    if (words.length < 2) {
      asked++;
      setState(() {
        found = const [];
        searched = '';
        looking = failed = false;
      });
      return;
    }
    setState(() => looking = true);
    // A quick writer is asked about once, not for every letter.
    wait = Timer(const Duration(milliseconds: 250), () => search(words));
  }

  /// Only the newest answer is shown, however slowly the older ones arrive.
  Future<void> search(String words) async {
    final mine = ++asked;
    final near = widget.near ?? point ?? widget.center;
    final answer = await widget.api.findPlaces(
      widget.regionId,
      words,
      near: near == null ? null : Coordinate(near.latitude, near.longitude),
    );
    if (!mounted || mine != asked) return;
    setState(() {
      looking = false;
      failed = answer == null;
      found = answer ?? const [];
      searched = words;
    });
  }

  void openList() {
    setState(() {
      writing = true;
      error = null;
    });
    query.selection = TextSelection(
      baseOffset: 0,
      extentOffset: query.text.length,
    );
    field.requestFocus();
  }

  void openMap() {
    field.unfocus();
    setState(() {
      writing = folded = false;
      error = null;
    });
  }

  /// A place the customer knows already: one press.
  void use(DeliveryPlace place) => Navigator.pop(
    context,
    RidePoint(place.text, place.latitude, place.longitude),
  );

  void useFound(FoundPlace place) {
    nameAsked++;
    point = nameAt = LatLng(place.latitude, place.longitude);
    name = place.name;
    nameReach = place.kind == 'STREET' ? 150 : 80;
    rough = null;
    note.clear();
    openMap();
  }

  /// Nobody knows the place by this name: the words are the customer's, and so is the pin.
  void useWords(String words) {
    nameAsked++;
    point = nameAt = nameReach = null;
    name = words;
    rough = null;
    note.clear();
    openMap();
  }

  // ---- The pin ----

  void mark(LatLng at, {int? rough}) {
    final stays =
        name != null &&
        (nameReach == null ||
            nameAt != null && metersBetween(nameAt!, at) <= nameReach!);
    nameAsked++;
    setState(() {
      point = at;
      this.rough = rough;
      error = null;
      if (!stays) {
        name = nameAt = nameReach = null;
        if (note.text == came) note.clear();
      }
    });
    if (!stays) callIt(at);
  }

  /// A pin is easier to trust with the name of what it stands on. Only what is really there: a street beside it, or a
  /// place at it.
  Future<void> callIt(LatLng at) async {
    final mine = ++nameAsked;
    final place = await widget.api.placeNear(
      widget.regionId,
      Coordinate(at.latitude, at.longitude),
    );
    if (!mounted || mine != nameAsked || place == null) return;
    if ((place.meters ?? 999) > (place.kind == 'STREET' ? 60 : 30)) return;
    setState(() {
      name = place.name;
      nameAt = at;
      nameReach = 0;
    });
  }

  /// One position, once, when the customer asks. The app never follows the customer.
  Future<void> here() => work(() async {
    final at = await phonePlace(
      refused: tr(
        'من غير إذن الموقع، حط الدبوس على الخريطة أو اختار عنوان محفوظ.',
      ),
    );
    if (!mounted) return;
    // The name of another place does not belong to this one. What the customer called it themselves does.
    nameAt = null;
    if (writing || nameReach != null) nameReach = 0;
    mark(at.at, rough: at.rough);
    if (writing) openMap();
  });

  void done() {
    final at = point;
    if (at == null) {
      setState(() => error = tr('دوس على الخريطة الأول وحدد المكان.'));
      return;
    }
    final said = plainMessage(note.text);
    final words = [?name, if (said.isNotEmpty) said].join('\u060c ');
    final now = widget.current;
    Navigator.pop(
      context,
      RidePoint(
        // The pin is the place; the words only help the Rider find it.
        words.isEmpty
            ? RidePoint.pinOnly
            // Looked at and left as it was: «البيت • شارع 1» keeps its own sign.
            : now != null && words == placeWordsJoined(now.text)
            ? now.text
            : words,
        at.latitude,
        at.longitude,
      ),
    );
  }

  static String placeWordsJoined(String text) {
    final (first, rest) = placeWords(text);
    return [first, ?rest].join('\u060c ');
  }

  // ---- The page ----

  @override
  Widget build(BuildContext context) => PopScope(
    // From the second view back is the first one.
    canPop: writing == listFirst,
    onPopInvokedWithResult: (left, _) {
      if (left || busy) return;
      writing ? openMap() : openList();
    },
    child: writing ? _list() : _place(),
  );

  Widget _list() {
    final words = query.text.trim();
    return Scaffold(
      backgroundColor: tayarakSurface,
      body: LayoutBuilder(
        builder: (context, size) {
          // A phone on its side has no room for a title over the keyboard.
          final low = size.maxHeight < 300;
          final input = _field();
          return Column(
            children: [
              if (low)
                SafeArea(
                  bottom: false,
                  child: Padding(
                    padding: const EdgeInsetsDirectional.fromSTEB(10, 6, 16, 4),
                    child: Row(
                      children: [
                        RoundIconButton(
                          icon: Icons.arrow_back,
                          tooltip: MaterialLocalizations.of(context)
                              .backButtonTooltip,
                          onPicture: true,
                          onPressed: () => Navigator.maybePop(context),
                        ),
                        const SizedBox(width: 8),
                        Expanded(child: input),
                      ],
                    ),
                  ),
                )
              else ...[
                RideHeader(title),
                _narrow(
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: input,
                  ),
                ),
              ],
              _narrow(
                SizedBox(
                  height: 10,
                  child: looking || busy
                      ? Padding(
                          padding: const EdgeInsets.fromLTRB(28, 4, 28, 3),
                          child: LinearProgressIndicator(
                            borderRadius: BorderRadius.circular(3),
                            semanticsLabel: tr('بندوّر على المكان'),
                          ),
                        )
                      : null,
                ),
              ),
              Expanded(
                child: _narrow(
                  ListView(
                    padding: EdgeInsets.fromLTRB(
                      8,
                      0,
                      8,
                      16 + MediaQuery.paddingOf(context).bottom,
                    ),
                    keyboardDismissBehavior:
                        ScrollViewKeyboardDismissBehavior.onDrag,
                    children: words.length < 2 ? _ready() : _found(words),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  static Widget _narrow(Widget child) => Center(
    heightFactor: 1,
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 640),
      child: child,
    ),
  );

  Widget _field() => Semantics(
    key: fieldHome,
    label: widget.isPickup ? tr('من فين؟') : tr('على فين؟'),
    child: TextField(
      key: const ValueKey('ride-place'),
      controller: query,
      focusNode: field,
      // Most rides start at the phone's own place, which is a press away; where they go is mostly written.
      autofocus: !widget.isPickup,
      maxLength: 120,
      buildCounter: lateCounter,
      textInputAction: TextInputAction.search,
      onChanged: typed,
      onSubmitted: (text) {
        wait?.cancel();
        if (text.trim().length > 1) search(text.trim());
      },
      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
      decoration: InputDecoration(
        hintText: tr('اكتب العنوان أو اسم المكان'),
        hintStyle: const TextStyle(
          color: tayarakMuted,
          fontSize: 15,
          fontWeight: FontWeight.w400,
        ),
        fillColor: tayarakCanvas,
        prefixIcon: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(12, 8, 10, 8),
          child: RideMark(icon, color, size: 34),
        ),
        prefixIconConstraints: const BoxConstraints(),
        suffixIcon: query.text.isEmpty
            ? null
            : IconButton(
                tooltip: tr('امسح الكتابة'),
                icon: const Icon(Icons.close, size: 20),
                onPressed: () {
                  query.clear();
                  typed('');
                  field.requestFocus();
                },
              ),
      ),
    ),
  );

  /// Before anything is written: what needs no writing.
  List<Widget> _ready() => [
    if (error != null)
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: stateNotice(),
      ),
    for (final mapRow in widget.isPickup ? [false, true] : [true, false])
      if (mapRow && maps)
        RidePlaceRow(
          icon: Icons.add_location_alt_outlined,
          color: tayarakDeepRed,
          fill: tayarakRedSoft,
          name: tr('حدد على الخريطة'),
          // Where the pin is now, to put it right.
          detail: point == null ? null : widget.current?.shown,
          onTap: busy ? null : openMap,
        )
      else if (!mapRow && phonePlaceSupported)
        RidePlaceRow(
          icon: Icons.my_location,
          color: successInk,
          fill: successSoft,
          name: tr('استخدم مكاني دلوقتي'),
          detail: tr('بنقراه لما تفتح المشوار أو تدوس هنا بس.'),
          onTap: busy ? null : here,
        ),
    if (!maps && !phonePlaceSupported && saved.isEmpty && widget.before.isEmpty)
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: Notice(
          tr('ضيف عنوان من «عناويني» الأول علشان تختاره هنا.'),
          tone: Tone.info,
        ),
      ),
    if (saved.isNotEmpty) ...[
      _group(tr('عناويني المحفوظة')),
      for (final address in saved) _known(address, Icons.bookmark_border),
    ],
    if (widget.before.isNotEmpty) ...[
      _group(tr('مشاويرك قبل كده')),
      for (final place in widget.before) _known(place, Icons.schedule),
    ],
  ];

  Widget _group(String words) => Padding(
    padding: const EdgeInsetsDirectional.fromSTEB(12, 8, 12, 0),
    child: GroupTitle(words, small: true),
  );

  Widget _known(DeliveryPlace place, IconData icon) {
    final (first, rest) = placeWords(
      place is RidePoint ? place.shown : place.text,
    );
    return RidePlaceRow(
      icon: icon,
      name: first,
      detail: rest,
      onTap: busy ? null : () => use(place),
    );
  }

  /// While they write: their own places, what the service found, and always their own words.
  List<Widget> _found(String words) {
    final parts = _plain(words).split(RegExp(r'\s+'));
    bool fits(DeliveryPlace place) {
      final text = _plain(place.text);
      return parts.every(text.contains);
    }

    final mine = [
      for (final address in saved)
        if (fits(address)) _known(address, Icons.bookmark_border),
      for (final place in widget.before)
        if (fits(place)) _known(place, Icons.schedule),
    ];
    return [
      ...mine.take(3),
      for (final place in found) _foundRow(place),
      if (!looking && found.isEmpty && searched.isNotEmpty)
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: failed
              ? Notice(
                  maps
                      ? tr('البحث مش متاح دلوقتي. حدد المكان على الخريطة.')
                      : tr('البحث مش متاح دلوقتي. جرّب كمان شوية.'),
                  tone: Tone.warning,
                )
              : mine.isEmpty
              ? Notice(
                  maps
                      ? tr(
                          'ملقيناش مكان بالاسم ده. حدده على الخريطة، والمندوب هيشوف اللي كتبته.',
                        )
                      : tr('ملقيناش مكان بالاسم ده. جرّب اسم الشارع.'),
                  tone: Tone.info,
                )
              : null,
        ),
      if (maps)
        RidePlaceRow(
          icon: Icons.edit_location_alt_outlined,
          color: tayarakDeepRed,
          fill: tayarakRedSoft,
          name: tr('استخدم «{words}»', {'words': words}),
          detail: tr('وحدد مكانه على الخريطة'),
          onTap: busy ? null : () => useWords(words),
        ),
      if (found.isNotEmpty)
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 14, 0),
          child: Text(
            // The licences of the open data ask for it.
            tr('أسماء الأماكن من {sources}', {
              'sources': '© OpenStreetMap, Overture Maps',
            }),
            style: const TextStyle(color: tayarakMuted, fontSize: 11),
          ),
        ),
    ];
  }

  Widget _foundRow(FoundPlace place) {
    final (icon, kind) = placeKind(place.kind);
    return RidePlaceRow(
      icon: icon,
      name: place.name,
      detail: [
        ?place.other,
        // «مسجد النور» says itself what it is.
        if (kind != null && !_plain(place.name).contains(_plain(kind))) kind,
        // From the pickup or the pin, never from the middle of the town, which is nobody's place.
        if (place.meters != null && (widget.near ?? point) != null)
          distanceText(place.meters!),
      ].map(isolate).join(' • '),
      onTap: busy ? null : () => useFound(place),
    );
  }

  Widget _place() {
    final about = [
      if (far)
        Notice(
          tr('المكان ده بعيد عن منطقتك. اختار مكان جوّه منطقة الخدمة.'),
          tone: Tone.warning,
        )
      else if (rough != null)
        Notice(
          tr(
            'المكان تقريبي (ممكن يفرق {n} متر). دوس على الخريطة في المكان بالظبط.',
            {'n': rough},
          ),
          tone: Tone.warning,
        ),
      const SizedBox(height: 6),
      TextField(
        key: const ValueKey('ride-place-note'),
        controller: note,
        maxLength: 120,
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
      const SizedBox(height: 4),
    ];
    final button = FilledButton(
      onPressed: busy ? null : done,
      child: Text(
        widget.isPickup ? tr('تأكيد نقطة الركوب') : tr('تأكيد الوجهة'),
      ),
    );
    if (!maps) {
      return Scaffold(
        appBar: AppBar(title: Text(title)),
        body: PageBody(children: [_heading(), ...about]),
        bottomNavigationBar: BottomBar(problem: error, child: button),
      );
    }
    return Scaffold(
      body: RideOverMap(
        title: title,
        notice: _fieldOverMap(),
        map: (covered) => _PointMap(
          at: point,
          start: widget.near ?? widget.center,
          close: widget.near != null,
          covered: covered,
          label: title,
          color: color,
          onTap: busy ? null : mark,
        ),
        heading: _heading(),
        folded: folded,
        onPull: (down) => setState(() => folded = down ?? !folded),
        button: phonePlaceSupported
            ? RoundIconButton(
                icon: Icons.my_location,
                tooltip: tr('استخدم مكاني دلوقتي'),
                onPicture: true,
                onPressed: busy ? null : here,
              )
            : null,
        foot: BottomBar(edge: false, problem: error, child: button),
        children: about,
      ),
    );
  }

  /// The way back to the list, where its field was.
  Widget _fieldOverMap() => Semantics(
    button: true,
    label: tr('اكتب العنوان أو اسم المكان'),
    excludeSemantics: true,
    onTap: busy ? null : openList,
    child: Material(
      color: tayarakSurface,
      elevation: 3,
      shadowColor: const Color(0x66000000),
      borderRadius: BorderRadius.circular(16),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: busy ? null : openList,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 50),
          child: Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 14, 6),
            child: Row(
              children: [
                const Icon(Icons.search, color: tayarakInk, size: 22),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    tr('اكتب العنوان أو اسم المكان'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: tayarakMuted, fontSize: 14.5),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );

  Widget _heading() {
    final placed = point != null;
    final (first, rest) = name == null ? (null, null) : placeWords(name!);
    return Semantics(
      liveRegion: true,
      child: Row(
        children: [
          RideMark(icon, color, size: 44),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  first ??
                      (placed
                          ? tr('المكان المحدد على الخريطة')
                          : widget.isPickup
                          ? tr('هتركب منين؟')
                          : tr('رايح فين؟')),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 17,
                    height: 1.4,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                Text(
                  rest ??
                      (!maps
                          ? tr('المكان متحدد.')
                          : placed
                          ? tr('لو مش مظبوط، دوس على الخريطة في المكان الصح.')
                          : tr('دوس على الخريطة في المكان بالظبط.')),
                  style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The map with one pin, which a tap moves.
class _PointMap extends StatefulWidget {
  const _PointMap({
    required this.at,
    required this.start,
    required this.close,
    required this.covered,
    required this.label,
    required this.color,
    required this.onTap,
  });
  final LatLng? at, start;

  /// [start] is a place of this trip, and not just the middle of the area.
  final bool close;
  final EdgeInsets covered;
  final String label;
  final Color color;
  final ValueChanged<LatLng>? onTap;
  @override
  State<_PointMap> createState() => _PointMapState();
}

class _PointMapState extends State<_PointMap> {
  final controller = MapController();
  bool ready = false;

  /// The customer moved the map or put the pin themselves: it stays where they look.
  bool held = false;
  LatLng? put;

  double get zoom => widget.at != null
      ? 17
      : widget.close
      ? 14.5
      : widget.start != null
      ? 13
      : 11;

  @override
  void didUpdateWidget(_PointMap old) {
    super.didUpdateWidget(old);
    final moved = widget.at != old.at;
    if (moved) held = widget.at != null && widget.at == put;
    if (moved && !held || !held && widget.covered != old.covered) show();
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  /// The place stands in the middle of what the page leaves of the map.
  void show() => WidgetsBinding.instance.addPostFrameCallback((_) {
    final at = widget.at ?? widget.start;
    if (!mounted || !ready || at == null) return;
    controller.move(
      at,
      zoom,
      // The pin stands over its place, so the place itself goes a little lower.
      offset: Offset(0, (widget.covered.top - widget.covered.bottom) / 2 + 18),
    );
  });

  @override
  Widget build(BuildContext context) => FlutterMap(
    mapController: controller,
    options: MapOptions(
      initialCenter:
          widget.at ?? widget.start ?? const LatLng(30.0444, 31.2357),
      initialZoom: zoom,
      // North stays up: nothing on the page turns the map back.
      interactionOptions: const InteractionOptions(
        flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
      ),
      onMapReady: () {
        ready = true;
        show();
      },
      onPositionChanged: (_, byHand) {
        if (byHand) held = true;
      },
      onTap: widget.onTap == null
          ? null
          : (_, at) {
              put = at;
              widget.onTap!(at);
            },
    ),
    children: [
      ...basemap(coveredFoot: widget.covered.bottom),
      if (widget.at case final at?)
        MarkerLayer(
          markers: [
            placePin(at, label: widget.label, color: widget.color, size: 48),
          ],
        ),
    ],
  );
}
