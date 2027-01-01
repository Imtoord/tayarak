import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, Post, Put, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { ClinicComplaintReason, ClinicVisitType, CustomerPerson, PersonRelation, PersonSex, Prisma } from '@prisma/client';
import { customer } from '../commerce/access';
import { PrismaService } from '../database/prisma.service';
import { addDays, clinicDay, clinicState, daysBetween, expectedTime, FollowUp, goesBefore, openingOf, passedTurns, periodsOf, SPECIALTIES } from '../domain/clinic';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { metersBetween } from '../logistics/search-radius';
import { Mutations } from '../management/mutations';
import { clinicPicture, shownClinicImage } from '../media/links';
import { boolean, calendarDay, coordinate, integer, object, phone, text } from '../validation';
import { aheadOf, ageOn, bookingCode, choice, Clinic, clinicsOpen, COMING, dateOf, dayRow, dayText, Db, event, giveTurn, id, include, inLine, lastExams, OPEN, personName, priceOf, room, TAKES_A_PLACE, tellDesk, tellNear, Tx, yearOfBirth } from './clinic-common';
import { forgetPatients } from './clinic-leave';

/**
 * Doctors and clinics in the customer's app (docs/production/CLINICS.md): finding a doctor, booking for oneself or for one
 * of one's people («ناسي»), following the turn from home, and a complaint after the visit.
 *
 * - A customer sees only what they booked themselves. A visit that the desk wrote down is never shown here, not even to
 *   somebody whose number is on it, and it never opens a follow-up here.
 * - The clinic gets a copy of one person's name, age, sex and the numbers to call, when that person is booked there.
 * - Nobody is ever booked, moved or charged by the system alone. Paying is at the clinic.
 */
const DAYS_AHEAD = 14, MAX_PEOPLE = 15, MAX_OPEN = 6, COMPLAIN_DAYS = 30, page = 20;
const shownClinic = { ...include, images: shownClinicImage } satisfies Prisma.ClinicInclude;
type ShownClinic = Prisma.ClinicGetPayload<{ include: typeof shownClinic }>;
const bookingSelect = { id: true, day: true, turnNumber: true, status: true, version: true, visitType: true, urgent: true, pricePiasters: true, fullPricePiasters: true, cancelledByClosure: true, cancelledByPatient: true, createdAt: true, clinicId: true, bookedById: true, patientId: true, movedTo: { select: { id: true } }, patient: { select: { name: true, personId: true, person: { select: { id: true, name: true, relation: true, sex: true, phone: true } } } }, clinic: { include: shownClinic },
  complaint: { select: { reason: true, body: true, answer: true, answeredAt: true, createdAt: true } } } satisfies Prisma.ClinicAppointmentSelect;
type Booking = Prisma.ClinicAppointmentGetPayload<{ select: typeof bookingSelect }>;
/** A turn is said as «حوالي 6:35» and «بين 6:30 و7:00»: never to the minute, because nobody can promise one. */
/** `closesAt`: a turn that would come after the clinic's own closing hour is said to be so. */
const about = (at: Date | null, closesAt?: Date) => {
  if (!at) return null;
  const down = (minutes: number) => new Date(Math.floor(at.getTime() / (minutes * 60_000)) * minutes * 60_000), from = down(10);
  return { at: down(5), from, to: new Date(from.getTime() + 30 * 60_000), ...(closesAt ? { afterClose: at >= closesAt } : {}) };
};
const follow = (found: FollowUp) => found.allowed ? { allowed: true, until: found.until } : found;

