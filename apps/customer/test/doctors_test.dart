import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/doctor_booking.dart';
import 'package:tayarak_customer/doctor_turn.dart';
import 'package:tayarak_customer/doctors_common.dart';
import 'package:tayarak_customer/doctors_list.dart';
import 'package:tayarak_customer/main.dart';
import 'package:tayarak_customer/my_people.dart';

import 'connected_test.dart' show logged, response;
import 'doctors_tour_test.dart' show around, clinicCustomer, homeArea, press;
import 'doctors_world.dart';

// Doctors and clinics in the customer app (docs/production/CLINICS.md): what is sent, what is said, and what happens
// when the service refuses or its answer is lost.

Future<TayarakApi> show(
  WidgetTester t,
  DoctorsWorld world,
  Widget Function(TayarakApi api) page,
) async {
  t.view
    ..physicalSize = const Size(412, 1800)
    ..devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final api = await clinicCustomer(world);
  addTearDown(api.close);
  await t.pumpWidget(MaterialApp(theme: tayarakTheme(), home: page(api)));
  await t.pumpAndSettle();
  return api;
}

Finder key(String name) => find.byKey(Key(name));
Finder keyed(String name) => find.byKey(ValueKey(name));
Finder says(String words) => find.textContaining(words, findRichText: true);

/// The words without the marks around names from the data.
Finder plain(String words) => find.byWidgetPredicate(
  (one) => one is Text && plainMessage(one.data ?? '') == words,
);
Doctor sameh(DoctorsWorld world) => Doctor.fromJson(world.doctors.first);
Future<void> leave(WidgetTester t) => t.pumpWidget(const SizedBox());

