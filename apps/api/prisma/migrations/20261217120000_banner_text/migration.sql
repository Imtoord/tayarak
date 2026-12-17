-- Words shown on a home banner's picture; both optional, so existing banners stay as they are.
ALTER TABLE "HomeBanner" ADD COLUMN "caption" TEXT, ADD COLUMN "badge" TEXT;