@Injectable()
export class DoctorsService {
  private readonly books = new AttemptLimit('clinic:book', 30, 'Too many bookings; try again later', 429, 3600);
  private readonly edits = new AttemptLimit('clinic:people', 60, 'Too many changes; try again later', 429, 3600);
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  private card(clinic: ShownClinic, from: { lat: number; lng: number } | null) {
    return { id: clinic.id, doctorName: clinic.doctorName, title: clinic.title, specialty: clinic.specialty, addressText: clinic.addressText, examPricePiasters: clinic.examPricePiasters, followUpPricePiasters: clinic.followUpPricePiasters, queueMode: clinic.queueMode, image: clinicPicture(clinic.images[0]),
      distanceMeters: from && clinic.latitude && clinic.longitude ? Math.round(metersBetween(from, { lat: Number(clinic.latitude), lng: Number(clinic.longitude) })) : null };
  }
  private standing(clinic: Clinic, now: Date, day: string, row: { closedAt: Date | null; delayUntil: Date | null } | undefined) {
    const periods = periodsOf(day, clinic.hours), next = periods.find(period => now < period.to) ?? null;
    return { state: clinicState({ ready: !!clinic.readyAt, active: clinic.isActive, now, periods, closed: !!row?.closedAt, delayUntil: row?.delayUntil ?? null }), opensAt: next?.from ?? null, closesAt: periods.at(-1)?.to ?? null, delayUntil: row?.delayUntil && row.delayUntil > now ? row.delayUntil : null };
  }
  /** The first day after today that the clinic works, for «يفتح السبت». */
  private reopens(clinic: Clinic, today: string, closed: Set<string>) {
    for (let i = 1; i <= DAYS_AHEAD; i++) { const day = addDays(today, i); if (periodsOf(day, clinic.hours).length && !closed.has(day)) return day; }
    return null;
  }

  /** The doctors of a region: those who work now or later today first, then the others; nearest first when a place is given. */
  async list(user: Principal, query: unknown) {
    customer(user);
    const input = object(query, ['regionId', 'lat', 'lng']), regionId = id(input.regionId, 'regionId'), from = input.lat === undefined && input.lng === undefined ? null : { lat: coordinate(Number(input.lat), 'lat', 90), lng: coordinate(Number(input.lng), 'lng', 180) };
    if (!await clinicsOpen(this.db, regionId)) return { open: false, specialties: [], items: [] };
    const now = new Date(), today = clinicDay(now);
    const clinics = await this.db.clinic.findMany({ where: { regionId, isActive: true, readyAt: { not: null } }, orderBy: { createdAt: 'asc' }, take: 300, include: { ...shownClinic, days: { where: { day: { gte: dateOf(today), lte: dateOf(addDays(today, DAYS_AHEAD)) } }, select: { day: true, closedAt: true, delayUntil: true } } } });
    const booked = await this.db.clinicAppointment.groupBy({ by: ['clinicId', 'status'], where: { clinicId: { in: clinics.map(clinic => clinic.id) }, day: dateOf(today), status: { in: OPEN } }, _count: true });
    const working = ['OPEN', 'LATE', 'SOON'], items = clinics.map(({ days, ...clinic }) => {
      const standing = this.standing(clinic, now, today, days.find(row => dayText(row.day) === today)), count = (...states: string[]) => booked.filter(row => row.clinicId === clinic.id && states.includes(row.status)).reduce((sum, row) => sum + row._count, 0);
      return { ...this.card(clinic, from), ...standing, booked: count(...OPEN), waiting: count('ARRIVED'), reopens: working.includes(standing.state) ? null : this.reopens(clinic, today, new Set(days.filter(row => row.closedAt).map(row => dayText(row.day)))) };
    });
    const rank = (item: typeof items[number]) => working.includes(item.state) ? 0 : 1;
    return { open: true, specialties: SPECIALTIES.filter(specialty => items.some(item => item.specialty === specialty)), items: items.sort((a, b) => rank(a) - rank(b) || (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0)) };
  }
  private async shown(db: Db, rawId: string): Promise<ShownClinic> {
    const clinic = await db.clinic.findFirst({ where: { id: id(rawId, 'clinicId'), isActive: true, readyAt: { not: null } }, include: shownClinic });
    if (!clinic) throw new NotFoundException();
    if (!await clinicsOpen(this.db, clinic.regionId)) throw new ServiceUnavailableException('Clinics are not open in this region');
    return clinic;
  }
  async doctor(user: Principal, rawId: string, query: unknown) {
    customer(user);
    const input = object(query ?? {}, ['lat', 'lng']), from = input.lat === undefined && input.lng === undefined ? null : { lat: coordinate(Number(input.lat), 'lat', 90), lng: coordinate(Number(input.lng), 'lng', 180) };
    const clinic = await this.shown(this.db, rawId), now = new Date(), today = clinicDay(now);
    const [row, ahead, line] = await Promise.all([dayRow(this.db, clinic.id, today), aheadOf(this.db, clinic.id, today), this.db.clinicAppointment.groupBy({ by: ['status'], where: { clinicId: clinic.id, day: dateOf(today), status: { in: OPEN } }, _count: true })]);
    const standing = this.standing(clinic, now, today, row ?? undefined), count = (...states: string[]) => line.filter(one => states.includes(one.status)).reduce((sum, one) => sum + one._count, 0), working = ['OPEN', 'LATE', 'SOON'].includes(standing.state);
    const closed = working ? null : new Set((await this.db.clinicDay.findMany({ where: { clinicId: clinic.id, day: { gt: dateOf(today) }, closedAt: { not: null } }, select: { day: true } })).map(one => dayText(one.day)));
    return { ...this.card(clinic, from), ...standing, phone: clinic.phone, latitude: clinic.latitude, longitude: clinic.longitude, followUpWindowDays: clinic.followUpWindowDays, maxFollowUps: clinic.maxFollowUps, hours: [...clinic.hours].sort((a, b) => a.weekday - b.weekday || a.openMinute - b.openMinute),
      booked: count(...OPEN), waiting: count('ARRIVED'), reopens: closed ? this.reopens(clinic, today, closed) : null,
      next: working && clinic.queueMode !== 'WALK_IN' ? { turnNumber: (row?.lastTurn ?? 0) + 1, expected: about(expectedTime({ now, periods: periodsOf(today, clinic.hours), delayUntil: row?.delayUntil ?? null, ahead, averageMinutes: clinic.averageMinutes }), standing.closesAt ?? undefined) } : null };
  }

