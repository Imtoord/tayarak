# Doctors and clinics

Built 31 December 2026 at the owner's request. A customer books a turn with a doctor for themselves or for somebody of theirs, follows it from home and pays at the clinic. The clinic runs its queue in the portal, and Tayarak's staff add clinics and answer complaints. Closed everywhere until it is opened (see *Opening it*).

## Who sees what

A clinic is separate from a shop. Its people sign in with a `MERCHANT` account that has a `ClinicMember` row.

| Person | «الدور النهارده»، «الأيام الجاية»، help | «المرضى»، «الإيرادات والتقرير»، «الأسعار والمواعيد»، «موظفين العيادة», closing a day |
|---|---|---|
| Reception | yes | no |
| Doctor | yes | yes |
| Everyone else, staff of Tayarak included | 404 | 404 |

An account that has only a clinic sees only these screens, and opens on the queue. An account that also has a shop keeps its shop menu.

## The day

- A clinic's day runs from 04:00 to 04:00 in Cairo, so a clinic that works past midnight stays on one queue.
- Turn numbers are given in order, are unique in a day and are never used again.
- `queueMode`: `BOOKING` takes bookings only; `WALK_IN` takes people on arrival and calls them in the order they came; `MIXED` takes both and calls the lowest number that is in the clinic.
- States: `REQUESTED` → `CONFIRMED` → `ARRIVED` → `IN_PROGRESS` → `COMPLETED`, or `NO_SHOW` or `CANCELLED`. One patient at most is inside; the database holds that rule too.
- «خلصت، دخّل اللي بعده» finishes the one inside and lets the next in with one request. It names both, so a press on an old screen is refused.
- **Closing a day** cancels only those who have not arrived and marks them, so the desk knows whom to call. Those in the clinic stay. Nobody is moved to another day, and opening the day again restores nobody by itself.
- **A delay** changes the expected times. Those who booked in the app are told; the screen tells the desk to call the others.

## What people do

Each row is a test in `apps/api/test/clinic-day-together.test.mjs`, played by the doctor, the desk and the customer together.

| What happens | What the service does |
|---|---|
| The desk goes home with people still in the queue | Next morning the queue asks «مين كشف؟» once, for a day up to 30 days old (`POST /clinics/:id/days/:day/finish`). Until then those visits are not revenue and give no follow-up. A request that the clinic never answered becomes cancelled, not a no-show. |
| «وصل» pressed for the wrong person | «لسه ما وصلش» takes it back. The customer is told nothing. |
| Booked as an examination, but it is a follow-up (or the other way) | The desk or the doctor changes the kind while the visit is open, after seeing the price of today. The turn stays; a customer who booked in the app is told. |
| People ahead never came and nobody wrote it down | Two later turns already in means a turn has passed: it is not counted as «قبلك» and the next one still hears that they are near. |
| Called, and nobody answered | The customer is told while the clinic works, can come late and keeps the number. The app says so on that day, with the clinic's phone one press away. |
| Somebody missed their turn on a full day | Their place is free again. |
| The day is full and the doctor wants one more | Only the doctor, only today (`over: true`). The desk may do it only for an urgent examination. |
| An urgent case | «كشف مستعجل» with its own price: goes in before those who wait, and they see one more before them. |
| The doctor says «ماتاخدش منه» or takes less | «نزّل السعر» for that visit, until the end of the day. |
| No mobile | Added by name, only as somebody who is at the clinic. New every time, so no follow-up. |
| The doctor takes a weekday off the hours while people are booked on it | «الأسعار والمواعيد» shows those days. One press closes the day and tells them. |
| The doctor leaves with people in the waiting room | After the day is closed, the desk cancels whoever goes home, and they can move in the app at the same price. |
| Booked days ago and forgot | One reminder on the day, three hours before opening and never before 08:00 (`clinic-reminders.ts`). |
| The turn comes after closing time | The app says so before the booking. |
| Many people at many clinics at one moment | Changes to clinics go one after another on a server (`inLine`), so nobody is sent away with «try again». |

## The customer's app

- **Finding a doctor:** a card under the eight services, the search, and the list «دكاترة وعيادات» (specialty, who works now, the nearest). They show only where the region is open. The phone's place is asked only when «الأقرب» is pressed, is rounded to about 100 metres and is never kept.
- **Booking:** who, then the visit and the day, then a last look. Up to 14 days ahead, 6 open bookings, 15 people, one open booking for a person at a clinic, 30 bookings an hour. The price that was on the screen is sent with the booking; another price is refused and shown before it is confirmed again. A `WALK_IN` clinic is shown with its phone and takes no booking.
- **The turn:** the number, who is inside, how many are before them and about when. A time is always said as «حوالي» or «بين … و…». The page changes by itself.
- **Moving** keeps the visit and its price and gives a new turn. When the clinic closes a day the app offers the nearest days; it never books one by itself.
- **After the visit:** the follow-up while it lasts, a pharmacy to ask (only where pharmacy chat is open), and «بلّغنا»: one complaint for a booking within 30 days, read by Tayarak and not by the clinic.
- «حجوزات الدكاترة» in «طلباتي» holds what is coming and what is over. «ناسي» in «حسابي» holds the people the customer books for. It stays there while anybody is saved, also after clinics close.

