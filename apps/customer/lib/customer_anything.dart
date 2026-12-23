import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork, sessionLost;
import 'customer_design.dart';
import 'customer_addresses.dart';
import 'map_tiles.dart';

// "اطلب أي حاجة" (docs/production/ANYTHING_ORDERS.md): write what you need, a Rider buys it and brings it, you pay the
// receipt and the delivery in cash. Shown only where the service opened it; elsewhere the shop list stays.

List<String> get _ideas => [
  tr('عيش'),
  tr('لبن'),
  tr('مياه معدنية'),
  tr('خضار'),
  tr('فاكهة'),
  tr('منظفات'),
  tr('أدوات مكتبية'),
];

/// Ready-made spending limits, in whole pounds.
const _limits = [100, 200, 500, 1000];

const _cardRadius = 20.0;

Widget _section(String title, {String? hint}) => Padding(
  padding: const EdgeInsets.only(top: 18, bottom: 8),
  child: Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        title,
        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
      ),
      if (hint != null)
        Text(hint, style: const TextStyle(color: tayarakMuted, fontSize: 13)),
    ],
  ),
);

/// The three steps, so the customer always knows where they are.
class _Steps extends StatelessWidget {
  const _Steps(this.current);
  final int current;
  @override
  Widget build(BuildContext context) {
    final names = [tr('محتاج إيه؟'), tr('فين وإزاي؟'), tr('المراجعة')];
    return Semantics(
      label: tr('خطوة {n} من 3: {name}', {
        'n': '${current + 1}',
        'name': names[current],
      }),
      excludeSemantics: true,
      child: Row(
        children: [
          for (var i = 0; i < names.length; i++)
            Expanded(
              child: Padding(
                padding: const EdgeInsetsDirectional.only(end: 6),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 250),
                      height: 5,
                      decoration: BoxDecoration(
                        color: i <= current ? tayarakRed : tayarakLine,
                        borderRadius: BorderRadius.circular(9),
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      names[i],
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: i == current
                            ? FontWeight.w800
                            : FontWeight.w500,
                        color: i == current ? tayarakInk : tayarakMuted,
                      ),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _Line {
  _Line([String text = '']) : field = TextEditingController(text: text);
  final TextEditingController field;
  int qty = 1;
}

/// Writes the request, picks where and how, shows the price, confirms. Pops the new request's id.
class AnythingRequestScreen extends StatefulWidget {
  const AnythingRequestScreen({super.key, required this.api, this.onShops});
  final TayarakApi api;

  /// Opens the shop list instead, where this service is not open.
  final VoidCallback? onShops;
  @override
  State<AnythingRequestScreen> createState() => _AnythingRequestScreenState();
}

class _AnythingRequestScreenState extends State<AnythingRequestScreen>
    with ApiWork {
  int step = 0;
  bool loading = true;
  String? regionId;
  Region? region;
  AnythingRegion? service;
  final lines = [_Line()];
  final storeName = TextEditingController(), notes = TextEditingController();
  final customLimit = TextEditingController();
  bool pinStore = false;
  LatLng? store;
  List<CustomerAddress>? places;
  CustomerAddress? place;
  String? vehicle;
  int limitPounds = 200;
  bool customLimitOn = false;
  AnythingOrder? quote;
  bool consent = false;

  /// One key per input: a retry after a lost answer is the same request.
  String? key, sent;
  final page = ScrollController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => start());
  }

  @override
  void dispose() {
    for (final l in lines) {
      l.field.dispose();
    }
    storeName.dispose();
    notes.dispose();
    customLimit.dispose();
    page.dispose();
    super.dispose();
  }

  Future<void> start() async {
    if (!loading) setState(() => loading = true);
    await work(() async {
      final regions = await widget.api.regions();
      var id = (await widget.api.cart()).regionId;
      id ??= regions.length == 1 ? regions.first.id : null;
      final status = id == null ? null : await widget.api.anythingRegion(id);
      final saved = await widget.api.addresses();
      if (!mounted) return;
      setState(() {
        regionId = id;
        region = regions.where((r) => r.id == id).firstOrNull;
        service = status;
        places = saved;
        place = saved.isEmpty ? null : saved.first;
        vehicle = status?.vehicles.firstOrNull?.$1;
        pinStore = status?.pinRequired ?? false;
        limitPounds = _limits.firstWhere(
          (l) => l * 100 <= maxLimit,
          orElse: () => maxLimit ~/ 100,
        );
      });
    });
    if (mounted) setState(() => loading = false);
  }

  int get maxLimit {
    final forVehicle = service?.vehicles
        .where((v) => v.$1 == vehicle)
        .firstOrNull
        ?.$2;
    return forVehicle ?? service?.maxGoodsPiasters ?? 0;
  }

  /// A vehicle with a lower limit brings the chosen amount down with it, so what is sent is always on the screen.
  void chooseVehicle(String type) => setState(() {
    vehicle = type;
    final most = maxLimit ~/ 100;
    limitPounds = _limits.lastWhere(
      (l) => l <= limitPounds && l <= most,
      orElse: () => math.min(limitPounds, most),
    );
    quote = null;
  });

  int? get limitPiasters {
    if (!customLimitOn) return limitPounds * 100;
    final value = int.tryParse(customLimit.text.trim());
    return value == null || value < 1 ? null : value * 100;
  }

  List<AnythingLine> get written => [
    for (final l in lines)
      if (plainMessage(l.field.text).isNotEmpty)
        AnythingLine(plainMessage(l.field.text), l.qty),
  ];

  bool get stepOneDone => written.isNotEmpty && (!pinStore || store != null);
  bool get stepTwoDone =>
      place != null &&
      vehicle != null &&
      limitPiasters != null &&
      limitPiasters! <= maxLimit;

  void changed() => setState(() => quote = null);

  void addLine([String text = '']) {
    if (lines.length >= 30) return;
    setState(() {
      if (text.isNotEmpty &&
          lines.length == 1 &&
          lines.first.field.text.isEmpty) {
        lines.first.field.text = text;
      } else {
        lines.add(_Line(text));
      }
      quote = null;
    });
  }

  void removeLine(int index) {
    setState(() {
      lines.removeAt(index).field.dispose();
      if (lines.isEmpty) lines.add(_Line());
      quote = null;
    });
  }

  Future<void> pin() async {
    final center =
        store ??
        (place == null ? null : LatLng(place!.latitude, place!.longitude)) ??
        (region?.centerLat == null
            ? null
            : LatLng(region!.centerLat!, region!.centerLng!));
    final point = await Navigator.push<LatLng>(
      context,
      MaterialPageRoute(builder: (_) => StorePinScreen(start: center)),
    );
    if (point != null && mounted) {
      setState(() {
        store = point;
        quote = null;
      });
    }
  }

  Future<void> addAddress() async {
    final saved = await Navigator.push<String>(
      context,
      MaterialPageRoute(builder: (_) => AddressForm(api: widget.api)),
    );
    if (saved == null || !mounted) return;
    await work(() async {
      final rows = await widget.api.addresses();
      if (!mounted) return;
      setState(() {
        places = rows;
        place = rows.where((r) => r.id == saved).firstOrNull ?? place;
        quote = null;
      });
    });
  }

  Future<void> price() async {
    await work(() async {
      final input = [
        written.map((l) => '${l.text}×${l.qty}').join('|'),
        storeName.text,
        notes.text,
        pinStore ? '${store?.latitude},${store?.longitude}' : '',
        place?.id,
        vehicle,
        limitPiasters,
      ].join('/');
      if (input != sent) key = mutationKey();
      sent = input;
      final name = plainMessage(storeName.text),
          note = plainMessage(notes.text);
      final value = await widget.api.anythingQuote(
        regionId: regionId!,
        lines: written,
        storeName: name.isEmpty ? null : name,
        storeLat: pinStore ? store?.latitude : null,
        storeLng: pinStore ? store?.longitude : null,
        notes: note.isEmpty ? null : note,
        destination: place!,
        vehicle: vehicle!,
        maxGoodsPiasters: limitPiasters!,
        key: key!,
      );
      // Answered: the next question is a new one even for the same list, since a price does not last.
      sent = null;
      confirmKey = null;
      if (!mounted) return;
      setState(() {
        quote = value;
        consent = false;
        step = 2;
      });
    });
    showError();
  }

  String? confirmKey;
  Future<void> confirm() async {
    final offered = quote!;
    var over = false;
    await work(() async {
      confirmKey ??= mutationKey();
      try {
        final order = await widget.api.anythingConfirm(offered, confirmKey!);
        if (mounted) Navigator.pop(context, order.id);
      } on ApiException catch (e) {
        if (e.known || (e.status != 404 && e.status != 409)) rethrow;
        over = true;
      }
    });
    if (over && mounted) {
      // This price ran out or changed: a new one is asked for, and the customer reviews it before confirming.
      await price();
      if (!mounted) return;
      setState(() {
        if (identical(quote, offered)) {
          quote = null;
          step = 1;
        } else {
          error = tr('السعر اتحدّث. راجعه وأكّد تاني.');
        }
      });
    }
    showError();
  }

  /// What went wrong is written at the top, and the page may be scrolled down to the button.
  void showError() {
    if (mounted && error != null && page.hasClients) page.jumpTo(0);
  }

  void back() => setState(() => step--);

  Widget unavailable() {
    final paused = service?.paused == true;
    return EmptyState(
      icon: Icons.shopping_basket_outlined,
      title: regionId == null
          ? tr('اختار منطقتك الأول')
          : paused
          ? tr('الطلبات الجديدة واقفة مؤقتًا في منطقتك')
          : tr('«اطلب أي حاجة» لسه مش متاحة في منطقتك'),
      message: regionId == null
          ? tr('افتح المحلات واختار منطقة التوصيل، وبعدين ارجع هنا.')
          : tr(
              'تقدر تطلب دلوقتي من المحلات المتاحة، وهنبلّغك أول ما الخدمة تتفعّل.',
            ),
      action: widget.onShops == null
          ? null
          : FilledButton.icon(
              onPressed: () {
                Navigator.pop(context);
                widget.onShops!();
              },
              icon: const Icon(Icons.storefront_outlined),
              label: Text(tr('تصفّح المحلات')),
            ),
    );
  }

  Widget intro() => Container(
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      color: tayarakCanvas,
      borderRadius: BorderRadius.circular(_cardRadius),
    ),
    child: Row(
      children: [
        const ExcludeSemantics(
          child: CircleAvatar(
            radius: 24,
            backgroundColor: Colors.white,
            child: Icon(Icons.shopping_basket_rounded, color: tayarakDeepRed),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            tr(
              'اكتب اللي محتاجه، ومندوب طيارك يشتريه ويجيبهولك. بتدفع تمن الفاتورة والتوصيل كاش لما يوصل.',
            ),
            style: const TextStyle(height: 1.45),
          ),
        ),
      ],
    ),
  );

  Widget lineCard(int index) {
    final l = lines[index];
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 6, 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            TextField(
              controller: l.field,
              maxLength: 200,
              textInputAction: TextInputAction.next,
              onChanged: (_) => changed(),
              decoration: InputDecoration(
                labelText: tr('حاجة {n}', {'n': '${index + 1}'}),
                hintText: tr('مثلاً: 2 كيلو طماطم'),
                counterText: '',
                filled: false,
                border: InputBorder.none,
              ),
            ),
            Row(
              children: [
                Flexible(
                  child: Text(
                    tr('العدد'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: tayarakMuted),
                  ),
                ),
                const SizedBox(width: 4),
                IconButton(
                  tooltip: tr('قلّل العدد'),
                  onPressed: l.qty <= 1
                      ? null
                      : () => setState(() {
                          l.qty--;
                          quote = null;
                        }),
                  icon: const Icon(Icons.remove_circle_outline),
                ),
                Semantics(
                  label: tr('العدد {n}', {'n': '${l.qty}'}),
                  excludeSemantics: true,
                  child: SizedBox(
                    width: 28,
                    child: Text(
                      '${l.qty}',
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
                IconButton(
                  tooltip: tr('زوّد العدد'),
                  onPressed: l.qty >= 99
                      ? null
                      : () => setState(() {
                          l.qty++;
                          quote = null;
                        }),
                  icon: const Icon(Icons.add_circle_outline),
                ),
                const Spacer(),
                IconButton(
                  tooltip: tr('امسح السطر ده'),
                  onPressed: () => removeLine(index),
                  icon: const Icon(Icons.delete_outline),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  List<Widget> stepOne() => [
    intro(),
    _section(
      tr('محتاج إيه؟'),
      hint: tr('كل حاجة في سطر، واكتب الماركة أو الحجم لو يفرق معاك.'),
    ),
    for (var i = 0; i < lines.length; i++) lineCard(i),
    Align(
      alignment: AlignmentDirectional.centerStart,
      child: TextButton.icon(
        onPressed: lines.length >= 30 ? null : () => addLine(),
        icon: const Icon(Icons.add),
        label: Text(tr('ضيف حاجة تانية')),
      ),
    ),
    Wrap(
      spacing: 8,
      runSpacing: 4,
      children: [
        for (final idea in _ideas)
          ActionChip(
            avatar: const Icon(Icons.add, size: 18),
            label: Text(idea),
            onPressed: () => addLine(idea),
          ),
      ],
    ),
    _section(tr('منين؟')),
    if (!(service?.pinRequired ?? true))
      Wrap(
        spacing: 8,
        children: [
          ChoiceChip(
            label: Text(tr('أي محل قريب')),
            selected: !pinStore,
            onSelected: (_) => setState(() {
              pinStore = false;
              quote = null;
            }),
          ),
          ChoiceChip(
            label: Text(tr('محل معيّن')),
            selected: pinStore,
            onSelected: (_) => setState(() {
              pinStore = true;
              quote = null;
            }),
          ),
        ],
      ),
    const SizedBox(height: 8),
    TextField(
      controller: storeName,
      maxLength: 120,
      onChanged: (_) => changed(),
      decoration: InputDecoration(
        labelText: tr('اسم المحل (اختياري)'),
        hintText: tr('مثلاً: سوبر ماركت الأمل'),
        prefixIcon: const Icon(Icons.storefront_outlined),
      ),
    ),
    if (pinStore) ...[
      if (store == null)
        OutlinedButton.icon(
          onPressed: basemapEnabled ? pin : null,
          icon: const Icon(Icons.add_location_alt_outlined),
          label: Text(tr('حدد المحل على الخريطة')),
        )
      else
        Notice(
          tr('المحل متحدد على الخريطة.'),
          tone: Tone.success,
          action: TextButton(onPressed: pin, child: Text(tr('غيّر المكان'))),
        ),
      if (!basemapEnabled)
        Notice(
          tr('الخريطة مش متاحة دلوقتي، فمش هينفع نحدد المحل.'),
          tone: Tone.warning,
        ),
      if (service?.pinRequired ?? false)
        Text(
          tr('التوصيل بيتحسب من المحل لعنوانك، علشان كده محتاجين مكان المحل.'),
          style: const TextStyle(color: tayarakMuted, fontSize: 13),
        ),
    ],
    _section(tr('ملاحظة للمندوب (اختياري)')),
    TextField(
      controller: notes,
      maxLength: 500,
      minLines: 2,
      maxLines: 4,
      onChanged: (_) => changed(),
      decoration: InputDecoration(
        hintText: tr('مثلاً: لو مفيش الماركة دي هات أي ماركة تانية'),
      ),
    ),
  ];

  List<Widget> stepTwo() => [
    _section(tr('هنوصّل فين؟')),
    if (places != null && places!.isEmpty)
      Notice(tr('ضيف عنوانك علشان نحسب التوصيل.'), tone: Tone.info),
    if (places != null && places!.isNotEmpty)
      Card(
        child: RadioGroup<String>(
          groupValue: place?.id,
          onChanged: (id) => setState(() {
            place = places!.firstWhere((p) => p.id == id);
            quote = null;
          }),
          child: Column(
            children: [
              for (final p in places!)
                RadioListTile<String>(
                  value: p.id,
                  title: Text(
                    p.label,
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    p.details,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
            ],
          ),
        ),
      ),
    Align(
      alignment: AlignmentDirectional.centerStart,
      child: TextButton.icon(
        onPressed: busy ? null : addAddress,
        icon: const Icon(Icons.add_location_alt_outlined),
        label: Text(tr('ضيف عنوان جديد')),
      ),
    ),
    _section(tr('المندوب يجي بإيه؟')),
    Wrap(
      spacing: 8,
      runSpacing: 4,
      children: [
        for (final v in service?.vehicles ?? <(String, int)>[])
          ChoiceChip(
            label: Text(liveVehicles[v.$1] ?? v.$1),
            selected: vehicle == v.$1,
            onSelected: (_) => chooseVehicle(v.$1),
          ),
      ],
    ),
    _section(
      tr('أقصى مبلغ للمشتريات'),
      hint: tr(
        'المندوب مش هيصرف أكتر من كده من غير ما يسألك. بتدفع اللي في الفاتورة بس.',
      ),
    ),
    Wrap(
      spacing: 8,
      runSpacing: 4,
      children: [
        // A region or vehicle may allow less than the smallest ready-made amount: that amount is then the one choice.
        for (final pounds in {
          if (!_limits.contains(limitPounds)) limitPounds,
          ..._limits.where((l) => l * 100 <= maxLimit),
        })
          ChoiceChip(
            label: Text(egp(pounds * 100)),
            selected: !customLimitOn && limitPounds == pounds,
            onSelected: (_) => setState(() {
              customLimitOn = false;
              limitPounds = pounds;
              quote = null;
            }),
          ),
        ChoiceChip(
          label: Text(tr('مبلغ تاني')),
          selected: customLimitOn,
          onSelected: (_) => setState(() {
            customLimitOn = true;
            quote = null;
          }),
        ),
      ],
    ),
    if (customLimitOn)
      Padding(
        padding: const EdgeInsets.only(top: 10),
        child: TextField(
          controller: customLimit,
          keyboardType: TextInputType.number,
          inputFormatters: [
            latinDigits,
            FilteringTextInputFormatter.digitsOnly,
          ],
          maxLength: 7,
          onChanged: (_) => changed(),
          decoration: InputDecoration(
            labelText: tr('المبلغ بالجنيه'),
            helperText: tr('لحد {max}', {'max': egp(maxLimit)}),
            errorText: limitPiasters != null && limitPiasters! > maxLimit
                ? tr('أكبر من المسموح ({max})', {'max': egp(maxLimit)})
                : null,
          ),
        ),
      ),
  ];

  Widget row(String label, String value, {bool strong = false}) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 5),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Text(
            label,
            style: TextStyle(
              fontWeight: strong ? FontWeight.w900 : FontWeight.w500,
              fontSize: strong ? 16.5 : 15,
            ),
          ),
        ),
        const SizedBox(width: 12),
        Flexible(
          child: Text(
            value,
            textAlign: TextAlign.end,
            style: TextStyle(
              fontWeight: strong ? FontWeight.w900 : FontWeight.w700,
              fontSize: strong ? 16.5 : 15,
            ),
          ),
        ),
      ],
    ),
  );

  List<Widget> stepThree() {
    final q = quote!;
    return [
      _section(tr('راجع طلبك')),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final l in q.lines)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Text('•  ${l.text}  ×${l.qty}'),
                ),
              const Divider(height: 22),
              Text(
                q.storeName ??
                    (q.storePinned
                        ? tr('المحل اللي حددته')
                        : tr('أي محل قريب')),
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
              Text(
                tr('لـ {place}', {'place': isolate(place?.label ?? '')}),
                style: const TextStyle(color: tayarakMuted),
              ),
            ],
          ),
        ),
      ),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              row(tr('التوصيل (سعر ثابت)'), egp(q.feePiasters)),
              row(
                tr('المشتريات'),
                tr('حسب الفاتورة، لحد {max}', {'max': egp(q.maxGoodsPiasters)}),
              ),
              const Divider(height: 18),
              row(tr('أقصى إجمالي'), egp(q.maxToPayPiasters), strong: true),
            ],
          ),
        ),
      ),
      Notice(
        tr(
          'مفيش دفع دلوقتي. المندوب بيصوّر الفاتورة، وبتدفعله تمنها والتوصيل كاش لما يوصل.',
        ),
        tone: Tone.info,
      ),
      if (q.quoteExpiresAt != null)
        Text(
          tr('السعر ده صالح لحد {time}.', {
            'time': cairoMoment(q.quoteExpiresAt!),
          }),
          style: const TextStyle(color: tayarakMuted, fontSize: 13),
        ),
      CheckboxListTile(
        value: consent,
        contentPadding: EdgeInsets.zero,
        controlAffinity: ListTileControlAffinity.leading,
        onChanged: busy ? null : (v) => setState(() => consent = v ?? false),
        title: Text(
          tr('طلبي مفيهوش أدوية ولا سجاير ولا كحوليات ولا أي حاجة ممنوعة.'),
        ),
      ),
    ];
  }

  Widget bottomBar() {
    final (label, action) = switch (step) {
      0 => (tr('التالي'), stepOneDone ? () => setState(() => step = 1) : null),
      1 => (tr('احسب سعر التوصيل'), stepTwoDone ? price : null),
      _ => (tr('أكّد الطلب'), consent ? confirm : null),
    };
    return SafeArea(
      top: false,
      child: Container(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
        decoration: const BoxDecoration(
          color: Colors.white,
          border: Border(top: BorderSide(color: tayarakLine)),
        ),
        child: Row(
          children: [
            if (step > 0) ...[
              OutlinedButton(
                onPressed: busy ? null : back,
                child: Text(tr('رجوع')),
              ),
              const SizedBox(width: 10),
            ],
            Expanded(
              child: FilledButton(
                onPressed: busy || action == null ? null : action,
                child: Text(label),
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final ready =
        !loading && service != null && service!.usable && regionId != null;
    // The first read failed: nothing to write on yet, only a way to try again.
    final failed = !loading && service == null && error != null;
    return PopScope(
      // The phone's back button goes one step back, like «رجوع»; only the first step leaves the page.
      canPop: step == 0,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && !busy) back();
      },
      child: Scaffold(
        appBar: AppBar(title: Text(tr('اطلب أي حاجة'))),
        bottomNavigationBar: ready ? OwnsFoot(child: bottomBar()) : null,
        body: !widget.api.authenticated
            ? sessionLost(context)
            : PageBody(
                controller: page,
                children: [
                  if (ready) ...[_Steps(step), const SizedBox(height: 10)],
                  if (failed)
                    ErrorState(message: error!, onRetry: start)
                  else
                    stateNotice(),
                  if (!loading && !ready && error == null) unavailable(),
                  if (ready)
                    ...switch (step) {
                      0 => stepOne(),
                      1 => stepTwo(),
                      _ => quote == null ? stepTwo() : stepThree(),
                    },
                  const SizedBox(height: 24),
                ],
              ),
      ),
    );
  }
}

/// A pin on the map for the shop. Pops the point.
class StorePinScreen extends StatefulWidget {
  const StorePinScreen({super.key, this.start});
  final LatLng? start;
  @override
  State<StorePinScreen> createState() => _StorePinScreenState();
}

class _StorePinScreenState extends State<StorePinScreen> {
  late LatLng? point = widget.start;
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('مكان المحل'))),
    bottomNavigationBar: SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: FilledButton(
          onPressed: point == null ? null : () => Navigator.pop(context, point),
          child: Text(tr('ده مكان المحل')),
        ),
      ),
    ),
    body: Column(
      children: [
        const OwnsFoot(),
        Padding(
          padding: const EdgeInsets.all(16),
          child: Text(tr('دوس على الخريطة مكان المحل بالظبط.')),
        ),
        Expanded(
          child: FlutterMap(
            options: MapOptions(
              initialCenter: point ?? const LatLng(30.0444, 31.2357),
              initialZoom: point == null ? 12 : 16,
              onTap: (_, p) => setState(() => point = p),
            ),
            children: [
              ...basemap(),
              if (point != null)
                MarkerLayer(
                  markers: [
                    Marker(
                      point: point!,
                      width: 44,
                      height: 44,
                      child: Icon(
                        Icons.storefront,
                        size: 40,
                        color: tayarakRed,
                        semanticLabel: tr('مكان المحل'),
                      ),
                    ),
                  ],
                ),
            ],
          ),
        ),
      ],
    ),
  );
}