  /** The days to choose from, with the turn each one gives, and whether the visit may be a follow-up for this person. */
  async days(user: Principal, rawId: string, query: unknown) {
    customer(user);
    const input = object(query, ['personId', 'moving']), clinic = await this.shown(this.db, rawId), person = await this.person(this.db, user, input.personId), now = new Date(), today = clinicDay(now), until = addDays(today, DAYS_AHEAD), except = input.moving === undefined ? undefined : id(input.moving, 'moving');
    const [rows, aheadToday, counts, patient] = await Promise.all([this.db.clinicDay.findMany({ where: { clinicId: clinic.id, day: { gte: dateOf(today), lte: dateOf(until) } } }), aheadOf(this.db, clinic.id, today),
      this.db.clinicAppointment.groupBy({ by: ['day', 'status'], where: { clinicId: clinic.id, day: { gte: dateOf(today), lte: dateOf(until) }, status: TAKES_A_PLACE }, _count: true }),
      this.db.clinicPatient.findUnique({ where: { clinicId_personId: { clinicId: clinic.id, personId: person.id } }, select: { id: true } })]);
    const days = [];
    for (let day = today; day <= until; day = addDays(day, 1)) {
      const row = rows.find(one => dayText(one.day) === day), opening = openingOf(day, clinic.hours), taken = counts.filter(one => dayText(one.day) === day), all = taken.reduce((sum, one) => sum + one._count, 0), ahead = day === today ? aheadToday : taken.filter(one => OPEN.includes(one.status)).reduce((sum, one) => sum + one._count, 0);
      const state = row?.closedAt ? 'CLOSED' : !opening ? 'DAY_OFF' : now >= opening.closesAt ? 'OVER' : all >= clinic.dailyCapacity ? 'FULL' : 'OPEN';
      const { followUp } = patient ? (await lastExams(this.db, clinic, [patient.id], day, { bookedById: user.id, except })).get(patient.id)! : { followUp: { allowed: false, reason: 'NO_EXAM', until: null } as FollowUp };
      days.push({ day, state, turnNumber: (row?.lastTurn ?? 0) + 1, expected: state === 'OPEN' ? about(expectedTime({ now, periods: periodsOf(day, clinic.hours), delayUntil: row?.delayUntil ?? null, ahead, averageMinutes: clinic.averageMinutes }), opening!.closesAt) : null, followUp: follow(followUp) });
    }
    return { today, clinic: this.card(clinic, null), examPricePiasters: clinic.examPricePiasters, followUpPricePiasters: clinic.followUpPricePiasters, days };
  }

