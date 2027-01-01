import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, Post, Put, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { ClinicAppointmentStatus as Status, ClinicBookingSource, ClinicMemberRole, ClinicQueueMode, ClinicVisitType, PersonSex } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { addDays, clinicDay, clinicWeek, daysBetween, DELAYS, expectedTime, FOLLOW_UP_WINDOWS, openingOf, periodsOf } from '../domain/clinic';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { boolean, calendarDay, integer, object, phone, text } from '../validation';
import { aheadOf, ageOn, audit, between, choice, Clinic, clinicsOpen, COMING, dateOf, dayRow, dayText, Db, event, giveTurn, id, include, inLine, lastExam, lastExams, OPEN, personName, priceOf, room, TAKES_A_PLACE, tellBooker, tellNear, Tx, yearOfBirth } from './clinic-common';

/**
 * Doctors and clinics, the clinic's own side (docs/production/CLINICS.md): the queue of a day and the doctor's settings.
 *
 * - A clinic is not a shop. Its staff sign in as MERCHANT accounts with a ClinicMember row; without one a clinic answers
 *   404 to everybody, Tayarak's own staff included.
 * - Reception runs the queue. The doctor also sees the day's revenue and sets prices, hours and days off.
 * - A turn number is given once per clinic and day, inside the transaction, and is never used again.
 * - Nothing that is kept elsewhere (receipts, audit rows, events, notices) holds a patient's name or phone, so every step
 *   answers with ids and the screen reads the queue again.
 * - New patients need CLINICS_ENABLED, the region's CLINICS switch and the clinic's own switch. A queue that already
 *   started can always finish.
 * - Whoever booked in the app is told of what the desk does; the desk calls the others.
 */
/** What the desk may do to one appointment. Going in and finishing are one step of the whole queue (`next`). `ahead`: also on a day to come. */
const steps: Record<string, { from: Status[]; to: Status; ahead?: boolean }> = {
  confirm: { from: ['REQUESTED'], to: 'CONFIRMED', ahead: true },
  arrive: { from: ['REQUESTED', 'CONFIRMED', 'NO_SHOW'], to: 'ARRIVED' },
  'no-show': { from: ['CONFIRMED'], to: 'NO_SHOW' },
  cancel: { from: ['REQUESTED', 'CONFIRMED', 'ARRIVED'], to: 'CANCELLED', ahead: true },
  /** Cancelled by mistake, or the patient called again: the same turn comes back. */
  restore: { from: ['CANCELLED'], to: 'CONFIRMED', ahead: true },
  /** «وصل» was pressed on the wrong name. */
  'not-here': { from: ['ARRIVED'], to: 'CONFIRMED' },
  /** The wrong person went in. */
  wait: { from: ['IN_PROGRESS'], to: 'ARRIVED' },
};
/** Whose number it is: the one who booked, or the patient's own. */
const onPhone = (number: string) => [{ phone: number }, { ownPhone: number }];
const MAX_DAYS_AHEAD = 365, MAX_ON_A_PHONE = 20, DAYS_SHOWN = 14, UNFINISHED_DAYS = 30;

@Injectable()
export class ClinicService {
  private readonly writes = new AttemptLimit('clinic:write', 240, 'Too many changes; retry later');
  private readonly lookups = new AttemptLimit('clinic:lookup', 60, 'Too many searches; retry later');
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** The clinic, for someone who works there. Everybody else learns nothing, not even that it exists. */
  async open(db: Db, user: Principal, rawId: string, doctorOnly = false): Promise<{ clinic: Clinic; role: ClinicMemberRole }> {
    if (user.role !== 'MERCHANT') throw new NotFoundException();
    const row = await db.clinicMember.findFirst({ where: { clinicId: id(rawId, 'clinicId'), userId: user.id, isActive: true }, select: { role: true, clinic: { include } } });
    if (!row) throw new NotFoundException();
    if (doctorOnly && row.role !== 'DOCTOR') throw new ForbiddenException('Only the doctor sees this');
    return row;
  }
  private async takesPatients(clinic: Clinic): Promise<boolean> { return clinic.isActive && clinicsOpen(this.db, clinic.regionId); }

