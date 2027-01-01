-- An urgent examination has its own price, chosen by the doctor; null: this clinic has none.
ALTER TABLE "Clinic" ADD COLUMN "urgentPricePiasters" INTEGER;
-- `urgent`: goes in before those who wait. `fullPricePiasters`: what the visit costs when the clinic lowered or waived its
-- price for one patient; null while the price is the full one.
ALTER TABLE "ClinicAppointment"
    ADD COLUMN "urgent" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "fullPricePiasters" INTEGER;
ALTER TABLE "Clinic" ADD CONSTRAINT "Clinic_urgent_price_check" CHECK ("urgentPricePiasters" IS NULL OR "urgentPricePiasters" BETWEEN "examPricePiasters" AND 10000000);
ALTER TABLE "ClinicAppointment"
    ADD CONSTRAINT "ClinicAppointment_urgent_check" CHECK (NOT "urgent" OR "visitType" = 'EXAM'),
    ADD CONSTRAINT "ClinicAppointment_full_price_check" CHECK ("fullPricePiasters" IS NULL OR ("fullPricePiasters" > "pricePiasters" AND "fullPricePiasters" <= 10000000));
