/// The one drop-down of the apps (owner, 17 December 2026: every drop-down custom and the same). A field that looks
/// like the other fields; a tap opens a sheet from the bottom with the choices, the chosen one ticked, and a search
/// box when there are many. It is a form field: `validator` works as on a text field.
library;

import 'package:material_ui/material_ui.dart';

import 'l10n.dart';
import 'ui.dart';

/// One choice. [short] is what the closed field shows when [label] is long (for example a payment mode).
class SelectOption<T> {
  const SelectOption(this.value, this.label, {this.subtitle, this.short});
  final T value;
  final String label;
  final String? subtitle, short;
}

class TayarakSelect<T> extends FormField<T> {
  TayarakSelect({
    super.key,
    required List<SelectOption<T>> options,
    super.initialValue,
    InputDecoration decoration = const InputDecoration(),
    ValueChanged<T?>? onChanged,
    super.validator,
    String? hint,

    /// What is asked for, where the page writes it over the field and not in it.
    String? title,
  }) : super(
         autovalidateMode: recheck,
         enabled: onChanged != null,
         builder: (field) {
           final state = field as _TayarakSelectState<T>;
           final chosen = options
               .where((o) => o.value == field.value)
               .firstOrNull;
           final theme = Theme.of(field.context);
           final enabled = onChanged != null;
           final label = title ?? decoration.labelText;
           final press = !enabled
               ? null
               : () async {
                   final picked = await showSelectSheet<T>(
                     field.context,
                     title: label ?? hint ?? tr('اختار'),
                     options: options,
                     selected: field.value,
                   );
                   if (picked == null || !state.mounted) return;
                   field.didChange(picked.value);
                   onChanged(picked.value);
                 };
           return Semantics(
             button: true,
             enabled: enabled,
             label: [
               ?label,
               chosen?.label ?? hint ?? tr('اختار'),
             ].join(tr('، ')),
             excludeSemantics: true,
             onTap: press,
             child: InkWell(
               borderRadius: BorderRadius.circular(14),
               onTap: press,
               child: InputDecorator(
                 isEmpty: chosen == null,
                 decoration: decoration
                     .applyDefaults(theme.inputDecorationTheme)
                     .copyWith(
                       enabled: enabled,
                       errorText: field.errorText,
                       hintText: hint,
                       suffixIcon: Icon(
                         Icons.keyboard_arrow_down_rounded,
                         color: enabled ? tayarakInk : tayarakField,
                       ),
                     ),
                 child: chosen == null
                     ? null
                     : Text(
                         chosen.short ?? chosen.label,
                         maxLines: 1,
                         overflow: TextOverflow.ellipsis,
                         style: theme.textTheme.bodyLarge?.copyWith(
                           color: enabled ? tayarakInk : tayarakMuted,
                         ),
                       ),
               ),
             ),
           );
         },
       );

  @override
  FormFieldState<T> createState() => _TayarakSelectState<T>();
}

class _TayarakSelectState<T> extends FormFieldState<T> {
  @override
  void didUpdateWidget(TayarakSelect<T> old) {
    super.didUpdateWidget(old);
    // A parent that rebuilds with a new initial value (for example after a reload) moves the field with it.
    if (old.initialValue != widget.initialValue) setValue(widget.initialValue);
  }
}

/// The sheet on its own, for a screen that asks for one choice without a field.
Future<SelectOption<T>?> showSelectSheet<T>(
  BuildContext context, {
  required String title,
  required List<SelectOption<T>> options,
  T? selected,
}) => showModalBottomSheet<SelectOption<T>>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  showDragHandle: true,
  backgroundColor: tayarakSurface,
  shape: const RoundedRectangleBorder(
    borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
  ),
  builder: (context) =>
      _SelectSheet<T>(title: title, options: options, selected: selected),
);

class _SelectSheet<T> extends StatefulWidget {
  const _SelectSheet({
    required this.title,
    required this.options,
    required this.selected,
  });
  final String title;
  final List<SelectOption<T>> options;
  final T? selected;
  @override
  State<_SelectSheet<T>> createState() => _SelectSheetState<T>();
}

class _SelectSheetState<T> extends State<_SelectSheet<T>> {
  String query = '';

  /// A search box only where scrolling to a choice would take long.
  bool get searchable => widget.options.length > 7;

  @override
  Widget build(BuildContext context) {
    final words = query.trim().toLowerCase();
    final shown = words.isEmpty
        ? widget.options
        : widget.options
              .where(
                (o) =>
                    o.label.toLowerCase().contains(words) ||
                    (o.subtitle?.toLowerCase().contains(words) ?? false),
              )
              .toList();
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.75,
      ),
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(20, 0, 20, 8),
              child: Semantics(
                header: true,
                child: Text(
                  widget.title,
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ),
            if (searchable)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: TextField(
                  autofocus: false,
                  onChanged: (value) => setState(() => query = value),
                  decoration: InputDecoration(
                    hintText: tr('دوّر'),
                    prefixIcon: const Icon(Icons.search),
                  ),
                ),
              ),
            Flexible(
              child: shown.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.all(24),
                      child: Text(
                        tr('مفيش اختيار بالاسم ده.'),
                        textAlign: TextAlign.center,
                        style: const TextStyle(color: tayarakMuted),
                      ),
                    )
                  : ListView.separated(
                      shrinkWrap: true,
                      padding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
                      itemCount: shown.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 4),
                      itemBuilder: (context, index) {
                        final option = shown[index];
                        final on = option.value == widget.selected;
                        return Semantics(
                          selected: on,
                          button: true,
                          child: Material(
                            color: on ? tayarakRedSoft : Colors.transparent,
                            borderRadius: BorderRadius.circular(14),
                            child: InkWell(
                              borderRadius: BorderRadius.circular(14),
                              onTap: () => Navigator.pop(context, option),
                              child: ConstrainedBox(
                                constraints: const BoxConstraints(
                                  minHeight: 52,
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 8,
                                  ),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Text(
                                              option.label,
                                              style: TextStyle(
                                                fontSize: 15.5,
                                                fontWeight: on
                                                    ? FontWeight.w900
                                                    : FontWeight.w600,
                                                color: on
                                                    ? tayarakDeepRed
                                                    : tayarakInk,
                                              ),
                                            ),
                                            if (option.subtitle != null)
                                              Text(
                                                option.subtitle!,
                                                style: const TextStyle(
                                                  color: tayarakMuted,
                                                  fontSize: 13,
                                                ),
                                              ),
                                          ],
                                        ),
                                      ),
                                      const SizedBox(width: 10),
                                      Icon(
                                        on
                                            ? Icons.check_circle
                                            : Icons.circle_outlined,
                                        color: on ? tayarakRed : tayarakField,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
