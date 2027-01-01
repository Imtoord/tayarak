/// Parcel delivery for the sender (docs/production/PARCELS.md): the parcel hub, sending in three steps, and one
/// parcel with its handover code. Shown only where the service opened parcels.
library;

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'chat_screen.dart';
import 'keep_fresh.dart';
import 'l10n.dart';
import 'support_screen.dart';
import 'tayarak_api.dart';
import 'tracking_screen.dart';
import 'ui.dart';
import 'vehicle_choice.dart';

/// Opens the customer's form for a new saved address; returns its id, or null when nothing was saved.
typedef AddAddress = Future<String?> Function(BuildContext context);

/// Asks the sender for one JPEG (camera or gallery); null when they gave up. The customer app provides it.
typedef ParcelPhotoPicker = Future<List<int>?> Function(BuildContext context);

mixin _ParcelWork<T extends StatefulWidget> on State<T> {
  bool busy = false;
  String? error;

  /// One key per pending action: a retry after an unknown result is the same request, never a second parcel.
  final Map<String, String> _keys = {};
  String keyFor(String action) => _keys[action] ??= mutationKey();
  void done(String action) => _keys.remove(action);

  Future<void> work(Future<void> Function() action) async {
    if (!mounted || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  List<Widget> notices() => [
    if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
    if (error != null) Notice(error!),
  ];
}

/// The region where the customer may send a parcel: their cart's region first, then any other open one.
/// Returns a closed availability when no region is open; a read that failed is an error, not «closed».
Future<ParcelAvailability> findParcelRegion(TayarakApi api) async {
  final preferred = (await api.cart()).regionId;
  final ids = <String>[?preferred];
  for (final region in await api.regions()) {
    if (!ids.contains(region.id)) ids.add(region.id);
  }
  ParcelAvailability? first;
  for (final id in ids.take(10)) {
    final found = await api.parcelAvailability(id);
    first ??= found;
    if (found.open) return found;
  }
  return first ?? ParcelAvailability.closed(preferred ?? '');
}

Widget _sectionTitle(String text) =>
    Padding(padding: const EdgeInsets.only(top: 10), child: GroupTitle(text));

/// A fact of a parcel: what it is at the start, its value at the end.
Widget _fact(String label, String value) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 4),
  child: LayoutBuilder(
    builder: (context, box) => Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ConstrainedBox(
          constraints: BoxConstraints(maxWidth: box.maxWidth * 0.42),
          child: Text(
            label,
            style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            value,
            textAlign: TextAlign.end,
            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
          ),
        ),
      ],
    ),
  ),
);

/// The sending rules in one sheet: what may not be sent, the limits, and what happens if something goes wrong.
Future<void> showParcelRules(BuildContext context, ParcelPolicy policy) =>
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * .85,
          ),
          child: ParcelRules(policy: policy),
        ),
      ),
    );

class ParcelRules extends StatelessWidget {
  const ParcelRules({super.key, required this.policy});
  final ParcelPolicy policy;
  @override
  Widget build(BuildContext context) {
    Widget rule(IconData icon, String title, String body) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          PicBox(
            icon: icon,
            size: 40,
            radius: 12,
            fill: tayarakCanvas,
            color: tayarakInk,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                Text(
                  body,
                  style: const TextStyle(
                    color: tayarakMuted,
                    fontSize: 13,
                    height: 1.6,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
    String kilos(int grams) => tr('{n} كيلو', {'n': grams ~/ 1000});
    return ListView(
      shrinkWrap: true,
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
      children: [
        Semantics(
          header: true,
          child: Text(
            tr('شروط إرسال الطرد'),
            style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800),
          ),
        ),
        _sectionTitle(tr('ممنوع تبعت')),
        for (final key in policy.prohibited)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 5),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Padding(
                  padding: EdgeInsets.only(top: 2),
                  child: Icon(Icons.block, color: tayarakDeepRed, size: 20),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    parcelProhibitedLabels[key]!,
                    style: const TextStyle(fontSize: 14),
                  ),
                ),
              ],
            ),
          ),
        const Divider(height: 20),
        _sectionTitle(tr('الحدود')),
        rule(
          Icons.sell_outlined,
          tr('القيمة لحد {amount}', {'amount': egp(policy.maxValuePiasters)}),
          tr('ماتبعتش حاجة قيمتها أكتر من كده.'),
        ),
        rule(
          Icons.scale_outlined,
          tr('الوزن لحد {heavy}', {'heavy': kilos(policy.maxWeightGrams)}),
          tr('على موتوسيكل أو عجلة لحد {light} بس.', {
            'light': kilos(policy.twoWheelMaxWeightGrams),
          }),
        ),
        rule(
          Icons.inventory_2_outlined,
          tr('مقفول ومتغلّف كويس'),
          tr(
            'التغليف مسؤوليتك. المندوب ممكن يرفض طرد مفتوح أو فيه ممنوعات أو أكبر من الحجم اللي اخترته، ووقتها الطرد بيتلغي من غير فلوس.',
          ),
        ),
        const Divider(height: 20),
        _sectionTitle(tr('لو حصلت مشكلة')),
        rule(
          Icons.assignment_return_outlined,
          tr('الرجوع ليه رسوم'),
          tr(
            'لو المستلم ماستلمش، الطرد بيرجعلك وبتدفع رسوم الرجوع، وهي نفس سعر التوصيل. ولو المستلم كان هيدفع، بتدفع التوصيل كمان.',
          ),
        ),
        rule(
          Icons.report_gmailerrorred_outlined,
          tr('بلّغ خلال {hours} ساعة', {'hours': policy.claimHours}),
          tr(
            'لو الطرد وصل بايظ أو ناقص، بلّغ من صفحة الطرد خلال {hours} ساعة من التسليم والدعم يراجع.',
            {'hours': policy.claimHours},
          ),
        ),
        rule(
          Icons.shield_outlined,
          tr('البضاعة مش متأمّنة'),
          tr(
            'أنت مسؤول عن اللي جوه الطرد. لو الطرد اتضرر وهو معانا، أقصى تعويض هو سعر التوصيل.',
          ),
        ),
      ],
    );
  }
}

/// Pickup to drop-off, with a dashed line between them, as on a delivery receipt.
class ParcelRoute extends StatelessWidget {
  const ParcelRoute({
    super.key,
    required this.from,
    required this.to,
    this.fromTitle,
    this.toTitle,
    this.fromNote,
    this.toNote,
  });
  final String from, to;
  final String? fromTitle, toTitle;

