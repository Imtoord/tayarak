/// «الطلبات» states and the screens around a delivery (design v5, docs/design/v5/rider-01…03.png):
///
/// - [OfflineHero] and [AccountChecks]: offline, one big «ابدأ الشغل» and what the account needs (٢).
/// - [SearchingCard]: online and waiting (٣). The picture is drawn art, not a map of where the Rider is.
/// - [ApprovalSteps]: a new account waiting for staff, step by step (١٨).
/// - [ProblemSheet]: «فيه مشكلة في الطلب؟» (٨), the topics the service already knows.
/// - [DeliveredScreen]: after a hand-over that went through (٧), only the order's real figures.
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'rider_design.dart';
import 'rider_earnings.dart' show riderDay;
import 'rider_profile.dart' show KnownFacts, ProfileFacts;

/// The pill on the trip's map: how many offers wait on «الطلبات».
String waitingOffersText(int n) => counted(
  n,
  one: tr('عرض جديد مستنيك'),
  two: tr('عرضين جداد مستنيينك'),
  few: tr('{n} عروض جديدة مستنياك', {'n': n}),
  many: tr('{n} عرض جديد مستنيك', {'n': n}),
);

/// Offline (design v5 ٢): the dark card with the one green button.
class OfflineHero extends StatelessWidget {
  const OfflineHero({super.key, required this.label, required this.onStart});

  /// «ابدأ الشغل», or with the location when Android has not allowed it yet.
  final String label;
  final VoidCallback? onStart;
  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(top: 16),
    padding: const EdgeInsets.fromLTRB(18, 24, 18, 18),
    decoration: BoxDecoration(
      color: tayarakInk,
      borderRadius: BorderRadius.circular(24),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const ExcludeSemantics(
          child: Icon(Icons.nightlight_round, color: tayarakGold, size: 56),
        ),
        const SizedBox(height: 8),
        Text(
          tr('انت مش متصل دلوقتي'),
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 23,
            fontWeight: FontWeight.w900,
          ),
        ),
        Text(
          tr('افتح علشان الطلبات القريبة توصلك'),
          textAlign: TextAlign.center,
          style: TextStyle(
            color: Colors.white.withValues(alpha: 0.85),
            fontSize: 15,
          ),
        ),
        const SizedBox(height: 18),
        FilledButton.icon(
          style: FilledButton.styleFrom(
            backgroundColor: successInk,
            foregroundColor: Colors.white,
            disabledBackgroundColor: Colors.white.withValues(alpha: 0.2),
            disabledForegroundColor: Colors.white,
            minimumSize: const Size.fromHeight(bigButtonHeight),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16),
            ),
            textStyle: const TextStyle(
              fontFamily: 'Cairo',
              fontSize: 18,
              fontWeight: FontWeight.w800,
            ),
          ),
          onPressed: onStart,
          icon: const Icon(Icons.power_settings_new, size: 24),
          label: Text(label, textAlign: TextAlign.center),
        ),
      ],
    ),
  );
}

/// «حسابك» under the offline card: whether the account can take offers, the photo customers see, the vehicle and the
/// phone's location. Each line comes from the service or Android; a line that does not answer is left out.
class AccountChecks extends StatefulWidget {
  const AccountChecks({
    super.key,
    required this.api,
    required this.facts,
    required this.rider,
    required this.location,
    required this.onPhoto,
  });
  final TayarakApi api;
  final ValueNotifier<ProfileFacts> facts;
  final RiderSelf rider;

  /// Null in a build that does not read the phone's position.
  final bool? location;
  final VoidCallback? onPhoto;
  @override
  State<AccountChecks> createState() => _AccountChecksState();
}

class _AccountChecksState extends State<AccountChecks> {
  @override
  void initState() {
    super.initState();
    () async {
      try {
        final value = await widget.api.riderPhotoStatus();
        if (mounted) setState(() => widget.facts.put((f) => f.photo = value));
      } catch (_) {
        // Informational only.
      }
    }();
  }