Tone anythingTone(String status) => _tone(status);
Tone _tone(String status) => switch (status) {
  'DELIVERED' => Tone.success,
  'CANCELLED' => Tone.neutral,
  'DISPUTED' => Tone.danger,
  'OPEN' || 'QUOTED' => Tone.warning,
  _ => Tone.info,
};

/// What happens next, in one sentence.
String _explain(AnythingOrder o) => switch (o.status) {
  'OPEN' => tr('بندوّر على مندوب قريب يشتري طلبك.'),
  'ACCEPTED' =>
    o.requestedGoodsPiasters != null
        ? tr('المندوب محتاج ردّك علشان يكمّل.')
        : tr('{name} بيشتري طلبك دلوقتي.', {
            'name': isolate(o.riderName ?? tr('المندوب')),
          }),
  'PURCHASED' => tr('اتشرى، والمندوب جاي في الطريق. جهّز {amount}.', {
    'amount': egp(o.toPayPiasters ?? 0),
  }),
  'DELIVERED' => tr('اتسلّم. شكرًا إنك طلبت من طيارك.'),
  'DISPUTED' => tr('بلّغتنا بمشكلة، وخدمة العملاء بتراجعها.'),
  'CANCELLED' =>
    o.cancelledBy == 'RESTRICTED'
        ? tr('اتلغى لأن الطلب فيه حاجة مش بنشتريها.')
        : tr('الطلب ده اتلغى.'),
  _ => '',
};

