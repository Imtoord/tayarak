# Clinics: the queue and the doctor's settings

First slice, built 31 December 2026 at the owner's request. It has two portal screens for the people who work at a clinic. Closed everywhere until it is opened (see *Opening it*).

**Not here yet:** patients cannot book from the app, no notice is sent to anyone, and staff have no screen to add a clinic or its people. Until that screen exists a clinic is a row in the database.

## Who sees what

A clinic is separate from a shop. Its people sign in with a `MERCHANT` account that has a `ClinicMember` row.

| Person | «الدور النهارده» | Revenue and earlier visits | «الأسعار والمواعيد» |
|---|---|---|---|
| Reception | yes | no | no |
| Doctor | yes | yes | yes |
| Everyone else, staff of Tayarak included | 404 | 404 | 404 |

An account that has only a clinic sees only these screens, and opens on the queue. An account that also has a shop keeps its shop menu.

## The day

- A clinic's day runs from 04:00 to 04:00 in Cairo, so a clinic that works past midnight stays on one queue.
- Turn numbers are given in order, are unique in a day and are never used again.
- `queueMode`: `BOOKING` takes bookings only; `WALK_IN` takes people on arrival and calls them in the order they came; `MIXED` takes both and calls the lowest number that is in the clinic.
- States: `REQUESTED` → `CONFIRMED` → `ARRIVED` → `IN_PROGRESS` → `COMPLETED`, or `NO_SHOW` or `CANCELLED`. One patient at most is inside; the database holds that rule too.
- «خلصت، دخّل اللي بعده» finishes the one inside and lets the next in with one request. It names both, so a press on an old screen is refused.
- **Closing a day** cancels only those who have not arrived and marks them, so the desk knows whom to call. Those in the clinic stay. Nobody is moved to another day, and opening the day again restores nobody by itself.
- **A delay** changes the expected times. It is not announced to anyone: the screen tells the desk to call.

## Prices and the follow-up

- The price is kept on the appointment when it is made. A later change does not touch it.
- A follow-up is worked out from the patient's last finished examination at that clinic: inside the doctor's window (7, 10, 14 or 30 days) and not used more often than allowed (1 to 3).
- The clinic collects its own money. Tayarak takes nothing and keeps no payment here. «إيراد النهارده» is the sum of the prices of the finished visits.

## Privacy

- Kept: name, phone, an optional birth year, and the times of the visits. No diagnosis, prescription, note or reason for the visit.
- One phone may have several patients. A phone never links a patient to a Tayarak account.
- The phone is looked up in the body of a POST, so it is in no address or log. Answers to changes, receipts, the audit log and the events hold ids, never a name or a phone.
- **Open:** how long patients are kept. Nothing is deleted yet; settle it before a real clinic is added ([PRIVACY.md](PRIVACY.md)).

## Opening it

Both are needed:

1. `CLINICS_ENABLED=true` on the server (off by default).
2. «الدكاترة والعيادات» (`CLINICS`) for the region at `/rollout`, by a super admin. It is closed until opened, like `SHOP_PICKUP`.

Closing either one stops new patients. A day in progress can still be finished.

## Where it is

- Service: `apps/api/src/clinics/clinics.ts`, rules in `apps/api/src/domain/clinic.ts`, migration `20261231200000_clinics` (new tables only).
- Portal: `apps/admin/src/app/clinic/`, logic in `apps/admin/src/app/clinic.mjs`.
- Tests: `apps/api/src/domain/clinic.test.mjs`, `apps/api/test/clinics.test.mjs`, `apps/admin/test/clinic.test.mjs`, `apps/admin/e2e/clinic.spec.ts`.
