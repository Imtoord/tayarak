-- The patient's own mobile, when the customer who books for them wrote one («لو العيادة احتاجت تكلمه»). `phone` stays the
-- number that the clinic reaches the booking by: the customer's.
ALTER TABLE "ClinicPatient" ADD COLUMN "ownPhone" TEXT;