void main() {
  group('home', () {
    testWidgets('a doctor is booked for a brother from the home to the turn', (
      t,
    ) async {
      final world = DoctorsWorld()..people.clear();
      await show(t, world, (api) => CustomerHome(client: api));
      await homeArea(t);
      expect(find.text('دوّر على مطعم أو دكتور…'), findsOneWidget);
      await press(t, key('home-doctors'));
      await press(t, keyed('doctor-${DoctorsWorld.sameh}'));
      await press(t, key('book-doctor'));
      await press(t, key('add-person'));
      await t.enterText(key('person-name'), 'محمود حسن');
      await press(t, find.text('أخ / أخت'));
      await t.enterText(key('person-age'), '٣٤');
      await press(t, find.text('ذكر'));
      await press(t, key('save-person'));
      expect(world.sent.single.body, {
        'relation': 'SIBLING',
        'name': 'محمود حسن',
        'birthYear': 1992,
        'sex': 'MALE',
        'phone': null,
      });
      expect(find.text('نوع الزيارة واليوم'), findsOneWidget);
      expect(plain('دور محمود رقم 8'), findsOneWidget);
      await press(t, key('booking-next'));
      expect(
        find.text('العيادة هتشوف: الاسم والسن والنوع، وموبايلك إنت.'),
        findsOneWidget,
      );
      await press(t, key('booking-next'));
      expect(world.sent.last.path, 'doctor-bookings');
      expect(world.sent.last.body, {
        'clinicId': DoctorsWorld.sameh,
        'personId': 'p-new-1',
        'visitType': 'EXAM',
        'day': DoctorsWorld.today,
        'expectedPricePiasters': 15000,
      });
      expect(find.byType(DoctorTurnScreen), findsOneWidget);
      expect(says('الحجز اتبعت للعيادة'), findsOneWidget);
      await leave(t);
    });

    testWidgets('nothing about doctors shows where clinics are closed', (
      t,
    ) async {
      for (final world in [
        DoctorsWorld(open: false)..people.clear(),
        DoctorsWorld()..gate = false,
      ]) {
        await show(t, world, (api) => CustomerHome(client: api));
        await homeArea(t);
        expect(key('home-doctors'), findsNothing);
        expect(find.text('دوّر على مطعم أو أكلة…'), findsOneWidget);
        await press(t, find.text('حسابي'));
        expect(key('my-people'), findsNothing);
        await press(t, find.text('طلباتي'));
        expect(find.text('حجوزات الدكاترة'), findsNothing);
        await leave(t);
      }
    });

    testWidgets('saved people stay within reach after clinics close', (
      t,
    ) async {
      await show(
        t,
        DoctorsWorld(open: false),
        (api) => CustomerHome(client: api),
      );
      await homeArea(t);
      expect(key('home-doctors'), findsNothing);
      await press(t, find.text('حسابي'));
      await press(t, key('my-people'));
      expect(find.byType(MyPeopleScreen), findsOneWidget);
      await leave(t);
    });
  });

  group('list', () {
    testWidgets('finds by name, specialty and who works now', (t) async {
      final world = DoctorsWorld();
      await show(t, world, (api) => DoctorsScreen(api: api, regionId: 'r1'));
      Finder row(String id) => keyed('doctor-$id');
      expect(find.byType(DoctorRow), findsNWidgets(3));
      expect(world.asked.single.queryParameters, {'regionId': 'r1'});
      // Written without its hamza, as many people type.
      await t.enterText(key('doctor-search'), 'اطفال');
      await t.pump();
      expect(row(DoctorsWorld.mona), findsOneWidget);
      expect(find.byType(DoctorRow), findsOneWidget);
      await t.enterText(key('doctor-search'), 'زهير');
      await t.pump();
      expect(find.text('مفيش دكتور بالاختيار ده'), findsOneWidget);
      await press(t, find.text('شوف كل الدكاترة'));
      await press(t, find.text('مفتوح دلوقتي').first);
      expect(find.byType(DoctorRow), findsNWidgets(2));
      expect(row(DoctorsWorld.fathy), findsNothing);
      await leave(t);
    });

    testWidgets('a clinic without booking offers its phone, not a turn', (
      t,
    ) async {
      final world = DoctorsWorld();
      await show(
        t,
        world,
        (api) =>
            DoctorScreen(api: api, doctor: Doctor.fromJson(world.doctors.last)),
      );
      expect(key('book-doctor'), findsNothing);
      expect(find.text('اتصل بالعيادة'), findsOneWidget);
      expect(find.text('بأسبقية الحضور'), findsOneWidget);
      await leave(t);
    });
  });

  group('booking', () {
    Future<void> toReview(WidgetTester t, DoctorsWorld world) async {
      await show(
        t,
        world,
        (api) => BookDoctorScreen(
          api: api,
          doctor: sameh(world),
          personId: DoctorsWorld.brother,
        ),
      );
      await press(t, key('booking-next'));
    }

    testWidgets('a lost answer and a second press are one booking', (t) async {
      final world = DoctorsWorld()..loseAnswer = true;
      await toReview(t, world);
      await press(t, key('booking-next'));
      expect(find.byType(DoctorTurnScreen), findsNothing);
      await press(t, key('booking-next'));
      expect(world.bookings, hasLength(1));
      expect(world.sent.map((one) => one.key).toSet(), hasLength(1));
      expect(find.byType(DoctorTurnScreen), findsOneWidget);
      await leave(t);
    });

    testWidgets('a price that changed is shown before it is confirmed again', (
      t,
    ) async {
      final world = DoctorsWorld();
      await toReview(t, world);
      world.refuse = (409, 'The price changed; refresh the clinic');
      world.doctors.first['examPricePiasters'] = 20000;
      await press(t, key('booking-next'));
      expect(says('سعر الكشف اتغيّر'), findsOneWidget);
      expect(find.text('راجع الحجز'), findsOneWidget);
      expect(find.text(egp(20000)), findsOneWidget);
      expect(world.bookings, isEmpty);
      await press(t, key('booking-next'));
      expect(world.sent.last.body['expectedPricePiasters'], 20000);
      expect(world.sent.first.key, isNot(world.sent.last.key));
      await leave(t);
    });

    testWidgets('a day that filled meanwhile sends back to the days', (
      t,
    ) async {
      final world = DoctorsWorld();
      await toReview(t, world);
      world.refuse = (409, 'The day is full');
      world.days.first
        ..['state'] = 'FULL'
        ..['expected'] = null;
      await press(t, key('booking-next'));
      expect(find.text('نوع الزيارة واليوم'), findsOneWidget);
      expect(says('اليوم ده كمل. اختار يوم تاني.'), findsOneWidget);
      expect(plain('دور محمود رقم 3'), findsOneWidget);
      await leave(t);
    });

    testWidgets('a turn after closing time is said before the booking', (
      t,
    ) async {
      final world = DoctorsWorld();
      const words = 'الدور ده ممكن ييجي بعد ميعاد قفل العيادة.';
      (world.days.first['expected']! as Map<String, Object?>)['afterClose'] =
          true;
      await show(
        t,
        world,
        (api) => BookDoctorScreen(
          api: api,
          doctor: sameh(world),
          personId: DoctorsWorld.brother,
        ),
      );
      expect(find.text('نوع الزيارة واليوم'), findsOneWidget);
      expect(says(words), findsOneWidget);
      await press(t, key('booking-next'));
      expect(find.text('راجع الحجز'), findsOneWidget);
      expect(says(words), findsOneWidget);
      await leave(t);
    });

    testWidgets('a follow-up is offered only while its time lasts', (t) async {
      final world = DoctorsWorld()..allowFollowUp('2027-01-02');
      await show(
        t,
        world,
        (api) => BookDoctorScreen(
          api: api,
          doctor: sameh(world),
          personId: DoctorsWorld.brother,
          followUp: true,
        ),
      );
      await t.tap(keyed('day-2027-01-04'), warnIfMissed: false);
      await t.pumpAndSettle();
      await press(t, keyed('day-2027-01-02'));
      await press(t, key('booking-next'));
      await press(t, key('booking-next'));
      expect(world.sent.single.body, {
        'clinicId': DoctorsWorld.sameh,
        'personId': DoctorsWorld.brother,
        'visitType': 'FOLLOW_UP',
        'day': '2027-01-02',
        'expectedPricePiasters': 0,
      });
      await leave(t);
    });

    testWidgets('without an examination the follow-up cannot be chosen', (
      t,
    ) async {
      final world = DoctorsWorld();
      await show(
        t,
        world,
        (api) => BookDoctorScreen(
          api: api,
          doctor: sameh(world),
          personId: DoctorsWorld.brother,
        ),
      );
      expect(find.text('مفيش كشف قبل كده عند الدكتور ده'), findsOneWidget);
      await t.tap(key('visit-follow-up'), warnIfMissed: false);
      await t.pumpAndSettle();
      await press(t, key('booking-next'));
      await press(t, key('booking-next'));
      expect(world.sent.single.body['visitType'], 'EXAM');
      await leave(t);
    });
  });

  group('turn', () {
    testWidgets('it moves by itself, and says it is near', (t) async {
      final world = DoctorsWorld();
      world.bookings.add(world.booking('b1'));
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b1'));
      expect(says('يفضل الوصول على'), findsOneWidget);
      world.bookings.single['line'] = {
        'insideTurn': 7,
        'ahead': 1,
        'expected': DoctorsWorld.time(18, 0),
        'delayUntil': null,
      };
      await t.pump(const Duration(seconds: 16));
      await t.pumpAndSettle();
      expect(find.text('7'), findsOneWidget);
      expect(says('الدور قرّب'), findsOneWidget);
      await leave(t);
    });

    testWidgets('cancelling asks first, and a refusal shows how it stands', (
      t,
    ) async {
      final world = DoctorsWorld();
      world.bookings.add(world.booking('b1'));
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b1'));
      await press(t, key('cancel-turn'));
      await press(t, find.text('لأ، سيبه'));
      expect(world.sent, isEmpty);
      // The patient went in while the question was open.
      await press(t, key('cancel-turn'));
      world.refuse = (409, 'The booking changed; refresh');
      world.bookings[0] = world.booking('b1', status: 'IN_PROGRESS');
      await press(t, find.text('أيوه، الغي الحجز'));
      expect(says('الحجز اتغيّر'), findsOneWidget);
      expect(find.text('جوه دلوقتي'), findsWidgets);
      expect(key('cancel-turn'), findsNothing);
      await leave(t);
    });

    testWidgets('a cancelled turn says so and can be booked again', (t) async {
      final world = DoctorsWorld();
      world.bookings.add(world.booking('b1'));
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b1'));
      await press(t, key('cancel-turn'));
      await press(t, find.text('أيوه، الغي الحجز'));
      expect(world.sent.single.body, {'expectedVersion': 1});
      expect(find.text('الحجز اتلغى'), findsOneWidget);
      await press(t, key('book-again'));
      expect(find.byType(BookDoctorScreen), findsOneWidget);
      await leave(t);
    });

    testWidgets('called and not there: the number is kept, and the clinic is '
        'one press away', (t) async {
      final world = DoctorsWorld();
      world.bookings.addAll([
        world.booking('b1', status: 'NO_SHOW'),
        world.booking('b2', day: '2026-12-20', status: 'NO_SHOW'),
      ]);
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b1'));
      expect(find.text('الدور اتنادى ومحدش رد'), findsOneWidget);
      expect(says('رقمكم 8 لسه محفوظ'), findsOneWidget);
      expect(key('call-clinic'), findsOneWidget);
      expect(key('book-again'), findsOneWidget);
      await leave(t);
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b2'));
      expect(find.text('العيادة سجّلت إن الزيارة ماتمتش'), findsOneWidget);
      expect(key('call-clinic'), findsNothing);
      await leave(t);
    });

    testWidgets('an urgent visit, and a price that the clinic lowered', (
      t,
    ) async {
      final world = DoctorsWorld();
      world.bookings.addAll([
        world.booking('b1', price: 10000)..['fullPricePiasters'] = 15000,
        world.booking('b2', price: 30000)..['urgent'] = true,
        world.booking('b3', price: 0)..['fullPricePiasters'] = 15000,
      ]);
      for (final (id, words) in [
        ('b1', 'كشف • تدفع ${egp(10000)} بدل ${egp(15000)} في العيادة'),
        ('b2', 'كشف مستعجل • تدفع ${egp(30000)} في العيادة'),
        ('b3', 'كشف • مجانًا بدل ${egp(15000)}'),
      ]) {
        await show(t, world, (api) => DoctorTurnScreen(api: api, id: id));
        expect(find.text(words), findsOneWidget);
        await leave(t);
      }
    });

    testWidgets('moving keeps the visit and shows the new turn', (t) async {
      final world = DoctorsWorld();
      world.bookings.add(world.booking('b1'));
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b1'));
      await press(t, key('postpone'));
      expect(world.asked.last.queryParameters['moving'], 'b1');
      await press(t, key('confirm-move'));
      expect(world.sent.single.path, 'doctor-bookings/b1/move');
      expect(world.sent.single.body, {
        'expectedVersion': 1,
        'day': '2027-01-02',
      });
      expect(find.byType(MoveTurnScreen), findsNothing);
      expect(find.text('مستني تأكيد العيادة'), findsOneWidget);
      expect(says('الحجز اتبعت للعيادة'), findsOneWidget);
      // That news is old once the patient is there.
      world.bookings.last['status'] = 'ARRIVED';
      await t.pump(const Duration(seconds: 16));
      await t.pumpAndSettle();
      expect(find.text('في العيادة'), findsOneWidget);
      expect(says('الحجز اتأكد'), findsNothing);
      await leave(t);
    });

    testWidgets('a closed clinic offers other days, and books none itself', (
      t,
    ) async {
      final world = DoctorsWorld();
      world.bookings.add(
        world.booking('b1', status: 'CANCELLED', closedByClinic: true),
      );
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b1'));
      expect(find.text('العيادة مقفولة النهارده'), findsOneWidget);
      expect(world.sent, isEmpty);
      await press(t, keyed('other-2027-01-04'));
      await press(t, key('move-turn'));
      expect(world.sent.single.body['day'], '2027-01-04');
      expect(says('الحجز اتبعت للعيادة'), findsOneWidget);
      await leave(t);
    });

    testWidgets('after the visit: the follow-up, the pharmacy, a complaint', (
      t,
    ) async {
      final world = DoctorsWorld();
      world.bookings.add(
        world.booking(
          'b1',
          status: 'COMPLETED',
          canComplain: true,
          followUp: {'allowed': true, 'reason': null, 'until': '2027-01-15'},
        ),
      );
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b1'));
      expect(key('book-follow-up'), findsOneWidget);
      expect(key('ask-pharmacy'), findsOneWidget);
      await press(t, key('report-visit'));
      await press(t, find.text('حاجة تانية'));
      FilledButton send() => t.widget(key('send-complaint'));
      expect(send().onPressed, isNull, reason: 'something else needs words');
      await t.enterText(key('complaint-words'), 'اتأخروا علينا');
      await t.pump();
      await press(t, key('send-complaint'));
      expect(world.sent.single.body, {
        'reason': 'OTHER',
        'body': 'اتأخروا علينا',
      });
      expect(find.text('بلاغك وصل طيارك، وهنرد عليك هنا.'), findsOneWidget);
      expect(key('report-visit'), findsNothing);
      await leave(t);
    });

    testWidgets('no pharmacy card where pharmacies do not answer', (t) async {
      final world = DoctorsWorld()..pharmacies = false;
      world.bookings.add(world.booking('b1', status: 'COMPLETED'));
      await show(t, world, (api) => DoctorTurnScreen(api: api, id: 'b1'));
      expect(find.text('الزيارة خلصت، ألف سلامة'), findsOneWidget);
      expect(key('ask-pharmacy'), findsNothing);
      await leave(t);
    });
  });

  group('my orders', () {
    testWidgets('bookings have their own part, and older visits follow', (
      t,
    ) async {
      final world = DoctorsWorld();
      world.bookings.addAll([
        world.booking('b1'),
        for (final (id, day) in [
          ('v3', '2026-12-14'),
          ('v2', '2026-12-10'),
          ('v1', '2026-12-02'),
        ])
          world.booking(id, day: day, status: 'COMPLETED'),
      ]);
      await show(
        t,
        world,
        (api) => Scaffold(
          body: CustomerOrders(api: api, onSignIn: () {}),
        ),
      );
      await press(t, find.text('حجوزات الدكاترة'));
      expect(plain('أخويا محمود'), findsNWidgets(3));
      await press(t, find.text('حجوزات أقدم'));
      expect(keyed('booking-v1'), findsOneWidget);
      expect(find.text('حجوزات أقدم'), findsNothing);
      // The visit ends while the page is open: it goes down to the ones that are over, and the older ones stay.
      world.bookings[0] = world.booking('b1', status: 'COMPLETED');
      await t.pump(const Duration(seconds: 16));
      await t.pumpAndSettle();
      expect(find.text('الجاية'), findsNothing);
      for (final id in ['b1', 'v3', 'v2', 'v1']) {
        expect(keyed('booking-$id'), findsOneWidget, reason: id);
      }
      await press(t, keyed('booking-v3'));
      expect(find.byType(DoctorTurnScreen), findsOneWidget);
      await leave(t);
    });
  });

  group('my people', () {
    testWidgets('an open booking is named before somebody is deleted', (
      t,
    ) async {
      final world = DoctorsWorld();
      world.people.first['openBookings'] = 1;
      await show(t, world, (api) => MyPeopleScreen(api: api));
      await press(t, find.byTooltip('امسح ${isolate('محمود حسن')}'));
      expect(says('فيه حجز شغال وهيتلغي'), findsOneWidget);
      await press(t, find.text('امسح والغي الحجز'));
      expect(world.sent.single.method, 'DELETE');
      expect(world.sent.single.body, {'cancelBookings': true});
      expect(find.text('لسه ماضفتش حد'), findsOneWidget);
      await leave(t);
    });

    testWidgets('a form without its choices is not sent', (t) async {
      final world = DoctorsWorld();
      await show(t, world, (api) => PersonForm(api: api));
      await press(t, key('save-person'));
      expect(find.text('اكتب الاسم اللي العيادة هتنادي عليه'), findsOneWidget);
      expect(find.text('اختار يقرب لك إيه.'), findsOneWidget);
      expect(world.sent, isEmpty);
      await leave(t);
    });

    testWidgets('the year of birth stays when the age did', (t) async {
      final world = DoctorsWorld();
      final person = FamilyPerson.fromJson({
        ...world.people.first,
        // Born late in the year: this age may belong to two years.
        'birthYear': 1991,
        'age': 34,
      });
      await show(t, world, (api) => PersonForm(api: api, person: person));
      await t.enterText(key('person-name'), 'محمود علي');
      await press(t, key('save-person'));
      expect(world.sent.single.method, 'PUT');
      expect(world.sent.single.body['birthYear'], 1991);
      await leave(t);
    });
  });

  group('notices', () {
    testWidgets('a notice opens the booking, and names whom it is for', (
      t,
    ) async {
      final world = DoctorsWorld();
      world.bookings.add(world.booking('b1'));
      final api = await logged((r) async {
        if (r.url.path.endsWith('/notifications')) {
          expect(r.url.queryParameters['clinics'], '1');
          return response({
            'items': [
              {
                'id': 'n1',
                'kind': 'CLINIC_NEAR',
                'resourceType': 'CLINIC',
                'title': 'الدور قرّب • جهّز نفسك',
                'doctorBookingId': 'b1',
                'personName': 'محمود حسن',
                'read': false,
                'createdAt': '2026-12-31T15:50:00.000Z',
              },
            ],
            'nextBefore': null,
            'unreadOnPage': 1,
          });
        }
        return await world.answer(r) ?? await around(r);
      });
      addTearDown(api.close);
      t.view
        ..physicalSize = const Size(412, 1800)
        ..devicePixelRatio = 1;
      addTearDown(t.view.reset);
      await t.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => TextButton(
              onPressed: () => openNotifications(context, api),
              child: const Text('open'),
            ),
          ),
        ),
      );
      await t.tap(find.text('open'));
      await t.pumpAndSettle();
      expect(find.byType(NotificationsScreen), findsOneWidget);
      expect(says('محمود حسن'), findsOneWidget);
      await press(t, keyed('notice-n1'));
      expect(find.byType(DoctorTurnScreen), findsOneWidget);
      await leave(t);
    });

    test('a push about a turn is not taken for an order or a chat', () {
      final target = PushTarget.from({
        'kind': 'CLINIC_NEAR',
        'doctorBookingId': 'b1',
        'noticeId': 'n1',
      })!;
      expect([target.id, target.isDoctorBooking], ['b1', true]);
      expect([target.isChat, target.isAnything], [false, false]);
    });
  });

  test('names, turns and searches read as people say them', () {
    expect(calledName('محمود حسن'), 'محمود');
    expect(calledName('عبد الله محمد'), 'عبد الله');
    expect(plainWords('أُسَامة  عَلى'), plainWords('اسامه علي'));
    DoctorBooking one(String relation, String sex) {
      final world = DoctorsWorld()
        ..people.first.addAll({'relation': relation, 'sex': sex});
      return DoctorBooking.fromJson(world.booking('b1'));
    }

    expect(aheadText(one('SELF', 'MALE'), 0), 'الدور عليك');
    expect(aheadText(one('PARENT', 'FEMALE'), 0), 'الدور عليها');
    expect(aheadText(one('SIBLING', 'MALE'), 2), 'قدامه 2');
    expect(aheadText(one('PARENT', 'FEMALE'), 2), 'قدامها 2');
  });
}