/// Why staff cancelled it, as they wrote it for the customer. A refused purchase is closed with the service's own
/// words, which are not a message to the customer.
String? _staffReason(AnythingOrder o) {
  final reason = o.cancelReason?.trim() ?? '';
  return o.status != 'CANCELLED' ||
          o.cancelledBy != 'STAFF' ||
          reason.isEmpty ||
          reason.startsWith('Customer refused the bought goods')
      ? null
      : reason;
}

class _Progress extends StatelessWidget {
  const _Progress(this.status);
  final String status;
  @override
  Widget build(BuildContext context) {
    final names = [tr('اتأكد'), tr('مندوب قبل'), tr('اتشرى'), tr('اتسلم')];
    final at = switch (status) {
      'OPEN' => 0,
      'ACCEPTED' => 1,
      'PURCHASED' => 2,
      'DELIVERED' || 'DISPUTED' => 3,
      _ => -1,
    };
    if (at < 0) return const SizedBox.shrink();
    return Semantics(
      label: tr('المرحلة: {name}', {'name': names[at]}),
      excludeSemantics: true,
      child: StepBars(steps: names, done: at + 1),
    );
  }
}

/// One request: where it is, what it costs, the receipt, and the customer's answers.
class AnythingOrderScreen extends StatefulWidget {
  const AnythingOrderScreen({super.key, required this.api, required this.id});
  final TayarakApi api;
  final String id;
  @override
  State<AnythingOrderScreen> createState() => _AnythingOrderScreenState();
}

