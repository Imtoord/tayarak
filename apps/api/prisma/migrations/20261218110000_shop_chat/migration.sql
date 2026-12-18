-- Chat with any shop before an order, text and photos (owner, 18 December 2026; docs/production/SHOP_CHAT.md). It uses
-- the pharmacy conversation's tables (20261217110000_pharmacy_chat); this region switch opens it for every shop that is
-- not a pharmacy, and stays closed until staff open it at /rollout.
ALTER TYPE "RegionService" ADD VALUE 'SHOP_CHAT';
