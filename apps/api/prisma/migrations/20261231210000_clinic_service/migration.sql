-- Doctors and clinics, the rest of the service (docs/production/CLINICS.md): who the clinic is, the customer's own people
-- («ناسي»), bookings made in the app, their notices, complaints, and the clinic's picture. Only additions.

-- CreateEnum
CREATE TYPE "PersonRelation" AS ENUM ('SELF', 'SIBLING', 'PARENT', 'CHILD', 'SPOUSE', 'OTHER');

-- CreateEnum
CREATE TYPE "PersonSex" AS ENUM ('MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "ClinicComplaintReason" AS ENUM ('LONG_WAIT', 'CLOSED', 'PRICE', 'TREATMENT', 'OTHER');

-- AlterTable
ALTER TABLE "Clinic" ADD COLUMN     "latitude" DECIMAL(10,7),
ADD COLUMN     "longitude" DECIMAL(10,7),
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "readyAt" TIMESTAMPTZ(3),
ADD COLUMN     "title" TEXT;

-- AlterTable
ALTER TABLE "ClinicPatient" ADD COLUMN     "customerId" TEXT,
ADD COLUMN     "erasedAt" TIMESTAMPTZ(3),
ADD COLUMN     "personId" TEXT,
ADD COLUMN     "sex" "PersonSex";

-- AlterTable
ALTER TABLE "ClinicAppointment" ADD COLUMN     "bookedById" TEXT,
ADD COLUMN     "cancelledByPatient" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "movedFromId" TEXT;

-- CreateTable
CREATE TABLE "CustomerPerson" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "relation" "PersonRelation" NOT NULL,
    "name" TEXT NOT NULL,
    "birthYear" INTEGER NOT NULL,
    "sex" "PersonSex" NOT NULL,
    "phone" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicNotice" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "appointmentId" TEXT,
    "recipientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "pushedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicComplaint" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "reason" "ClinicComplaintReason" NOT NULL,
    "body" TEXT,
    "answer" TEXT,
    "answeredAt" TIMESTAMPTZ(3),
    "answeredById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicComplaint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicImage" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "status" "ProductImageStatus" NOT NULL DEFAULT 'APPROVED',
    "bytes" BYTEA,
    "smallBytes" BYTEA,
    "storedAt" TIMESTAMPTZ(3),
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerPerson_customerId_createdAt_idx" ON "CustomerPerson"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "ClinicNotice_pushedAt_createdAt_idx" ON "ClinicNotice"("pushedAt", "createdAt");

-- CreateIndex
CREATE INDEX "ClinicNotice_recipientId_createdAt_id_idx" ON "ClinicNotice"("recipientId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "ClinicNotice_appointmentId_idx" ON "ClinicNotice"("appointmentId");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicNotice_recipientId_messageId_key" ON "ClinicNotice"("recipientId", "messageId");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicComplaint_appointmentId_key" ON "ClinicComplaint"("appointmentId");

-- CreateIndex
CREATE INDEX "ClinicComplaint_clinicId_createdAt_idx" ON "ClinicComplaint"("clinicId", "createdAt");

-- CreateIndex
CREATE INDEX "ClinicComplaint_answeredAt_idx" ON "ClinicComplaint"("answeredAt");

-- CreateIndex
CREATE INDEX "ClinicComplaint_customerId_idx" ON "ClinicComplaint"("customerId");

-- CreateIndex
CREATE INDEX "ClinicImage_clinicId_status_idx" ON "ClinicImage"("clinicId", "status");

-- CreateIndex
CREATE INDEX "ClinicPatient_personId_idx" ON "ClinicPatient"("personId");

-- CreateIndex
CREATE INDEX "ClinicPatient_customerId_idx" ON "ClinicPatient"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicPatient_clinicId_personId_key" ON "ClinicPatient"("clinicId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicAppointment_movedFromId_key" ON "ClinicAppointment"("movedFromId");

-- CreateIndex
CREATE INDEX "ClinicAppointment_bookedById_day_idx" ON "ClinicAppointment"("bookedById", "day");

-- AddForeignKey
ALTER TABLE "ClinicPatient" ADD CONSTRAINT "ClinicPatient_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicPatient" ADD CONSTRAINT "ClinicPatient_personId_fkey" FOREIGN KEY ("personId") REFERENCES "CustomerPerson"("id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicAppointment" ADD CONSTRAINT "ClinicAppointment_bookedById_fkey" FOREIGN KEY ("bookedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicAppointment" ADD CONSTRAINT "ClinicAppointment_movedFromId_fkey" FOREIGN KEY ("movedFromId") REFERENCES "ClinicAppointment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomerPerson" ADD CONSTRAINT "CustomerPerson_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicNotice" ADD CONSTRAINT "ClinicNotice_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicNotice" ADD CONSTRAINT "ClinicNotice_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "ClinicAppointment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicNotice" ADD CONSTRAINT "ClinicNotice_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicComplaint" ADD CONSTRAINT "ClinicComplaint_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicComplaint" ADD CONSTRAINT "ClinicComplaint_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "ClinicAppointment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicComplaint" ADD CONSTRAINT "ClinicComplaint_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicComplaint" ADD CONSTRAINT "ClinicComplaint_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicImage" ADD CONSTRAINT "ClinicImage_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClinicImage" ADD CONSTRAINT "ClinicImage_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- What Prisma cannot say. The service checks the same first; these hold whatever writes to the tables.
ALTER TABLE "Clinic" ADD CONSTRAINT "Clinic_place_check" CHECK (("latitude" IS NULL) = ("longitude" IS NULL) AND ("latitude" IS NULL OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)));
ALTER TABLE "CustomerPerson" ADD CONSTRAINT "CustomerPerson_values_check" CHECK ("birthYear" BETWEEN 1880 AND 2200 AND length("name") BETWEEN 1 AND 80);
ALTER TABLE "ClinicPatient" ADD CONSTRAINT "ClinicPatient_links_check" CHECK ("personId" IS NULL OR "customerId" IS NOT NULL);
ALTER TABLE "ClinicAppointment"
    ADD CONSTRAINT "ClinicAppointment_cancel_check" CHECK (NOT "cancelledByPatient" OR ("status" = 'CANCELLED' AND NOT "cancelledByClosure")),
    ADD CONSTRAINT "ClinicAppointment_moved_check" CHECK ("movedFromId" IS NULL OR "movedFromId" <> "id");
ALTER TABLE "ClinicComplaint" ADD CONSTRAINT "ClinicComplaint_answer_check" CHECK (("answeredAt" IS NULL) = ("answer" IS NULL) AND ("answeredAt" IS NULL) = ("answeredById" IS NULL));
-- A customer is their own person once, and a clinic shows one picture.
CREATE UNIQUE INDEX "CustomerPerson_self_once_key" ON "CustomerPerson"("customerId") WHERE "relation" = 'SELF';
CREATE UNIQUE INDEX "ClinicImage_one_shown_key" ON "ClinicImage"("clinicId") WHERE "status" = 'APPROVED';

-- Live signals (docs/production/LIVE_SIGNALS.md). A notice: to its person.
CREATE TRIGGER "ClinicNotice_signal" AFTER INSERT ON "ClinicNotice" FOR EACH ROW EXECUTE FUNCTION tayarak_signal_notice();
-- The queue moved: to every customer who booked in the app and still waits on that day, and to the customer of each changed
-- booking. Once for a whole statement, so closing a day does not ask the same question for every patient of it.
CREATE FUNCTION tayarak_signal_clinic_queue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', q.u, 'k', 'change')) FROM (
    SELECT DISTINCT a."bookedById" AS u FROM changed c JOIN "ClinicAppointment" a ON a."clinicId" = c."clinicId" AND a.day = c.day
     WHERE a."bookedById" IS NOT NULL AND (a.id = c.id OR a.status::text IN ('REQUESTED', 'CONFIRMED', 'ARRIVED', 'IN_PROGRESS'))) q;
  RETURN NULL;
END $$;
CREATE TRIGGER "ClinicAppointment_signal" AFTER UPDATE ON "ClinicAppointment" REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION tayarak_signal_clinic_queue();
-- The doctor is late, or the day was closed or opened again.
CREATE FUNCTION tayarak_signal_clinic_day() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', q.u, 'k', 'change')) FROM (
    SELECT DISTINCT a."bookedById" AS u FROM "ClinicAppointment" a WHERE a."clinicId" = NEW."clinicId" AND a.day = NEW.day AND a."bookedById" IS NOT NULL) q;
  RETURN NULL;
END $$;
CREATE TRIGGER "ClinicDay_signal" AFTER UPDATE ON "ClinicDay" FOR EACH ROW
  WHEN (OLD."delayUntil" IS DISTINCT FROM NEW."delayUntil" OR OLD."closedAt" IS DISTINCT FROM NEW."closedAt") EXECUTE FUNCTION tayarak_signal_clinic_day();