class _AnythingOrderScreenState extends State<AnythingOrderScreen>
    with ApiWork {
  AnythingOrder? order;
  Uint8List? photo;
  final Map<String, String> keys = {};
  String keyFor(String action) => keys[action] ??= mutationKey();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    keepFresh(quiet);
  }

  Future<void> load() => work(read);
  Future<void> quiet() async {
    if (order?.finished ?? false) return;
    try {
      await read();
    } on ApiException catch (_) {}
  }

  Future<void> read() async {
    final value = await widget.api.anythingOrder(widget.id);
    if (mounted) setState(() => order = value);
  }

  Future<String?> ask(String title, String hint, {bool required = true}) {
    final field = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: TextField(
          controller: field,
          autofocus: true,
          maxLength: 500,
          decoration: InputDecoration(hintText: hint),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(tr('رجوع')),
          ),
          FilledButton(
            onPressed: () {
              final value = plainMessage(field.text);
              if (required && value.isEmpty) return;
              Navigator.pop(context, value);
            },
            child: Text(tr('إرسال')),
          ),
        ],
      ),
    );
  }

  Future<void> cancel() async {
    final o = order!;
    final reason = await ask(
      o.needsSupportToCancel ? tr('نكلّم خدمة العملاء؟') : tr('تلغي الطلب؟'),
      o.needsSupportToCancel
          ? tr('المندوب اشترى الحاجات بالفعل. قولنا السبب وهنتابع معاك.')
          : tr('السبب (اختياري يساعدنا)'),
      required: o.needsSupportToCancel,
    );
    if (reason == null) return;
    await work(() async {
      final support = await widget.api.anythingCancel(
        o.id,
        reason.isEmpty ? tr('العميل لغى الطلب') : reason,
        keyFor('cancel'),
      );
      keys.remove('cancel');
      await read();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              support
                  ? tr('بعتنا طلبك لخدمة العملاء، وهيتواصلوا معاك.')
                  : tr('الطلب اتلغى.'),
            ),
          ),
        );
      }
    });
  }

  Future<void> budget(bool approve) => work(() async {
    final value = await widget.api.anythingAnswerBudget(
      order!.id,
      approve: approve,
      key: keyFor('budget:${order!.version}:$approve'),
    );
    if (mounted) setState(() => order = value);
  });

  Future<void> received(bool ok) async {
    String? note;
    if (!ok) {
      note = await ask(
        tr('إيه المشكلة؟'),
        tr('مثلاً: ناقص حاجة أو حاجة بايظة'),
      );
      if (note == null) return;
    }
    await work(() async {
      await widget.api.anythingReceipt(
        order!.id,
        confirmed: ok,
        note: note,
        key: keyFor('receipt:$ok'),
      );
      await read();
    });
  }

  Future<void> showPhoto() => work(() async {
    photo ??= Uint8List.fromList(
      await widget.api.anythingReceiptImage(order!.id),
    );
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (context) => Dialog(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: Text(
                tr('صورة الفاتورة'),
                style: const TextStyle(fontWeight: FontWeight.w800),
              ),
            ),
            Flexible(
              child: InteractiveViewer(
                child: Image.memory(photo!, semanticLabel: tr('صورة الفاتورة')),
              ),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(tr('قفل')),
            ),
          ],
        ),
      ),
    );
  });

  Widget money(AnythingOrder o) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _pair(tr('التوصيل'), egp(o.feePiasters)),
          _pair(
            tr('المشتريات'),
            o.receiptPiasters == null
                ? tr('لحد {max}', {'max': egp(o.maxGoodsPiasters)})
                : egp(o.receiptPiasters!),
          ),
          const Divider(height: 18),
          _pair(
            o.toPayPiasters == null ? tr('أقصى إجمالي') : tr('هتدفع كاش'),
            egp(o.toPayPiasters ?? o.maxToPayPiasters),
            strong: true,
          ),
          if (o.hasReceiptImage && o.receiptImageDeletedAt != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                tr(
                  'صورة الفاتورة اتمسحت بعد انتهاء مدة حفظها. المبلغ متسجل زي ما هو.',
                ),
                style: const TextStyle(color: tayarakMuted),
              ),
            )
          else if (o.hasReceiptImage)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: OutlinedButton.icon(
                onPressed: busy ? null : showPhoto,
                icon: const Icon(Icons.receipt_long_outlined),
                label: Text(tr('شوف صورة الفاتورة')),
              ),
            ),
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final o = order;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('طلب أي حاجة')),
        actions: [
          IconButton(
            tooltip: tr('تحديث'),
            onPressed: busy ? null : load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: !widget.api.authenticated
          ? sessionLost(context)
          : PageBody(
              onRefresh: load,
              children: [
                stateNotice(),
                if (o != null) ...[
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Wrap(
                            spacing: 8,
                            runSpacing: 6,
                            alignment: WrapAlignment.spaceBetween,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              StatusChip(o.statusLabel, tone: _tone(o.status)),
                              Text(
                                tr('رقم {code}', {'code': o.code}),
                                style: const TextStyle(color: tayarakMuted),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Text(
                            _explain(o),
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          if (_staffReason(o) case final reason?)
                            Padding(
                              padding: const EdgeInsets.only(top: 6),
                              child: Text(
                                tr('السبب: {reason}', {
                                  'reason': isolate(reason),
                                }),
                                style: const TextStyle(color: tayarakMuted),
                              ),
                            ),
                          const SizedBox(height: 16),
                          _Progress(o.status),
                        ],
                      ),
                    ),
                  ),
                  if (const ['ACCEPTED', 'PURCHASED'].contains(o.status))
                    LinkRow(
                      icon: Icons.delivery_dining,
                      title: tr('تابع المندوب'),
                      subtitle: tr('شوف مكان المندوب وإمتى هيوصل'),
                      onTap: () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => OrderTrackingScreen(
                            api: widget.api,
                            orderId: o.id,
                            anything: true,
                          ),
                        ),
                      ),
                    ),
                  if (o.canAnswerBudget)
                    Notice(
                      tr('المندوب محتاج يصرف لحد {amount} بدل {max}.', {
                        'amount': egp(o.requestedGoodsPiasters!),
                        'max': egp(o.maxGoodsPiasters),
                      }),
                      tone: Tone.warning,
                      action: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (o.requestedNote != null)
                            Text(
                              tr('ملاحظته: {note}', {
                                'note': isolate(o.requestedNote!),
                              }),
                            ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: [
                              FilledButton(
                                onPressed: busy ? null : () => budget(true),
                                child: Text(tr('موافق')),
                              ),
                              OutlinedButton(
                                onPressed: busy ? null : () => budget(false),
                                child: Text(tr('لأ، خليه في الحد')),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  // Messages with the Rider, from acceptance until a day after the end.
                  if (o.canChat)
                    AnythingChatTile(
                      key: ValueKey('anything-chat-${o.id}'),
                      api: widget.api,
                      orderId: o.id,
                      code: o.code,
                    ),
                  money(o),
                  _section(tr('الطلب')),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Column(
                        children: [
                          for (final l in o.lines)
                            ListTile(
                              dense: true,
                              leading: Icon(
                                l.unavailable
                                    ? Icons.remove_shopping_cart_outlined
                                    : Icons.check_circle_outline,
                                color: l.unavailable
                                    ? tayarakMuted
                                    : tayarakRed,
                              ),
                              title: Text(
                                '${l.text}  ×${l.qty}',
                                style: TextStyle(
                                  decoration: l.unavailable
                                      ? TextDecoration.lineThrough
                                      : null,
                                ),
                              ),
                              subtitle: l.unavailable
                                  ? Text(tr('المندوب ملقاهاش'))
                                  : null,
                            ),
                        ],
                      ),
                    ),
                  ),
                  _InfoTile(
                    icon: Icons.storefront_outlined,
                    title:
                        o.storeName ??
                        (o.storePinned
                            ? tr('المحل اللي حددته')
                            : tr('أي محل قريب')),
                    subtitle: o.notes,
                  ),
                  _InfoTile(icon: Icons.place_outlined, title: o.destination),
                  if (o.canAnswerReceipt) ...[
                    _section(tr('الطلب وصلك؟')),
                    FilledButton(
                      onPressed: busy ? null : () => received(true),
                      child: Text(tr('استلمت طلبي')),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton(
                      onPressed: busy ? null : () => received(false),
                      child: Text(tr('في مشكلة')),
                    ),
                  ],
                  if (const ['DELIVERED', 'DISPUTED'].contains(o.status))
                    LinkRow(
                      icon: Icons.star_rate_rounded,
                      title: tr('قيّم المندوب'),
                      subtitle: tr('قولنا رأيك في المندوب اللي جابلك طلبك'),
                      onTap: () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => ReviewOrderScreen(
                            api: widget.api,
                            orderId: o.id,
                            anything: true,
                          ),
                        ),
                      ),
                    ),
                  if (o.canCancel || o.needsSupportToCancel) ...[
                    const SizedBox(height: 16),
                    TextButton.icon(
                      onPressed: busy ? null : cancel,
                      icon: Icon(
                        o.needsSupportToCancel
                            ? Icons.support_agent_outlined
                            : Icons.cancel_outlined,
                      ),
                      label: Text(
                        o.needsSupportToCancel
                            ? tr('اطلب إلغاء من خدمة العملاء')
                            : tr('إلغاء الطلب'),
                      ),
                    ),
                  ],
                  if (o.finished)
                    LinkRow(
                      icon: Icons.support_agent_outlined,
                      title: tr('محتاج مساعدة؟'),
                      subtitle: tr('كلّم خدمة العملاء'),
                      onTap: () => Navigator.push(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => SupportScreen(api: widget.api),
                        ),
                      ),
                    ),
                ],
              ],
            ),
    );
  }
}