## Notices

In the app's bell, and as a push where push is on: confirmed, a reminder on the day, late, not late any more, the turn is near, called and nobody answered, the kind of visit changed, the clinic closed the day, the clinic cancelled, the booking is back, the complaint was answered. The clinic's desk gets a new booking, a moved one and a cancelled one. **The words of an alert never name the patient, the doctor or the specialty** (`apps/api/src/clinics/clinic-notices.ts`). Inside the app the row says whom it is for.

The app asks for these with `GET /api/notifications?clinics=1`. A service older than this one refuses that query, so **the service is released before the app**.

## Tayarak's staff

- `/clinics/new` adds a clinic with its doctor's account and gives a code for the first sign-in. `/clinics` edits it, sets its picture and switches it on and off.
- `/clinics/usage` shows who really writes patients down. After 3 working days without one, staff are asked to call the clinic. Numbers only.
- `/clinics/complaints` shows the complaint without the patient. Showing the name and number needs a written reason, which is audited. The answer reaches the customer in the app.

## Prices and the follow-up

- The price is kept on the appointment when it is made. A later change of the doctor's prices does not touch it. Changing the kind of one visit takes the price of that moment.
- **Urgent examination** (`urgentPricePiasters`, empty: the clinic has none): the doctor sets its price, never below the ordinary one. The desk or the doctor adds it or turns a visit into it, today only, also on a full day. It is an examination in every other way, follow-up included. A customer cannot choose it in the app. Moved to another day, it is an ordinary examination at the ordinary price.
- **Lowering or waiving a price** (`POST /clinics/:id/appointments/:id/price`): the desk or the doctor, never above what the visit costs, and back again. The full price stays beside it (`fullPricePiasters`), the customer sees both, and the audit log keeps each change (`CLINIC_PRICE_LOWERED`). Only the doctor sees who did it, and how much was let go in the report.
- A follow-up is worked out from the patient's last finished examination at that clinic: inside the doctor's window (7, 10, 14 or 30 days) and not used more often than allowed (1 to 3).
- The clinic collects its own money. Tayarak takes nothing and keeps no payment here. «إيراد النهارده» is the sum of the prices of the finished visits.

## Privacy

- Kept: name, phone, an optional birth year and sex, and the times of the visits. No diagnosis, prescription, note or reason for the visit.
- A clinic gets a copy of one person's name, age, sex and the numbers to call, only when that person is booked there. It never sees the customer's other people.
- One phone may have several patients. A phone never links a patient to a Tayarak account: a visit the desk wrote down is not shown in the app, not even to somebody whose number is on it.
- **Deleting somebody from «ناسي»** erases the clinic's copy of a person who never came. Somebody who was there stays in the clinic's own records, without the link to the customer, until the retention period ends. An open booking is cancelled first, after a question.
- **Deleting the account** is refused while a booking is open, then does the same for everybody on it and clears the words of its complaints.
- The phone is looked up in the body of a POST, so it is in no address or log. Answers to changes, receipts, the audit log and the events hold ids, never a name or a phone.
- `RETENTION_CLINIC_DAYS` erases who a clinic's patients were, that long after their last visit; visits and prices stay as numbers. **Not set, so nothing is erased by age yet.** Choose a value before a real clinic is added ([PRIVACY.md](PRIVACY.md)).

## Opening it

Both are needed:

1. `CLINICS_ENABLED=true` on the server (off by default).
2. «الدكاترة والعيادات» (`CLINICS`) for the region at `/rollout`, by a super admin. It is closed until opened, like `SHOP_PICKUP`.

Closing either one stops new patients and hides the doctors in the app. A day in progress can still be finished, and a booking that was made can still be followed and cancelled.

Order of a release: the four migrations and the service, then the portal, then the app. Then, for a region: set the retention period, add the clinic, let its doctor sign in and set prices and hours, and open the switch last.

## Where it is

- Service: `apps/api/src/clinics/` (`clinics.ts` and `clinic-records.ts` for the clinic, `doctors.ts` for the app, `clinic-admin.ts` for staff), rules in `apps/api/src/domain/clinic.ts`. Migrations `20261231200000_clinics`, `20261231210000_clinic_service`, `20261231220000_clinic_patient_own_phone`, `20270101200000_clinic_urgent_price` only add.
- Portal: `apps/admin/src/app/clinic/` and `apps/admin/src/app/clinics/`.
- App: `apps/customer/lib/doctor*.dart`, `my_people.dart`, `clinics_here.dart`; the client is `packages/tayarak_api/lib/clinics.dart`.
- Tests: `apps/api/test/{clinics,clinic-day-together,clinic-records,clinic-admin,doctor-bookings}.test.mjs`, `apps/admin/test/clinic*.test.mjs`, `apps/admin/e2e/clinic*.spec.ts`, `apps/customer/test/doctors*_test.dart`.