  /// A quiet line under each end, for example when the parcel was collected.
  final String? fromNote, toNote;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      RouteLeg(
        label: fromTitle ?? tr('الاستلام من'),
        text: from,
        note: fromNote,
        more: true,
      ),
      RouteLeg(
        label: toTitle ?? tr('التسليم في'),
        text: to,
        note: toNote,
        destination: true,
      ),
    ],
  );
}

/// Where parcels start: send a new one, and follow the ones already sent.
class ParcelHomeScreen extends StatefulWidget {
  const ParcelHomeScreen({
    super.key,
    required this.api,
    required this.availability,
    required this.addAddress,
    this.pickPhoto,
  });
  final TayarakApi api;
  final ParcelAvailability availability;
  final AddAddress addAddress;

  /// Passed on to each parcel's page, for photos of a problem.
  final ParcelPhotoPicker? pickPhoto;
  @override
  State<ParcelHomeScreen> createState() => _ParcelHomeScreenState();
}

class _ParcelHomeScreenState extends State<ParcelHomeScreen> with _ParcelWork {
  List<Parcel>? rows;
  late final KeepFresh fresh;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    fresh = KeepFresh(
      this,
      quiet,
      every: const Duration(seconds: 30),
      idle: () => !busy && rows != null,
      live: true,
    );
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  /// The same read without the spinner; a failure keeps what is shown.
  Future<void> quiet() async {
    final next = await widget.api.parcels();
    if (mounted && !busy) setState(() => rows = next);
  }

  Future<void> load() => work(() async {
    final next = await widget.api.parcels();
    if (mounted) setState(() => rows = next);
  });