/// A label and an amount on one line, or the amount under the label when large text does not fit.
Widget _pair(String label, String value, {bool strong = false}) {
  final style = TextStyle(
    fontWeight: strong ? FontWeight.w900 : FontWeight.w600,
    fontSize: strong ? 17 : 15,
  );
  return Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: SizedBox(
      width: double.infinity,
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        spacing: 12,
        children: [
          Text(label, style: style),
          Text(value, style: style),
        ],
      ),
    ),
  );
}

/// A compact card for lists.
class AnythingOrderCard extends StatelessWidget {
  const AnythingOrderCard({
    super.key,
    required this.order,
    required this.onTap,
  });
  final AnythingOrder order;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final first = order.lines.first.text, more = order.lines.length - 1;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              const ExcludeSemantics(
                child: CircleAvatar(
                  backgroundColor: tayarakTint,
                  child: Icon(
                    Icons.shopping_basket_outlined,
                    color: tayarakMuted,
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      more > 0
                          ? tr('{first} و{n} حاجات تانية', {
                              'first': isolate(first),
                              'n': '$more',
                            })
                          : first,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 6),
                    StatusChip(order.statusLabel, tone: _tone(order.status)),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right, color: tayarakMuted),
            ],
          ),
        ),
      ),
    );
  }
}

