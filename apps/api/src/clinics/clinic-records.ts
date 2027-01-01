import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Injectable, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { addDays, clinicDay, daysBetween, weekdayOf } from '../domain/clinic';
import { AttemptLimit, AuthRequest, endSessions, Principal } from '../identity/identity';
import { emailAddress } from '../identity/mailbox';
import { boolean, latinDigits, object, phone, text } from '../validation';
import { ageOn, audit, between, dateOf, dayText, id, lastExam, lastExams, personName } from './clinic-common';
import { ClinicPeople, phoneTaken } from './clinic-people';
import { ClinicService } from './clinics';

const pageSize = 30, MAX_STAFF = 20;

/**
 * The doctor's own pages of the clinic (docs/production/CLINICS.md): the patients and their visits, the revenue, and the
 * reception. The reception opens none of them.
 *
 * A visit is a day, a kind and a price. There is no diagnosis, no prescription and no note anywhere in this service.
 */
@Injectable()
export class ClinicRecords {
  private readonly searches = new AttemptLimit('clinic:patients', 120, 'Too many searches; retry later');
  constructor(private readonly db: PrismaService, private readonly clinics: ClinicService, private readonly people: ClinicPeople) {}

  /** By name or phone, the last to visit first. What is searched comes in the body, so no log line has it. */
  async patients(user: Principal, clinicId: string, body: unknown) {
    const input = object(body, ['search', 'page']), search = input.search === undefined || input.search === '' ? '' : text(input.search, 'search', 80).trim(), page = input.page === undefined ? 0 : between(input.page, 'page', 0, 1000);
    const { clinic } = await this.clinics.open(this.db, user, clinicId, true);
    await this.searches.hit(this.db, user.id);
    const digits = latinDigits(search).replace(/[\s().+-]/g, ''), byPhone = /^\d{3,15}$/.test(digits), like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    const found = !search ? Prisma.empty : byPhone ? Prisma.sql`AND (p.phone LIKE ${`%${digits.replace(/^0+(?=\d)/, '')}%`} OR p."ownPhone" LIKE ${`%${digits.replace(/^0+(?=\d)/, '')}%`})` : Prisma.sql`AND tayarak_search_form(p.name) LIKE tayarak_search_form(${like})`;
    const rows = await this.db.$queryRaw<{ id: string; name: string; phone: string; birthYear: number | null; lastVisit: Date | null; visits: number }[]>`
      SELECT p.id, p.name, p.phone, p."birthYear", v.last AS "lastVisit", v.visits FROM "ClinicPatient" p
        CROSS JOIN LATERAL (SELECT max(a.day) AS last, count(*)::int AS visits FROM "ClinicAppointment" a WHERE a."patientId" = p.id AND a.status = 'COMPLETED') v
       WHERE p."clinicId" = ${clinic.id} AND p."erasedAt" IS NULL ${found}
       ORDER BY v.last DESC NULLS LAST, p."createdAt" DESC, p.id LIMIT ${pageSize + 1} OFFSET ${page * pageSize}`;
    const today = clinicDay(new Date()), shown = rows.slice(0, pageSize), exams = await lastExams(this.db, clinic, shown.map(row => row.id), today);
    return { items: shown.map(({ birthYear, lastVisit, ...row }) => { const { followUp } = exams.get(row.id)!; return { ...row, age: ageOn(today, birthYear), lastVisit: lastVisit ? dayText(lastVisit) : null, followUp: followUp.allowed ? { allowed: true, until: followUp.until } : followUp }; }), nextPage: rows.length > pageSize ? page + 1 : null };
  }
  async patient(user: Principal, clinicId: string, rawId: string) {
    const { clinic } = await this.clinics.open(this.db, user, clinicId, true), today = clinicDay(new Date());
    const row = await this.db.clinicPatient.findFirst({ where: { id: id(rawId, 'patientId'), clinicId: clinic.id, erasedAt: null }, select: { id: true, name: true, phone: true, ownPhone: true, birthYear: true, sex: true,
      appointments: { where: { OR: [{ status: { in: ['COMPLETED', 'NO_SHOW'] } }, { status: { in: ['REQUESTED', 'CONFIRMED', 'ARRIVED', 'IN_PROGRESS'] }, day: { gte: dateOf(today) } }] }, orderBy: [{ day: 'desc' }, { turnNumber: 'desc' }], take: 100, select: { id: true, day: true, turnNumber: true, visitType: true, urgent: true, pricePiasters: true, fullPricePiasters: true, status: true } } } });
    if (!row) throw new NotFoundException();
    const { followUp } = await lastExam(this.db, clinic, row.id, today), { birthYear, appointments, ...patient } = row;
    return { ...patient, age: ageOn(today, birthYear), followUp: followUp.allowed ? { allowed: true, until: followUp.until, pricePiasters: clinic.followUpPricePiasters } : followUp, visits: appointments.map(visit => ({ ...visit, day: dayText(visit.day) })) };
  }