  @override
  Widget build(BuildContext context) {
    final rider = widget.rider, photo = widget.facts.value.photo;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionTitle(tr('حسابك')),
        KitList(
          children: [
            KitRow(
              icon: Icons.verified_user_outlined,
              title: rider.status == 'ACTIVE'
                  ? tr('حساب شغّال')
                  : tr('موقوف عن العروض'),
              subtitle: rider.status == 'ACTIVE'
                  ? tr('تقدر تستقبل عروض')
                  : tr('كلّم الإدارة علشان ترجع تستقبل'),
              trailing: rider.status == 'ACTIVE'
                  ? StatusChip(tr('تمام'), tone: Tone.success)
                  : StatusChip(tr('موقوف'), tone: Tone.warning),
            ),
            if (photo != null)
              KitRow(
                icon: Icons.account_circle_outlined,
                title: tr('صورتك'),
                subtitle: tr('العميل بيشوفها وانت شايل طلبه'),
                onTap: widget.onPhoto,
                trailing: photoChip(photo),
              ),
            if (rider.vehicleType != null)
              KitRow(
                icon: Icons.two_wheeler,
                title: tr('مركبتك'),
                subtitle: liveVehicles[rider.vehicleType] ?? rider.vehicleType!,
              ),
            KitRow(
              icon: Icons.location_on_outlined,
              title: tr('الموقع'),
              subtitle: widget.location == null
                  ? tr('هنطلبه لما تشغّل الاستقبال')
                  : widget.location!
                  ? tr('مسموح')
                  : tr('مش مسموح للتطبيق'),
              trailing: widget.location == true
                  ? StatusChip(tr('تمام'), tone: Tone.success)
                  : null,
            ),
          ],
        ),
      ],
    );
  }
}

/// The photo's state in one chip, from the same answer as «صورتي».
Widget photoChip(RiderPhotoStatus photo) {
  if (photo.waitingSince != null) {
    return StatusChip(tr('بتتراجع'), tone: Tone.info);
  }
  if (photo.refusedBecause != null) {
    return StatusChip(tr('اترفضت'), tone: Tone.warning);
  }
  if (photo.inUse) return StatusChip(tr('اتقبلت'), tone: Tone.success);
  return StatusChip(tr('مفيش صورة'), tone: Tone.warning);
}

/// Online and waiting (design v5 ٣): a calm picture, and whether this phone's position is reaching the service.
class SearchingCard extends StatelessWidget {
  const SearchingCard({super.key, this.sentSecondsAgo});

  /// How long ago this phone last sent its position; null when unknown.
  final int? sentSecondsAgo;
  @override
  Widget build(BuildContext context) {
    final seconds = sentSecondsAgo;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 12),
        ExcludeSemantics(
          child: ClipRRect(
            borderRadius: BorderRadius.circular(22),
            child: SizedBox(
              height: 190,
              child: Stack(
                alignment: Alignment.center,
                children: [
                  // Drawn art in the map's colours; not where the Rider is.
                  const Positioned.fill(
                    child: ColoredBox(color: Color(0xFFEEF2EE)),
                  ),
                  const Positioned(
                    left: 0,
                    right: 0,
                    top: 70,
                    child: SizedBox(
                      height: 22,
                      child: ColoredBox(color: Color(0xFFC9DDF2)),
                    ),
                  ),
                  for (final x in [0.12, 0.5, 0.82])
                    Positioned.fill(
                      child: Align(
                        alignment: Alignment(x * 2 - 1, 0),
                        child: const SizedBox(
                          width: 12,
                          height: double.infinity,
                          child: ColoredBox(color: Colors.white),
                        ),
                      ),
                    ),
                  Container(
                    width: 170,
                    height: 170,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: tayarakRed.withValues(alpha: 0.08),
                    ),
                  ),
                  Container(
                    width: 104,
                    height: 104,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: tayarakRed.withValues(alpha: 0.14),
                    ),
                  ),
                  Container(
                    width: 62,
                    height: 62,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: tayarakRed,
                      border: Border.all(color: Colors.white, width: 4),
                    ),
                    child: const Icon(
                      Icons.delivery_dining,
                      color: Colors.white,
                      size: 30,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: 14),
        Text(
          tr('مستني طلب'),
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w900),
        ),
        Text(
          tr('خليك قريب من المحلات علشان العرض يوصلك أسرع'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted, fontSize: 14.5),
        ),
        if (seconds != null)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              tr('الموقع بيتبعت • آخر تحديث من {time}', {
                'time': seconds < 60
                    ? secondsText(seconds)
                    : minutesText(seconds ~/ 60),
              }),
              textAlign: TextAlign.center,
              style: const TextStyle(
                color: successInk,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        Text(
          tr('لو النت قطع، العروض هتظهر أول ما يرجع.'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted, fontSize: 13),
        ),
      ],
    );
  }
}

/// A new account waiting for staff (design v5 ١٨): what is done, what is left, and the one thing to do now.
class ApprovalSteps extends StatefulWidget {
  const ApprovalSteps({
    super.key,
    required this.api,
    required this.facts,
    required this.onPhoto,
    required this.onSupport,
  });
  final TayarakApi api;
  final ValueNotifier<ProfileFacts> facts;
  final VoidCallback? onPhoto, onSupport;
  @override
  State<ApprovalSteps> createState() => _ApprovalStepsState();
}

