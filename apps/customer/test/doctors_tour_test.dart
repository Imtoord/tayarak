import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_search.dart';
import 'package:tayarak_customer/doctor_booking.dart';
import 'package:tayarak_customer/doctor_turn.dart';
import 'package:tayarak_customer/doctors_list.dart';
import 'package:tayarak_customer/l10n_en.dart';
import 'package:tayarak_customer/main.dart';
import 'package:tayarak_customer/my_people.dart';

import 'connected_test.dart' show logged, response;
import 'doctors_world.dart';
import 'tour.dart';

// Every page of doctors and clinics as people see it: both languages, on a common phone and on the narrowest one with
// words at twice their size. With --dart-define=CAPTURE_DIR=<folder> it also writes the pictures (see tour.dart).

Future<http.Response> around(http.Request r) async {
  final path = r.url.path;
  if (path.endsWith('/cart')) {
    return response({'id': 'c1', 'regionId': 'r1', 'version': 1, 'items': []});
  }
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'ديروط'},
    ]);
  }
  if (path.endsWith('/catalog/search')) {
    return response({'shops': [], 'products': []});
  }
  if (path.endsWith('/orders')) {
    return response({
      'items': [],
      'pageInfo': {'hasMore': false, 'nextCursor': null},
    });
  }
  return response({});
}

Future<TayarakApi> clinicCustomer(DoctorsWorld world) =>
    logged((r) async => await world.answer(r) ?? await around(r));

/// One page of the tour: what the service holds, the page, and the presses that lead to what is shown.
typedef Stop = ({
  void Function(DoctorsWorld world)? given,
  Widget Function(TayarakApi api, DoctorsWorld world) page,
  Future<void> Function(WidgetTester t)? then,
});

Doctor sameh(DoctorsWorld world) => Doctor.fromJson(world.doctors.first);

Future<void> press(WidgetTester t, Finder what) async {
  // A long page builds what is far below only on the way there.
  for (var i = 0; i < 12 && what.evaluate().isEmpty; i++) {
    await t.drag(find.byType(Scrollable).first, const Offset(0, -250));
    await t.pumpAndSettle();
  }
  await t.ensureVisible(what);
  await t.pumpAndSettle();
  await t.tap(what);
  await t.pumpAndSettle();
}

/// The home reads its area when it is pressed, as it does by itself after a session is opened.
Future<void> homeArea(WidgetTester t) => press(t, find.text(tr('الرئيسية')));

Finder key(String name) => find.byKey(Key(name));

