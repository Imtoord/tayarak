import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'chat_screen.dart';
import 'l10n.dart';
import 'pharmacy_invoice_screen.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// The pharmacies of the customer's region, each with «كلّم الصيدلية» (owner, 17 December 2026;
/// docs/production/PHARMACY_CHAT.md). A conversation only, and the screen says so; where invoices are open too (closed by
/// default, PHARMACY_INVOICES.md) the pharmacy's invoice is ordered from the cart, by its number or from the chat.
class PharmacyListScreen extends StatefulWidget {
  const PharmacyListScreen({
    super.key,
    required this.api,
    required this.regionId,
    this.area,
    this.first,
  });
  final TayarakApi api;
  final String regionId;

  /// The area's name, for the line under the title.
  final String? area;

  /// The list already read by the caller (it decided the screen opens); null reads it here.
  final PharmacyList? first;
  @override
  State<PharmacyListScreen> createState() => _PharmacyListScreenState();
}

/// How the list is shown: by distance, only the open ones, or all of them by name.
enum _View { near, open, all }

/// Arabic letters people write in more than one way, so that a search finds the name either way:
/// alef with a hamza or a madda, the two final yehs, and teh marbuta.
String _fold(String value) => value
    .toLowerCase()
    .replaceAll(RegExp('[\u064B-\u0652\u0640]'), '')
    .replaceAll(RegExp('[\u0622\u0623\u0625]'), '\u0627')
    .replaceAll('\u0649', '\u064A')
    .replaceAll('\u0629', '\u0647')
    .trim();

class _PharmacyListScreenState extends State<PharmacyListScreen> {
  late PharmacyList? list = widget.first;
  String? error;
  bool busy = false;
  final query = TextEditingController();

  /// What the customer chose; until then the nearest first, where the distance is known.
  _View? chosen;

  @override
  void dispose() {
    query.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    if (list == null) unawaited(load());
  }

  Future<void> load() async {
    try {
      final next = await widget.api.pharmacies(widget.regionId);
      if (mounted) {
        setState(() {
          list = next;
          error = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  /// Opens (and the first time makes) the conversation with this pharmacy; with [photo] it asks for the picture at once.
  Future<void> talk(PharmacyBranch branch, {bool photo = false}) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final id =
          branch.conversationId ??
          await widget.api.startPharmacyChat(branch.branchId);
      if (!mounted) return;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          settings: chatRouteSettings,
          builder: (_) => ChatScreen(
            api: widget.api,
            orderId: id,
            channel: pharmacyChatChannel,
            title: branch.name,
            place: branchNote(branch.name, branch.label),
            photoFirst: photo,
          ),
        ),
      );
      await load();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final rows = list;
    final items = rows?.items ?? const <PharmacyBranch>[];
    final located = items.any((b) => b.meters != null);
    final timed = items.any((b) => b.openNow != null);
    final view = chosen ?? (located ? _View.near : _View.all);
    final words = _fold(query.text);
    final shown = [
      for (final b in items)
        if ((view != _View.open || b.openNow == true) &&
            _fold('${b.name} ${b.label} ${b.address}').contains(words))
          b,
    ];
    // The service sends them by distance; «الكل» is by name.
    if (view == _View.all) shown.sort((a, b) => a.name.compareTo(b.name));
    return Scaffold(
      appBar: tayarakBar(
        context,
        title: tr('الصيدليات'),
        besideSubtitle: items.isEmpty
            ? null
            : const Icon(Icons.place_outlined, size: 15, color: tayarakRed),
        subtitle: items.isEmpty
            ? null
            : widget.area == null
            ? pharmaciesText(items.length)
            : tr('{count} في {area}', {
                'count': pharmaciesText(items.length),
                'area': isolate(widget.area!),
              }),
      ),
      body: PageBody(
        onRefresh: load,
        children: [
          if (items.isNotEmpty) ...[
            TextField(
              key: const Key('pharmacy-search'),
              controller: query,
              maxLength: 60,
              onChanged: (_) => setState(() {}),
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                hintText: tr('ابحث باسم الصيدلية أو المنطقة'),
                prefixIcon: const Icon(
                  Icons.search_rounded,
                  color: tayarakMuted,
                ),
                counterText: '',
                filled: true,
                fillColor: tayarakCanvas,
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                  borderSide: BorderSide.none,
                ),
              ),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              children: [
                if (located)
                  ChoicePill(
                    label: tr('الأقرب ليّا'),
                    icon: Icons.near_me_outlined,
                    selected: view == _View.near,
                    onTap: () => setState(() => chosen = _View.near),
                  ),
                if (timed)
                  ChoicePill(
                    label: tr('مفتوح دلوقتي'),
                    selected: view == _View.open,
                    onTap: () => setState(() => chosen = _View.open),
                  ),
                ChoicePill(
                  label: tr('الكل'),
                  selected: view == _View.all,
                  onTap: () => setState(() => chosen = _View.all),
                ),
              ],
            ),
          ],
          if (rows?.invoicesOpen == true) ...[
            Hint(
              tr(
                'ابعت صورة الروشتة للصيدلية. هترد عليك بفاتورة فيها الأدوية والسعر، وتطلبها من السلة مع أي حاجة تانية.',
              ),
            ),
            InvoiceNumberBox(api: widget.api),
          ],
          if (error != null) Notice(error!),
          if (busy) const LinearProgressIndicator(minHeight: 2),
          if (rows == null && error == null) const LoadingState(),
          if (rows != null && (!rows.open || items.isEmpty))
            EmptyState(
              icon: Icons.local_pharmacy_outlined,
              title: rows.open
                  ? tr('مفيش صيدليات في منطقتك لسه')
                  : tr('محادثة الصيدليات لسه مش متاحة في منطقتك'),
            ),
          if (items.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8, bottom: 4),
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 8,
                children: [
                  Semantics(
                    header: true,
                    child: Text(
                      located && view != _View.all
                          ? tr('صيدليات قريبة منك')
                          : tr('صيدليات منطقتك'),
                      style: const TextStyle(
                        fontSize: 16,
                        height: 1.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  Text(
                    located && view != _View.all
                        ? tr('مرتّبة بالأقرب')
                        : tr('مرتّبة بالاسم'),
                    style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
                  ),
                ],
              ),
            ),
          if (items.isNotEmpty && !located)
            Hint(
              tr('لما يبقى ليك عنوان محفوظ هنا، هنرتّبلك الصيدليات بالأقرب.'),
              icon: Icons.near_me_outlined,
            ),
          if (items.isNotEmpty && shown.isEmpty)
            EmptyState(
              icon: Icons.search_off_rounded,
              title: words.isEmpty
                  ? tr('مفيش صيدلية مفتوحة دلوقتي')
                  : tr('مفيش صيدلية بالبحث ده'),
            ),
          for (final branch in shown)
            _PharmacyCard(
              key: ValueKey(branch.branchId),
              branch: branch,
              onTalk: busy ? null : () => talk(branch),
              onPhoto: busy ? null : () => talk(branch, photo: true),
            ),
          // Always there: a conversation, not a sale.
          if (rows != null && rows.open)
            Hint(
              rows.invoicesOpen
                  ? pharmacyInvoiceNotice(rows.retentionDays)
                  : pharmacyChatNotice(rows.retentionDays),
            ),
        ],
      ),
    );
  }
}

/// One pharmacy: its name and rating, where it is, whether it is open, and the two ways to ask it. A shut one is grey
/// and offers only a conversation that already began.
class _PharmacyCard extends StatelessWidget {
  const _PharmacyCard({
    super.key,
    required this.branch,
    required this.onTalk,
    required this.onPhoto,
  });
  final PharmacyBranch branch;
  final VoidCallback? onTalk, onPhoto;

  Widget _fact(IconData icon, String words) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Icon(icon, size: 15, color: tayarakMuted),
      const SizedBox(width: 4),
      Flexible(
        child: Text(
          words,
          style: const TextStyle(
            color: tayarakMuted,
            fontSize: 12.5,
            height: 1.5,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    final shut = branch.openNow == false, began = branch.conversationId != null;
    final note = branchNote(branch.name, branch.label);
    final rating = branch.rating, hours = branch.hoursLine();
    final talk = FilledButton.icon(
      onPressed: onTalk,
      icon: const Icon(Icons.chat_bubble_outline_rounded, size: 18),
      label: Text(began ? tr('كمّل المحادثة') : tr('كلّم الصيدلية')),
    );
    final photo = OutlinedButton.icon(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(64, 52),
        padding: const EdgeInsets.symmetric(horizontal: 16),
        foregroundColor: tayarakInk,
        side: const BorderSide(color: tayarakLine, width: 1.5),
      ),
      onPressed: onPhoto,
      icon: const Icon(
        Icons.photo_camera_outlined,
        size: 18,
        color: tayarakRed,
      ),
      label: Text(tr('روشتة')),
    );
    // Large words need the whole line each.
    final large = MediaQuery.textScalerOf(context).scale(14) > 18;
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 6),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: tayarakSurface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: tayarakLine),
        boxShadow: shut
            ? null
            : const [
                BoxShadow(
                  color: Color(0x0F1B1B1F),
                  blurRadius: 14,
                  offset: Offset(0, 4),
                ),
              ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              PicBox(
                icon: Icons.local_pharmacy_outlined,
                size: 56,
                radius: 16,
                fill: shut ? tayarakTint : tayarakRed,
                color: shut ? tayarakMuted : Colors.white,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          isolate(branch.name),
                          style: TextStyle(
                            color: shut ? tayarakMuted : tayarakInk,
                            fontSize: 15.5,
                            height: 1.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        if (rating != null &&
                            rating.count > 0 &&
                            rating.average != null)
                          RatingBeside(
                            average: rating.average!.toStringAsFixed(1),
                            count: rating.count,
                          ),
                        if (branch.unread > 0)
                          Badge.count(
                            count: branch.unread,
                            backgroundColor: tayarakRed,
                            textColor: Colors.white,
                          ),
                      ],
                    ),
                    if (note != null || branch.address.isNotEmpty)
                      Text.rich(
                        TextSpan(
                          children: [
                            if (note != null)
                              TextSpan(
                                text: isolate(note),
                                style: TextStyle(
                                  color: shut ? tayarakMuted : tayarakInk,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            if (note != null && branch.address.isNotEmpty)
                              const TextSpan(text: ' • '),
                            if (branch.address.isNotEmpty)
                              TextSpan(text: isolate(branch.address)),
                          ],
                        ),
                        style: const TextStyle(
                          color: tayarakMuted,
                          fontSize: 12.5,
                          height: 1.6,
                        ),
                      ),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 10,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        if (branch.openNow != null)
                          StatusChip(
                            shut ? tr('مقفول دلوقتي') : tr('مفتوح دلوقتي'),
                            tone: shut ? Tone.neutral : Tone.success,
                          ),
                        if (branch.meters case final meters?)
                          _fact(Icons.near_me_outlined, distanceText(meters)),
                        if (hours != null) _fact(Icons.schedule, hours),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (!shut) ...[
            const SizedBox(height: 12),
            if (large) ...[
              talk,
              const SizedBox(height: 8),
              photo,
            ] else
              Row(
                children: [
                  Expanded(child: talk),
                  const SizedBox(width: 10),
                  photo,
                ],
              ),
          ] else if (began) ...[
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: onTalk,
              icon: const Icon(Icons.chat_bubble_outline_rounded, size: 18),
              label: Text(tr('كمّل المحادثة')),
            ),
          ],
        ],
      ),
    );
  }
}