  async mine(user: Principal) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const [rows, shops] = await Promise.all([
      this.db.clinicMember.findMany({ where: { userId: user.id, isActive: true }, orderBy: { createdAt: 'asc' }, take: 50, select: { role: true, clinic: { select: { id: true, name: true, doctorName: true, addressText: true } } } }),
      this.db.branchMembership.count({ where: { userId: user.id } })]);
    return { clinics: rows.map(row => ({ ...row.clinic, role: row.role })), hasShop: shops > 0 };
  }

  /** Today's queue, or the list of a day to come (`?day=`). */
  async queue(user: Principal, clinicId: string, query: unknown = {}) {
    const { clinic, role } = await this.open(this.db, user, clinicId), now = new Date(), today = clinicDay(now), day = this.dayAhead(object(query ?? {}, ['day']).day, today), doctor = role === 'DOCTOR';
    const [row, takesPatients, unfinished, items] = await Promise.all([dayRow(this.db, clinic.id, day), this.takesPatients(clinic), day === today ? this.unfinished(clinic.id, today) : null,
      this.db.clinicAppointment.findMany({ where: { clinicId: clinic.id, day: dateOf(day) }, orderBy: { turnNumber: 'asc' }, take: 1000,
        select: { id: true, turnNumber: true, status: true, version: true, visitType: true, urgent: true, pricePiasters: true, fullPricePiasters: true, source: true, arrivedAt: true, startedAt: true, cancelledByClosure: true, cancelledByPatient: true, movedTo: { select: { id: true } }, patientId: true, patient: { select: { name: true, phone: true, ownPhone: true } }, follows: { select: { day: true } } } })]);
    // What the doctor reads beside a name: the first visit, how many before it, or how old the examination is.
    const before = doctor ? new Map((await this.db.clinicAppointment.groupBy({ by: ['patientId'], where: { clinicId: clinic.id, patientId: { in: items.map(i => i.patientId) }, status: 'COMPLETED', day: { lt: dateOf(day) } }, _count: true })).map(r => [r.patientId, r._count])) : null;
    // Who lowered a price: the doctor sees it beside the patient, because it is the doctor's money.
    const lowered = doctor ? items.filter(item => item.fullPricePiasters !== null).map(item => item.id) : [], by = lowered.length ? new Map((await this.db.clinicAppointmentEvent.findMany({ where: { appointmentId: { in: lowered }, action: 'price' }, orderBy: { createdAt: 'asc' }, select: { appointmentId: true, actorId: true } })).map(one => [one.appointmentId, one.actorId])) : null;
    const names = by && new Map((await this.db.user.findMany({ where: { id: { in: [...by.values()] } }, select: { id: true, displayName: true } })).map(one => [one.id, one.displayName]));
    const opening = openingOf(day, clinic.hours), count = (...states: Status[]) => items.filter(item => states.includes(item.status)).length;
    return {
      clinic: { id: clinic.id, name: clinic.name, doctorName: clinic.doctorName, queueMode: clinic.queueMode, capacity: clinic.dailyCapacity, examPricePiasters: clinic.examPricePiasters, followUpPricePiasters: clinic.followUpPricePiasters, urgentPricePiasters: clinic.urgentPricePiasters }, role, day, today, now, takesPatients, isActive: clinic.isActive, unfinished,
      opensAt: opening?.opensAt ?? null, closesAt: opening?.closesAt ?? null, closed: row?.closedAt ? { reason: row.closedReason } : null,
      delay: row?.delayUntil && row.delayUntil > now ? { minutes: row.delayMinutes, until: row.delayUntil } : null,
      counts: { waiting: count('ARRIVED'), coming: count(...COMING), done: count('COMPLETED'), noShow: count('NO_SHOW'), cancelled: count('CANCELLED'), booked: items.length - count('CANCELLED', 'NO_SHOW') },
      items: items.map(({ patient, patientId, follows, movedTo, ...item }) => ({ ...item, moved: !!movedTo, name: patient.name, phone: patient.ownPhone ?? patient.phone,
        ...(before ? { visitsBefore: before.get(patientId) ?? 0, examDaysAgo: follows ? daysBetween(dayText(follows.day), day) : null } : {}), ...(by?.has(item.id) ? { loweredBy: names!.get(by.get(item.id)!) ?? null } : {}) })),
      ...(doctor ? { revenuePiasters: items.filter(item => item.status === 'COMPLETED').reduce((sum, item) => sum + item.pricePiasters, 0) } : {}),
    };
  }

  /**
   * The last day that ended with people still in its queue: the desk went home without finishing it. Until somebody says who
   * was seen, those visits count as nothing: no revenue, and no follow-up for the patient.
   */
  private async unfinished(clinicId: string, today: string) {
    const open = { clinicId, status: { in: OPEN } }, last = await this.db.clinicAppointment.findFirst({ where: { ...open, day: { lt: dateOf(today), gte: dateOf(addDays(today, -UNFINISHED_DAYS)) } }, orderBy: { day: 'desc' }, select: { day: true } });
    if (!last) return null;
    const items = await this.db.clinicAppointment.findMany({ where: { ...open, day: last.day }, orderBy: { turnNumber: 'asc' }, select: { id: true, turnNumber: true, status: true, visitType: true, pricePiasters: true, patient: { select: { name: true } } } });
    return { day: dayText(last.day), items: items.map(({ patient, ...item }) => ({ ...item, name: patient.name })) };
  }
  /** Who of a day that is over was seen and who was not, all of them at once. Nobody is told: it is old news. */
  async finishDay(user: Principal, clinicId: string, rawDay: string, key: unknown, body: unknown) {
    const input = object(body, ['came', 'absent']), list = (value: unknown, name: string) => { if (!Array.isArray(value) || value.length > 1000) throw new BadRequestException(`Invalid ${name}`); return value.map(one => id(one, name)); };
    const came = list(input.came, 'came'), absent = list(input.absent, 'absent'), named = new Set([...came, ...absent]), day = calendarDay(rawDay, 'day');
    if (named.size !== came.length + absent.length) throw new BadRequestException('Name each visit once');
    return this.change(user, clinicId, key, `finish:${day}`, body, async (tx, clinic) => {
      const today = clinicDay(new Date());
      if (day >= today) throw new ConflictException('This day is not over yet');
      if (day < addDays(today, -UNFINISHED_DAYS)) throw new ConflictException('This day is over');
      const rows = await tx.clinicAppointment.findMany({ where: { clinicId: clinic.id, day: dateOf(day), status: { in: OPEN } }, select: { id: true, status: true } });
      if (!rows.length || rows.length !== named.size || rows.some(row => !named.has(row.id))) throw new ConflictException('The queue changed; refresh');
      for (const row of rows) {
        // A request that the clinic never answered is not the patient's absence.
        const status: Status = came.includes(row.id) ? 'COMPLETED' : row.status === 'REQUESTED' ? 'CANCELLED' : 'NO_SHOW';
        await tx.clinicAppointment.update({ where: { id: row.id }, data: { status, version: { increment: 1 } } });
        await event(tx, row.id, status === 'COMPLETED' ? 'finish' : status === 'NO_SHOW' ? 'no-show' : 'cancel', row.status, status, user);
      }
      return { day, came: came.length, absent: absent.length };
    });
  }

  /** The next two weeks, and any later day that somebody is booked on: how full each one is. */
  async days(user: Principal, clinicId: string) {
    const { clinic } = await this.open(this.db, user, clinicId), today = clinicDay(new Date()), first = addDays(today, 1), last = addDays(today, DAYS_SHOWN);
    const [rows, booked] = await Promise.all([this.db.clinicDay.findMany({ where: { clinicId: clinic.id, day: { gt: dateOf(today) }, closedAt: { not: null } }, select: { day: true, closedReason: true } }),
      this.db.clinicAppointment.groupBy({ by: ['day', 'status'], where: { clinicId: clinic.id, day: { gt: dateOf(today) }, status: TAKES_A_PLACE }, _count: true })]);
    const closed = new Map(rows.map(row => [dayText(row.day), row.closedReason])), days = new Set([...Array.from({ length: DAYS_SHOWN }, (_, i) => addDays(first, i)), ...booked.map(row => dayText(row.day)), ...[...closed.keys()].filter(day => day <= last)]);
    const count = (day: string, only?: Status) => booked.filter(row => dayText(row.day) === day && (!only || row.status === only)).reduce((sum, row) => sum + row._count, 0);
    return { today, capacity: clinic.dailyCapacity, queueMode: clinic.queueMode, days: [...days].sort().map(day => { const opening = openingOf(day, clinic.hours);
      return { day, opensAt: opening?.opensAt ?? null, closesAt: opening?.closesAt ?? null, closed: closed.has(day) ? { reason: closed.get(day) ?? null } : null, booked: count(day), requested: count(day, 'REQUESTED') }; }) };
  }

  /** Who this clinic knows on a phone (null: the patient has none), and the turn that a new patient would get. The phone comes in the body, so no log line has it. */
  async lookup(user: Principal, clinicId: string, body: unknown) {
    const input = object(body, ['phone', 'day']), number = input.phone === null ? null : phone(input.phone), { clinic } = await this.open(this.db, user, clinicId);
    await this.lookups.hit(this.db, user.id);
    const now = new Date(), day = this.dayAhead(input.day, clinicDay(now));
    const [people, row, ahead] = await Promise.all([number === null ? [] : this.db.clinicPatient.findMany({ where: { clinicId: clinic.id, OR: onPhone(number), erasedAt: null }, orderBy: { createdAt: 'asc' }, take: MAX_ON_A_PHONE, select: { id: true, name: true, birthYear: true } }), dayRow(this.db, clinic.id, day), aheadOf(this.db, clinic.id, day)]);
    const ids = people.map(person => person.id), [queued, exams] = await Promise.all([this.db.clinicAppointment.findMany({ where: { patientId: { in: ids }, day: dateOf(day), status: { in: OPEN } }, select: { patientId: true } }), lastExams(this.db, clinic, ids, day)]);
    const inQueue = new Set(queued.map(r => r.patientId));
    return {
      patients: people.map(({ birthYear, ...person }) => {
        const { lastExamDay, followUp } = exams.get(person.id)!;
        return { ...person, age: ageOn(clinicDay(now), birthYear), inQueue: inQueue.has(person.id), lastExamDay, followUp: followUp.allowed ? { allowed: true, until: followUp.until } : followUp };
      }),
      examPricePiasters: clinic.examPricePiasters, followUpPricePiasters: clinic.followUpPricePiasters, urgentPricePiasters: clinic.urgentPricePiasters, nextTurn: (row?.lastTurn ?? 0) + 1,
      expectedAt: expectedTime({ now, periods: periodsOf(day, clinic.hours), delayUntil: row?.delayUntil ?? null, ahead, averageMinutes: clinic.averageMinutes }),
    };
  }

  /** One change of a clinic (inLine: they go one after another), for somebody who still works there when it runs. */
  async change(user: Principal, clinicId: string, key: unknown, operation: string, body: unknown, work: (tx: Tx, clinic: Clinic, role: ClinicMemberRole) => Promise<unknown>, doctorOnly = false) {
    await this.open(this.db, user, clinicId, doctorOnly); await this.writes.hit(this.db, user.id);
    return this.mutations.run(user, key, `clinic:${clinicId}:${operation}`, body, async tx => { const { clinic, role } = await this.open(tx, user, clinicId, doctorOnly); return work(tx, clinic, role); }, inLine);
  }
  /** Today when none is named; never a day that is over, nor one too far to be meant. */
  private dayAhead(raw: unknown, today: string): string {
    if (raw === undefined || raw === null) return today;
    const day = calendarDay(raw, 'day');
    if (day < today) throw new ConflictException('This day is over');
    if (day > addDays(today, MAX_DAYS_AHEAD)) throw new BadRequestException('The day is too far');
    return day;
  }

  async add(user: Principal, clinicId: string, key: unknown, body: unknown) {
    const input = object(body, ['phone', 'patientId', 'name', 'birthYear', 'sex', 'visitType', 'expectedPricePiasters', 'here', 'day', 'over', 'urgent']), urgent = input.urgent !== undefined && boolean(input.urgent, 'urgent'), here = boolean(input.here, 'here'), over = input.over !== undefined && boolean(input.over, 'over');
    // Some who stand at the desk have no mobile; whoever is not here has to be reachable.
    const number = here && (input.phone === undefined || input.phone === null) ? '' : phone(input.phone);
    const visitType = choice(input.visitType, ClinicVisitType, 'visitType'), expected = integer(input.expectedPricePiasters, 'expectedPricePiasters'), known = input.patientId === undefined ? null : id(input.patientId, 'patientId');
    if (urgent && visitType !== 'EXAM') throw new BadRequestException('Only an examination is urgent');
    if (known && !number) throw new BadRequestException('Invalid phone');
    if (known && (input.name !== undefined || input.birthYear !== undefined || input.sex !== undefined)) throw new BadRequestException('Send a patientId or a name');
    const name = known ? '' : personName(input.name), birthYear = input.birthYear === undefined || input.birthYear === null ? null : yearOfBirth(input.birthYear), sex = input.sex === undefined || input.sex === null ? null : choice(input.sex, PersonSex, 'sex');
    const { clinic: seen } = await this.open(this.db, user, clinicId);
    if (!seen.isActive) throw new ServiceUnavailableException('Tayarak has not switched this clinic on');
    if (!await this.takesPatients(seen)) throw new ServiceUnavailableException('Clinics are not open in this region');
    return this.change(user, clinicId, key, 'add', body, async (tx, clinic, role) => {
      const today = clinicDay(new Date()), day = this.dayAhead(input.day, today);
      if (here && day !== today) throw new BadRequestException('Nobody is in the clinic on another day');
      if (here && clinic.queueMode === 'BOOKING') throw new ConflictException('This clinic takes bookings only');
      if (!here && clinic.queueMode === 'WALK_IN') throw new ConflictException('This clinic takes people in the order they come');
      if (urgent && day !== today) throw new BadRequestException('Urgent is for today only');
      // One more than the day holds: only for today, and only by the doctor or for an urgent case, whose price the doctor set.
      if (over && (day !== today || (role !== 'DOCTOR' && !urgent))) throw new ForbiddenException('Only the doctor adds past the full number, and only today');
      await room(tx, clinic, day, over);
      const family = !number ? [] : await tx.clinicPatient.findMany({ where: { clinicId: clinic.id, OR: onPhone(number), erasedAt: null }, select: { id: true, name: true } });
      if (known && !family.some(person => person.id === known)) throw new NotFoundException();
      if (!known && family.some(person => person.name === name)) throw new ConflictException('This patient is already registered on this phone');
      if (!known && family.length >= MAX_ON_A_PHONE) throw new ConflictException('Too many patients on this phone');
      const patientId = known ?? (await tx.clinicPatient.create({ data: { clinicId: clinic.id, name, phone: number, birthYear, sex }, select: { id: true } })).id;
      if (await tx.clinicAppointment.findFirst({ where: { patientId, day: dateOf(day), status: { in: OPEN } }, select: { id: true } })) throw new ConflictException('This patient is already in the queue');
      const { followUp } = await lastExam(tx, clinic, patientId, day);
      if (visitType === 'FOLLOW_UP' && !followUp.allowed) throw new ConflictException('This visit is an examination, not a follow-up');
      const pricePiasters = priceOf(clinic, visitType, urgent), source: ClinicBookingSource = here ? 'WALK_IN' : 'PHONE';
      if (pricePiasters !== expected) throw new ConflictException('The price changed; refresh the clinic');
      return giveTurn(tx, user, { clinicId: clinic.id, day, patientId, visitType, urgent, pricePiasters, source, status: here ? 'ARRIVED' : 'CONFIRMED', followsId: visitType === 'FOLLOW_UP' && followUp.allowed ? followUp.examId : null }, 'add');
    });
  }

  async step(user: Principal, clinicId: string, rawId: string, action: string, key: unknown, body: unknown) {
    const step = Object.hasOwn(steps, action) ? steps[action] : null;
    if (!step) throw new NotFoundException();
    const target = id(rawId, 'appointmentId'), version = integer(object(body, ['expectedVersion']).expectedVersion, 'expectedVersion');
    return this.change(user, clinicId, key, `${target}:${action}`, body, async (tx, clinic) => {
      const today = clinicDay(new Date()), row = await tx.clinicAppointment.findFirst({ where: { id: target, clinicId: clinic.id }, include: { movedTo: { select: { id: true } } } });
      if (!row) throw new NotFoundException();
      const day = dayText(row.day);
      if (day < today) throw new ConflictException('This day is over');
      if (day > today && !step.ahead) throw new ConflictException('This day has not come yet');
      if (row.version !== version || !step.from.includes(row.status)) throw new ConflictException('The queue changed; refresh');
      // The patient chose: they cancelled in the app, or took another day. The desk adds them again if they call.
      if (action === 'restore' && (row.cancelledByPatient || row.movedTo)) throw new ConflictException('The patient cancelled this booking');
      const closed = !!(await dayRow(tx, clinic.id, day))?.closedAt, back = row.status === 'NO_SHOW' || row.status === 'CANCELLED';
      if (action === 'restore') await room(tx, clinic, day);
      else if ((action === 'arrive' || action === 'not-here') && closed) throw new ConflictException('The clinic is closed on this day');
      if (back && await tx.clinicAppointment.findFirst({ where: { patientId: row.patientId, day: row.day, status: { in: OPEN } }, select: { id: true } })) throw new ConflictException('This patient is already in the queue');
      // Its place as a follow-up was free meanwhile; another visit may have taken it.
      if (back && row.visitType === 'FOLLOW_UP' && !(await lastExam(tx, clinic, row.patientId, day, { except: row.id })).followUp.allowed) throw new ConflictException('This visit is an examination, not a follow-up');
      const changed = await tx.clinicAppointment.updateMany({ where: { id: row.id, version }, data: { status: step.to, version: { increment: 1 }, cancelledByClosure: closed && action === 'cancel', ...(action === 'arrive' ? { arrivedAt: new Date() } : {}), ...(action === 'not-here' ? { arrivedAt: null } : {}), ...(action === 'wait' ? { startedAt: null } : {}) } });
      if (changed.count !== 1) throw new ConflictException('The queue changed; refresh');
      await event(tx, row.id, action, row.status, step.to, user);
      // Whoever sat in the clinic when the doctor left may choose another day too, like those who were still on their way.
      const over = openingOf(day, clinic.hours), told = { confirm: 'CLINIC_CONFIRMED', cancel: closed ? 'CLINIC_CLOSED' : 'CLINIC_CANCELLED', restore: 'CLINIC_RESTORED', 'no-show': over && new Date() < over.closesAt ? 'CLINIC_NO_SHOW' : undefined }[action];
      if (told) await tellBooker(tx, clinic.id, told, [row], String(version));
      if (action === 'arrive') await this.oneRecord(tx, clinic.id, row.patientId);
      if (day === today && (action === 'cancel' || action === 'no-show')) await tellNear(tx, clinic.id, day);
      return { id: row.id, status: step.to, version: version + 1 };
    });
  }
  /** Booked as an examination and it is a follow-up, or the other way: the turn stays, and the price is that of the visit it really is. */
  async changeVisit(user: Principal, clinicId: string, rawId: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion', 'visitType', 'urgent', 'expectedPricePiasters']), urgent = input.urgent !== undefined && boolean(input.urgent, 'urgent'), target = id(rawId, 'appointmentId'), version = integer(input.expectedVersion, 'expectedVersion'), visitType = choice(input.visitType, ClinicVisitType, 'visitType'), expected = integer(input.expectedPricePiasters, 'expectedPricePiasters');
    return this.change(user, clinicId, key, `${target}:visit`, body, async (tx, clinic) => {
      const row = await tx.clinicAppointment.findFirst({ where: { id: target, clinicId: clinic.id } });
      if (!row) throw new NotFoundException();
      const day = dayText(row.day), today = clinicDay(new Date()), pricePiasters = priceOf(clinic, visitType, urgent);
      if (day < today) throw new ConflictException('This day is over');
      if (urgent && day !== today) throw new BadRequestException('Urgent is for today only');
      if (row.version !== version || (row.visitType === visitType && row.urgent === urgent) || !OPEN.includes(row.status)) throw new ConflictException('The queue changed; refresh');
      const { followUp } = await lastExam(tx, clinic, row.patientId, day, { except: row.id });
      if (visitType === 'FOLLOW_UP' && !followUp.allowed) throw new ConflictException('This visit is an examination, not a follow-up');
      if (pricePiasters !== expected) throw new ConflictException('The price changed; refresh the clinic');
      await tx.clinicAppointment.update({ where: { id: row.id }, data: { visitType, urgent, pricePiasters, fullPricePiasters: null, followsId: visitType === 'FOLLOW_UP' && followUp.allowed ? followUp.examId : null, version: { increment: 1 } } });
      await event(tx, row.id, 'visit', row.status, row.status, user);
      await tellBooker(tx, clinic.id, 'CLINIC_VISIT_CHANGED', [row], String(version));
      return { id: row.id, version: version + 1 };
    });
  }
  /**
   * The clinic lowers the price of one visit, waives it (0), or puts it back; never above what the visit costs. Allowed until
   * the end of the day, because «ماتاخدش منه حاجة» is often said after the visit. Who did it is kept, and the doctor sees it.
   */
  async changePrice(user: Principal, clinicId: string, rawId: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion', 'pricePiasters']), target = id(rawId, 'appointmentId'), version = integer(input.expectedVersion, 'expectedVersion'), pricePiasters = between(input.pricePiasters, 'pricePiasters', 0, 10_000_000);
    return this.change(user, clinicId, key, `${target}:price`, body, async (tx, clinic) => {
      const row = await tx.clinicAppointment.findFirst({ where: { id: target, clinicId: clinic.id } });
      if (!row) throw new NotFoundException();
      if (dayText(row.day) < clinicDay(new Date())) throw new ConflictException('This day is over');
      if (row.version !== version || ![...OPEN, 'COMPLETED'].includes(row.status) || row.pricePiasters === pricePiasters) throw new ConflictException('The queue changed; refresh');
      const full = row.fullPricePiasters ?? row.pricePiasters;
      if (pricePiasters > full) throw new BadRequestException('The price can only be lowered');
      await tx.clinicAppointment.update({ where: { id: row.id }, data: { pricePiasters, fullPricePiasters: pricePiasters === full ? null : full, version: { increment: 1 } } });
      await event(tx, row.id, 'price', row.status, row.status, user);
      await audit(tx, user, 'CLINIC_PRICE_LOWERED', clinic.id, { appointmentId: row.id, full, before: row.pricePiasters, after: pricePiasters });
      return { id: row.id, version: version + 1 };
    });
  }
  /**
   * The desk knew this patient before they booked in the app, so the clinic has them twice. Once they are here in person,
   * the two become one record. Not earlier: anybody can type a name and a phone in the app.
   */
  private async oneRecord(tx: Tx, clinicId: string, patientId: string) {
    const mine = await tx.clinicPatient.findUniqueOrThrow({ where: { id: patientId } });
    if (!mine.customerId) return;
    const old = await tx.clinicPatient.findFirst({ where: { clinicId, phone: mine.phone, name: mine.name, customerId: null, erasedAt: null, appointments: { none: { status: { in: OPEN } } } }, select: { id: true } });
    if (!old) return;
    await tx.clinicAppointment.updateMany({ where: { patientId: old.id }, data: { patientId } });
    await tx.clinicPatient.delete({ where: { id: old.id } });
  }

  /** Whoever is inside is finished, and the next one goes in: one press. Both are named, so a stale screen moves nobody. */
  async next(user: Principal, clinicId: string, key: unknown, body: unknown) {
    const input = object(body, ['currentId', 'nextId']), currentId = input.currentId === null ? null : id(input.currentId, 'currentId'), nextId = input.nextId === null ? null : id(input.nextId, 'nextId');
    if (!currentId && !nextId) throw new BadRequestException('Nobody to move');
    return this.change(user, clinicId, key, 'next', body, async (tx, clinic) => {
      const day = dateOf(clinicDay(new Date())), now = new Date();
      const inside = await tx.clinicAppointment.findFirst({ where: { clinicId: clinic.id, day, status: 'IN_PROGRESS' }, select: { id: true } });
      if ((inside?.id ?? null) !== currentId) throw new ConflictException('The queue changed; refresh');
      if (currentId) {
        await tx.clinicAppointment.update({ where: { id: currentId }, data: { status: 'COMPLETED', finishedAt: now, version: { increment: 1 } } });
        await event(tx, currentId, 'finish', 'IN_PROGRESS', 'COMPLETED', user);
      }
      if (nextId) {
        const moved = await tx.clinicAppointment.updateMany({ where: { id: nextId, clinicId: clinic.id, day, status: 'ARRIVED' }, data: { status: 'IN_PROGRESS', startedAt: now, version: { increment: 1 } } });
        if (moved.count !== 1) throw new ConflictException('The queue changed; refresh');
        await event(tx, nextId, 'start', 'ARRIVED', 'IN_PROGRESS', user);
      }
      await tellNear(tx, clinic.id, dayText(day));
      return { finished: currentId, started: nextId };
    });
  }

  async delay(user: Principal, clinicId: string, key: unknown, body: unknown) {
    const minutes = integer(object(body, ['minutes']).minutes, 'minutes');
    if (minutes !== 0 && !DELAYS.includes(minutes)) throw new BadRequestException('Invalid minutes');
    return this.change(user, clinicId, key, 'delay', body, async (tx, clinic) => {
      const now = new Date(), day = clinicDay(now), opening = openingOf(day, clinic.hours);
      if (!opening) throw new ConflictException('The clinic does not work on this day');
      if ((await dayRow(tx, clinic.id, day))?.closedAt) throw new ConflictException('The clinic is closed on this day');
      const data = { delayMinutes: minutes, delayUntil: minutes ? new Date(Math.max(now.getTime(), opening.opensAt.getTime()) + minutes * 60_000) : null };
      await tx.clinicDay.upsert({ where: { clinicId_day: { clinicId: clinic.id, day: dateOf(day) } }, create: { clinicId: clinic.id, day: dateOf(day), ...data }, update: data });
      await audit(tx, user, 'CLINIC_DELAY_SET', clinic.id, { day, minutes });
      const coming = await tx.clinicAppointment.findMany({ where: { clinicId: clinic.id, day: dateOf(day), status: { in: COMING }, bookedById: { not: null } }, select: { id: true, bookedById: true } });
      await tellBooker(tx, clinic.id, minutes ? 'CLINIC_LATE' : 'CLINIC_ON_TIME', coming, String(now.getTime()));
      return { minutes, until: data.delayUntil, told: coming.length };
    });
  }

  /** The doctor may close any day of the next year; the desk only today. */
  private dayFor(role: ClinicMemberRole, rawDay: unknown): string {
    const today = clinicDay(new Date()), day = this.dayAhead(rawDay, today);
    if (role !== 'DOCTOR' && day !== today) throw new ForbiddenException('Only the doctor sets days off');
    return day;
  }
  /** Those who did not come yet are cancelled and shown to the desk to be called; whoever is in the clinic stays in the queue. Nobody is moved to another day. */
  async closeDay(user: Principal, clinicId: string, rawDay: string, key: unknown, body: unknown) {
    const input = object(body, ['reason']), reason = input.reason === undefined || input.reason === null || input.reason === '' ? null : text(input.reason, 'reason', 100);
    return this.change(user, clinicId, key, `close:${rawDay}`, body, async (tx, clinic, role) => {
      const day = this.dayFor(role, rawDay), where = { clinicId_day: { clinicId: clinic.id, day: dateOf(day) } }, data = { closedAt: new Date(), closedReason: reason, delayMinutes: 0, delayUntil: null };
      if ((await dayRow(tx, clinic.id, day))?.closedAt) throw new ConflictException('This day is closed already');
      await tx.clinicDay.upsert({ where, create: { clinicId: clinic.id, day: dateOf(day), ...data }, update: data });
      const coming = await tx.clinicAppointment.findMany({ where: { clinicId: clinic.id, day: dateOf(day), status: { in: COMING } }, select: { id: true, status: true, bookedById: true, version: true } });
      if (coming.length) {
        await tx.clinicAppointment.updateMany({ where: { id: { in: coming.map(row => row.id) } }, data: { status: 'CANCELLED', cancelledByClosure: true, version: { increment: 1 } } });
        await tx.clinicAppointmentEvent.createMany({ data: coming.map(row => ({ appointmentId: row.id, action: 'close-day', fromStatus: row.status, toStatus: 'CANCELLED' as const, actorId: user.id })) });
        for (const row of coming) await tellBooker(tx, clinic.id, 'CLINIC_CLOSED', [row], String(row.version));
      }
      await audit(tx, user, 'CLINIC_DAY_CLOSED', clinic.id, { day, cancelled: coming.length });
      return { day, cancelled: coming.length, told: coming.filter(row => row.bookedById).length };
    });
  }
  /** Opens the day again. Those it cancelled were told, so each comes back only when the desk restores them. */
  async openDay(user: Principal, clinicId: string, rawDay: string, key: unknown) {
    return this.change(user, clinicId, key, `open:${rawDay}`, {}, async (tx, clinic, role) => {
      const day = this.dayFor(role, rawDay);
      const changed = await tx.clinicDay.updateMany({ where: { clinicId: clinic.id, day: dateOf(day), closedAt: { not: null } }, data: { closedAt: null, closedReason: null } });
      if (changed.count !== 1) throw new ConflictException('This day is open already');
      await audit(tx, user, 'CLINIC_DAY_OPENED', clinic.id, { day });
      return { day };
    });
  }

  async settings(user: Principal, clinicId: string) {
    const { clinic } = await this.open(this.db, user, clinicId, true), today = clinicDay(new Date());
    const [daysOff, booked] = await Promise.all([this.db.clinicDay.findMany({ where: { clinicId: clinic.id, closedAt: { not: null }, day: { gte: dateOf(today) } }, orderBy: { day: 'asc' }, select: { day: true, closedReason: true } }),
      this.db.clinicAppointment.groupBy({ by: ['day'], where: { clinicId: clinic.id, day: { gte: dateOf(today) }, status: { in: COMING } }, _count: true, orderBy: { day: 'asc' } })]);
    // Booked on a day that has no hours any more: nobody told them, and the doctor will not be there.
    const stranded = booked.map(row => ({ day: dayText(row.day), count: row._count })).filter(row => !openingOf(row.day, clinic.hours));
    const { examPricePiasters, followUpPricePiasters, urgentPricePiasters, followUpWindowDays, maxFollowUps, queueMode, dailyCapacity, averageMinutes, autoConfirm, version, hours, doctorName, name, readyAt, isActive } = clinic;
    return { clinicId: clinic.id, name, doctorName, today, isActive, ready: !!readyAt, version, examPricePiasters, followUpPricePiasters, urgentPricePiasters, followUpWindowDays, maxFollowUps, queueMode, dailyCapacity, averageMinutes, autoConfirm, stranded,
      hours: [...hours].sort((a, b) => a.weekday - b.weekday || a.openMinute - b.openMinute), daysOff: daysOff.map(row => ({ day: dayText(row.day), reason: row.closedReason })) };
  }
  async saveSettings(user: Principal, clinicId: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion', 'examPricePiasters', 'followUpPricePiasters', 'urgentPricePiasters', 'followUpWindowDays', 'maxFollowUps', 'queueMode', 'dailyCapacity', 'averageMinutes', 'autoConfirm', 'hours']), version = integer(input.expectedVersion, 'expectedVersion');
    const data = {
      examPricePiasters: between(input.examPricePiasters, 'examPricePiasters', 0, 10_000_000), followUpPricePiasters: between(input.followUpPricePiasters, 'followUpPricePiasters', 0, 10_000_000),
      urgentPricePiasters: input.urgentPricePiasters === undefined || input.urgentPricePiasters === null ? null : between(input.urgentPricePiasters, 'urgentPricePiasters', 0, 10_000_000),
      followUpWindowDays: integer(input.followUpWindowDays, 'followUpWindowDays'), maxFollowUps: between(input.maxFollowUps, 'maxFollowUps', 1, 3), queueMode: choice(input.queueMode, ClinicQueueMode, 'queueMode'),
      dailyCapacity: between(input.dailyCapacity, 'dailyCapacity', 1, 200), averageMinutes: between(input.averageMinutes, 'averageMinutes', 3, 120), autoConfirm: boolean(input.autoConfirm, 'autoConfirm'),
    }, hours = clinicWeek(input.hours);
    if (!hours) throw new BadRequestException('Invalid hours');
    if (!FOLLOW_UP_WINDOWS.includes(data.followUpWindowDays)) throw new BadRequestException('Invalid followUpWindowDays');
    if (data.followUpPricePiasters > data.examPricePiasters) throw new BadRequestException('A follow-up costs no more than an examination');
    if (data.urgentPricePiasters !== null && data.urgentPricePiasters < data.examPricePiasters) throw new BadRequestException('An urgent examination costs no less than an ordinary one');
    return this.change(user, clinicId, key, 'settings', body, async (tx, clinic) => {
      if (!clinic.readyAt && !hours.length) throw new BadRequestException('Choose the working hours first');
      const changed = await tx.clinic.updateMany({ where: { id: clinic.id, version }, data: { ...data, version: { increment: 1 }, ...(clinic.readyAt ? {} : { readyAt: new Date() }) } });
      if (changed.count !== 1) throw new ConflictException('The settings changed; refresh');
      await tx.clinicHours.deleteMany({ where: { clinicId: clinic.id } });
      if (hours.length) await tx.clinicHours.createMany({ data: hours.map(row => ({ ...row, clinicId: clinic.id })) });
      const { examPricePiasters, followUpPricePiasters, urgentPricePiasters } = clinic;
      await audit(tx, user, 'CLINIC_SETTINGS_SAVED', clinic.id, { version: version + 1, before: { examPricePiasters, followUpPricePiasters, urgentPricePiasters }, after: { ...data }, periods: hours.length });
      return { version: version + 1 };
    }, true);
  }
}