final stops = <String, Stop>{
  '01-home': (
    given: null,
    page: (api, _) => CustomerHome(client: api),
    then: homeArea,
  ),
  '02-list': (
    given: null,
    page: (api, _) => DoctorsScreen(api: api, regionId: 'r1'),
    then: null,
  ),
  '03-doctor': (
    given: null,
    page: (api, world) => DoctorScreen(api: api, doctor: sameh(world)),
    then: null,
  ),
  '04-who': (
    given: (world) => world.people
      ..insert(
        0,
        DoctorsWorld.person(DoctorsWorld.self, 'SELF', 'أحمد حسن', 1996),
      )
      ..add(
        DoctorsWorld.person(
          DoctorsWorld.mother,
          'PARENT',
          'سعاد محمود',
          1965,
          sex: 'FEMALE',
        ),
      ),
    page: (api, world) => BookDoctorScreen(api: api, doctor: sameh(world)),
    then: (t) => press(t, _person),
  ),
  '05-add-person': (
    given: null,
    page: (api, _) => PersonForm(api: api),
    then: null,
  ),
  '06-day': (
    given: (world) => world.allowFollowUp('2027-01-05'),
    page: (api, world) => BookDoctorScreen(
      api: api,
      doctor: sameh(world),
      personId: DoctorsWorld.brother,
    ),
    then: null,
  ),
  '07-review': (
    given: null,
    page: (api, world) => BookDoctorScreen(
      api: api,
      doctor: sameh(world),
      personId: DoctorsWorld.brother,
    ),
    then: (t) => press(t, key('booking-next')),
  ),
  '08-turn': (
    given: (world) => world.bookings.add(world.booking('b1')),
    page: (api, _) => DoctorTurnScreen(api: api, id: 'b1'),
    then: null,
  ),
  '09-asked': (
    given: (world) => world.bookings.add(
      world.booking('b1', status: 'REQUESTED', day: '2027-01-02', turn: 3),
    ),
    page: (api, _) => DoctorTurnScreen(api: api, id: 'b1', justBooked: true),
    then: null,
  ),
  '10-move': (
    given: (world) => world.bookings.add(world.booking('b1')),
    page: (api, _) => DoctorTurnScreen(api: api, id: 'b1'),
    then: (t) => press(t, key('postpone')),
  ),
  '11-cancel': (
    given: (world) => world.bookings.add(world.booking('b1')),
    page: (api, _) => DoctorTurnScreen(api: api, id: 'b1'),
    then: (t) => press(t, key('cancel-turn')),
  ),
  '12-after': (
    given: (world) => world.bookings.add(
      world.booking(
        'b1',
        status: 'COMPLETED',
        canComplain: true,
        followUp: {'allowed': true, 'reason': null, 'until': '2027-01-15'},
      ),
    ),
    page: (api, _) => DoctorTurnScreen(api: api, id: 'b1'),
    then: null,
  ),
  '13-complaint': (
    given: (world) => world.bookings.add(
      world.booking('b1', status: 'COMPLETED', canComplain: true),
    ),
    page: (api, _) => DoctorTurnScreen(api: api, id: 'b1'),
    then: (t) => press(t, key('report-visit')),
  ),
  '14-closed': (
    given: (world) => world.bookings.add(
      world.booking('b1', status: 'CANCELLED', closedByClinic: true),
    ),
    page: (api, _) => DoctorTurnScreen(api: api, id: 'b1'),
    then: null,
  ),
  '15-bookings': (
    given: (world) {
      world.people.add(
        DoctorsWorld.person(
          DoctorsWorld.mother,
          'PARENT',
          'سعاد محمود',
          1965,
          sex: 'FEMALE',
        ),
      );
      world.bookings.addAll([
        world.booking('b1'),
        world.booking(
          'b2',
          personId: DoctorsWorld.mother,
          day: '2027-01-02',
          turn: 3,
        ),
        world.booking('b0', day: '2026-12-14', status: 'COMPLETED', turn: 5),
        world.booking(
          'b9',
          day: '2026-12-02',
          status: 'CANCELLED',
          cancelledByPatient: true,
        ),
        world.booking('b8', day: '2026-11-20', status: 'NO_SHOW'),
      ]);
    },
    page: (api, _) => Scaffold(
      body: SafeArea(
        child: CustomerOrders(api: api, onSignIn: () {}),
      ),
    ),
    then: (t) => press(t, find.text(tr('حجوزات الدكاترة'))),
  ),
  '16-my-people': (
    given: (world) => world.people.add(
      DoctorsWorld.person(
        DoctorsWorld.mother,
        'PARENT',
        'سعاد محمود',
        1965,
        sex: 'FEMALE',
        openBookings: 1,
      ),
    ),
    page: (api, _) => MyPeopleScreen(api: api),
    then: null,
  ),
  '17-search': (
    given: null,
    page: (api, _) => CustomerHome(client: api),
    then: (t) async {
      await homeArea(t);
      await press(t, find.text(tr('دوّر على مطعم أو دكتور…')));
      await t.enterText(
        find.descendant(
          of: find.byType(CustomerSearch),
          matching: find.byType(TextField),
        ),
        'د. سامح',
      );
      await t.pump(const Duration(milliseconds: 400));
      await t.pumpAndSettle();
    },
  ),
  '18-area-closed': (
    given: (world) => world.open = false,
    page: (api, _) => DoctorsScreen(api: api, regionId: 'r1'),
    then: null,
  ),
};

final _person = find.byKey(const ValueKey('person-p-brother'));

void main() {
  addEnglish(customerEnglish);
  tearDown(() => appLanguage.value = AppLanguage.ar);
  for (final MapEntry(key: name, value: stop) in stops.entries) {
    for (final (size, scale) in [
      (const Size(390, 844), 1.0),
      (const Size(320, 640), 2.0),
    ]) {
      for (final language in AppLanguage.values) {
        final id =
            'doctors-$name-${language.name}${scale == 1 ? '' : '-large'}';
        testWidgets('$id: direction, layout, targets and contrast', (t) async {
          await loadRealFonts(t);
          final handle = t.ensureSemantics();
          t.view
            ..devicePixelRatio = 3
            ..physicalSize = size * 3;
          addTearDown(t.view.reset);
          final world = DoctorsWorld();
          stop.given?.call(world);
          final api = await clinicCustomer(world);
          await t.pumpWidget(
            tourApp(stop.page(api, world), language: language, scale: scale),
          );
          await t.pumpAndSettle();
          await stop.then?.call(t);
          await checkScreen(t, id);
          // What is below the first look is laid out and can be pressed too.
          final page = find.byType(Scrollable).hitTestable();
          for (var i = 0; i < 4 && page.evaluate().isNotEmpty; i++) {
            await t.drag(
              page.first,
              const Offset(0, -420),
              warnIfMissed: false,
            );
            await t.pumpAndSettle();
            await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
            // A sheet cuts what is scrolled half out of it; every size there was measured on the first look.
            if (find.byType(BottomSheet).evaluate().isEmpty) {
              await expectLater(t, meetsGuideline(androidTapTargetGuideline));
            }
          }
          expect(t.takeException(), isNull, reason: id);
          await t.pumpWidget(const SizedBox());
          api.close();
          handle.dispose();
        });
      }
    }
  }
}