  Future<void> send() async {
    final sent = await Navigator.push<Parcel>(
      context,
      MaterialPageRoute(
        builder: (_) => SendParcelScreen(
          api: widget.api,
          availability: widget.availability,
          addAddress: widget.addAddress,
        ),
      ),
    );
    if (sent == null || !mounted) return;
    await load();
    if (!mounted) return;
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ParcelDetailScreen(
          api: widget.api,
          parcelId: sent.id,
          pickPhoto: widget.pickPhoto,
        ),
      ),
    );
    if (mounted) await load();
  }

  Widget hero() => Container(
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      color: infoSoft,
      borderRadius: BorderRadius.circular(22),
    ),
    child: Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(
                header: true,
                child: Text(
                  tr('ابعت أي حاجة لأي حد في منطقتك'),
                  style: const TextStyle(
                    fontSize: 19,
                    fontWeight: FontWeight.w800,
                    height: 1.4,
                  ),
                ),
              ),
              const SizedBox(height: 4),
              Text(
                tr('المندوب يستلم من عندك ويسلّم للمستلم بكود سري. الدفع كاش.'),
                style: const TextStyle(
                  color: infoInk,
                  fontSize: 13,
                  height: 1.6,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 12),
        const ExcludeSemantics(
          child: Icon(Icons.inventory_2_outlined, size: 52, color: infoInk),
        ),
      ],
    ),
  );

  Widget howItWorks() {
    Widget step(int n, String text) => Semantics(
      label: tr('خطوة {n}: {text}', {'n': n, 'text': text}),
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(
          children: [
            Container(
              width: 30,
              height: 30,
              alignment: Alignment.center,
              decoration: const BoxDecoration(
                color: tayarakRedSoft,
                shape: BoxShape.circle,
              ),
              child: Text(
                '$n',
                textScaler: TextScaler.noScaling,
                style: const TextStyle(
                  color: tayarakDeepRed,
                  fontSize: 14,
                  height: 1.2,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                text,
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Column(
        children: [
          step(1, tr('حدّد من فين لفين')),
          step(2, tr('اختار الحجم وشوف السعر')),
          step(3, tr('ابعت الكود للمستلم')),
        ],
      ),
    );
  }

  Widget card(Parcel p) {
    final steps = parcelSteps(p.stage);
    return Panel(
      onTap: () async {
        await Navigator.push<void>(
          context,
          MaterialPageRoute(
            builder: (_) => ParcelDetailScreen(
              api: widget.api,
              parcelId: p.id,
              pickPhoto: widget.pickPhoto,
            ),
          ),
        );
        if (mounted) await load();
      },
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              PicBox(
                icon: Icons.inventory_2_outlined,
                size: 44,
                radius: 12,
                fill: p.finished ? tayarakTint : tayarakGoldSoft,
                color: p.finished ? tayarakMuted : warningInk,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Wrap(
                      spacing: 10,
                      runSpacing: 4,
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          tr('طرد لـ {name}', {
                            'name': isolate(p.recipientName),
                          }),
                          style: const TextStyle(
                            fontSize: 15,
                            height: 1.5,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        StatusChip(
                          parcelStageLabels[p.stage]!,
                          tone: parcelStageTone(p.stage),
                        ),
                      ],
                    ),
                    Text(
                      tr('{day} • رقم {code} • {amount}', {
                        'day': cairoDay(p.createdAt),
                        'code': p.shortCode,
                        'amount': egp(p.feePiasters),
                      }),
                      style: const TextStyle(
                        color: tayarakMuted,
                        fontSize: 12.5,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (!p.finished) ...[
            const SizedBox(height: 10),
            // The chip above already says the stage in words.
            ExcludeSemantics(
              child: ProgressBars(
                total: steps.length,
                done: steps.indexOf(p.stage) + 1,
              ),
            ),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final active = rows?.where((p) => !p.finished).toList() ?? [];
    final past = rows?.where((p) => p.finished).toList() ?? [];
    return Scaffold(
      appBar: tayarakBar(context, title: tr('توصيل طرد')),
      body: PageBody(
        onRefresh: load,
        children: [
          hero(),
          if (widget.availability.paused)
            Notice(
              tr(
                'الطلبات الجديدة متوقفة مؤقتًا في منطقتك. طرودك الحالية مكمّلة عادي.',
              ),
              tone: Tone.warning,
            ),
          howItWorks(),
          Padding(
            padding: const EdgeInsets.only(top: 10, bottom: 4),
            child: FilledButton.icon(
              style: FilledButton.styleFrom(minimumSize: const Size(64, 56)),
              onPressed: busy || !widget.availability.open ? null : send,
              icon: const Icon(Icons.add),
              label: Text(tr('ابعت طرد جديد')),
            ),
          ),
          if (widget.availability.policy != null)
            LinkTile(
              icon: Icons.gavel_outlined,
              title: tr('شروط الإرسال والممنوعات'),
              subtitle: tr('اقراها قبل ما تبعت'),
              onTap: () =>
                  showParcelRules(context, widget.availability.policy!),
            ),
          ...notices(),
          if (rows != null) const Band(space: 8),
          if (active.isNotEmpty) ...[
            GroupTitle(tr('طرود شغالة')),
            for (final p in active) card(p),
          ],
          if (past.isNotEmpty) ...[
            if (active.isNotEmpty) const SizedBox(height: 8),
            GroupTitle(tr('طرود قبل كده'), small: active.isNotEmpty),
            for (final p in past.take(20)) card(p),
          ],
          if (rows != null && rows!.isEmpty)
            EmptyState(
              icon: Icons.local_shipping_outlined,
              title: tr('لسه مابعتش طرود'),
              message: tr('أول طرد تبعته هيظهر هنا وتتابعه خطوة بخطوة.'),
            ),
        ],
      ),
    );
  }
}

/// Sending one parcel in three short steps: where, what, then a real price and one confirmation.
class SendParcelScreen extends StatefulWidget {
  const SendParcelScreen({
    super.key,
    required this.api,
    required this.availability,
    required this.addAddress,
  });
  final TayarakApi api;
  final ParcelAvailability availability;
  final AddAddress addAddress;
  @override
  State<SendParcelScreen> createState() => _SendParcelScreenState();
}

class _SendParcelScreenState extends State<SendParcelScreen> with _ParcelWork {
  int step = 0;
  List<CustomerAddress>? places;
  CustomerAddress? from, to;
  final name = TextEditingController(), phone = TextEditingController();
  final what = TextEditingController(), note = TextEditingController();
  final whereForm = GlobalKey<FormState>(), whatForm = GlobalKey<FormState>();
  String size = 'SMALL';
  String? vehicle;
  String payer = 'SENDER';
  bool declared = false;
  ParcelQuote? quote;
  final page = ScrollController();

  @override
  void initState() {
    super.initState();
    // Start on the smallest size this region can carry, on its first vehicle.
    size = sizes.firstOrNull ?? size;
    vehicle = vehiclesFor(size).firstOrNull;
    fresh = KeepFresh(this, readOnline, every: const Duration(minutes: 1));
    WidgetsBinding.instance.addPostFrameCallback((_) => loadPlaces());
    readOnline().ignore();
  }

  /// The vehicles with a Rider online now; the page before this one may have read them long ago.
  late Set<String>? online = widget.availability.online;
  late final KeepFresh fresh;
  Future<void> readOnline() async {
    final now = await widget.api.parcelAvailability(
      widget.availability.regionId,
    );
    if (mounted && now.available) setState(() => online = now.online);
  }

  @override
  void dispose() {
    fresh.dispose();
    for (final c in [name, phone, what, note]) {
      c.dispose();
    }
    page.dispose();
    super.dispose();
  }

  List<String> vehiclesFor(String size) => [
    for (final v in widget.availability.vehicles)
      if (v.sizes.contains(size)) v.type,
  ];
  List<String> get sizes => [
    for (final s in parcelSizeOrder)
      if (vehiclesFor(s).isNotEmpty) s,
  ];

  Future<void> loadPlaces({String? select, bool asPickup = true}) =>
      work(() async {
        final rows = await widget.api.addresses();
        if (!mounted) return;
        setState(() {
          places = rows;
          if (select != null) {
            final chosen = rows.where((r) => r.id == select).firstOrNull;
            if (asPickup) {
              from = chosen ?? from;
            } else {
              to = chosen ?? to;
            }
          } else {
            from ??= rows.firstOrNull;
          }
          quote = null;
        });
      });

  Future<void> choose({required bool pickup}) async {
    final picked = await showModalBottomSheet<Object>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * .75,
          ),
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            children: [
              Semantics(
                header: true,
                child: Text(
                  pickup ? tr('هنستلم الطرد منين؟') : tr('هنسلّم الطرد فين؟'),
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              const SizedBox(height: 6),
              for (final p in places ?? <CustomerAddress>[]) ...[
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  minTileHeight: 56,
                  horizontalTitleGap: 12,
                  leading: Icon(
                    (pickup ? from : to)?.id == p.id
                        ? Icons.check_circle
                        : Icons.place_outlined,
                    color: (pickup ? from : to)?.id == p.id
                        ? tayarakRed
                        : tayarakMuted,
                  ),
                  title: Text(
                    p.label,
                    style: const TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  subtitle: Text(
                    p.details,
                    style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                  ),
                  onTap: () => Navigator.pop(context, p),
                ),
                const Divider(height: 1),
              ],
              const SizedBox(height: 12),
              OutlinedButton.icon(
                onPressed: () => Navigator.pop(context, 'new'),
                icon: const Icon(Icons.add_location_alt_outlined),
                label: Text(tr('ضيف عنوان جديد على الخريطة')),
              ),
            ],
          ),
        ),
      ),
    );
    if (!mounted || picked == null) return;
    if (picked is CustomerAddress) {
      setState(() {
        if (pickup) {
          from = picked;
        } else {
          to = picked;
        }
        quote = null;
      });
    } else if (picked == 'new') {
      final id = await widget.addAddress(context);
      if (id != null && mounted) await loadPlaces(select: id, asPickup: pickup);
    }
  }

  void swap() => setState(() {
    final keep = from;
    from = to;
    to = keep;
    quote = null;
  });

  Future<void> price() => work(() async {
    final action = 'quote:${from!.id}:${to!.id}:$size:$vehicle';
    final value = await widget.api.parcelQuote(
      regionId: widget.availability.regionId,
      vehicle: vehicle!,
      size: size,
      pickup: from!,
      dropoff: to!,
      key: keyFor(action),
    );
    done(action);
    if (mounted) setState(() => quote = value);
  });

  Future<void> send() async {
    var over = false;
    await work(() async {
      final action = 'send:${quote!.id}';
      try {
        final sent = await widget.api.sendParcel(
          quoteId: quote!.id,
          recipientName: name.text.trim(),
          recipientPhone: phoneNumber(phone.text)!,
          description: what.text.trim(),
          feePayer: payer,
          policyVersion: widget.availability.policy!.version,
          pickupNote: note.text.trim().isEmpty ? null : note.text.trim(),
          key: keyFor(action),
        );
        done(action);
        if (mounted) Navigator.pop(context, sent);
      } on ApiException catch (e) {
        // A reason the sender can act on is shown; any other 409 means this price can no longer be used.
        if (e.known || e.status != 409) rethrow;
        over = true;
      }
    });
    if (over && mounted) {
      // A new price is asked for, and the sender sees it before sending: never a silent change.
      setState(() => quote = null);
      await price();
      if (!mounted) return;
      if (quote != null) {
        setState(() => error = tr('السعر اتحدّث. راجعه وابعت تاني.'));
      }
    }
    // What went wrong is written at the top, and the page may be scrolled down to the button.
    if (mounted && error != null && page.hasClients) page.jumpTo(0);
  }

  void next() {
    if (step == 0) {
      if (from == null || to == null) {
        setState(() => error = tr('اختار عنوان الاستلام وعنوان التسليم.'));
        return;
      }
      if (from!.id == to!.id) {
        setState(
          () => error = tr('عنوان الاستلام والتسليم لازم يكونوا مختلفين.'),
        );
        return;
      }
      if (!(whereForm.currentState?.validate() ?? false)) return;
    }
    if (step == 1) {
      if (!(whatForm.currentState?.validate() ?? false)) return;
      if (!declared) {
        setState(() => error = tr('وافق على شروط الإرسال الأول.'));
        return;
      }
    }
    setState(() {
      error = null;
      step++;
    });
    if (step == 2 && quote == null) price();
  }

  void back() {
    if (step == 0) {
      Navigator.pop(context);
    } else {
      setState(() {
        error = null;
        step--;
      });
    }
  }

  Widget progress() {
    final titles = [tr('من فين لفين'), tr('الطرد'), tr('راجع واطلب')];
    return Semantics(
      label: tr('خطوة {n} من 3: {title}', {
        'n': step + 1,
        'title': titles[step],
      }),
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ProgressBars(total: 3, done: step + 1),
          const SizedBox(height: 6),
          Text(
            tr('خطوة {n} من 3 • {title}', {
              'n': step + 1,
              'title': titles[step],
            }),
            style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
          ),
        ],
      ),
    );
  }

  /// One end of the trip inside the from/to card; a tap opens the saved addresses.
  Widget placeLeg({required bool pickup}) {
    final place = pickup ? from : to;
    return Semantics(
      button: true,
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: busy || places == null ? null : () => choose(pickup: pickup),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: RouteLeg(
            label: pickup ? tr('هنستلم الطرد منين؟') : tr('هنسلّم الطرد فين؟'),
            text: place?.text ?? tr('اختار عنوان'),
            destination: !pickup,
            more: pickup,
            trailing: const Icon(Icons.expand_more, color: tayarakMuted),
          ),
        ),
      ),
    );
  }

  List<Widget> whereStep() => [
    _sectionTitle(tr('من فين لفين؟')),
    Panel(
      padding: const EdgeInsetsDirectional.fromSTEB(12, 10, 6, 10),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [placeLeg(pickup: true), placeLeg(pickup: false)],
            ),
          ),
          const SizedBox(width: 2),
          DiscButton(
            icon: Icons.swap_vert,
            tooltip: tr('بدّل الاستلام والتسليم'),
            onPressed: busy ? null : swap,
          ),
        ],
      ),
    ),
    if (places != null && places!.isEmpty)
      Notice(
        tr(
          'مفيش عناوين محفوظة. ضيف عنوان الاستلام وعنوان التسليم على الخريطة.',
        ),
        tone: Tone.info,
      ),
    _sectionTitle(tr('مين هيستلم؟')),
    Form(
      key: whereForm,
      child: Column(
        children: [
          TextFormField(
            controller: name,
            maxLength: 80,
            textInputAction: TextInputAction.next,
            decoration: InputDecoration(
              labelText: tr('اسم المستلم'),
              prefixIcon: const Icon(Icons.person_outline),
              counterText: '',
            ),
            autovalidateMode: recheck,
            validator: (v) =>
                (v ?? '').trim().isEmpty ? tr('اكتب اسم المستلم') : null,
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: phone,
            keyboardType: TextInputType.phone,
            textDirection: TextDirection.ltr,
            decoration: InputDecoration(
              labelText: tr('موبايل المستلم'),
              hintText: '01012345678',
              prefixIcon: const Icon(Icons.phone_iphone),
            ),
            autovalidateMode: recheck,
            validator: (v) => phoneNumber(v ?? '') == null
                ? tr('اكتب رقم زي 01012345678')
                : null,
          ),
        ],
      ),
    ),
  ];

  Widget sizeTile(String s, double width) {
    final selected = s == size;
    final icon = switch (s) {
      'SMALL' => Icons.mail_outline,
      'MEDIUM' => Icons.shopping_bag_outlined,
      _ => Icons.inventory_2_outlined,
    };
    final press = busy
        ? null
        : () => setState(() {
            size = s;
            final options = vehiclesFor(s);
            if (!options.contains(vehicle)) {
              vehicle = options.firstOrNull;
            }
            quote = null;
          });
    return SizedBox(
      width: width,
      child: Semantics(
        selected: selected,
        button: true,
        label: tr('{size}، {hint}', {
          'size': parcelSizeLabels[s]!,
          'hint': parcelSizeHints[s]!,
        }),
        excludeSemantics: true,
        onTap: press,
        child: Material(
          color: selected ? tayarakRedSoft : tayarakCanvas,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: selected
                ? const BorderSide(color: tayarakRed, width: 1.5)
                : BorderSide.none,
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: press,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 78),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  vertical: 10,
                  horizontal: 6,
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      icon,
                      color: selected ? tayarakDeepRed : tayarakMuted,
                      size: 28,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      parcelSizeLabels[s]!,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: selected ? tayarakDeepRed : tayarakInk,
                        fontSize: 13.5,
                        height: 1.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> whatStep() {
    final options = vehiclesFor(size);
    return [
      _sectionTitle(tr('حجم الطرد')),
      LayoutBuilder(
        builder: (context, box) {
          // Side by side while each name fits its tile; one under the other at a large text size.
          final count = sizes.isEmpty ? 1 : sizes.length;
          final fit = (box.maxWidth - 8 * (count - 1)) / count - 0.5;
          final needed = MediaQuery.textScalerOf(context).scale(13.5) * 6;
          return Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final s in sizes)
                sizeTile(s, fit >= needed ? fit : box.maxWidth),
            ],
          );
        },
      ),
      Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          parcelSizeHints[size]!,
          style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
        ),
      ),
      _sectionTitle(tr('نوصّل بإيه؟')),
      VehicleChoice(
        vehicles: options,
        chosen: vehicle,
        online: online,
        onChosen: busy
            ? null
            : (v) => setState(() {
                vehicle = v;
                quote = null;
              }),
      ),
      Form(
        key: whatForm,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _sectionTitle(tr('إيه اللي جوه الطرد؟')),
            TextFormField(
              controller: what,
              maxLength: 200,
              decoration: InputDecoration(
                hintText: tr('مثلًا: ورق، هدوم، شاحن موبايل'),
                prefixIcon: const Icon(Icons.description_outlined),
                counterText: '',
              ),
              autovalidateMode: recheck,
              validator: (v) =>
                  (v ?? '').trim().isEmpty ? tr('اكتب وصف قصير للطرد') : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: note,
              maxLength: 300,
              decoration: InputDecoration(
                labelText: tr('ملاحظة للمندوب (اختياري)'),
                hintText: tr('الدور، رقم الشقة، علامة مميزة'),
                prefixIcon: const Icon(Icons.sticky_note_2_outlined),
                counterText: '',
              ),
            ),
          ],
        ),
      ),
      _sectionTitle(tr('مين هيدفع التوصيل؟')),
      ViewSwitch<String>(
        options: [
          ('SENDER', tr('أنا عند الاستلام')),
          ('RECIPIENT', tr('المستلم عند التسليم')),
        ],
        value: payer,
        onChanged: busy ? null : (value) => setState(() => payer = value),
      ),
      const SizedBox(height: 10),
      CheckboxListTile(
        value: declared,
        onChanged: busy ? null : (v) => setState(() => declared = v ?? false),
        controlAffinity: ListTileControlAffinity.leading,
        contentPadding: EdgeInsets.zero,
        title: Text(
          tr('موافق على شروط الإرسال'),
          style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700),
        ),
        subtitle: Text(
          tr(
            'الطرد مقفول كويس، قيمته مش أكتر من {amount}، ومفيهوش أي حاجة ممنوعة زي الأدوية والفلوس والدهب والمواد الخطرة.',
            {'amount': egp(widget.availability.policy!.maxValuePiasters)},
          ),
          style: const TextStyle(
            color: tayarakMuted,
            fontSize: 12.5,
            height: 1.6,
          ),
        ),
      ),
      Align(
        alignment: AlignmentDirectional.centerStart,
        child: TextButton.icon(
          onPressed: () =>
              showParcelRules(context, widget.availability.policy!),
          icon: const Icon(Icons.gavel_outlined),
          label: Text(tr('شوف كل الممنوعات والشروط')),
        ),
      ),
    ];
  }

  List<Widget> reviewStep() => [
    _sectionTitle(tr('راجع الطلب')),
    Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ParcelRoute(from: from!.text, to: to!.text),
          const DashedLine(),
          _fact(
            tr('المستلم'),
            '${name.text.trim()} • ${isolate(shownPhone(phoneNumber(phone.text) ?? ''))}',
          ),
          _fact(tr('الطرد'), '${parcelSizeLabels[size]} • ${what.text.trim()}'),
          if (vehicle != null)
            _fact(tr('المركبة'), liveVehicles[vehicle] ?? vehicle!),
          if (quote != null)
            _fact(tr('المسافة على الطريق'), distanceText(quote!.routeMeters)),
          if (quote == null && !busy) ...[
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: price,
              icon: const Icon(Icons.refresh),
              label: Text(tr('احسب السعر تاني')),
            ),
          ],
          if (quote != null) ...[
            const DashedLine(),
            KvRow(tr('سعر التوصيل'), egp(quote!.feePiasters), total: true),
          ],
        ],
      ),
    ),
    Hint(
      payer == 'SENDER'
          ? tr('هتدفع سعر التوصيل كاش للمندوب لما ييجي يستلم. مفيش دفع دلوقتي.')
          : tr(
              'المستلم هيدفع سعر التوصيل كاش للمندوب وهو بيستلم. مفيش دفع دلوقتي.',
            ),
      icon: Icons.payments_outlined,
      tone: Tone.info,
    ),
    Hint(
      tr(
        'بعد الطلب هيظهرلك كود من 4 أرقام. ابعته للمستلم، والمندوب مش هيسلّم الطرد غير بيه.',
      ),
      icon: Icons.key_outlined,
    ),
    if (quote != null)
      Hint(
        payer == 'SENDER'
            ? tr(
                'لو المستلم ماستلمش، الطرد هيرجعلك وهتدفع رسوم رجوع {amount} كاش.',
                {'amount': egp(quote!.returnFeePiasters)},
              )
            : tr(
                'لو المستلم ماستلمش، الطرد هيرجعلك وهتدفع التوصيل والرجوع {amount} كاش.',
                {'amount': egp(quote!.feePiasters + quote!.returnFeePiasters)},
              ),
        icon: Icons.assignment_return_outlined,
        tone: Tone.warning,
      ),
  ];

  @override
  Widget build(BuildContext context) {
    final last = step == 2;
    return PopScope(
      canPop: step == 0,
      onPopInvokedWithResult: (popped, _) {
        if (!popped) back();
      },
      child: Scaffold(
        appBar: tayarakBar(context, title: tr('ابعت طرد')),
        body: PageBody(
          controller: page,
          children: [
            progress(),
            if (places == null && error != null)
              Notice(
                error!,
                action: Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: TextButton(
                    onPressed: loadPlaces,
                    child: Text(tr('جرّب تاني')),
                  ),
                ),
              )
            else
              ...notices(),
            ...switch (step) {
              0 => whereStep(),
              1 => whatStep(),
              _ => reviewStep(),
            },
            const SizedBox(height: 16),
          ],
        ),
        bottomNavigationBar: BottomBar(
          child: Row(
            children: [
              if (step > 0) ...[
                Expanded(
                  child: FilledButton.tonal(
                    onPressed: busy ? null : back,
                    child: Text(tr('رجوع')),
                  ),
                ),
                const SizedBox(width: 10),
              ],
              Expanded(
                flex: 2,
                child: FilledButton(
                  onPressed: busy || (last && quote == null)
                      ? null
                      : last
                      ? send
                      : next,
                  child: Text(
                    last
                        ? (quote == null
                              ? tr('بنحسب السعر…')
                              : tr('اطلب مندوب • {amount}', {
                                  'amount': egp(quote!.feePiasters),
                                }))
                        : tr('التالي'),
                    textAlign: TextAlign.center,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// One parcel: where it is, the code to share, the fee, and what the sender may still do.
class ParcelDetailScreen extends StatefulWidget {
  const ParcelDetailScreen({
    super.key,
    required this.api,
    required this.parcelId,
    this.refreshEvery = const Duration(seconds: 15),
    this.pickPhoto,
  });
  final TayarakApi api;
  final String parcelId;
  final Duration refreshEvery;

  /// The phone's camera or gallery, for photos of a problem. Without it the page offers none.
  final ParcelPhotoPicker? pickPhoto;
  @override
  State<ParcelDetailScreen> createState() => _ParcelDetailScreenState();
}

class _ParcelDetailScreenState extends State<ParcelDetailScreen>
    with _ParcelWork {
  Parcel? parcel;
  late final KeepFresh fresh;
  String? info;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
    // Also at once when the app comes back to the front (QA 1.0.0 re-test).
    fresh = KeepFresh(
      this,
      quiet,
      every: widget.refreshEvery,
      idle: () => !busy && !(parcel?.finished ?? false),
      live: true,
    );
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  Future<void> load() => work(() async {
    final next = await widget.api.parcel(widget.parcelId);
    if (mounted) setState(() => parcel = next);
  });

  Future<void> quiet() async {
    try {
      final next = await widget.api.parcel(widget.parcelId);
      if (mounted) setState(() => parcel = next);
    } on ApiException catch (_) {}
  }

  Future<void> copyCode() async {
    await Clipboard.setData(ClipboardData(text: parcelCodeMessage(parcel!)));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(tr('اتنسخت الرسالة. ابعتها للمستلم.'))),
    );
  }

  Future<void> cancel() async {
    final p = parcel!;
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => _CancelDialog(beforePickup: p.canCancel),
    );
    if (reason == null || !mounted) return;
    await work(() async {
      final action = 'cancel:${p.id}';
      final result = await widget.api.cancelParcel(
        p.id,
        reason: reason,
        key: keyFor(action),
      );
      done(action);
      if (!mounted) return;
      setState(
        () => info = result['needsSupport'] == true
            ? tr('طلبك وصل للدعم وهيتواصلوا معاك. الطرد لسه مع المندوب.')
            : tr('الطرد اتلغى ومفيش أي فلوس عليك.'),
      );
      parcel = await widget.api.parcel(p.id);
      if (mounted) setState(() {});
    });
  }

  Future<void> claim() async {
    final p = parcel!;
    final report = await showDialog<(String, String)>(
      context: context,
      builder: (_) => _ClaimDialog(until: p.claimUntil!),
    );
    if (report == null || !mounted) return;
    await work(() async {
      final action = 'claim:${p.id}:${report.$1}';
      await widget.api.parcelClaim(
        p.id,
        problem: report.$1,
        details: report.$2,
        key: keyFor(action),
      );
      done(action);
      if (mounted) {
        setState(() => info = tr('بلاغك وصل للدعم وهيراجعوه ويتواصلوا معاك.'));
      }
    });
  }

  /// A photo of the problem, kept with the parcel for support (at most [parcelPhotosPerStage]).
  Future<void> addClaimPhoto() async {
    final p = parcel!, pick = widget.pickPhoto;
    if (pick == null || busy) return;
    final List<int>? jpeg;
    try {
      jpeg = await pick(context);
    } catch (_) {
      if (mounted) setState(() => error = tr('مقدرناش نفتح الصور. جرّب تاني.'));
      return;
    }
    if (jpeg == null || !mounted) return;
    await work(() async {
      final action = 'claim-photo:${p.id}:${p.claimPhotoCount}';
      await widget.api.parcelClaimPhoto(p.id, jpeg!, keyFor(action));
      done(action);
      final next = await widget.api.parcel(p.id);
      if (mounted) {
        setState(() {
          parcel = next;
          info = tr('الصورة اتحفظت. الدعم هيشوفها مع بلاغك.');
        });
      }
    });
  }

  /// Cash the sender pays when the parcel comes back: the trip back, and the trip there if it was not paid.
  int returnCash(Parcel p) =>
      p.returnFeePiasters + (p.feeCollected ? 0 : p.feePiasters);

  String headline(Parcel p) => switch (p.stage) {
    'AWAITING_RIDER' => tr('بندوّر على أقرب مندوب'),
    'RIDER_ASSIGNED' =>
      p.riderName == null
          ? tr('المندوب جاي يستلم منك')
          : tr('{name} جاي يستلم منك', {'name': isolate(p.riderName!)}),
    'PICKED_UP' => tr('الطرد في الطريق لـ {name}', {
      'name': isolate(p.recipientName),
    }),
    'DELIVERED' => tr('الطرد اتسلّم لـ {name}', {
      'name': isolate(p.recipientName),
    }),
    'RETURNING' => tr('المندوب راجعلك بالطرد'),
    'RETURNED' => tr('الطرد رجعلك'),
    _ when p.refusedReason != null => tr('المندوب رفض يستلم الطرد'),
    _ => tr('الطرد اتلغى'),
  };

  /// The steps as thin bars with their names; the step being done now is the red name.
  Widget timeline(Parcel p) {
    final steps = parcelSteps(p.stage);
    final at = p.stage == 'CANCELLED' ? -1 : steps.indexOf(p.stage);
    return Semantics(
      label: [
        for (var i = 0; i < steps.length; i++)
          '${parcelStageLabels[steps[i]]}: ${i < at
              ? tr('تم')
              : i == at
              ? tr('دلوقتي')
              : tr('لسه')}',
      ].join(tr('، ')),
      excludeSemantics: true,
      child: ProgressBars(
        total: steps.length,
        done: at + 1,
        labels: [for (final s in steps) parcelStageLabels[s]!],
      ),
    );
  }

  /// The code the receiver says to the Rider: large, white on the dark card, with one button to send it.
  Widget codeCard(Parcel p) => Container(
    margin: const EdgeInsets.symmetric(vertical: 8),
    padding: const EdgeInsets.all(18),
    decoration: BoxDecoration(
      color: tayarakInk,
      borderRadius: BorderRadius.circular(22),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          tr('كود الاستلام'),
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: tayarakSurface,
            fontSize: 13,
            fontWeight: FontWeight.w600,
          ),
        ),
        Semantics(
          label: tr('الكود {code}', {
            'code': p.handoverCode!.split('').join(' '),
          }),
          excludeSemantics: true,
          child: Directionality(
            textDirection: TextDirection.ltr,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  for (final digit in p.handoverCode!.split(''))
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 7),
                      child: Text(
                        digit,
                        style: const TextStyle(
                          color: tayarakSurface,
                          fontSize: 44,
                          height: 1.3,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
        Text(
          p.stage == 'RETURNING'
              ? tr('لما المندوب يرجعلك بالطرد، قوله نفس الكود.')
              : tr(
                  'ابعت الكود للمستلم. المندوب مش هيسلّم الطرد غير بيه، وماتقولوش للمندوب بنفسك.',
                ),
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: tayarakSurface,
            fontSize: 12.5,
            height: 1.6,
          ),
        ),
        if (p.codeLocked)
          Notice(
            tr('الكود اتقفل بعد محاولات غلط كتير. كلّم الدعم علشان يفتحوه.'),
            tone: Tone.warning,
          ),
        const SizedBox(height: 12),
        FilledButton.icon(
          style: FilledButton.styleFrom(
            backgroundColor: tayarakSurface,
            foregroundColor: tayarakInk,
            minimumSize: const Size(64, 48),
          ),
          onPressed: copyCode,
          icon: const Icon(Icons.copy_all_outlined),
          label: Text(
            tr('انسخ رسالة فيها الكود للمستلم'),
            textAlign: TextAlign.center,
          ),
        ),
      ],
    ),
  );

  void openChat(Parcel p) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      settings: chatRouteSettings,
      builder: (_) => ChatScreen(
        api: widget.api,
        orderId: p.id,
        channel: 'rider',
        title: tr('كلّم المندوب'),
      ),
    ),
  );

  /// The Rider on this parcel, with a round button to write to them while the conversation is open.
  Widget riderCard(Parcel p) => Panel(
    child: PersonRow(
      name: p.riderName ?? tr('المندوب'),
      subtitle: p.vehicleType == null ? null : liveVehicles[p.vehicleType!],
      actions: [
        if (p.chatAvailable)
          DiscButton(
            icon: Icons.chat_bubble_outline,
            tooltip: tr('كلّم المندوب'),
            onPressed: () => openChat(p),
          ),
      ],
    ),
  );

  Widget facts(Parcel p) => Panel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ParcelRoute(
          from: p.pickup.text,
          to: p.dropoff.text,
          fromNote: p.pickedUpAt == null
              ? null
              : tr('المندوب استلمه {time}', {
                  'time': cairoMoment(p.pickedUpAt!),
                }),
          toNote: p.deliveredAt == null
              ? null
              : tr('اتسلّم {time}', {'time': cairoMoment(p.deliveredAt!)}),
        ),
        const DashedLine(),
        _fact(tr('المستلم'), p.recipientName),
        _fact(tr('موبايله'), isolate(p.recipientPhone)),
        _fact(
          tr('الطرد'),
          '${parcelSizeLabels[p.size] ?? p.size} • ${p.description}',
        ),
        if (p.pickup.note != null) _fact(tr('ملاحظتك'), p.pickup.note!),
        _fact(
          tr('رقم الطرد'),
          '${isolate(p.shortCode)} • ${cairoDay(p.createdAt)}',
        ),
        const DashedLine(),
        if (p.stage == 'RETURNING' || p.stage == 'RETURNED')
          KvRow(tr('رسوم الرجوع'), egp(p.returnFeePiasters)),
        KvRow(
          tr('الدفع'),
          p.feeCollected
              ? tr('اتدفع كاش')
              : p.feePayer == 'SENDER'
              ? tr('كاش منك عند الاستلام')
              : tr('كاش من المستلم عند التسليم'),
        ),
        KvRow(tr('سعر التوصيل'), egp(p.feePiasters), total: true),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final p = parcel;
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: tr('تفاصيل الطرد'),
        subtitle: p == null
            ? null
            : tr('طرد لـ {name}', {'name': isolate(p.recipientName)}),
        actions: [
          DiscButton(
            icon: Icons.refresh,
            tooltip: tr('تحديث'),
            onPressed: busy ? null : load,
          ),
        ],
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          ...notices(),
          if (info != null) Notice(info!, tone: Tone.success),
          if (p != null) ...[
            const SizedBox(height: 4),
            // The heading, with the stage beside it while there is room and under it when there is not.
            Wrap(
              spacing: 10,
              runSpacing: 6,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    headline(p),
                    style: const TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      height: 1.4,
                    ),
                  ),
                ),
                StatusChip(
                  parcelStageLabels[p.stage]!,
                  tone: parcelStageTone(p.stage),
                ),
              ],
            ),
            const SizedBox(height: 12),
            timeline(p),
            const SizedBox(height: 8),
            if (p.stage == 'RETURNING' && p.returnReason != null)
              Notice(
                tr('المندوب قال: {reason}', {'reason': p.returnReason!}),
                tone: Tone.warning,
              ),
            if (p.stage == 'RETURNING')
              Notice(
                tr('جهّز {amount} كاش للمندوب لما يرجعلك بالطرد.', {
                  'amount': egp(returnCash(p)),
                }),
                tone: Tone.warning,
              ),
            if (p.refusedReason != null)
              Notice(
                tr('السبب: {reason}. الطرد اتلغى ومفيش أي فلوس عليك.', {
                  'reason':
                      parcelRefusalLabels[p.refusedReason] ?? p.refusedReason!,
                }),
                tone: Tone.warning,
              ),
            const SizedBox(height: 4),
            if (p.handoverCode != null) codeCard(p),
            if (p.riderName != null || p.chatAvailable) riderCard(p),
            if (p.trackable)
              LinkTile(
                icon: Icons.map_outlined,
                title: tr('تابع المندوب على الخريطة'),
                subtitle: tr('مكانه ووقت الوصول المتوقع'),
                onTap: () => Navigator.push<void>(
                  context,
                  MaterialPageRoute(
                    builder: (_) =>
                        OrderTrackingScreen(api: widget.api, orderId: p.id),
                  ),
                ),
              ),
            facts(p),
            if (p.photos.isNotEmpty)
              ParcelPhotos(
                key: ValueKey('photos:${p.id}'),
                api: widget.api,
                parcelId: p.id,
                photos: p.photos,
              ),
            if (p.claimUntil != null)
              LinkTile(
                icon: Icons.report_gmailerrorred_outlined,
                title: tr('الطرد وصل بايظ أو ناقص؟'),
                subtitle: tr('بلّغ لحد {time}', {
                  'time': cairoMoment(p.claimUntil!),
                }),
                onTap: busy ? null : claim,
              ),
            if (p.claimUntil != null &&
                widget.pickPhoto != null &&
                p.claimPhotoCount < parcelPhotosPerStage)
              LinkTile(
                icon: Icons.add_a_photo_outlined,
                title: tr('ضيف صورة للمشكلة'),
                subtitle: tr('{n} من {max} • الدعم بيشوفها مع البلاغ', {
                  'n': '${p.claimPhotoCount}',
                  'max': '$parcelPhotosPerStage',
                }),
                onTap: busy ? null : addClaimPhoto,
              ),
            if (p.canCancel || p.stage == 'PICKED_UP') ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: busy ? null : cancel,
                icon: const Icon(Icons.cancel_outlined),
                label: Text(
                  p.canCancel ? tr('إلغاء الطرد') : tr('اطلب إلغاء من الدعم'),
                ),
              ),
            ],
            const SizedBox(height: 4),
            Center(
              child: TextButton.icon(
                style: TextButton.styleFrom(foregroundColor: tayarakMuted),
                onPressed: () => Navigator.push<void>(
                  context,
                  MaterialPageRoute(
                    builder: (_) =>
                        SupportRequestScreen(api: widget.api, orderId: p.id),
                  ),
                ),
                icon: const Icon(Icons.headset_mic_outlined, size: 19),
                label: Text(tr('محتاج مساعدة في الطرد ده؟')),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// The parcel's photos, small, with when each was taken; a tap shows one large. Each picture is private and loaded
/// once, on demand.
class ParcelPhotos extends StatefulWidget {
  const ParcelPhotos({
    super.key,
    required this.api,
    required this.parcelId,
    required this.photos,
  });
  final TayarakApi api;
  final String parcelId;
  final List<ParcelPhoto> photos;
  @override
  State<ParcelPhotos> createState() => _ParcelPhotosState();
}

class _ParcelPhotosState extends State<ParcelPhotos> {
  final Map<String, Future<Uint8List>> loaded = {};

  Future<Uint8List> bytesOf(String id) => loaded[id] ??= widget.api
      .parcelPhoto(widget.parcelId, id)
      .then(Uint8List.fromList);

  String labelOf(ParcelPhoto f) => f.deleted
      ? tr('صورة الطرد {when} اتمسحت بعد انتهاء مدة حفظها', {
          'when': parcelPhotoStageLabels[f.stage] ?? f.stage,
        })
      : tr('صورة الطرد {when}', {
          'when': parcelPhotoStageLabels[f.stage] ?? f.stage,
        });

  Future<void> show(ParcelPhoto f) => f.deleted
      ? showDialog<void>(
          context: context,
          builder: (context) => AlertDialog(
            content: Text(tr('الصورة اتمسحت بعد انتهاء مدة حفظها.')),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: Text(tr('رجوع')),
              ),
            ],
          ),
        )
      : showDialog<void>(
          context: context,
          builder: (context) => Dialog(
            clipBehavior: Clip.antiAlias,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Flexible(
                  child: FutureBuilder<Uint8List>(
                    future: bytesOf(f.id),
                    builder: (_, s) => s.hasData
                        ? InteractiveViewer(
                            child: Image.memory(
                              s.data!,
                              semanticLabel: labelOf(f),
                            ),
                          )
                        : const Padding(
                            padding: EdgeInsets.all(40),
                            child: Center(child: CircularProgressIndicator()),
                          ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: Text(
                    '${labelOf(f)} • ${cairoMoment(f.uploadedAt)}',
                    textAlign: TextAlign.center,
                  ),
                ),
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: Text(tr('رجوع')),
                ),
              ],
            ),
          ),
        );

  Widget thumb(ParcelPhoto f) => Semantics(
    button: true,
    label: labelOf(f),
    excludeSemantics: true,
    onTap: () => show(f),
    child: InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: () => show(f),
      child: SizedBox(
        width: 88,
        child: Column(
          children: [
            PicBox(
              size: 88,
              child: f.deleted
                  ? const Icon(Icons.hide_image_outlined, color: tayarakMuted)
                  : FutureBuilder<Uint8List>(
                      future: bytesOf(f.id),
                      builder: (_, s) => s.hasData
                          ? Image.memory(s.data!, fit: BoxFit.cover)
                          : Icon(
                              s.hasError
                                  ? Icons.broken_image_outlined
                                  : Icons.photo_outlined,
                              color: tayarakMuted,
                            ),
                    ),
            ),
            const SizedBox(height: 4),
            Text(
              f.deleted
                  ? tr('{when} • اتمسحت', {
                      'when': parcelPhotoStageLabels[f.stage] ?? f.stage,
                    })
                  : parcelPhotoStageLabels[f.stage] ?? f.stage,
              style: const TextStyle(fontSize: 12, color: tayarakMuted),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 6),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        GroupTitle(tr('صور الطرد')),
        Wrap(
          spacing: 10,
          runSpacing: 10,
          children: [for (final f in widget.photos) thumb(f)],
        ),
      ],
    ),
  );
}

