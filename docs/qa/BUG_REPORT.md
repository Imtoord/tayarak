# Bug report

Defects found while closing the gap plan (2026-12-08 and 09), each with how it was found and where it is fixed. Older findings are in [../AUDIT_2026-12.md](../AUDIT_2026-12.md) (A1–A32) and [../production/SECURITY_REVIEW.md](../production/SECURITY_REVIEW.md) (SEC-01–25).

| ID | Severity | What happened | How it was found | Fix | Status |
|---|---|---|---|---|---|
| B-01 | High | `deploy/compose.prod.yml` did not pass 18 settings the API reads (support desk, reviews window, scheduled orders, Protomaps key, database timeouts…). Setting them in `deploy/.env.prod` did nothing. | Reading compose against every setting the code reads | Passed, empty when unset; `scripts/check_repo.py` now fails on a missing one | Fixed (#153) |
| B-02 | Medium | `SMS_DAILY_LIMIT` and `OSRM_MATRIX_BLOCK` treated an empty value as invalid, so passing them empty would have turned SMS off and refused OSRM. | Follow-up of B-01 | Empty means the default; tests | Fixed (#153) |
| B-03 | High | Real orders wrote no in-app notice at all: `emitOrderNotice` and `emitDispatchNotices` skipped every non-sandbox order. | Gap audit | Live notices with their own wording and audiences | Fixed (#154) |
| B-04 | Critical (never shipped) | `prisma migrate diff` wrote `ALTER TABLE "Product" DROP COLUMN "searchName"` into a new migration (the generated search column is defined only in SQL). Search then answered 500. | Full local CI on the Phase 1 branch, before any push | Line removed from the unpushed migration; the repo check refuses an unreviewed DROP in a new migration | Fixed before merge (#154) |
| B-05 | Medium | A merge left conflict markers in `db-roles.test.mjs`; the file failed to load and its tests silently disappeared from the run. | Targeted test run after the merge | Repo check refuses conflict markers | Fixed (#154) |
| B-06 | Low | Test names with an apostrophe written through the shell lost their escape and broke the file. | `node --check` | Repo check parses every test and script file | Fixed |
| B-07 | Low | The portal showed the `/regions` link only to SUPER_ADMIN, while the page accepts ADMIN. | Portal audit | Link shown to every administrator | Fixed |
| B-08 | Low | "Test version" notes, a test region and the Rider simulator button appeared in real release builds. | App audit | `TayarakApi.showDemoNotes` | Fixed |
| B-09 | Info | A planned retention rule for rejected product pictures could never find anything: the database already refuses picture bytes on a rejected image (`ProductImage_content`). | Its own test | Rule removed; PRIVACY.md corrected | Closed |
| B-10 | Info | Two DB test suites run at once exhausted the local PostgreSQL connections ("remaining connection slots are reserved"). | A CI run that overlapped another test run | Run DB suites one at a time (noted in the QA skill) | Process |

Open defects: none known in the merged code. Items that need the owner or infrastructure are in [../production/OWNER_DECISIONS.md](../production/OWNER_DECISIONS.md) and [../CURRENT_STATE.md](../CURRENT_STATE.md).
