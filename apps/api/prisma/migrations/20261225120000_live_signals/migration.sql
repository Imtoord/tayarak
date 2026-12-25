-- Live signals (docs/production/LIVE_SIGNALS.md): when a change is saved, the API processes hear that something changed
-- for a person, and their open app reads it again at once instead of asking every few seconds. A signal holds an opaque
-- id and never what changed: no name, phone, place or amount. Nobody listening costs nothing, and a lost signal only
-- means that the app finds the change at its next own read.
--   u  the person's id          k  'change' or 'position' (a Rider on the way moved)
--   r, v  instead of u: every Rider of this region and vehicle
--   g  this Rider's region or vehicle changed: their line belongs to another group from now on
--   x  an offer that is over: the app takes its card away without asking first
CREATE FUNCTION tayarak_signal(signal jsonb) RETURNS void LANGUAGE sql AS
$$ SELECT pg_notify('tayarak_live', jsonb_strip_nulls(signal)::text) $$;

-- Offers of shop orders, parcels and rides: to the Rider who holds the offer.
CREATE FUNCTION tayarak_signal_offer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', r."userId", 'k', 'change', 'x', CASE WHEN NEW.state::text <> 'OFFERED' THEN NEW.id END))
    FROM "Rider" r WHERE r.id = NEW."riderId";
  RETURN NULL;
END $$;
CREATE TRIGGER "DispatchOffer_signal_new" AFTER INSERT ON "DispatchOffer" FOR EACH ROW EXECUTE FUNCTION tayarak_signal_offer();
CREATE TRIGGER "DispatchOffer_signal" AFTER UPDATE OF state ON "DispatchOffer" FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION tayarak_signal_offer();
CREATE TRIGGER "RideOffer_signal_new" AFTER INSERT ON "RideOffer" FOR EACH ROW EXECUTE FUNCTION tayarak_signal_offer();
CREATE TRIGGER "RideOffer_signal" AFTER UPDATE OF state ON "RideOffer" FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION tayarak_signal_offer();

-- «اطلب أي حاجة»: to its customer and its Rider; and while it opens or closes, to every Rider who may see it.
CREATE FUNCTION tayarak_signal_anything() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', NEW."customerId", 'k', 'change'));
  PERFORM tayarak_signal(jsonb_build_object('u', r."userId", 'k', 'change')) FROM "Rider" r WHERE r.id IN (OLD."riderId", NEW."riderId");
  IF OLD.status IS DISTINCT FROM NEW.status AND 'OPEN' IN (OLD.status::text, NEW.status::text) THEN
    PERFORM tayarak_signal(jsonb_build_object('r', NEW."regionId", 'v', NEW."vehicleType", 'k', 'change', 'x', CASE WHEN NEW.status::text <> 'OPEN' THEN NEW.id END));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER "AnythingOrder_signal" AFTER UPDATE OF version ON "AnythingOrder" FOR EACH ROW WHEN (OLD.version IS DISTINCT FROM NEW.version) EXECUTE FUNCTION tayarak_signal_anything();

-- An order, one shop's part of it, a ride: to the customer and the Rider who carries it.
CREATE FUNCTION tayarak_signal_order(order_id text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', o."customerId", 'k', 'change')) FROM "Order" o WHERE o.id = order_id;
  PERFORM tayarak_signal(jsonb_build_object('u', r."userId", 'k', 'change'))
    FROM "DispatchAssignment" a JOIN "DispatchRoute" t ON t.id = a."routeId" JOIN "Rider" r ON r.id = t."riderId" WHERE a."orderId" = order_id AND a.active;
END $$;
CREATE FUNCTION tayarak_signal_order_row() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM tayarak_signal_order(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION tayarak_signal_order_part() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM tayarak_signal_order(NEW."orderId"); RETURN NULL; END $$;
CREATE TRIGGER "Order_signal" AFTER UPDATE OF status ON "Order" FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION tayarak_signal_order_row();
CREATE TRIGGER "VendorOrder_signal" AFTER UPDATE OF version ON "VendorOrder" FOR EACH ROW WHEN (OLD.version IS DISTINCT FROM NEW.version) EXECUTE FUNCTION tayarak_signal_order_part();
CREATE TRIGGER "Ride_signal" AFTER UPDATE OF version ON "Ride" FOR EACH ROW WHEN (OLD.version IS DISTINCT FROM NEW.version) EXECUTE FUNCTION tayarak_signal_order_part();

-- Work given to a Rider or taken from them, and their account: to the Rider.
CREATE FUNCTION tayarak_signal_route() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', r."userId", 'k', 'change')) FROM "Rider" r WHERE r.id = NEW."riderId";
  RETURN NULL;
END $$;
CREATE TRIGGER "DispatchRoute_signal" AFTER UPDATE OF version ON "DispatchRoute" FOR EACH ROW WHEN (OLD.version IS DISTINCT FROM NEW.version) EXECUTE FUNCTION tayarak_signal_route();
CREATE FUNCTION tayarak_signal_rider() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', NEW."userId", 'k', 'change',
    'g', CASE WHEN OLD."regionId" IS DISTINCT FROM NEW."regionId" OR OLD."vehicleType" IS DISTINCT FROM NEW."vehicleType" THEN true END));
  RETURN NULL;
END $$;
CREATE TRIGGER "Rider_signal" AFTER UPDATE OF status, online, "regionId", "vehicleType" ON "Rider" FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.online IS DISTINCT FROM NEW.online OR OLD."regionId" IS DISTINCT FROM NEW."regionId" OR OLD."vehicleType" IS DISTINCT FROM NEW."vehicleType") EXECUTE FUNCTION tayarak_signal_rider();

-- The Rider moved: to the customers whose order they carry. The place is not in the signal; the customer's app asks for it
-- and gets it only while it may. A purge that empties a place sends nothing.
CREATE FUNCTION tayarak_signal_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', o."customerId", 'k', 'position'))
    FROM "DispatchRoute" t JOIN "DispatchAssignment" a ON a."routeId" = t.id AND a.active JOIN "Order" o ON o.id = a."orderId" WHERE t."riderId" = NEW.id;
  PERFORM tayarak_signal(jsonb_build_object('u', q."customerId", 'k', 'position')) FROM "AnythingOrder" q WHERE q."riderId" = NEW.id AND q.status::text IN ('ACCEPTED', 'PURCHASED');
  RETURN NULL;
END $$;
CREATE TRIGGER "Rider_signal_position" AFTER UPDATE OF "locationAt" ON "Rider" FOR EACH ROW WHEN (NEW.latitude IS NOT NULL AND NEW."locationAt" IS NOT NULL AND OLD."locationAt" IS DISTINCT FROM NEW."locationAt") EXECUTE FUNCTION tayarak_signal_position();

-- Whatever writes a notice for a person (orders, parcels, rides, returns, chats): to that person.
CREATE FUNCTION tayarak_signal_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM tayarak_signal(jsonb_build_object('u', NEW."recipientId", 'k', 'change')); RETURN NULL; END $$;
CREATE TRIGGER "ChatNotice_signal" AFTER INSERT ON "ChatNotice" FOR EACH ROW EXECUTE FUNCTION tayarak_signal_notice();
CREATE TRIGGER "AnythingOrderNotice_signal" AFTER INSERT ON "AnythingOrderNotice" FOR EACH ROW EXECUTE FUNCTION tayarak_signal_notice();
CREATE TRIGGER "PharmacyChatNotice_signal" AFTER INSERT ON "PharmacyChatNotice" FOR EACH ROW EXECUTE FUNCTION tayarak_signal_notice();
