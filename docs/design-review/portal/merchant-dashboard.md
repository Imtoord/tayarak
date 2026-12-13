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

## Captured

`design-merchant-dashboard-desktop.png` (1280), `-tablet.png` (834) and `-phone.png` (420), from the running portal
signed in as a pharmacy's staff member.

## Known issues

- The five figures still wrap four and one, leaving the sales figure alone on a second row. The CSS rule asks for
  five tracks, but the browser computes four at 228 px each in a 960 px container, so the served rule is not the one
  in effect. That needs a real look rather than another guess, and it is the most visible layout fault on the screen.
- The empty board is a solid card now, matching every other surface.
- The phone layout stacks the sidebar above the board, which pushes the board below the fold.
- Signing in before the page finishes loading submits the form natively and puts the typed phone and password in the
  address bar. The form is pinned to a POST now; the earlier behaviour should be checked again after a rebuild.
