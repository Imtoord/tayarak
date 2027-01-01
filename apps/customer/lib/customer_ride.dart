/// Personal ride (مشوار شخصي, docs/production/PERSONAL_RIDE.md): what the app says about a ride, and a ride in a list.
/// Asking for a ride is ride_request.dart, choosing one place of it ride_place.dart, and following it ride_follow.dart.
///
/// The fare is paid in cash to the Rider at the end. Nothing here invents a price, a position or an arrival time: what
/// the service does not send is shown as not known yet.
library;

import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'ride_follow.dart';

export 'ride_follow.dart' show CustomerRideScreen, RideAgain;
export 'ride_frame.dart' show rideVehicleIcon, rideVehicleLabel;
export 'ride_place.dart' show RidePointPicker, outOfTown;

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
