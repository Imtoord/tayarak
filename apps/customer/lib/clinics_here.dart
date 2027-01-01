import 'package:flutter/foundation.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'saved_area.dart';

/// The customer's area by its id, as the app knows it already; it asks the service only when it does not.
Future<String?> areaOf(TayarakApi api) async =>
    SavedArea.of(api).region?.id ??
    await SavedArea.of(api).restore(await api.cart(), await api.regions());

/// Whether doctors can be booked in the customer's area, for the places that show only then: the card on the home, the
/// search and «ناسي». Clinics are closed everywhere until staff open a region (docs/production/CLINICS.md).
class ClinicsHere extends ChangeNotifier {
  ClinicsHere(this.api);
  static final _known = Expando<ClinicsHere>('clinics');
  static ClinicsHere of(TayarakApi api) => _known[api] ??= ClinicsHere(api);

  final TayarakApi api;
  int _asked = 0;
  DoctorList? _list;
  String? regionId;

  /// People saved here stay within reach of the one who wrote them, also after clinics close again.
  bool _people = false;

  bool get open => _list?.open ?? false;
  bool get showPeople => open || _people;
  List<Doctor> get doctors => open ? _list!.items : const [];
  DoctorList? get list => open ? _list : null;

  /// Quiet: a failure keeps what was known. Another account starts from nothing.
  Future<void> load() async {
    final asked = ++_asked;
    if (!api.authenticated) return _set(null, null, false);
    try {
      final area = await areaOf(api);
      if (asked != _asked) return;
      if (area == null) return _set(null, null, false);
      final next = await api.doctors(area);
      final people = !next.open && (await api.myPeople()).items.isNotEmpty;
      if (asked == _asked) _set(area, next, people);
    } on ApiException catch (e) {
      if (asked == _asked && e.closed) _set(null, null, false);
    } on Object {
      // Something the app cannot read: as good as closed, and never an error on the home.
    }
  }

  void _set(String? area, DoctorList? list, bool people) {
    regionId = area;
    _list = list;
    _people = people;
    notifyListeners();
  }
}
