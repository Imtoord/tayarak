-- Doctors and clinics: the clinic, its staff, its patients and the queue of a day (docs/production/CLINICS.md).
-- The region switch CLINICS stays closed until staff open it at /rollout, and CLINICS_ENABLED is its outer gate.

-- CreateEnum
CREATE TYPE "ClinicMemberRole" AS ENUM ('DOCTOR', 'RECEPTION');

-- CreateEnum
CREATE TYPE "ClinicQueueMode" AS ENUM ('MIXED', 'BOOKING', 'WALK_IN');

-- CreateEnum
CREATE TYPE "ClinicVisitType" AS ENUM ('EXAM', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "ClinicBookingSource" AS ENUM ('APP', 'PHONE', 'WALK_IN');

-- CreateEnum
CREATE TYPE "ClinicAppointmentStatus" AS ENUM ('REQUESTED', 'CONFIRMED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW', 'CANCELLED');

-- AlterEnum
ALTER TYPE "RegionService" ADD VALUE 'CLINICS';

-- CreateTable
CREATE TABLE "Clinic" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "doctorName" TEXT NOT NULL,
    "specialty" TEXT NOT NULL,
    "addressText" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "examPricePiasters" INTEGER NOT NULL,
    "followUpPricePiasters" INTEGER NOT NULL,
    "followUpWindowDays" INTEGER NOT NULL DEFAULT 14,
    "maxFollowUps" INTEGER NOT NULL DEFAULT 1,
    "queueMode" "ClinicQueueMode" NOT NULL DEFAULT 'MIXED',
    "dailyCapacity" INTEGER NOT NULL DEFAULT 30,
    "averageMinutes" INTEGER NOT NULL DEFAULT 12,
    "autoConfirm" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Clinic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicMember" (
    "clinicId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ClinicMemberRole" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicMember_pkey" PRIMARY KEY ("clinicId","userId")
);

-- CreateTable
CREATE TABLE "ClinicHours" (
    "clinicId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "openMinute" INTEGER NOT NULL,
    "closeMinute" INTEGER NOT NULL,

    CONSTRAINT "ClinicHours_pkey" PRIMARY KEY ("clinicId","weekday","openMinute")
);

-- CreateTable
CREATE TABLE "ClinicDay" (
    "clinicId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "lastTurn" INTEGER NOT NULL DEFAULT 0,
    "delayMinutes" INTEGER NOT NULL DEFAULT 0,
    "delayUntil" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "closedReason" TEXT,

    CONSTRAINT "ClinicDay_pkey" PRIMARY KEY ("clinicId","day")
);