/// Every request of the customer, newest first.
class AnythingOrdersScreen extends StatefulWidget {
  const AnythingOrdersScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<AnythingOrdersScreen> createState() => _AnythingOrdersScreenState();
}

class _AnythingOrdersScreenState extends State<AnythingOrdersScreen>
    with ApiWork {
  List<AnythingOrder>? rows;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    keepFresh(quiet);
  }

  Future<void> load() => work(() async {
    final value = await widget.api.anythingOrders();
    if (mounted) setState(() => rows = value);
  });
  Future<void> quiet() async {
    try {
      final value = await widget.api.anythingOrders();
      if (mounted) setState(() => rows = value);
    } on ApiException catch (_) {}
  }

  Future<void> open(String id) async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => AnythingOrderScreen(api: widget.api, id: id),
      ),
    );
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(tr('طلبات «اطلب أي حاجة»'))),
    body: !widget.api.authenticated
        ? sessionLost(context)
        : PageBody(
            onRefresh: load,
            children: [
              stateNotice(),
              if (rows != null && rows!.isEmpty)
                EmptyState(
                  icon: Icons.shopping_basket_outlined,
                  title: tr('لسه مطلبتش حاجة'),
                  message: tr('اكتب اللي محتاجه من الرئيسية، ومندوب يجيبهولك.'),
                ),
              for (final o in rows ?? <AnythingOrder>[])
                AnythingOrderCard(order: o, onTap: () => open(o.id)),
            ],
          ),
  );
}

