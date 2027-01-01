import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// Which vehicle comes: motorcycle, tuk-tuk, car. The same choice for a parcel, «اطلب أي حاجة» and a shop order; a ride
/// has its own list with the price of each (ride_request.dart).
/// The request goes only to Riders with the chosen kind, so when none of them is online the person reads it here, before
/// they wait. Only kinds the region has a price for are offered.
class VehicleChoice extends StatelessWidget {
  const VehicleChoice({
    super.key,
    required this.vehicles,
    required this.chosen,
    required this.onChosen,
    this.online,
  });
  final List<String> vehicles;
  final String? chosen;

  /// Null while it cannot be changed.
  final ValueChanged<String>? onChosen;

  /// The kinds with a Rider online now; null when it is not known, and then nothing is said.
  final Set<String>? online;

  @override
  Widget build(BuildContext context) {
    final change = onChosen;
    final nobody =
        chosen != null && online != null && !online!.contains(chosen);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: 8,
          children: [
            for (final v in vehicles)
              ChoicePill(
                label: liveVehicles[v] ?? v,
                icon: vehicleIcons[v],
                selected: v == chosen,
                onTap: change == null
                    ? null
                    : () {
                        if (v != chosen) change(v);
                      },
              ),
          ],
        ),
        if (nobody)
          Hint(
            vehicles.length > 1
                ? tr(
                    'مفيش {vehicle} متصل دلوقتي. ممكن تستنى أكتر، أو اختار وسيلة تانية.',
                    {'vehicle': liveVehicles[chosen] ?? chosen!},
                  )
                : tr('مفيش {vehicle} متصل دلوقتي. ممكن تستنى أكتر.', {
                    'vehicle': liveVehicles[chosen] ?? chosen!,
                  }),
            tone: Tone.warning,
          ),
      ],
    );
  }
}
