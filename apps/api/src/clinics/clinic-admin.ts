import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { ClinicComplaint, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { cleanJpeg } from '../commerce/jpeg';
import { insideRegion } from '../commerce/service-area';
import { PrismaService } from '../database/prisma.service';
import { addDays, clinicDay, clinicState, periodsOf, SPECIALTIES } from '../domain/clinic';
import { AccountAdministration } from '../identity/administration';
import { AuthRequest, Principal, Public } from '../identity/identity';
import { emailAddress } from '../identity/mailbox';
import { regionAdmin } from '../logistics/controls';
import { Mutations } from '../management/mutations';
import { clinicImageKey, clinicPicture, PictureSize, shownClinicImage } from '../media/links';
import { MediaService, smallCopy } from '../media/media';
import { picture, readPicture, send, sizeOf } from '../media/upload';
import { boolean, coordinate, integer, object, phone, text } from '../validation';
import { audit, bookingCode, Clinic, dateOf, dayRow, dayText, id, include, notify, personName, Tx } from './clinic-common';
import { CodeAnswer, ClinicPeople, phoneTaken } from './clinic-people';

/** Working days without one patient written down before staff are asked to call the clinic. */
const QUIET_DAYS = 3;
const words = (value: unknown, name: string, max: number) => value === undefined || value === null || value === '' ? null : text(value, name, max).trim() || null;
const masked = (value: string | null) => value === null ? null : '••••••';

/**
 * Clinics as Tayarak's staff see them (docs/production/CLINICS.md): adding one with its doctor's account, switching it on
 * and off, who really uses the queue, and complaints.
 *
 * - Only administrators, each in their own regions. Numbers only: no list here holds a patient's name or phone.
 * - The prices and the hours are the doctor's. A clinic cannot be switched on before the doctor saved them.
 * - A complaint shows the visit's steps with the patient hidden. Opening the name and phone needs a reason, and is
 *   recorded with who did it.
 */
@Injectable()
export class ClinicAdministration {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly accounts: AccountAdministration, private readonly people: ClinicPeople, private readonly media: MediaService) {}
  private async clinic(db: Tx | PrismaService, user: Principal, rawId: string): Promise<Clinic> {
    const clinic = await db.clinic.findUnique({ where: { id: id(rawId, 'clinicId') }, include });
    if (!clinic) throw new NotFoundException();
    await regionAdmin(db as Tx, user, clinic.regionId);
    return clinic;
  }
  private details(input: Record<string, unknown>) {
    const specialty = text(input.specialty, 'specialty', 40);
    if (!SPECIALTIES.includes(specialty)) throw new BadRequestException('Invalid specialty');
    return { doctorName: personName(input.doctorName), specialty, title: words(input.title, 'title', 80), phone: phone(input.phone), addressText: text(input.addressText, 'addressText', 200).trim() };
  }
  private place(input: Record<string, unknown>) { return { latitude: coordinate(input.latitude, 'latitude', 90), longitude: coordinate(input.longitude, 'longitude', 180) }; }
  private async inside(db: Tx | PrismaService, regionId: string, at: { latitude: number; longitude: number }) {
    if (!await insideRegion(db, regionId, at.latitude, at.longitude)) throw new ConflictException('The clinic is outside the region boundary');
  }

  async list(user: Principal, rawRegion: string) {
    const regionId = id(rawRegion, 'regionId'), now = new Date(), day = clinicDay(now);
    await regionAdmin(this.db as unknown as Tx, user, regionId);
    const [clinics, booked, complaints] = await Promise.all([
      this.db.clinic.findMany({ where: { regionId }, orderBy: { createdAt: 'asc' }, take: 1000, include: { ...include, images: shownClinicImage, days: { where: { day: dateOf(day) } }, members: { where: { role: 'DOCTOR', isActive: true }, orderBy: { createdAt: 'asc' }, select: { user: { select: { id: true, displayName: true, phone: true, email: true, passwordSetAt: true, isActive: true } } } } } }),
      this.db.clinicAppointment.groupBy({ by: ['clinicId', 'source', 'status'], where: { clinic: { regionId }, day: dateOf(day), status: { not: 'CANCELLED' } }, _count: true }),
      this.db.clinicComplaint.count({ where: { clinic: { regionId }, answeredAt: null } })]);
    const count = (test: (row: typeof booked[number]) => boolean) => booked.filter(test).reduce((sum, row) => sum + row._count, 0), started = new Set(booked.filter(row => ['ARRIVED', 'IN_PROGRESS', 'COMPLETED'].includes(row.status)).map(row => row.clinicId));
    return { day, openComplaints: complaints,
      totals: { clinics: clinics.length, active: clinics.filter(clinic => clinic.isActive).length, startedToday: started.size, bookedToday: count(() => true), fromAppToday: count(row => row.source === 'APP') },
      items: clinics.map(({ images, days: [today], members, hours, ...clinic }) => ({ id: clinic.id, doctorName: clinic.doctorName, specialty: clinic.specialty, title: clinic.title, phone: clinic.phone, addressText: clinic.addressText, latitude: clinic.latitude, longitude: clinic.longitude, version: clinic.version,
        isActive: clinic.isActive, ready: !!clinic.readyAt, examPricePiasters: clinic.examPricePiasters, followUpPricePiasters: clinic.followUpPricePiasters, capacity: clinic.dailyCapacity, bookedToday: count(row => row.clinicId === clinic.id && row.status !== 'NO_SHOW'),
        state: clinicState({ ready: !!clinic.readyAt, active: clinic.isActive, now, periods: periodsOf(day, hours), closed: !!today?.closedAt, delayUntil: today?.delayUntil ?? null }), delayMinutes: today?.delayUntil && today.delayUntil > now ? today.delayMinutes : 0, opensAt: periodsOf(day, hours)[0]?.from ?? null,
        image: clinicPicture(images[0]), doctors: members.map(({ user: { passwordSetAt, ...doctor } }) => ({ ...doctor, activated: !!passwordSetAt })) })) };
  }

  /** The clinic and its doctor's account in one step. It stays switched off until the doctor has set prices and hours. */
  async create(user: Principal, rawRegion: string, key: unknown, body: unknown) {
    const regionId = id(rawRegion, 'regionId'), input = object(body, ['doctorName', 'specialty', 'title', 'phone', 'addressText', 'latitude', 'longitude', 'doctorPhone', 'doctorEmail', 'existingAccount']);
    const details = this.details(input), at = this.place(input), number = phone(input.doctorPhone), email = input.doctorEmail === undefined || input.doctorEmail === null || input.doctorEmail === '' ? null : emailAddress(input.doctorEmail), existing = input.existingAccount !== undefined && boolean(input.existingAccount, 'existingAccount');
    if (existing && email) throw new BadRequestException('An account that exists keeps its own email');
    await regionAdmin(this.db as unknown as Tx, user, regionId); await this.inside(this.db, regionId, at);
    const passwordHash = await this.people.unknownPassword();
    try {
      return await this.mutations.run(user, key, `region:${regionId}:clinic:create`, body, async tx => {
        await regionAdmin(tx, user, regionId); await this.inside(tx, regionId, at);
        const known = await this.accounts.mayJoinClinic(tx, user, number);
        // The doctor already has a shop or another clinic: staff say so themselves before the two share one sign-in.
        if (known && !existing) throw new ConflictException('This phone already has a portal account');
        if (!known && existing) throw new ConflictException('No portal account has this phone');
        const doctor = known ?? await this.people.create(tx, user, { phone: number, displayName: details.doctorName, email, passwordHash }, 'Clinic doctor');
        const clinic = await tx.clinic.create({ data: { ...details, ...at, regionId, name: details.doctorName, isActive: false, examPricePiasters: 0, followUpPricePiasters: 0, members: { create: { userId: doctor.id, role: 'DOCTOR' } } }, select: { id: true } });
        await audit(tx, user, 'CLINIC_CREATED', clinic.id, { regionId, doctorId: doctor.id, existingAccount: !!known });
        return { id: clinic.id, doctorId: doctor.id, needsCode: !known };
      });
    } catch (error) { throw phoneTaken(error); }
  }
  async edit(user: Principal, rawId: string, key: unknown, body: unknown) {
    const input = object(body, ['doctorName', 'specialty', 'title', 'phone', 'addressText', 'latitude', 'longitude', 'expectedVersion']), details = this.details(input), at = input.latitude === undefined && input.longitude === undefined ? null : this.place(input), version = integer(input.expectedVersion, 'expectedVersion');
    const seen = await this.clinic(this.db, user, rawId);
    if (at) await this.inside(this.db, seen.regionId, at);
    return this.mutations.run(user, key, `clinic:${seen.id}:edit`, body, async tx => {
      const clinic = await this.clinic(tx, user, seen.id);
      const changed = await tx.clinic.updateMany({ where: { id: clinic.id, version }, data: { ...details, name: details.doctorName, ...(at ?? {}), version: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException('The clinic changed; refresh');
      await audit(tx, user, 'CLINIC_EDITED', clinic.id, { ...details, moved: !!at });
      return { id: clinic.id, version: version + 1 };
    });
  }
  /** Off: patients no longer find it and the desk adds nobody new. Whoever is booked stays, and the clinic finishes its queue. */
  async switchClinic(user: Principal, rawId: string, key: unknown, body: unknown) {
    const isActive = boolean(object(body, ['isActive']).isActive, 'isActive'), seen = await this.clinic(this.db, user, rawId);
    return this.mutations.run(user, key, `clinic:${seen.id}:switch`, body, async tx => {
      const clinic = await this.clinic(tx, user, seen.id);
      if (isActive && !clinic.readyAt) throw new ConflictException('The doctor has not set prices and hours yet');
      await tx.clinic.update({ where: { id: clinic.id }, data: { isActive } });
      await audit(tx, user, isActive ? 'CLINIC_SWITCHED_ON' : 'CLINIC_SWITCHED_OFF', clinic.id, {});
      return { id: clinic.id, isActive };
    });
  }
  /** A code for the doctor's account, by the rules of the accounts page (who manages whom), emailed when that works. */
  async doctorCode(user: Principal, rawId: string, rawUser: string): Promise<CodeAnswer> {
    const clinic = await this.clinic(this.db, user, rawId), member = await this.db.clinicMember.findUnique({ where: { clinicId_userId: { clinicId: clinic.id, userId: id(rawUser, 'userId') } }, select: { userId: true, user: { select: { email: true } } } });
    if (!member) throw new NotFoundException();
    return this.people.deliver(await this.accounts.setupCode(user, member.userId, { reason: 'Clinic doctor' }), member.user.email);
  }

  async upload(user: Principal, rawId: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const seen = await this.clinic(this.db, user, rawId), shot = cleanJpeg(await readPicture(request)), sha256 = createHash('sha256').update(shot.bytes).digest('hex'), small = smallCopy(shot.bytes);
    const result = await this.mutations.run(user, key, `clinic:${seen.id}:image`, { sha256 }, async tx => {
      const clinic = await this.clinic(tx, user, seen.id);
      await tx.$queryRaw`SELECT id FROM "Clinic" WHERE id=${clinic.id} FOR UPDATE`;
      await tx.clinicImage.updateMany({ where: { clinicId: clinic.id, status: 'APPROVED' }, data: { status: 'REMOVED', bytes: null, smallBytes: null } });
      const row = await tx.clinicImage.create({ data: { clinicId: clinic.id, bytes: new Uint8Array(shot.bytes), smallBytes: new Uint8Array(small), width: shot.width, height: shot.height, sha256, uploadedById: user.id }, select: { id: true } });
      await audit(tx, user, 'CLINIC_IMAGE_UPLOADED', clinic.id, { imageId: row.id });
      return row;
    });
    this.media.nudge(); return result;
  }
  async removeImage(user: Principal, rawId: string, key: unknown) {
    const seen = await this.clinic(this.db, user, rawId);
    const result = await this.mutations.run(user, key, `clinic:${seen.id}:image:remove`, {}, async tx => {
      const clinic = await this.clinic(tx, user, seen.id), { count } = await tx.clinicImage.updateMany({ where: { clinicId: clinic.id, status: 'APPROVED' }, data: { status: 'REMOVED', bytes: null, smallBytes: null } });
      if (!count) throw new ConflictException('The clinic has no picture');
      await audit(tx, user, 'CLINIC_IMAGE_REMOVED', clinic.id, {}); return { id: clinic.id };
    });
    this.media.nudge(); return result;
  }
  shown(rawId: string, size: PictureSize) {
    return this.db.clinicImage.findFirst({ where: { id: id(rawId, 'imageId'), status: 'APPROVED' }, select: { id: true, bytes: true, smallBytes: true, storedAt: true } }).then(row => picture(clinicImageKey, row, size));
  }

  /** Who runs the queue here and who went back to paper: this month, one line for each clinic that is switched on. */
  async usage(user: Principal, rawRegion: string) {
    const regionId = id(rawRegion, 'regionId'), now = new Date(), today = clinicDay(now), from = `${today.slice(0, 7)}-01`, lookBack = addDays(today, -60);
    await regionAdmin(this.db as unknown as Tx, user, regionId);
    const clinics = await this.db.clinic.findMany({ where: { regionId, isActive: true }, orderBy: { createdAt: 'asc' }, take: 1000, include }), ids = clinics.map(clinic => clinic.id), since = from < lookBack ? from : lookBack;
    const [rows, closed, last] = await Promise.all([
      this.db.clinicAppointment.groupBy({ by: ['clinicId', 'day', 'status', 'source'], where: { clinicId: { in: ids }, day: { gte: dateOf(since), lte: dateOf(today) }, movedTo: { is: null } }, _count: true }),
      this.db.clinicDay.findMany({ where: { clinicId: { in: ids }, day: { gte: dateOf(since), lte: dateOf(today) }, closedAt: { not: null } }, select: { clinicId: true, day: true } }),
      // The last thing that somebody at the clinic did, not what a patient booked at night.
      this.db.$queryRaw<{ clinicId: string; at: Date }[]>`SELECT a."clinicId", max(e."createdAt") AS at FROM "ClinicAppointmentEvent" e JOIN "ClinicAppointment" a ON a.id = e."appointmentId" JOIN "ClinicMember" m ON m."clinicId" = a."clinicId" AND m."userId" = e."actorId" WHERE a."clinicId" = ANY(${ids}::text[]) GROUP BY a."clinicId"`]);
    const lastAt = new Map(last.map(row => [row.clinicId, row.at])), shut = new Set(closed.map(row => `${row.clinicId}:${dayText(row.day)}`));
    return { month: from, quietAfterDays: QUIET_DAYS, items: clinics.map(clinic => {
      const mine = rows.filter(row => row.clinicId === clinic.id), used = new Set(mine.filter(row => ['ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'].includes(row.status)).map(row => dayText(row.day))), begun = clinicDay(clinic.createdAt);
      // Today counts once its hours are over: a clinic that opens in the evening is not late at noon.
      const works = (day: string) => { const periods = periodsOf(day, clinic.hours); return day >= begun && periods.length > 0 && !shut.has(`${clinic.id}:${day}`) && (day < today || now >= periods[periods.length - 1].to || used.has(day)); };
      let working = 0, opened = 0, quiet = 0;
      for (let day = from; day <= today; day = addDays(day, 1)) { if (used.has(day)) opened++; if (works(day) || used.has(day)) working++; }
      for (let day = today; day >= lookBack && !used.has(day); day = addDays(day, -1)) if (works(day)) quiet++;
      const month = mine.filter(row => dayText(row.day) >= from), count = (test: (row: typeof month[number]) => boolean) => month.filter(test).reduce((sum, row) => sum + row._count, 0);
      return { id: clinic.id, doctorName: clinic.doctorName, phone: clinic.phone, openedDays: opened, workingDays: working, quietDays: quiet, booked: count(() => true), fromApp: count(row => row.source === 'APP'), came: count(row => ['ARRIVED', 'IN_PROGRESS', 'COMPLETED'].includes(row.status)), noShow: count(row => row.status === 'NO_SHOW'), lastUsedAt: lastAt.get(clinic.id) ?? null };
    }) };
  }

  async complaints(user: Principal, rawRegion: string, query: unknown) {
    const regionId = id(rawRegion, 'regionId'), view = object(query ?? {}, ['view']).view ?? 'OPEN';
    if (view !== 'OPEN' && view !== 'ANSWERED') throw new BadRequestException('Invalid view');
    await regionAdmin(this.db as unknown as Tx, user, regionId);
    const rows = await this.db.clinicComplaint.findMany({ where: { clinic: { regionId }, answeredAt: view === 'OPEN' ? null : { not: null } }, orderBy: { createdAt: view === 'OPEN' ? 'asc' : 'desc' }, take: 200, select: { id: true, appointmentId: true, reason: true, createdAt: true, answeredAt: true, clinic: { select: { doctorName: true } } } });
    return { items: rows.map(({ appointmentId, clinic, ...row }) => ({ ...row, code: bookingCode(appointmentId), doctorName: clinic.doctorName })) };
  }
  private async complaint(db: Tx | PrismaService, user: Principal, rawId: string): Promise<ClinicComplaint> {
    const row = await db.clinicComplaint.findUnique({ where: { id: id(rawId, 'complaintId') } });
    if (!row) throw new NotFoundException();
    await this.clinic(db, user, row.clinicId);
    return row;
  }
  async readComplaint(user: Principal, rawId: string) {
    const complaint = await this.complaint(this.db, user, rawId), booking = await this.db.clinicAppointment.findUniqueOrThrow({ where: { id: complaint.appointmentId }, select: { day: true, turnNumber: true, visitType: true, urgent: true, pricePiasters: true, source: true, clinic: { select: { id: true, doctorName: true, phone: true } }, patient: { select: { name: true, phone: true } }, events: { orderBy: { createdAt: 'asc' }, select: { action: true, toStatus: true, createdAt: true } } } });
    const day = dayText(booking.day), delays = await this.db.auditLog.findMany({ where: { entityKind: 'Clinic', entityId: booking.clinic.id, action: { in: ['CLINIC_DELAY_SET', 'CLINIC_DAY_CLOSED', 'CLINIC_DAY_OPENED'] }, detailJson: { path: ['day'], equals: day } }, orderBy: { createdAt: 'asc' }, take: 50, select: { action: true, detailJson: true, createdAt: true } });
    const history = [...booking.events.map(event => ({ at: event.createdAt, action: event.action, minutes: null as number | null })), ...delays.map(row => ({ at: row.createdAt, action: { CLINIC_DELAY_SET: 'delay', CLINIC_DAY_CLOSED: 'day-closed', CLINIC_DAY_OPENED: 'day-opened' }[row.action]!, minutes: Number((row.detailJson as { minutes?: number } | null)?.minutes ?? 0) }))].sort((a, b) => a.at.getTime() - b.at.getTime());
    return { id: complaint.id, code: bookingCode(complaint.appointmentId), reason: complaint.reason, body: complaint.body, createdAt: complaint.createdAt, answer: complaint.answer, answeredAt: complaint.answeredAt, clinic: booking.clinic, day, turnNumber: booking.turnNumber, visitType: booking.visitType, urgent: booking.urgent, pricePiasters: booking.pricePiasters, source: booking.source, patientName: masked(booking.patient.name), patientPhone: masked(booking.patient.phone), history };
  }
  /** The name and phone of the patient, once, for a reason that is written down with the name of who asked. */
  async reveal(user: Principal, rawId: string, body: unknown) {
    const reason = text(object(body, ['reason']).reason, 'reason', 300).trim(), complaint = await this.complaint(this.db, user, rawId);
    if (reason.length < 5) throw new BadRequestException('Write why you need it');
    return this.db.$transaction(async tx => {
      await this.complaint(tx, user, complaint.id);
      const { patient } = await tx.clinicAppointment.findUniqueOrThrow({ where: { id: complaint.appointmentId }, select: { patient: { select: { name: true, phone: true } } } });
      await audit(tx, user, 'CLINIC_PATIENT_REVEALED', complaint.clinicId, { complaintId: complaint.id, reason });
      return { patientName: patient.name, patientPhone: patient.phone };
    });
  }
  async answer(user: Principal, rawId: string, key: unknown, body: unknown) {
    const answer = text(object(body, ['answer']).answer, 'answer', 1000).trim(), seen = await this.complaint(this.db, user, rawId);
    if (answer.length < 2) throw new BadRequestException('Invalid answer');
    return this.mutations.run(user, key, `clinic-complaint:${seen.id}:answer`, body, async tx => {
      const row = await this.complaint(tx, user, seen.id), changed = await tx.clinicComplaint.updateMany({ where: { id: row.id, answeredAt: null }, data: { answer, answeredAt: new Date(), answeredById: user.id } });
      if (changed.count !== 1) throw new ConflictException('This complaint was answered already');
      await notify(tx, row.clinicId, [{ appointmentId: row.appointmentId, recipientId: row.customerId, kind: 'CLINIC_COMPLAINT_ANSWERED', messageId: `complaint:${row.id}` }]);
      await audit(tx, user, 'CLINIC_COMPLAINT_ANSWERED', row.clinicId, { complaintId: row.id });
      return { id: row.id };
    });
  }
}

@Controller('api')
export class ClinicAdministrationController {
  constructor(private readonly clinics: ClinicAdministration) {}
  @Get('admin/regions/:id/clinics') list(@Req() r: AuthRequest, @Param('id') id: string) { return this.clinics.list(r.principal, id); }
  @Post('admin/regions/:id/clinics') create(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.clinics.create(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('admin/regions/:id/clinic-usage') usage(@Req() r: AuthRequest, @Param('id') id: string) { return this.clinics.usage(r.principal, id); }
  @Get('admin/regions/:id/clinic-complaints') complaints(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.clinics.complaints(r.principal, id, q); }
  @Patch('admin/clinics/:id') edit(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.clinics.edit(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('admin/clinics/:id/switch') @HttpCode(200) switchClinic(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.clinics.switchClinic(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('admin/clinics/:id/doctors/:user/code') @HttpCode(200) code(@Req() r: AuthRequest, @Param('id') id: string, @Param('user') user: string) { return this.clinics.doctorCode(r.principal, id, user); }
  @Post('admin/clinics/:id/image') upload(@Req() r: AuthRequest & Parameters<typeof readPicture>[0], @Param('id') id: string) { return this.clinics.upload(r.principal, id, r.headers['idempotency-key'], r); }
  @Delete('admin/clinics/:id/image') removeImage(@Req() r: AuthRequest, @Param('id') id: string) { return this.clinics.removeImage(r.principal, id, r.headers['idempotency-key']); }
  @Get('admin/clinic-complaints/:id') readComplaint(@Req() r: AuthRequest, @Param('id') id: string) { return this.clinics.readComplaint(r.principal, id); }
  @Post('admin/clinic-complaints/:id/reveal') @HttpCode(200) reveal(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.clinics.reveal(r.principal, id, b); }
  @Post('admin/clinic-complaints/:id/answer') @HttpCode(200) answer(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.clinics.answer(r.principal, id, r.headers['idempotency-key'], b); }
  // The clinic's picture is public, like its sign on the street.
  @Public() @Get('clinic-images/:id') async image(@Param('id') id: string, @Query() q: unknown, @Res() res: ServerResponse) { const shown = await this.clinics.shown(id, sizeOf(q)); send(res, shown, 'redirect' in shown ? 'public, max-age=86400' : 'public, max-age=3600'); }
}