  // ---- «ناسي» ------------------------------------------------------------------------------------------------------

  private async person(db: Db, user: Principal, rawId: unknown): Promise<CustomerPerson> {
    const row = await db.customerPerson.findFirst({ where: { id: id(rawId, 'personId'), customerId: user.id } });
    if (!row) throw new NotFoundException();
    return row;
  }
  private personInput(body: unknown) {
    const input = object(body, ['relation', 'name', 'birthYear', 'sex', 'phone']);
    return { relation: choice(input.relation, PersonRelation, 'relation'), name: personName(input.name), birthYear: yearOfBirth(input.birthYear), sex: choice(input.sex, PersonSex, 'sex'), phone: input.phone === undefined || input.phone === null || input.phone === '' ? null : phone(input.phone) };
  }
  async peopleOf(user: Principal) {
    customer(user);
    const today = clinicDay(new Date()), rows = await this.db.customerPerson.findMany({ where: { customerId: user.id }, orderBy: { createdAt: 'asc' }, include: { patients: { select: { _count: { select: { appointments: { where: { bookedById: user.id, status: { in: OPEN }, day: { gte: dateOf(today) } } } } } } } } });
    const { displayName } = await this.db.user.findUniqueOrThrow({ where: { id: user.id }, select: { displayName: true } });
    // Oneself first, whenever that was added.
    return { myName: displayName, items: rows.map(({ patients, customerId: _, createdAt: __, ...row }) => ({ ...row, age: ageOn(today, row.birthYear), openBookings: patients.reduce((sum, patient) => sum + patient._count.appointments, 0) })).sort((a, b) => Number(b.relation === 'SELF') - Number(a.relation === 'SELF')) };
  }
  // The answers hold ids only: they are kept as receipts, and names do not belong there.
  async addPerson(user: Principal, key: unknown, body: unknown) {
    customer(user); const data = this.personInput(body); await this.edits.hit(this.db, user.id);
    return this.mutations.run(user, key, 'people:add', body, async tx => {
      if (await tx.customerPerson.count({ where: { customerId: user.id } }) >= MAX_PEOPLE) throw new ConflictException('Too many people in your list');
      if (data.relation === 'SELF' && await tx.customerPerson.findFirst({ where: { customerId: user.id, relation: 'SELF' }, select: { id: true } })) throw new ConflictException('You are in your list already');
      return tx.customerPerson.create({ data: { ...data, customerId: user.id }, select: { id: true } });
    }, { ownRows: true });
  }
  /** A clinic that has an open booking of this person gets the correction too; what older visits say stays as it was. */
  async editPerson(user: Principal, rawId: string, key: unknown, body: unknown) {
    customer(user); const data = this.personInput(body), target = id(rawId, 'personId'); await this.edits.hit(this.db, user.id);
    return this.mutations.run(user, key, `people:${target}:edit`, body, async tx => {
      const row = await this.person(tx, user, target);
      if ((row.relation === 'SELF') !== (data.relation === 'SELF')) throw new BadRequestException('Invalid relation');
      await tx.customerPerson.update({ where: { id: row.id }, data });
      await tx.clinicPatient.updateMany({ where: { personId: row.id, appointments: { some: { bookedById: user.id, status: { in: OPEN }, day: { gte: dateOf(clinicDay(new Date())) } } } }, data: { name: data.name, birthYear: data.birthYear, sex: data.sex, ownPhone: data.phone } });
      return { id: row.id };
    });
  }
  async removePerson(user: Principal, rawId: string, key: unknown, body: unknown) {
    customer(user); const target = id(rawId, 'personId'), input = object(body ?? {}, ['cancelBookings']), cancel = input.cancelBookings !== undefined && boolean(input.cancelBookings, 'cancelBookings');
    return this.mutations.run(user, key, `people:${target}:remove`, { cancel }, async tx => {
      const row = await this.person(tx, user, target), today = clinicDay(new Date());
      const open = await tx.clinicAppointment.findMany({ where: { bookedById: user.id, patient: { personId: row.id }, status: { in: OPEN }, day: { gte: dateOf(today) } }, select: { id: true, status: true, clinicId: true, day: true } });
      if (open.some(booking => !COMING.includes(booking.status))) throw new ConflictException('The visit has started; try again after it');
      if (open.length && !cancel) throw new ConflictException('This person has a booking');
      for (const booking of open) await this.dropBooking(tx, user, booking, today);
      await forgetPatients(tx, { personId: row.id });
      await tx.customerPerson.delete({ where: { id: row.id } });
      return { id: row.id, cancelled: open.length };
    }, inLine);
  }

