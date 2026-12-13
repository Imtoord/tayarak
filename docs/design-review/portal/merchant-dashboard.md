# Portal — Merchant dashboard

**Purpose.** The shop's own screen: what needs answering now, what is being prepared, what waits for a rider, and
what the day has earned. One shop works here, not the whole region.

**Viewports.** Desktop (1280) is the working surface; tablet (834) and phone (420) are for a manager on the move.

## What is implemented

- A figures strip: new orders, being prepared, waiting for the rider, delivered today, and today's sales.
- Filter segments: working now, scheduled, ready or finished, everything.
- The order board: each order as a card with its code, branch, status, items and the one action it allows next.
- The conversations panel, the day's hours, opening and closing, and the pharmacy invoice screen.
- The sidebar in sections, with the shop's own screens grouped together.

## Source files

- `apps/admin/src/app/merchant/page.tsx` — the board, the figures, the filters.
- `apps/admin/src/app/merchant/today.tsx` — the figures and the day's sales.
- `apps/admin/src/app/merchant/chat.tsx`, `hours.tsx`, `opening.tsx` — the panels behind it.
- `apps/admin/src/app/ui.tsx` and `globals.css` — the surfaces, the figures strip, the type scale.

## Known issues

- The five figures used to wrap four and one, leaving an orphan on a second row; the strip is now tuned to fit five
  on a desktop row, and that change has not been captured yet.
- The empty board was drawn with a dashed outline while every other surface is a solid card; changed to match, not
  yet captured.
- The phone layout stacks the sidebar above the board, which pushes the board below the fold.
- Signing in before the page finishes loading submits the form natively and puts the typed phone and password in the
  address bar. The form is pinned to a POST now; the earlier behaviour should be checked again after a rebuild.