-- CreateTable
CREATE TABLE "ClinicPatient" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "birthYear" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicPatient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicAppointment" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "turnNumber" INTEGER NOT NULL,
    "visitType" "ClinicVisitType" NOT NULL,
    "pricePiasters" INTEGER NOT NULL,
    "source" "ClinicBookingSource" NOT NULL,
    "status" "ClinicAppointmentStatus" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "followsId" TEXT,
    "arrivedAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "cancelledByClosure" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicAppointment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicAppointmentEvent" (
    "id" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" "ClinicAppointmentStatus",
    "toStatus" "ClinicAppointmentStatus" NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicAppointmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Clinic_regionId_idx" ON "Clinic"("regionId");

-- CreateIndex
CREATE INDEX "ClinicMember_userId_idx" ON "ClinicMember"("userId");

-- CreateIndex
CREATE INDEX "ClinicPatient_clinicId_phone_idx" ON "ClinicPatient"("clinicId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicPatient_id_clinicId_key" ON "ClinicPatient"("id", "clinicId");

-- CreateIndex
CREATE INDEX "ClinicAppointment_patientId_status_day_idx" ON "ClinicAppointment"("patientId", "status", "day");

-- CreateIndex
CREATE INDEX "ClinicAppointment_followsId_idx" ON "ClinicAppointment"("followsId");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicAppointment_clinicId_day_turnNumber_key" ON "ClinicAppointment"("clinicId", "day", "turnNumber");

-- CreateIndex
CREATE INDEX "ClinicAppointmentEvent_appointmentId_createdAt_idx" ON "ClinicAppointmentEvent"("appointmentId", "createdAt");

-- AddForeignKey
ALTER TABLE "Clinic" ADD CONSTRAINT "Clinic_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicMember" ADD CONSTRAINT "ClinicMember_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicMember" ADD CONSTRAINT "ClinicMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicHours" ADD CONSTRAINT "ClinicHours_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicDay" ADD CONSTRAINT "ClinicDay_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicPatient" ADD CONSTRAINT "ClinicPatient_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicAppointment" ADD CONSTRAINT "ClinicAppointment_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicAppointment" ADD CONSTRAINT "ClinicAppointment_patientId_clinicId_fkey" FOREIGN KEY ("patientId", "clinicId") REFERENCES "ClinicPatient"("id", "clinicId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicAppointment" ADD CONSTRAINT "ClinicAppointment_followsId_fkey" FOREIGN KEY ("followsId") REFERENCES "ClinicAppointment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicAppointmentEvent" ADD CONSTRAINT "ClinicAppointmentEvent_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "ClinicAppointment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- What Prisma cannot say. The service checks the same first; these hold whatever writes to the tables.
ALTER TABLE "Clinic"
    ADD CONSTRAINT "Clinic_prices_check" CHECK ("examPricePiasters" BETWEEN 0 AND 10000000 AND "followUpPricePiasters" BETWEEN 0 AND "examPricePiasters"),
    ADD CONSTRAINT "Clinic_follow_up_check" CHECK ("followUpWindowDays" BETWEEN 1 AND 90 AND "maxFollowUps" BETWEEN 1 AND 3),
    ADD CONSTRAINT "Clinic_queue_check" CHECK ("dailyCapacity" BETWEEN 1 AND 200 AND "averageMinutes" BETWEEN 3 AND 120);
ALTER TABLE "ClinicHours" ADD CONSTRAINT "ClinicHours_range_check" CHECK ("weekday" BETWEEN 0 AND 6 AND "openMinute" BETWEEN 240 AND 1439 AND "closeMinute" > "openMinute" AND "closeMinute" <= 1680);
ALTER TABLE "ClinicDay" ADD CONSTRAINT "ClinicDay_values_check" CHECK ("lastTurn" >= 0 AND "delayMinutes" IN (0, 15, 30, 60) AND ("delayMinutes" = 0) = ("delayUntil" IS NULL));
ALTER TABLE "ClinicPatient" ADD CONSTRAINT "ClinicPatient_birth_year_check" CHECK ("birthYear" IS NULL OR "birthYear" BETWEEN 1880 AND 2200);
ALTER TABLE "ClinicAppointment"
    ADD CONSTRAINT "ClinicAppointment_values_check" CHECK ("turnNumber" >= 1 AND "pricePiasters" BETWEEN 0 AND 10000000),
    ADD CONSTRAINT "ClinicAppointment_follow_up_check" CHECK (("visitType" = 'FOLLOW_UP') = ("followsId" IS NOT NULL)),
    ADD CONSTRAINT "ClinicAppointment_closure_check" CHECK (NOT "cancelledByClosure" OR "status" = 'CANCELLED');
-- One person inside at a time, and a patient is in a day's queue once.
CREATE UNIQUE INDEX "ClinicAppointment_one_inside_key" ON "ClinicAppointment"("clinicId", "day") WHERE "status" = 'IN_PROGRESS';
CREATE UNIQUE INDEX "ClinicAppointment_patient_once_key" ON "ClinicAppointment"("patientId", "day") WHERE "status" IN ('REQUESTED', 'CONFIRMED', 'ARRIVED', 'IN_PROGRESS');