  // ---- Bookings ----------------------------------------------------------------------------------------------------

  async book(user: Principal, key: unknown, body: unknown) {
    customer(user);
    const input = object(body, ['clinicId', 'personId', 'visitType', 'day', 'expectedPricePiasters']), visitType = choice(input.visitType, ClinicVisitType, 'visitType'), day = calendarDay(input.day, 'day'), expected = integer(input.expectedPricePiasters, 'expectedPricePiasters'), { id: clinicId } = await this.shown(this.db, id(input.clinicId, 'clinicId'));
    await this.books.hit(this.db, user.id);
    return this.mutations.run(user, key, 'doctor:book', body, async tx => {
      const clinic = await this.shown(tx, clinicId), person = await this.person(tx, user, input.personId), today = clinicDay(new Date());
      await this.bookable(tx, clinic, day, today);
      const upcoming = await tx.clinicAppointment.findMany({ where: { bookedById: user.id, status: { in: OPEN }, day: { gte: dateOf(today) } }, select: { clinicId: true, patient: { select: { personId: true } } } });
      if (upcoming.length >= MAX_OPEN) throw new ConflictException('Too many open bookings');
      if (upcoming.some(booking => booking.clinicId === clinic.id && booking.patient.personId === person.id)) throw new ConflictException('This person already has a booking at this clinic');
      const patientId = await this.patientOf(tx, user, clinic.id, person), followsId = await this.followed(tx, user, clinic, patientId, day, visitType), pricePiasters = priceOf(clinic, visitType);
      if (pricePiasters !== expected) throw new ConflictException('The price changed; refresh the clinic');
      const booking = await giveTurn(tx, user, { clinicId: clinic.id, day, patientId, visitType, pricePiasters, source: 'APP', status: clinic.autoConfirm ? 'CONFIRMED' : 'REQUESTED', followsId, bookedById: user.id }, 'book');
      await tellDesk(tx, clinic.id, 'CLINIC_NEW_BOOKING', booking.id);
      return booking;
    }, inLine);
  }
  private async bookable(tx: Tx, clinic: Clinic, day: string, today: string) {
    if (clinic.queueMode === 'WALK_IN') throw new ConflictException('This clinic takes people in the order they come');
    if (day < today || day > addDays(today, DAYS_AHEAD)) throw new ConflictException('Choose another day');
    const opening = openingOf(day, clinic.hours);
    if (opening && new Date() >= opening.closesAt) throw new ConflictException('The clinic is done for today');
    await room(tx, clinic, day);
  }
  /** The clinic's copy of this person, made or brought up to date now that they are coming. */
  private async patientOf(tx: Tx, user: Principal, clinicId: string, person: CustomerPerson): Promise<string> {
    const { phone: number } = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { phone: true } }), copy = { name: person.name, birthYear: person.birthYear, sex: person.sex, phone: number, ownPhone: person.phone };
    return (await tx.clinicPatient.upsert({ where: { clinicId_personId: { clinicId, personId: person.id } }, create: { ...copy, clinicId, customerId: user.id, personId: person.id }, update: copy, select: { id: true } })).id;
  }
  private async followed(tx: Tx, user: Principal, clinic: Clinic, patientId: string, day: string, visitType: ClinicVisitType, except?: string) {
    if (await tx.clinicAppointment.findFirst({ where: { patientId, day: dateOf(day), status: { in: OPEN }, ...(except ? { id: { not: except } } : {}) }, select: { id: true } })) throw new ConflictException('This person already has a booking at this clinic');
    if (visitType === 'EXAM') return null;
    const { followUp } = (await lastExams(tx, clinic, [patientId], day, { bookedById: user.id, except })).get(patientId)!;
    if (!followUp.allowed) throw new ConflictException('This visit is an examination, not a follow-up');
    return followUp.examId;
  }
  private async mine(db: Db, user: Principal, rawId: string): Promise<Booking> {
    const row = await db.clinicAppointment.findFirst({ where: { id: id(rawId, 'bookingId'), bookedById: user.id }, select: bookingSelect });
    if (!row) throw new NotFoundException();
    return row;
  }
  private async dropBooking(tx: Tx, user: Principal, booking: { id: string; status: Booking['status']; clinicId: string; day: Date }, today: string, action = 'patient-cancel') {
    const changed = await tx.clinicAppointment.updateMany({ where: { id: booking.id, status: booking.status }, data: { status: 'CANCELLED', cancelledByPatient: true, version: { increment: 1 } } });
    if (changed.count !== 1) throw new ConflictException('The booking changed; refresh');
    await event(tx, booking.id, action, booking.status, 'CANCELLED', user);
    if (action === 'patient-cancel') await tellDesk(tx, booking.clinicId, 'CLINIC_BOOKING_CANCELLED', booking.id);
    if (dayText(booking.day) === today) await tellNear(tx, booking.clinicId, today);
  }
  async cancel(user: Principal, rawId: string, key: unknown, body: unknown) {
    customer(user); const version = integer(object(body, ['expectedVersion']).expectedVersion, 'expectedVersion'), seen = await this.mine(this.db, user, rawId);
    return this.mutations.run(user, key, `doctor:${seen.id}:cancel`, body, async tx => {
      const row = await this.mine(tx, user, seen.id), today = clinicDay(new Date());
      if (dayText(row.day) < today) throw new ConflictException('This day is over');
      if (row.version !== version || !COMING.includes(row.status)) throw new ConflictException('The booking changed; refresh');
      await this.dropBooking(tx, user, row, today);
      return { id: row.id };
    }, inLine);
  }
  /** Another day for the same visit, at the price it was booked for. Also after the clinic closed the day. */
  async move(user: Principal, rawId: string, key: unknown, body: unknown) {
    customer(user);
    const input = object(body, ['expectedVersion', 'day']), version = integer(input.expectedVersion, 'expectedVersion'), day = calendarDay(input.day, 'day'), seen = await this.mine(this.db, user, rawId);
    await this.books.hit(this.db, user.id);
    return this.mutations.run(user, key, `doctor:${seen.id}:move`, body, async tx => {
      const row = await this.mine(tx, user, seen.id), clinic = await this.shown(tx, row.clinicId), today = clinicDay(new Date()), old = dayText(row.day), closed = row.status === 'CANCELLED' && row.cancelledByClosure;
      if (row.version !== version || row.movedTo || !(closed || COMING.includes(row.status))) throw new ConflictException('The booking changed; refresh');
      if (!closed && old < today) throw new ConflictException('This day is over');
      if (day === old) throw new ConflictException('Choose another day');
      if (await tx.clinicAppointment.findFirst({ where: { id: { not: row.id }, patientId: row.patientId, bookedById: user.id, status: { in: OPEN }, day: { gte: dateOf(today) } }, select: { id: true } })) throw new ConflictException('This person already has a booking at this clinic');
      await this.bookable(tx, clinic, day, today);
      if (!closed) await this.dropBooking(tx, user, row, today, 'patient-move');
      const followsId = await this.followed(tx, user, clinic, row.patientId, day, row.visitType, row.id);
      // Urgent was for that day: on another one it is an ordinary examination, and never at a higher price.
      const price = row.urgent ? { pricePiasters: Math.min(row.pricePiasters, clinic.examPricePiasters) } : { pricePiasters: row.pricePiasters, fullPricePiasters: row.fullPricePiasters };
      const booking = await giveTurn(tx, user, { clinicId: clinic.id, day, patientId: row.patientId, visitType: row.visitType, ...price, source: 'APP', status: clinic.autoConfirm ? 'CONFIRMED' : 'REQUESTED', followsId, bookedById: user.id, movedFromId: row.id }, 'book');
      await tellDesk(tx, clinic.id, 'CLINIC_BOOKING_MOVED', booking.id);
      return booking;
    }, inLine);
  }
  async complain(user: Principal, rawId: string, key: unknown, body: unknown) {
    customer(user);
    const input = object(body, ['reason', 'body']), reason = choice(input.reason, ClinicComplaintReason, 'reason'), words = input.body === undefined || input.body === null || input.body === '' ? null : text(input.body, 'body', 1000).trim() || null, seen = await this.mine(this.db, user, rawId);
    if (reason === 'OTHER' && !words) throw new BadRequestException('Write what happened');
    return this.mutations.run(user, key, `doctor:${seen.id}:complaint`, body, async tx => {
      const row = await this.mine(tx, user, seen.id);
      if (row.complaint) throw new ConflictException('You already sent a complaint about this visit');
      if (!this.mayComplain(row, clinicDay(new Date()))) throw new ConflictException('A complaint is for a visit of the last month');
      return tx.clinicComplaint.create({ data: { clinicId: row.clinicId, appointmentId: row.id, customerId: user.id, reason, body: words }, select: { id: true } });
    }, inLine);
  }
  private mayComplain(row: Booking, today: string) { const day = dayText(row.day); return !row.complaint && !row.cancelledByPatient && day <= today && daysBetween(day, today) <= COMPLAIN_DAYS; }

  /** Where the turn stands: who is inside, how many are before it, and about when. Only for a booking that is still to come. */
  private async line(rows: Booking[], now: Date, today: string) {
    const coming = rows.filter(row => OPEN.includes(row.status) && dayText(row.day) >= today), keys = [...new Map(coming.map(row => [`${row.clinicId}:${dayText(row.day)}`, { clinicId: row.clinicId, day: row.day }])).values()];
    if (!keys.length) return () => null;
    const [queue, days] = await Promise.all([this.db.clinicAppointment.findMany({ where: { OR: keys, status: { in: [...OPEN, 'COMPLETED'] } }, select: { clinicId: true, day: true, turnNumber: true, status: true, urgent: true } }), this.db.clinicDay.findMany({ where: { OR: keys } })]);
    return (row: Booking) => {
      if (!coming.includes(row)) return null;
      const day = dayText(row.day), here = queue.filter(one => one.clinicId === row.clinicId && dayText(one.day) === day), passed = passedTurns(here), before = here.filter(one => goesBefore(one, row) && one.status !== 'COMPLETED' && !passed.has(one.turnNumber)), inside = here.find(one => one.status === 'IN_PROGRESS'), info = days.find(one => one.clinicId === row.clinicId && dayText(one.day) === day), late = info?.delayUntil && info.delayUntil > now ? info.delayUntil : null;
      return { insideTurn: inside?.turnNumber ?? null, ahead: before.filter(one => one.status !== 'IN_PROGRESS').length, expected: row.status === 'IN_PROGRESS' ? null : about(expectedTime({ now, periods: periodsOf(day, row.clinic.hours), delayUntil: late, ahead: before.length + (inside && !before.includes(inside) ? 1 : 0), averageMinutes: row.clinic.averageMinutes })), delayUntil: late, delayMinutes: late ? info!.delayMinutes : 0 };
    };
  }
  private view(row: Booking, line: ReturnType<Awaited<ReturnType<DoctorsService['line']>>>, today: string, followUp: FollowUp | null) {
    const day = dayText(row.day), coming = COMING.includes(row.status) && day >= today, closed = row.status === 'CANCELLED' && row.cancelledByClosure && !row.movedTo, { person } = row.patient;
    return { id: row.id, code: bookingCode(row.id), day, turnNumber: row.turnNumber, status: row.status, version: row.version, visitType: row.visitType, urgent: row.urgent, pricePiasters: row.pricePiasters, fullPricePiasters: row.fullPricePiasters, closedByClinic: row.cancelledByClosure, cancelledByPatient: row.cancelledByPatient, moved: !!row.movedTo,
      person: person ? { id: person.id, name: person.name, relation: person.relation, sex: person.sex, phone: person.phone } : { id: null, name: row.patient.name, relation: null, sex: null, phone: null },
      clinic: { ...this.card(row.clinic, null), phone: row.clinic.phone, latitude: row.clinic.latitude, longitude: row.clinic.longitude, bookable: row.clinic.isActive && row.clinic.queueMode !== 'WALK_IN' },
      line, canCancel: coming, canMove: !!row.patient.personId && (coming || closed), canComplain: this.mayComplain(row, today), complaint: row.complaint, followUp: followUp && follow(followUp) };
  }
  async bookings(user: Principal, query: unknown) {
    customer(user);
    const input = object(query ?? {}, ['view', 'before']), view = input.view ?? 'NEXT', now = new Date(), today = clinicDay(now);
    if (view !== 'NEXT' && view !== 'PAST') throw new BadRequestException('Invalid view');
    // Still to come; or the clinic closed that day and the patient has not chosen another one yet.
    const next: Prisma.ClinicAppointmentWhereInput = { day: { gte: dateOf(today) }, OR: [{ status: { in: OPEN } }, { cancelledByClosure: true, movedTo: { is: null } }] };
    const before = view === 'PAST' && input.before !== undefined ? await this.mine(this.db, user, String(input.before)) : null;
    const rows = await this.db.clinicAppointment.findMany({ where: { bookedById: user.id, ...(view === 'NEXT' ? next : { NOT: next, movedTo: { is: null } }), ...(before ? { AND: [{ OR: [{ day: { lt: before.day } }, { day: before.day, id: { lt: before.id } }] }] } : {}) },
      orderBy: view === 'NEXT' ? [{ day: 'asc' }, { createdAt: 'asc' }] : [{ day: 'desc' }, { id: 'desc' }], take: view === 'NEXT' ? 50 : page + 1, select: bookingSelect });
    const shown = view === 'NEXT' ? rows : rows.slice(0, page), line = await this.line(shown, now, today);
    return { today, items: shown.map(row => this.view(row, line(row), today, null)), nextBefore: view === 'PAST' && rows.length > page ? shown[shown.length - 1].id : null };
  }
  async booking(user: Principal, rawId: string) {
    customer(user);
    const row = await this.mine(this.db, user, rawId), now = new Date(), today = clinicDay(now), line = await this.line([row], now, today);
    const { followUp } = row.status === 'COMPLETED' ? (await lastExams(this.db, row.clinic, [row.patientId], today, { bookedById: user.id })).get(row.patientId)! : { followUp: null };
    return { today, ...this.view(row, line(row), today, followUp), followUpPricePiasters: row.clinic.followUpPricePiasters };
  }
}

