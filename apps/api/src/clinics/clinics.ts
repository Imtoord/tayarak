import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, Module, NotFoundException, Param, Post, Put, Req, ServiceUnavailableException } from '@nestjs/common';
import { ClinicAppointmentStatus as Status, ClinicBookingSource, ClinicMemberRole, ClinicQueueMode, ClinicVisitType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { addDays, clinicDay, clinicWeek, daysBetween, DELAYS, expectedTime, FOLLOW_UP_WINDOWS, followUpOn, openingOf } from '../domain/clinic';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { serverGate, switchedOff } from '../management/region-services';
import { requestOrigin } from '../request-context';
import { boolean, calendarDay, integer, object, phone, text } from '../validation';

/**
 * Doctors and clinics, the clinic's own side (docs/production/CLINICS.md): the queue of the day and the doctor's settings.
 *
 * - A clinic is not a shop. Its staff sign in as MERCHANT accounts with a ClinicMember row; without one a clinic answers
 *   404 to everybody, Tayarak's own staff included.
 * - Reception runs the queue. The doctor also sees the day's revenue and sets prices, hours and days off.
 * - A turn number is given once per clinic and day, inside the transaction, and is never used again.
 * - Nothing that is kept elsewhere (receipts, audit rows, events) holds a patient's name or phone, so every step answers
 *   with ids and the screen reads the queue again.
 * - New patients need CLINICS_ENABLED and the region's CLINICS switch. A queue that already started can always finish.
 */
type Db = Prisma.TransactionClient | PrismaService;
type Tx = Prisma.TransactionClient;
const OPEN: Status[] = ['REQUESTED', 'CONFIRMED', 'ARRIVED', 'IN_PROGRESS'];
/** Asked to come and not here yet: these are told, or called, when the day closes. */
const COMING: Status[] = ['REQUESTED', 'CONFIRMED'];
/** What the desk may do to one appointment. Going in and finishing are one step of the whole queue (`next`). */
const steps: Record<string, { from: Status[]; to: Status }> = {
  confirm: { from: ['REQUESTED'], to: 'CONFIRMED' },
  arrive: { from: ['REQUESTED', 'CONFIRMED', 'NO_SHOW'], to: 'ARRIVED' },
  'no-show': { from: ['CONFIRMED'], to: 'NO_SHOW' },
  cancel: { from: ['REQUESTED', 'CONFIRMED', 'ARRIVED'], to: 'CANCELLED' },
  /** Cancelled by mistake, or the patient called again: the same turn comes back. */
  restore: { from: ['CANCELLED'], to: 'CONFIRMED' },
  /** The wrong person went in. */
  wait: { from: ['IN_PROGRESS'], to: 'ARRIVED' },
};
const MAX_DAYS_AHEAD = 365, MAX_ON_A_PHONE = 20;
const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const dayText = (date: Date) => date.toISOString().slice(0, 10);
const id = (value: unknown, name: string) => text(value, name, 64);
const choice = <T extends string>(value: unknown, options: Record<string, T>, name: string): T => {
  const found = Object.values(options).find(option => option === value);
  if (!found) throw new BadRequestException(`Invalid ${name}`);
  return found;
};
const between = (value: unknown, name: string, min: number, max: number): number => {
  const number = integer(value, name, min);
  if (number > max) throw new BadRequestException(`Invalid ${name}`);
  return number;
};
const include = { hours: { select: { weekday: true, openMinute: true, closeMinute: true } } } satisfies Prisma.ClinicInclude;
type Clinic = Prisma.ClinicGetPayload<{ include: typeof include }>;

@Injectable()
export class ClinicService {
  private readonly writes = new AttemptLimit('clinic:write', 240, 'Too many changes; retry later');
  private readonly lookups = new AttemptLimit('clinic:lookup', 60, 'Too many searches; retry later');
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** The clinic, for someone who works there. Everybody else learns nothing, not even that it exists. */
  private async open(db: Db, user: Principal, rawId: string, doctorOnly = false): Promise<{ clinic: Clinic; role: ClinicMemberRole }> {
    if (user.role !== 'MERCHANT') throw new NotFoundException();
    const row = await db.clinicMember.findFirst({ where: { clinicId: id(rawId, 'clinicId'), userId: user.id, isActive: true, clinic: { isActive: true } }, select: { role: true, clinic: { include } } });
    if (!row) throw new NotFoundException();
    if (doctorOnly && row.role !== 'DOCTOR') throw new ForbiddenException('Only the doctor sees this');
    return row;
  }
  private async takesPatients(regionId: string): Promise<boolean> {
    return serverGate('CLINICS', regionId).open && !await switchedOff(this.db, regionId, 'CLINICS') && !!await this.db.region.findFirst({ where: { id: regionId, isActive: true }, select: { id: true } });
  }
  private dayRow(db: Db, clinicId: string, day: string) { return db.clinicDay.findUnique({ where: { clinicId_day: { clinicId, day: dateOf(day) } } }); }

  async mine(user: Principal) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const [rows, shops] = await Promise.all([
      this.db.clinicMember.findMany({ where: { userId: user.id, isActive: true, clinic: { isActive: true } }, orderBy: { createdAt: 'asc' }, take: 50, select: { role: true, clinic: { select: { id: true, name: true, doctorName: true } } } }),
      this.db.branchMembership.count({ where: { userId: user.id } })]);
    return { clinics: rows.map(row => ({ ...row.clinic, role: row.role })), hasShop: shops > 0 };
  }

  async queue(user: Principal, clinicId: string) {
    const { clinic, role } = await this.open(this.db, user, clinicId), now = new Date(), day = clinicDay(now), doctor = role === 'DOCTOR';
    const [row, takesPatients, items] = await Promise.all([this.dayRow(this.db, clinic.id, day), this.takesPatients(clinic.regionId),
      this.db.clinicAppointment.findMany({ where: { clinicId: clinic.id, day: dateOf(day) }, orderBy: { turnNumber: 'asc' }, take: 1000,
        select: { id: true, turnNumber: true, status: true, version: true, visitType: true, pricePiasters: true, source: true, arrivedAt: true, startedAt: true, cancelledByClosure: true, patientId: true, patient: { select: { name: true, phone: true } }, follows: { select: { day: true } } } })]);
    // What the doctor reads beside a name: the first visit, how many before it, or how old the examination is.
    const before = doctor ? new Map((await this.db.clinicAppointment.groupBy({ by: ['patientId'], where: { clinicId: clinic.id, patientId: { in: items.map(i => i.patientId) }, status: 'COMPLETED', day: { lt: dateOf(day) } }, _count: true })).map(r => [r.patientId, r._count])) : null;
    const opening = openingOf(day, clinic.hours), count = (...states: Status[]) => items.filter(item => states.includes(item.status)).length;
    return {
      clinic: { id: clinic.id, name: clinic.name, doctorName: clinic.doctorName, queueMode: clinic.queueMode, capacity: clinic.dailyCapacity }, role, day, now, takesPatients,
      opensAt: opening?.opensAt ?? null, closesAt: opening?.closesAt ?? null, closed: row?.closedAt ? { reason: row.closedReason } : null,
      delay: row?.delayUntil && row.delayUntil > now ? { minutes: row.delayMinutes, until: row.delayUntil } : null,
      counts: { waiting: count('ARRIVED'), coming: count(...COMING), done: count('COMPLETED'), noShow: count('NO_SHOW'), cancelled: count('CANCELLED'), booked: items.length - count('CANCELLED') },
      items: items.map(({ patient, patientId, follows, ...item }) => ({ ...item, name: patient.name, phone: patient.phone,
        ...(before ? { visitsBefore: before.get(patientId) ?? 0, examDaysAgo: follows ? daysBetween(dayText(follows.day), day) : null } : {}) })),
      ...(doctor ? { revenuePiasters: items.filter(item => item.status === 'COMPLETED').reduce((sum, item) => sum + item.pricePiasters, 0) } : {}),
    };
  }

  /** A patient's last examination here, and whether today may be its follow-up. */
  private async followUp(db: Db, clinic: Clinic, patientId: string, day: string, except?: string) {
    const exam = await db.clinicAppointment.findFirst({ where: { clinicId: clinic.id, patientId, visitType: 'EXAM', status: 'COMPLETED', day: { lte: dateOf(day) } }, orderBy: [{ day: 'desc' }, { turnNumber: 'desc' }], select: { id: true, day: true } });
    const used = exam ? await db.clinicAppointment.count({ where: { followsId: exam.id, status: { notIn: ['CANCELLED', 'NO_SHOW'] }, ...(except ? { id: { not: except } } : {}) } }) : 0;
    return { lastExamDay: exam ? dayText(exam.day) : null, followUp: followUpOn(day, exam && { id: exam.id, day: dayText(exam.day) }, used, clinic) };
  }
  /** Who this clinic knows on a phone, and the turn that a new patient would get. The phone comes in the body, so no log line has it. */
  async lookup(user: Principal, clinicId: string, body: unknown) {
    const number = phone(object(body, ['phone']).phone), { clinic } = await this.open(this.db, user, clinicId);
    await this.lookups.hit(this.db, user.id);
    const now = new Date(), day = clinicDay(now), opening = openingOf(day, clinic.hours);
    const [people, row, ahead] = await Promise.all([this.db.clinicPatient.findMany({ where: { clinicId: clinic.id, phone: number }, orderBy: { createdAt: 'asc' }, take: MAX_ON_A_PHONE, select: { id: true, name: true, birthYear: true } }), this.dayRow(this.db, clinic.id, day),
      this.db.clinicAppointment.count({ where: { clinicId: clinic.id, day: dateOf(day), status: { in: OPEN } } })]);
    const today = new Set((await this.db.clinicAppointment.findMany({ where: { patientId: { in: people.map(p => p.id) }, day: dateOf(day), status: { in: OPEN } }, select: { patientId: true } })).map(r => r.patientId));
    return {
      patients: await Promise.all(people.map(async ({ birthYear, ...person }) => {
        const { lastExamDay, followUp } = await this.followUp(this.db, clinic, person.id, day);
        return { ...person, age: birthYear === null ? null : Number(day.slice(0, 4)) - birthYear, inQueue: today.has(person.id), lastExamDay, followUp: followUp.allowed ? { allowed: true, until: followUp.until } : followUp };
      })),
      examPricePiasters: clinic.examPricePiasters, followUpPricePiasters: clinic.followUpPricePiasters, nextTurn: (row?.lastTurn ?? 0) + 1,
      expectedAt: opening ? expectedTime({ now, opensAt: opening.opensAt, delayUntil: row?.delayUntil ?? null, ahead, averageMinutes: clinic.averageMinutes }) : null,
    };
  }

  private event(tx: Tx, appointmentId: string, action: string, fromStatus: Status | null, toStatus: Status, user: Principal) { return tx.clinicAppointmentEvent.create({ data: { appointmentId, action, fromStatus, toStatus, actorId: user.id } }); }
  private audit(tx: Tx, user: Principal, action: string, clinicId: string, detailJson: Prisma.InputJsonObject) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'Clinic', entityId: clinicId, detailJson } }); }
  /** One clinic's steps wait for each other, so two desks do not collide in the database again and again. */
  private async change(user: Principal, clinicId: string, key: unknown, operation: string, body: unknown, work: (tx: Tx, clinic: Clinic, role: ClinicMemberRole) => Promise<unknown>, doctorOnly = false) {
    await this.open(this.db, user, clinicId, doctorOnly); await this.writes.hit(this.db, user.id);
    return this.mutations.run(user, key, `clinic:${clinicId}:${operation}`, body, async tx => { const { clinic, role } = await this.open(tx, user, clinicId, doctorOnly); return work(tx, clinic, role); }, { turn: [`clinic:${clinicId}`] });
  }
  /** The day takes people: it has hours, nobody closed it, and one more fits. */
  private async room(tx: Tx, clinic: Clinic, day: string) {
    if (!openingOf(day, clinic.hours)) throw new ConflictException('The clinic does not work today');
    if ((await this.dayRow(tx, clinic.id, day))?.closedAt) throw new ConflictException('The clinic is closed today');
    if (await tx.clinicAppointment.count({ where: { clinicId: clinic.id, day: dateOf(day), status: { not: 'CANCELLED' } } }) >= clinic.dailyCapacity) throw new ConflictException('The day is full');
  }

  async add(user: Principal, clinicId: string, key: unknown, body: unknown) {
    const input = object(body, ['phone', 'patientId', 'name', 'birthYear', 'visitType', 'expectedPricePiasters', 'here']), number = phone(input.phone), here = boolean(input.here, 'here');
    const visitType = choice(input.visitType, ClinicVisitType, 'visitType'), expected = integer(input.expectedPricePiasters, 'expectedPricePiasters'), known = input.patientId === undefined ? null : id(input.patientId, 'patientId');
    if (known && (input.name !== undefined || input.birthYear !== undefined)) throw new BadRequestException('Send a patientId or a name');
    const name = known ? '' : text(input.name, 'name', 80).replace(/\s+/g, ' ');
    const birthYear = input.birthYear === undefined || input.birthYear === null ? null : between(input.birthYear, 'birthYear', new Date().getUTCFullYear() - 130, new Date().getUTCFullYear());
    const { clinic: { regionId } } = await this.open(this.db, user, clinicId);
    if (!await this.takesPatients(regionId)) throw new ServiceUnavailableException('Clinics are not open in this region');
    return this.change(user, clinicId, key, 'add', body, async (tx, clinic) => {
      const day = clinicDay(new Date());
      if (here && clinic.queueMode === 'BOOKING') throw new ConflictException('This clinic takes bookings only');
      if (!here && clinic.queueMode === 'WALK_IN') throw new ConflictException('This clinic takes people in the order they come');
      await this.room(tx, clinic, day);
      const family = await tx.clinicPatient.findMany({ where: { clinicId: clinic.id, phone: number }, select: { id: true, name: true } });
      if (known && !family.some(person => person.id === known)) throw new NotFoundException();
      if (!known && family.some(person => person.name === name)) throw new ConflictException('This patient is already registered on this phone');
      if (!known && family.length >= MAX_ON_A_PHONE) throw new ConflictException('Too many patients on this phone');
      const patientId = known ?? (await tx.clinicPatient.create({ data: { clinicId: clinic.id, name, phone: number, birthYear }, select: { id: true } })).id;
      if (await tx.clinicAppointment.findFirst({ where: { patientId, day: dateOf(day), status: { in: OPEN } }, select: { id: true } })) throw new ConflictException('This patient is already in the queue');
      const { followUp } = await this.followUp(tx, clinic, patientId, day);
      if (visitType === 'FOLLOW_UP' && !followUp.allowed) throw new ConflictException('This visit is an examination, not a follow-up');
      const pricePiasters = visitType === 'EXAM' ? clinic.examPricePiasters : clinic.followUpPricePiasters;
      if (pricePiasters !== expected) throw new ConflictException('The price changed; refresh the clinic');
      const { lastTurn } = await tx.clinicDay.upsert({ where: { clinicId_day: { clinicId: clinic.id, day: dateOf(day) } }, create: { clinicId: clinic.id, day: dateOf(day), lastTurn: 1 }, update: { lastTurn: { increment: 1 } }, select: { lastTurn: true } });
      const status: Status = here ? 'ARRIVED' : 'CONFIRMED', source: ClinicBookingSource = here ? 'WALK_IN' : 'PHONE';
      const row = await tx.clinicAppointment.create({ data: { clinicId: clinic.id, patientId, day: dateOf(day), turnNumber: lastTurn, visitType, pricePiasters, source, status, arrivedAt: here ? new Date() : null, followsId: visitType === 'FOLLOW_UP' && followUp.allowed ? followUp.examId : null }, select: { id: true } });
      await this.event(tx, row.id, 'add', null, status, user);
      return { id: row.id, turnNumber: lastTurn };
    });
  }

  async step(user: Principal, clinicId: string, rawId: string, action: string, key: unknown, body: unknown) {
    const step = Object.hasOwn(steps, action) ? steps[action] : null;
    if (!step) throw new NotFoundException();
    const target = id(rawId, 'appointmentId'), version = integer(object(body, ['expectedVersion']).expectedVersion, 'expectedVersion');
    return this.change(user, clinicId, key, `${target}:${action}`, body, async (tx, clinic) => {
      const day = clinicDay(new Date()), row = await tx.clinicAppointment.findFirst({ where: { id: target, clinicId: clinic.id } });
      if (!row) throw new NotFoundException();
      if (dayText(row.day) !== day) throw new ConflictException('This day is over');
      if (row.version !== version || !step.from.includes(row.status)) throw new ConflictException('The queue changed; refresh');
      const back = row.status === 'NO_SHOW' || row.status === 'CANCELLED';
      if (action === 'restore') await this.room(tx, clinic, day);
      else if (action === 'arrive' && (await this.dayRow(tx, clinic.id, day))?.closedAt) throw new ConflictException('The clinic is closed today');
      if (back && await tx.clinicAppointment.findFirst({ where: { patientId: row.patientId, day: row.day, status: { in: OPEN } }, select: { id: true } })) throw new ConflictException('This patient is already in the queue');
      // Its place as a follow-up was free meanwhile; another visit may have taken it.
      if (back && row.visitType === 'FOLLOW_UP' && !(await this.followUp(tx, clinic, row.patientId, day, row.id)).followUp.allowed) throw new ConflictException('This visit is an examination, not a follow-up');
      const changed = await tx.clinicAppointment.updateMany({ where: { id: row.id, version }, data: { status: step.to, version: { increment: 1 }, cancelledByClosure: false, ...(action === 'arrive' ? { arrivedAt: new Date() } : {}), ...(action === 'wait' ? { startedAt: null } : {}) } });
      if (changed.count !== 1) throw new ConflictException('The queue changed; refresh');
      await this.event(tx, row.id, action, row.status, step.to, user);
      return { id: row.id, status: step.to, version: version + 1 };
    });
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
        await this.event(tx, currentId, 'finish', 'IN_PROGRESS', 'COMPLETED', user);
      }
      if (nextId) {
        const moved = await tx.clinicAppointment.updateMany({ where: { id: nextId, clinicId: clinic.id, day, status: 'ARRIVED' }, data: { status: 'IN_PROGRESS', startedAt: now, version: { increment: 1 } } });
        if (moved.count !== 1) throw new ConflictException('The queue changed; refresh');
        await this.event(tx, nextId, 'start', 'ARRIVED', 'IN_PROGRESS', user);
      }
      return { finished: currentId, started: nextId };
    });
  }

  async delay(user: Principal, clinicId: string, key: unknown, body: unknown) {
    const minutes = integer(object(body, ['minutes']).minutes, 'minutes');
    if (minutes !== 0 && !DELAYS.includes(minutes)) throw new BadRequestException('Invalid minutes');
    return this.change(user, clinicId, key, 'delay', body, async (tx, clinic) => {
      const now = new Date(), day = clinicDay(now), opening = openingOf(day, clinic.hours);
      if (!opening) throw new ConflictException('The clinic does not work today');
      if ((await this.dayRow(tx, clinic.id, day))?.closedAt) throw new ConflictException('The clinic is closed today');
      const data = { delayMinutes: minutes, delayUntil: minutes ? new Date(Math.max(now.getTime(), opening.opensAt.getTime()) + minutes * 60_000) : null };
      await tx.clinicDay.upsert({ where: { clinicId_day: { clinicId: clinic.id, day: dateOf(day) } }, create: { clinicId: clinic.id, day: dateOf(day), ...data }, update: data });
      await this.audit(tx, user, 'CLINIC_DELAY_SET', clinic.id, { day, minutes });
      return { minutes, until: data.delayUntil };
    });
  }

  /** The doctor may close any day of the next year; the desk only today. */
  private dayFor(role: ClinicMemberRole, rawDay: unknown): string {
    const day = calendarDay(rawDay, 'day'), today = clinicDay(new Date());
    if (day < today) throw new ConflictException('This day is over');
    if (day > addDays(today, MAX_DAYS_AHEAD)) throw new BadRequestException('The day is too far');
    if (role !== 'DOCTOR' && day !== today) throw new ForbiddenException('Only the doctor sets days off');
    return day;
  }
  /** Those who did not come yet are cancelled and shown to the desk to be called; whoever is in the clinic stays in the queue. Nobody is moved to another day. */
  async closeDay(user: Principal, clinicId: string, rawDay: string, key: unknown, body: unknown) {
    const input = object(body, ['reason']), reason = input.reason === undefined || input.reason === null || input.reason === '' ? null : text(input.reason, 'reason', 100);
    return this.change(user, clinicId, key, `close:${rawDay}`, body, async (tx, clinic, role) => {
      const day = this.dayFor(role, rawDay), where = { clinicId_day: { clinicId: clinic.id, day: dateOf(day) } }, data = { closedAt: new Date(), closedReason: reason, delayMinutes: 0, delayUntil: null };
      if ((await this.dayRow(tx, clinic.id, day))?.closedAt) throw new ConflictException('This day is closed already');
      await tx.clinicDay.upsert({ where, create: { clinicId: clinic.id, day: dateOf(day), ...data }, update: data });
      const coming = await tx.clinicAppointment.findMany({ where: { clinicId: clinic.id, day: dateOf(day), status: { in: COMING } }, select: { id: true, status: true } });
      if (coming.length) {
        await tx.clinicAppointment.updateMany({ where: { id: { in: coming.map(row => row.id) } }, data: { status: 'CANCELLED', cancelledByClosure: true, version: { increment: 1 } } });
        await tx.clinicAppointmentEvent.createMany({ data: coming.map(row => ({ appointmentId: row.id, action: 'close-day', fromStatus: row.status, toStatus: 'CANCELLED' as const, actorId: user.id })) });
      }
      await this.audit(tx, user, 'CLINIC_DAY_CLOSED', clinic.id, { day, cancelled: coming.length });
      return { day, cancelled: coming.length };
    });
  }
  /** Opens the day again. Those it cancelled were told, so each comes back only when the desk restores them. */
  async openDay(user: Principal, clinicId: string, rawDay: string, key: unknown) {
    return this.change(user, clinicId, key, `open:${rawDay}`, {}, async (tx, clinic, role) => {
      const day = this.dayFor(role, rawDay);
      const changed = await tx.clinicDay.updateMany({ where: { clinicId: clinic.id, day: dateOf(day), closedAt: { not: null } }, data: { closedAt: null, closedReason: null } });
      if (changed.count !== 1) throw new ConflictException('This day is open already');
      await this.audit(tx, user, 'CLINIC_DAY_OPENED', clinic.id, { day });
      return { day };
    });
  }

  async settings(user: Principal, clinicId: string) {
    const { clinic } = await this.open(this.db, user, clinicId, true), today = clinicDay(new Date());
    const daysOff = await this.db.clinicDay.findMany({ where: { clinicId: clinic.id, closedAt: { not: null }, day: { gte: dateOf(today) } }, orderBy: { day: 'asc' }, select: { day: true, closedReason: true } });
    const { examPricePiasters, followUpPricePiasters, followUpWindowDays, maxFollowUps, queueMode, dailyCapacity, averageMinutes, autoConfirm, version, hours, doctorName, name } = clinic;
    return { clinicId: clinic.id, name, doctorName, today, version, examPricePiasters, followUpPricePiasters, followUpWindowDays, maxFollowUps, queueMode, dailyCapacity, averageMinutes, autoConfirm,
      hours: [...hours].sort((a, b) => a.weekday - b.weekday || a.openMinute - b.openMinute), daysOff: daysOff.map(row => ({ day: dayText(row.day), reason: row.closedReason })) };
  }
  async saveSettings(user: Principal, clinicId: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion', 'examPricePiasters', 'followUpPricePiasters', 'followUpWindowDays', 'maxFollowUps', 'queueMode', 'dailyCapacity', 'averageMinutes', 'autoConfirm', 'hours']), version = integer(input.expectedVersion, 'expectedVersion');
    const data = {
      examPricePiasters: between(input.examPricePiasters, 'examPricePiasters', 0, 10_000_000), followUpPricePiasters: between(input.followUpPricePiasters, 'followUpPricePiasters', 0, 10_000_000),
      followUpWindowDays: integer(input.followUpWindowDays, 'followUpWindowDays'), maxFollowUps: between(input.maxFollowUps, 'maxFollowUps', 1, 3), queueMode: choice(input.queueMode, ClinicQueueMode, 'queueMode'),
      dailyCapacity: between(input.dailyCapacity, 'dailyCapacity', 1, 200), averageMinutes: between(input.averageMinutes, 'averageMinutes', 3, 120), autoConfirm: boolean(input.autoConfirm, 'autoConfirm'),
    }, hours = clinicWeek(input.hours);
    if (!hours) throw new BadRequestException('Invalid hours');
    if (!FOLLOW_UP_WINDOWS.includes(data.followUpWindowDays)) throw new BadRequestException('Invalid followUpWindowDays');
    if (data.followUpPricePiasters > data.examPricePiasters) throw new BadRequestException('A follow-up costs no more than an examination');
    return this.change(user, clinicId, key, 'settings', body, async (tx, clinic) => {
      const changed = await tx.clinic.updateMany({ where: { id: clinic.id, version }, data: { ...data, version: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException('The settings changed; refresh');
      await tx.clinicHours.deleteMany({ where: { clinicId: clinic.id } });
      if (hours.length) await tx.clinicHours.createMany({ data: hours.map(row => ({ ...row, clinicId: clinic.id })) });
      const { examPricePiasters, followUpPricePiasters } = clinic;
      await this.audit(tx, user, 'CLINIC_SETTINGS_SAVED', clinic.id, { version: version + 1, before: { examPricePiasters, followUpPricePiasters }, after: { ...data }, periods: hours.length });
      return { version: version + 1 };
    }, true);
  }
}

@Controller('api/clinics')
export class ClinicController {
  constructor(private readonly service: ClinicService) {}
  @Get() mine(@Req() r: AuthRequest) { return this.service.mine(r.principal); }
  @Get(':id/queue') queue(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.queue(r.principal, id); }
  @Post(':id/patients/lookup') @HttpCode(200) lookup(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.lookup(r.principal, id, b); }
  @Post(':id/appointments') add(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.add(r.principal, id, r.headers['idempotency-key'], b); }
  @Post(':id/appointments/:appointment/:action') @HttpCode(200) step(@Req() r: AuthRequest, @Param('id') id: string, @Param('appointment') appointment: string, @Param('action') action: string, @Body() b: unknown) { return this.service.step(r.principal, id, appointment, action, r.headers['idempotency-key'], b); }
  @Post(':id/queue/next') @HttpCode(200) next(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.next(r.principal, id, r.headers['idempotency-key'], b); }
  @Post(':id/delay') @HttpCode(200) delay(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.delay(r.principal, id, r.headers['idempotency-key'], b); }
  @Post(':id/days/:day/closure') @HttpCode(200) closeDay(@Req() r: AuthRequest, @Param('id') id: string, @Param('day') day: string, @Body() b: unknown) { return this.service.closeDay(r.principal, id, day, r.headers['idempotency-key'], b); }
  @Delete(':id/days/:day/closure') openDay(@Req() r: AuthRequest, @Param('id') id: string, @Param('day') day: string) { return this.service.openDay(r.principal, id, day, r.headers['idempotency-key']); }
  @Get(':id/settings') settings(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.settings(r.principal, id); }
  @Put(':id/settings') save(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.saveSettings(r.principal, id, r.headers['idempotency-key'], b); }
}

@Module({ controllers: [ClinicController], providers: [ClinicService, Mutations] })
export class ClinicModule {}