/// What went wrong with a delivered (or returned) parcel. It owns its text field, which must outlive the closing animation.
class _ClaimDialog extends StatefulWidget {
  const _ClaimDialog({required this.until});
  final DateTime until;
  @override
  State<_ClaimDialog> createState() => _ClaimDialogState();
}

class _ClaimDialogState extends State<_ClaimDialog> {
  final field = TextEditingController();
  String problem = 'DAMAGED';
  bool missing = false;
  @override
  void dispose() {
    field.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(
      tr('بلّغ عن مشكلة في الطرد'),
      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
    ),
    content: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // The kinds of problem as pills: one is always chosen.
          Wrap(
            spacing: 8,
            children: [
              for (final entry in parcelClaimLabels.entries)
                ChoicePill(
                  label: entry.value,
                  selected: entry.key == problem,
                  onTap: () => setState(() => problem = entry.key),
                ),
            ],
          ),
          const SizedBox(height: 8),
          TextField(
            controller: field,
            maxLength: 1000,
            maxLines: 3,
            decoration: InputDecoration(
              hintText: tr('احكي حصل إيه بالظبط'),
              errorText: missing ? tr('اكتب حصل إيه') : null,
              counterText: '',
            ),
          ),
          Hint(
            tr(
              'البضاعة مش متأمّنة، وأقصى تعويض هو سعر التوصيل بعد مراجعة الدعم.',
            ),
            icon: Icons.shield_outlined,
          ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(tr('رجوع')),
      ),
      FilledButton(
        onPressed: () {
          final details = field.text.trim();
          if (details.isEmpty) {
            setState(() => missing = true);
            return;
          }
          Navigator.pop(context, (problem, details));
        },
        child: Text(tr('ابعت البلاغ')),
      ),
    ],
  );
}

