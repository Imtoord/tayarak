/** Every English text of the portal, by area. The test l10n-coverage.test.mjs checks that no two areas disagree. */
import core from './core.mjs';
import frame from './frame.mjs';
import orders from './orders.mjs';
import support from './support.mjs';
import finance from './finance.mjs';
import merchant from './merchant.mjs';
import management from './management.mjs';
import growth from './growth.mjs';
import legal from './legal.mjs';
import design from './design.mjs';
import shops from './shops.mjs';
import commission from './commission.mjs';
import clinic from './clinic.mjs';
import clinics from './clinics.mjs';
import invoices from './invoices.mjs';
import kinds from './kinds.mjs';

export const parts = { core, frame, orders, support, finance, merchant, management, growth, legal, design, shops, commission, clinic, clinics, invoices, kinds };
export const english = Object.assign({}, ...Object.values(parts));
