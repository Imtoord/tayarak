# Design review pack

The loop: a screen is implemented, run, captured at the viewports that matter, sent for review with what it does
and what is still wrong, then improved and captured again until it meets the standard. Nothing here is a mockup:
every capture is the running application against the real service.

## How a pack is laid out

    <application>/<screen>.md     the request that goes with the screenshots

Each file holds the screen's name and purpose, the viewports, what is implemented, the source files behind it,
and the known issues, so a reviewer can judge the screen without asking for context.

Screenshots are kept beside the code in the repository where they are small enough, and otherwise referenced by
the name they were sent under.

## Where the loop stands

| Application | Screen | Captured | Sent for review |
| --- | --- | --- | --- |
| Customer app | Home | phone, from the running web build | not yet |
| Rider app | Home | needs a fresh capture after the header and bar work | not yet |
| Portal | Merchant dashboard | desktop, from the running portal | not yet |

The review itself is blocked on reaching the design conversation; the packs are written now so the first message
carries screens that have already been through this pass.