/// Asks why the sender cancels. It owns its text field, which must outlive the closing animation.
class _CancelDialog extends StatefulWidget {
  const _CancelDialog({required this.beforePickup});
  final bool beforePickup;
  @override
  State<_CancelDialog> createState() => _CancelDialogState();
}

class _CancelDialogState extends State<_CancelDialog> {
  final field = TextEditingController();
  @override
  void dispose() {
    field.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(
      widget.beforePickup ? tr('تلغي الطرد؟') : tr('طلب إلغاء بعد الاستلام'),
      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
    ),
    content: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            widget.beforePickup
                ? tr('الإلغاء قبل ما المندوب يستلم مجاني.')
                : tr(
                    'المندوب استلم الطرد، فالإلغاء محتاج الدعم. هيتواصلوا معاك.',
                  ),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: field,
            autofocus: true,
            maxLength: 500,
            decoration: InputDecoration(hintText: tr('السبب'), counterText: ''),
          ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(tr('رجوع')),
      ),
      FilledButton(
        onPressed: () => Navigator.pop(
          context,
          field.text.trim().isEmpty ? tr('غيّرت رأيي') : field.text.trim(),
        ),
        child: Text(
          widget.beforePickup ? tr('إلغاء الطرد') : tr('اطلب من الدعم'),
        ),
      ),
    ],
  );
}