  /** The money and the numbers of a period. Revenue is what the finished visits cost; nothing here was paid through Tayarak. */
  async report(user: Principal, clinicId: string, query: unknown) {
    const { clinic } = await this.clinics.open(this.db, user, clinicId, true), range = object(query ?? {}, ['range']).range ?? 'TODAY', today = clinicDay(new Date()), month = `${today.slice(0, 7)}-01`, before = addDays(month, -1);
    const periods: Record<string, [string, string]> = { TODAY: [today, today], WEEK: [addDays(today, -((weekdayOf(today) + 1) % 7)), today], MONTH: [month, today], LAST_MONTH: [`${before.slice(0, 7)}-01`, before] };
    if (typeof range !== 'string' || !Object.hasOwn(periods, range)) throw new BadRequestException('Invalid range');
    const [from, to] = periods[range];
    // A booking that the patient moved to another day counts once, on the day they chose.
    const rows = await this.db.clinicAppointment.groupBy({ by: ['day', 'status', 'visitType', 'urgent', 'source'], where: { clinicId: clinic.id, day: { gte: dateOf(from), lte: dateOf(to) }, movedTo: { is: null } }, _count: true, _sum: { pricePiasters: true } });
    // What the clinic let go: the full prices of finished visits less what they cost.
    const lowered = await this.db.clinicAppointment.groupBy({ by: ['day'], where: { clinicId: clinic.id, day: { gte: dateOf(from), lte: dateOf(to) }, status: 'COMPLETED', fullPricePiasters: { not: null } }, _sum: { pricePiasters: true, fullPricePiasters: true } }), letGo = (day?: string) => lowered.filter(row => !day || dayText(row.day) === day).reduce((total, row) => total + (row._sum.fullPricePiasters ?? 0) - (row._sum.pricePiasters ?? 0), 0);
    const sum = (list: typeof rows) => {
      const count = (test: (row: typeof rows[number]) => boolean) => list.filter(test).reduce((total, row) => total + row._count, 0), done = (row: typeof rows[number]) => row.status === 'COMPLETED';
      return { revenuePiasters: list.filter(done).reduce((total, row) => total + (row._sum.pricePiasters ?? 0), 0), exams: count(row => done(row) && row.visitType === 'EXAM'), urgent: count(row => done(row) && row.urgent), followUps: count(row => done(row) && row.visitType === 'FOLLOW_UP'), noShow: count(row => row.status === 'NO_SHOW'), booked: count(() => true), fromApp: count(row => row.source === 'APP') };
    };
    const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(to, -i));
    return { range, from, to, months: { current: month, last: periods.LAST_MONTH[0] }, total: { ...sum(rows), loweredPiasters: letGo() }, days: days.flatMap(day => { const list = rows.filter(row => dayText(row.day) === day); return list.length ? [{ day, ...sum(list), loweredPiasters: letGo(day) }] : []; }) };
  }

  async staff(user: Principal, clinicId: string) {
    const { clinic } = await this.clinics.open(this.db, user, clinicId, true);
    const rows = await this.db.clinicMember.findMany({ where: { clinicId: clinic.id, role: 'RECEPTION' }, orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }], select: { isActive: true, createdAt: true, user: { select: { id: true, displayName: true, phone: true, passwordSetAt: true, sessions: { orderBy: { lastSeenAt: 'desc' }, take: 1, select: { lastSeenAt: true } } } } } });
    return { items: rows.map(({ user: { sessions, passwordSetAt, ...person }, ...row }) => ({ ...person, isActive: row.isActive, addedAt: row.createdAt, activated: !!passwordSetAt, lastSeenAt: sessions[0]?.lastSeenAt ?? null })) };
  }
  async addStaff(user: Principal, clinicId: string, key: unknown, body: unknown) {
    const input = object(body, ['phone', 'displayName', 'email']), number = phone(input.phone), displayName = personName(input.displayName), email = input.email === undefined || input.email === null || input.email === '' ? null : emailAddress(input.email);
    await this.clinics.open(this.db, user, clinicId, true);
    const passwordHash = await this.people.unknownPassword();
    try {
      return await this.clinics.change(user, clinicId, key, 'staff:add', body, async (tx, clinic) => {
        if (await tx.clinicMember.count({ where: { clinicId: clinic.id } }) >= MAX_STAFF) throw new ConflictException('Too many people at this clinic');
        // An account that exists belongs to somebody already; the doctor does not learn whose, and Tayarak joins the two.
        if (await tx.user.findFirst({ where: { phone: number, role: { not: 'CUSTOMER' } }, select: { id: true } })) throw new ConflictException('This phone already has an account');
        const row = await this.people.create(tx, user, { phone: number, displayName, email, passwordHash }, 'Clinic reception');
        await tx.clinicMember.create({ data: { clinicId: clinic.id, userId: row.id, role: 'RECEPTION' } });
        await audit(tx, user, 'CLINIC_STAFF_ADDED', clinic.id, { userId: row.id });
        return { id: row.id };
      }, true);
    } catch (error) { throw phoneTaken(error); }
  }
  /** Stopped: their sign-ins end at once, on every phone and computer. */
  async switchStaff(user: Principal, clinicId: string, rawId: string, key: unknown, body: unknown) {
    const target = id(rawId, 'userId'), isActive = boolean(object(body, ['isActive']).isActive, 'isActive');
    return this.clinics.change(user, clinicId, key, `staff:${target}`, body, async (tx, clinic) => {
      const changed = await tx.clinicMember.updateMany({ where: { clinicId: clinic.id, userId: target, role: 'RECEPTION' }, data: { isActive } });
      if (changed.count !== 1) throw new NotFoundException();
      if (!isActive) await endSessions(tx, target);
      await audit(tx, user, isActive ? 'CLINIC_STAFF_STARTED' : 'CLINIC_STAFF_STOPPED', clinic.id, { userId: target });
      return { id: target, isActive };
    }, true);
  }
  async staffCode(user: Principal, clinicId: string, rawId: string) {
    const target = id(rawId, 'userId'), { clinic } = await this.clinics.open(this.db, user, clinicId, true);
    return this.people.codeFor(user, target, async tx => {
      await this.clinics.open(tx, user, clinic.id, true);
      if (!await tx.clinicMember.findFirst({ where: { clinicId: clinic.id, userId: target, role: 'RECEPTION', isActive: true }, select: { userId: true } })) throw new NotFoundException();
    });
  }
}

@Controller('api/clinics')
export class ClinicRecordsController {
  constructor(private readonly records: ClinicRecords) {}
  @Post(':id/patients/search') @HttpCode(200) patients(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.records.patients(r.principal, id, b); }
  @Get(':id/patients/:patient') patient(@Req() r: AuthRequest, @Param('id') id: string, @Param('patient') patient: string) { return this.records.patient(r.principal, id, patient); }
  @Get(':id/report') report(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.records.report(r.principal, id, q); }
  @Get(':id/staff') staff(@Req() r: AuthRequest, @Param('id') id: string) { return this.records.staff(r.principal, id); }
  @Post(':id/staff') addStaff(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.records.addStaff(r.principal, id, r.headers['idempotency-key'], b); }
  @Patch(':id/staff/:user') switchStaff(@Req() r: AuthRequest, @Param('id') id: string, @Param('user') user: string, @Body() b: unknown) { return this.records.switchStaff(r.principal, id, user, r.headers['idempotency-key'], b); }
  @Post(':id/staff/:user/code') @HttpCode(200) code(@Req() r: AuthRequest, @Param('id') id: string, @Param('user') user: string) { return this.records.staffCode(r.principal, id, user); }
}