/// The open requests at the top of «طلباتي»; nothing when there are none or the service is closed.
class AnythingOrdersStrip extends StatefulWidget {
  const AnythingOrdersStrip({super.key, required this.api});
  final TayarakApi api;
  @override
  State<AnythingOrdersStrip> createState() => _AnythingOrdersStripState();
}

class _AnythingOrdersStripState extends State<AnythingOrdersStrip> {
  List<AnythingOrder> rows = [];
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final value = await widget.api.anythingOrders();
      if (mounted) setState(() => rows = value);
    } on ApiException catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty) return const SizedBox.shrink();
    final active = rows.where((o) => !o.finished).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final o in active.take(3))
          AnythingOrderCard(
            order: o,
            onTap: () async {
              await Navigator.push<void>(
                context,
                MaterialPageRoute(
                  builder: (_) =>
                      AnythingOrderScreen(api: widget.api, id: o.id),
                ),
              );
              await load();
            },
          ),
        LinkRow(
          icon: Icons.shopping_basket_outlined,
          title: tr('طلبات «اطلب أي حاجة»'),
          subtitle: tr('{n} طلب', {'n': '${rows.length}'}),
          onTap: () => Navigator.push<void>(
            context,
            MaterialPageRoute(
              builder: (_) => AnythingOrdersScreen(api: widget.api),
            ),
          ),
        ),
        const SizedBox(height: 8),
      ],
    );
  }
}