class _ApprovalStepsState extends State<ApprovalSteps> {
  @override
  void initState() {
    super.initState();
    () async {
      try {
        final value = await widget.api.riderPhotoStatus();
        if (mounted) setState(() => widget.facts.put((f) => f.photo = value));
      } catch (_) {
        // Informational only.
      }
    }();
  }

  @override
  Widget build(BuildContext context) {
    final photo = widget.facts.value.photo;
    final photoDone =
        photo != null && (photo.inUse || photo.waitingSince != null);
    Widget step(int number, String title, String note, {bool? done}) {
      final now = done == null;
      return MergeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: done == true
                      ? successInk
                      : now
                      ? tayarakRed
                      : tayarakCanvas,
                ),
                child: Center(
                  child: done == true
                      ? const Icon(Icons.check, color: Colors.white)
                      : Text(
                          '$number',
                          style: TextStyle(
                            color: now ? Colors.white : tayarakMuted,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      note,
                      style: const TextStyle(color: tayarakMuted, fontSize: 13),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 20),
        Center(
          child: Container(
            width: 96,
            height: 96,
            decoration: const BoxDecoration(
              color: tayarakGoldSoft,
              shape: BoxShape.circle,
            ),
            child: const Icon(
              Icons.hourglass_bottom,
              color: warningInk,
              size: 48,
            ),
          ),
        ),
        const SizedBox(height: 14),
        Text(
          tr('حسابك اتعمل'),
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 25, fontWeight: FontWeight.w900),
        ),
        Text(
          tr('هنتواصل معاك خلال 24 ساعة'),
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        Text(
          tr('هنكلمك على رقمك، وبعد الموافقة تبدأ تستقبل عروض'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: tayarakMuted, fontSize: 15),
        ),
        const SizedBox(height: 16),
        RiderPanel(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              step(1, tr('عملت الحساب'), tr('بياناتك وصلت لطيارك'), done: true),
              step(
                2,
                tr('حط صورتك'),
                photo?.waitingSince != null
                    ? tr('صورتك بتتراجع')
                    : tr('العميل بيشوفها وانت شايل طلبه'),
                done: photoDone ? true : null,
              ),
              step(
                3,
                tr('موافقة الإدارة'),
                tr('هنكلمك على رقمك خلال 24 ساعة'),
                done: photoDone ? null : false,
              ),
            ],
          ),
        ),
        if (photo != null && !photoDone)
          bigButton(
            tr('صوّر صورتك'),
            icon: Icons.photo_camera_outlined,
            onPressed: widget.onPhoto,
          ),
        quietButton(
          tr('كلّم المساعدة'),
          icon: Icons.support_agent,
          onPressed: widget.onSupport,
        ),
      ],
    );
  }
}

/// «فيه مشكلة في الطلب؟» (design v5 ٨): the topics the support service already knows, each one a request about this
/// order, and «كلّم الدعم» for the Rider's own requests. Nothing is cancelled, refunded or paid from here.
class ProblemSheet extends StatelessWidget {
  const ProblemSheet({
    super.key,
    required this.code,
    required this.place,
    required this.onTopic,
    required this.onSupport,
  });
  final String code;
  final String? place;

  /// Takes the topic tapped, a key of [supportTopics].
  final ValueChanged<String> onTopic;
  final VoidCallback onSupport;

  static const icons = {
    'LATE': Icons.hourglass_bottom,
    'ITEMS': Icons.shopping_bag_outlined,
    'SHOP': Icons.storefront_outlined,
    'PAYMENT': Icons.payments_outlined,
    'DELIVERY': Icons.wrong_location_outlined,
    'OTHER': Icons.more_horiz,
  };
  @override
  Widget build(BuildContext context) => SafeArea(
    child: ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.85,
      ),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      tr('إيه المشكلة؟'),
                      style: const TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ),
                ),
                RoundAction(
                  icon: Icons.close,
                  tooltip: MaterialLocalizations.of(context).closeButtonTooltip,
                  size: 48,
                  onPressed: () => Navigator.pop(context),
                ),
              ],
            ),
            Text(
              [
                tr('طلب {code}', {'code': code}),
                if (place != null && place!.isNotEmpty) place!,
              ].join(' • '),
              style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
            ),
            Text(
              tr('اختار الأقرب واكتب لطيارك، والرد هيوصلك في «المساعدة».'),
              style: const TextStyle(color: tayarakMuted, fontSize: 13.5),
            ),
            const SizedBox(height: 6),
            KitList(
              children: [
                for (final entry in icons.entries)
                  if (supportTopics[entry.key] != null)
                    KitRow(
                      icon: entry.value,
                      title: supportTopics[entry.key]!,
                      onTap: () => onTopic(entry.key),
                    ),
              ],
            ),
            const SizedBox(height: 12),
            FilledButton.icon(
              style: FilledButton.styleFrom(
                backgroundColor: tayarakCanvas,
                foregroundColor: tayarakInk,
                minimumSize: const Size.fromHeight(56),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                ),
                textStyle: const TextStyle(
                  fontFamily: 'Cairo',
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                ),
              ),
              onPressed: onSupport,
              icon: const Icon(Icons.headset_mic_outlined),
              label: Text(tr('كلّم الدعم')),
            ),
          ],
        ),
      ),
    ),
  );
}

