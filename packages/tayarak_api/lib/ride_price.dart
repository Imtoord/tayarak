/// The price of a personal ride before the trip (docs/production/PERSONAL_RIDE.md, «Agreeing on the price»). The
/// customer names it, and a Rider may ask for a higher one. Both use the same control: nobody types a number, so a
/// price outside the service's limits cannot be made.
library;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// The prices to choose from between [min] and [max]: whole pounds up to 50, then fives, because the fare is paid in
/// cash. [also] is in the list whatever it is: the suggested fare, or the one offered now.
List<int> fareSteps({required int min, required int max, required int also}) {
  final step = also < 5000 ? 100 : 500;
  return {
    if (also >= min && also <= max) also,
    for (var fare = (min / step).ceil() * step; fare <= max; fare += step) fare,
  }.toList()..sort();
}

/// The price in large figures between «−» and «+», over a line that shows how far down and up it can go.
class FareStepper extends StatelessWidget {
  const FareStepper({
    super.key,
    required this.fares,
    required this.value,
    required this.onChanged,
    this.note,
  });

  /// From [fareSteps]; [value] is one of them.
  final List<int> fares;
  final int value;
  final ValueChanged<int>? onChanged;

  /// What this price means, in one line.
  final String? note;

  void _set(int index) {
    if (fares[index] == value) return;
    HapticFeedback.selectionClick();
    onChanged!(fares[index]);
  }

  @override
  Widget build(BuildContext context) {
    final at = fares.indexOf(value), last = fares.length - 1;
    Widget button(IconData icon, String words, int next) => SizedBox.square(
      dimension: 56,
      child: IconButton(
        tooltip: words,
        onPressed: onChanged == null || next < 0 || next > last
            ? null
            : () => _set(next),
        style: IconButton.styleFrom(
          backgroundColor: tayarakCanvas,
          foregroundColor: tayarakInk,
          disabledBackgroundColor: tayarakCanvas,
          disabledForegroundColor: tayarakField,
        ),
        icon: Icon(icon, size: 28),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            button(Icons.remove, tr('قلّل السعر'), at - 1),
            const SizedBox(width: 8),
            Expanded(
              child: Semantics(
                liveRegion: true,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    egp(value),
                    style: const TextStyle(
                      fontSize: 36,
                      height: 1.3,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            button(Icons.add, tr('زوّد السعر'), at + 1),
          ],
        ),
        if (last > 0) ...[
          SliderTheme(
            data: SliderTheme.of(context).copyWith(
              trackHeight: 5,
              activeTrackColor: tayarakRed,
              inactiveTrackColor: tayarakLine,
              thumbColor: tayarakRed,
              overlayColor: tayarakRed.withValues(alpha: 0.12),
              tickMarkShape: SliderTickMarkShape.noTickMark,
              showValueIndicator: ShowValueIndicator.never,
            ),
            child: Slider(
              value: at.toDouble(),
              max: last.toDouble(),
              divisions: last,
              semanticFormatterCallback: (index) => egp(fares[index.round()]),
              onChanged: onChanged == null
                  ? null
                  : (index) => _set(index.round()),
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 12,
              children: [
                for (final (words, fare) in [
                  (tr('أقل سعر {fare}', {'fare': egp(fares.first)}), 0),
                  (tr('أعلى سعر {fare}', {'fare': egp(fares.last)}), last),
                ])
                  Text(
                    key: ValueKey('fare-end-$fare'),
                    words,
                    style: const TextStyle(color: tayarakMuted, fontSize: 13),
                  ),
              ],
            ),
          ),
        ],
        if (note != null) ...[
          const SizedBox(height: 8),
          Text(note!, textAlign: TextAlign.center),
        ],
      ],
    );
  }
}

/// Asks for one price in a sheet; null when the person closed it. [send] is the button's words with the price in them.
Future<int?> pickFare(
  BuildContext context, {
  required String title,
  required String about,
  required List<int> fares,
  required int start,
  required String Function(String fare) send,
}) => showModalBottomSheet<int>(
  context: context,
  showDragHandle: true,
  isScrollControlled: true,
  useSafeArea: true,
  builder: (_) => _FareSheet(title, about, fares, start, send),
);

class _FareSheet extends StatefulWidget {
  const _FareSheet(this.title, this.about, this.fares, this.start, this.send);
  final String title, about;
  final List<int> fares;
  final int start;
  final String Function(String fare) send;
  @override
  State<_FareSheet> createState() => _FareSheetState();
}

class _FareSheetState extends State<_FareSheet> {
  late int fare = widget.start;
  @override
  Widget build(BuildContext context) => SafeArea(
    child: SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            header: true,
            child: Text(
              widget.title,
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
            ),
          ),
          Text(widget.about, style: const TextStyle(color: tayarakMuted)),
          const SizedBox(height: 18),
          FareStepper(
            fares: widget.fares,
            value: fare,
            onChanged: (next) => setState(() => fare = next),
          ),
          const SizedBox(height: 18),
          FilledButton(
            onPressed: () => Navigator.pop(context, fare),
            child: Text(widget.send(egp(fare)), textAlign: TextAlign.center),
          ),
        ],
      ),
    ),
  );
}