@Controller('api/clinics')
export class ClinicController {
  constructor(private readonly service: ClinicService) {}
  @Get() mine(@Req() r: AuthRequest) { return this.service.mine(r.principal); }
  @Get(':id/queue') queue(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.service.queue(r.principal, id, q); }
  @Get(':id/days') days(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.days(r.principal, id); }
  @Post(':id/patients/lookup') @HttpCode(200) lookup(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.lookup(r.principal, id, b); }
  @Post(':id/appointments') add(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.add(r.principal, id, r.headers['idempotency-key'], b); }
  @Post(':id/appointments/:appointment/visit') @HttpCode(200) visit(@Req() r: AuthRequest, @Param('id') id: string, @Param('appointment') appointment: string, @Body() b: unknown) { return this.service.changeVisit(r.principal, id, appointment, r.headers['idempotency-key'], b); }
  @Post(':id/appointments/:appointment/price') @HttpCode(200) price(@Req() r: AuthRequest, @Param('id') id: string, @Param('appointment') appointment: string, @Body() b: unknown) { return this.service.changePrice(r.principal, id, appointment, r.headers['idempotency-key'], b); }
  @Post(':id/appointments/:appointment/:action') @HttpCode(200) step(@Req() r: AuthRequest, @Param('id') id: string, @Param('appointment') appointment: string, @Param('action') action: string, @Body() b: unknown) { return this.service.step(r.principal, id, appointment, action, r.headers['idempotency-key'], b); }
  @Post(':id/queue/next') @HttpCode(200) next(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.next(r.principal, id, r.headers['idempotency-key'], b); }
  @Post(':id/delay') @HttpCode(200) delay(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.delay(r.principal, id, r.headers['idempotency-key'], b); }
  @Post(':id/days/:day/finish') @HttpCode(200) finish(@Req() r: AuthRequest, @Param('id') id: string, @Param('day') day: string, @Body() b: unknown) { return this.service.finishDay(r.principal, id, day, r.headers['idempotency-key'], b); }
  @Post(':id/days/:day/closure') @HttpCode(200) closeDay(@Req() r: AuthRequest, @Param('id') id: string, @Param('day') day: string, @Body() b: unknown) { return this.service.closeDay(r.principal, id, day, r.headers['idempotency-key'], b); }
  @Delete(':id/days/:day/closure') openDay(@Req() r: AuthRequest, @Param('id') id: string, @Param('day') day: string) { return this.service.openDay(r.principal, id, day, r.headers['idempotency-key']); }
  @Get(':id/settings') settings(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.settings(r.principal, id); }
  @Put(':id/settings') save(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.saveSettings(r.principal, id, r.headers['idempotency-key'], b); }
}