/// From the home tile: the request screen, then the new request.
Future<void> openAnything(
  BuildContext context,
  TayarakApi api, {
  VoidCallback? onShops,
}) async {
  final id = await Navigator.push<String>(
    context,
    MaterialPageRoute(
      builder: (_) => AnythingRequestScreen(api: api, onShops: onShops),
    ),
  );
  if (id == null || !context.mounted) return;
  await Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => AnythingOrderScreen(api: api, id: id),
    ),
  );
}

/// A fact the customer reads, not a link: full contrast, no arrow.
class _InfoTile extends StatelessWidget {
  const _InfoTile({required this.icon, required this.title, this.subtitle});
  final IconData icon;
  final String title;
  final String? subtitle;
  @override
  Widget build(BuildContext context) => Card(
    child: ListTile(
      minTileHeight: 64,
      leading: DecoratedBox(
        decoration: BoxDecoration(
          color: tayarakTint,
          borderRadius: BorderRadius.circular(14),
        ),
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Icon(icon, color: tayarakMuted),
        ),
      ),
      title: Text(
        title,
        style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700),
      ),
      subtitle: subtitle == null
          ? null
          : Text(
              subtitle!,
              style: const TextStyle(color: tayarakMuted, fontSize: 13),
            ),
    ),
  );
}