/// What a hand-over that went through recorded, from the order the screen held: the delivery fee, what was paid to
/// the shops, and what was taken from the customer. Kept apart; nothing is added up here.
class Delivered {
  const Delivered({
    required this.orderId,
    required this.feePiasters,
    required this.paidShopsPiasters,
    required this.collectedPiasters,
  });
  final String orderId;
  final int feePiasters, paidShopsPiasters, collectedPiasters;
}

/// After a delivery (design v5 ٧): what the Rider made on it and the money that went through their hands. The
/// commission is the one recorded on the order in the Rider's own statement; until it is there, the screen shows the
/// delivery fee collected and says the commission will show on the statement.
class DeliveredScreen extends StatefulWidget {
  const DeliveredScreen({
    super.key,
    required this.api,
    required this.delivered,
    required this.onStatement,
    this.clock,
  });
  final TayarakApi api;
  final Delivered delivered;
  final VoidCallback onStatement;
  final DateTime Function()? clock;
  @override
  State<DeliveredScreen> createState() => _DeliveredScreenState();
}

class _DeliveredScreenState extends State<DeliveredScreen> {
  int? commission;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final today = riderDay(cairoClock((widget.clock ?? DateTime.now)()));
      final statement = await widget.api.liveStatement(weekOf: today);
      final rows = statement.rows.where(
        (r) =>
            r.orderId == widget.delivered.orderId &&
            r.kind == 'RIDER_COMMISSION_ACCRUAL' &&
            !r.reversed,
      );
      if (rows.isEmpty || !mounted) return;
      setState(
        () => commission = rows.fold<int>(0, (s, r) => s + r.amountPiasters),
      );
    } catch (_) {
      // The fee alone is shown.
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = widget.delivered, cut = commission;
    return Scaffold(
      body: SafeArea(
        child: KitPage(
          bottom: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              bigButton(
                tr('ارجع للطلبات'),
                onPressed: () => Navigator.of(context).pop(),
              ),
              quietButton(
                tr('افتح كشف حسابك'),
                onPressed: () {
                  Navigator.of(context).pop();
                  widget.onStatement();
                },
              ),
            ],
          ),
          children: [
            const SizedBox(height: 28),
            Center(
              child: Container(
                width: 120,
                height: 120,
                decoration: const BoxDecoration(
                  color: successSoft,
                  shape: BoxShape.circle,
                ),
                child: Center(
                  child: Container(
                    width: 68,
                    height: 68,
                    decoration: const BoxDecoration(
                      color: successInk,
                      shape: BoxShape.circle,
                    ),
                    child: const Icon(
                      Icons.check_rounded,
                      color: Colors.white,
                      size: 44,
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 18),
            Semantics(
              header: true,
              liveRegion: true,
              child: Text(
                tr('اتسلّم، تسلم إيدك'),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 26,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ),
            Text(
              tr('الفلوس اتسجلت في حسابك'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: tayarakMuted, fontSize: 15),
            ),
            const SizedBox(height: 20),
            Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                color: successSoft,
                borderRadius: BorderRadius.circular(22),
              ),
              child: Column(
                children: [
                  Text(
                    cut == null
                        ? tr('رسوم التوصيل اللي حصّلتها')
                        : tr('كسبت من التوصيلة دي'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      color: successInk,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  Text(
                    egp(cut == null ? d.feePiasters : d.feePiasters - cut),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      color: successInk,
                      fontSize: 36,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  if (cut == null)
                    Text(
                      tr('العمولة عليها هتظهر في كشف حسابك'),
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: successInk, fontSize: 13),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            RiderPanel(
              child: Column(
                children: [
                  if (d.paidShopsPiasters > 0)
                    KvLine(
                      label: tr('دفعت للمحل'),
                      value: egp(d.paidShopsPiasters),
                    ),
                  KvLine(
                    label: tr('أخدت من العميل'),
                    value: egp(d.collectedPiasters),
                  ),
                  KvLine(label: tr('رسوم التوصيل'), value: egp(d.feePiasters)),
                  if (cut != null)
                    KvLine(label: tr('عمولة طيارك عليها'), value: egp(cut)),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