@Controller('api')
export class DoctorsController {
  constructor(private readonly doctors: DoctorsService) {}
  @Get('doctors') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.doctors.list(r.principal, q); }
  @Get('doctors/:id') doctor(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.doctors.doctor(r.principal, id, q); }
  @Get('doctors/:id/days') days(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.doctors.days(r.principal, id, q); }
  @Get('people') people(@Req() r: AuthRequest) { return this.doctors.peopleOf(r.principal); }
  @Post('people') addPerson(@Req() r: AuthRequest, @Body() b: unknown) { return this.doctors.addPerson(r.principal, r.headers['idempotency-key'], b); }
  @Put('people/:id') editPerson(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.doctors.editPerson(r.principal, id, r.headers['idempotency-key'], b); }
  @Delete('people/:id') removePerson(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.doctors.removePerson(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('doctor-bookings') bookings(@Req() r: AuthRequest, @Query() q: unknown) { return this.doctors.bookings(r.principal, q); }
  @Post('doctor-bookings') book(@Req() r: AuthRequest, @Body() b: unknown) { return this.doctors.book(r.principal, r.headers['idempotency-key'], b); }
  @Get('doctor-bookings/:id') booking(@Req() r: AuthRequest, @Param('id') id: string) { return this.doctors.booking(r.principal, id); }
  @Post('doctor-bookings/:id/cancel') @HttpCode(200) cancel(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.doctors.cancel(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('doctor-bookings/:id/move') @HttpCode(200) move(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.doctors.move(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('doctor-bookings/:id/complaint') complain(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.doctors.complain(r.principal, id, r.headers['idempotency-key'], b); }
}
