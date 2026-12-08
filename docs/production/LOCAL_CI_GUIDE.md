# Local CI guide

GitHub-hosted Actions do not run at the moment, because the account's billing refuses jobs. The workflow files stay as they are: nothing was disabled or weakened. Until billing is fixed, run the same checks on your own machine with:

- `scripts/local-ci.sh` on Linux, macOS or Git Bash;
- `scripts/local-ci.ps1` on Windows PowerShell 5.1 or 7.

A local pass is **locally verified**, not **CI verified**. Full GitHub CI must run on `main` again before production approval (GO_NO_GO.md).

## Usage

```bash
scripts/local-ci.sh                      # api portal flutter repo
scripts/local-ci.sh api --skip-install   # one group, reusing node_modules
scripts/local-ci.sh all                  # adds `audit` (needs the network)
scripts/local-ci.sh --skip-install --strict   # before merging: a mandatory SKIP fails
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts/local-ci.ps1 -Groups api,repo -SkipInstall
```

Each step writes its full output to `.local/ci-logs/<step>.log` (ignored by Git). The run ends with a PASS, FAIL or SKIP table.

- The exit status is 1 when any step failed.
- A step that could not run is listed as **SKIP**, with the reason. It is never counted as a pass.
- **Strict mode** (`--strict`, `-Strict`): a mandatory step that could not run is listed as `SKIP!` and the run exits with status **3**. Mandatory: the database steps, the db-roles probe, Flutter and the repo checks of the groups you chose. `--skip-install` is the only optional skip. Strict mode also lists as **BLOCKED** the release gates it never runs (Android bundle, container images, gitleaks/OSV/Trivy). `scripts/local-ci.test.mjs` checks these exit codes.
- `PYTHON` picks the Python for the repo checks.

## What each group runs

| Group | Steps | Same as |
|---|---|---|
| api | install; `db:validate`; build; lint; `check-migrations` (dev and test) **before** migrating; migrate dev and test; `pnpm test` (domain, every API integration file, portal and script tests) | ci.yml `checks` |
| portal | build, lint, portal tests (included in `api` when both are chosen) | ci.yml |
| flutter | for packages/tayarak_api, apps/customer and apps/rider: `pub get --enforce-lockfile`, `dart format --set-exit-if-changed`, `flutter analyze`, `flutter test` | mobile.yml `checks` |
| repo | `scripts/check_repo.py` | ci.yml repo checks |
| audit | `pnpm audit --prod --audit-level high` | security.yml |

## Settings

| Setting | Needed for | Notes |
|---|---|---|
| `DATABASE_URL`, `TEST_DATABASE_URL` (environment or root `.env`) | api | Local synthetic databases only. The test database name must end in `_test`. The script never prints them. |
| `ROLES_ADMIN_DATABASE_URL` | the db-roles probe | A login that may create roles and databases. Without it, `test/db-roles.test.mjs` reports itself skipped, and the summary says so. |
| `LOCAL_CI_SESSION_ROLE=tayarak_app` | running the API as the restricted role, as CI does | Apply `deploy/db/roles.sql` and `grants.sql` to the test database first. |
| `FLUTTER` | flutter | The path of the pinned Flutter (see `.flutter-version` or mobile.yml). Otherwise `flutter` from PATH. |

## Not covered locally, and why

| Check | Where it runs | Blocker |
|---|---|---|
| Android release bundle (`flutter build appbundle`, unsigned-bundle check) | mobile.yml `android-bundle` | Needs the Android SDK with accepted licenses. The owner accepts them (CLAUDE.md). |
| Container image builds and Trivy scans | images.yml | Needs Docker. Accepting Docker Desktop terms is the owner's decision. |
| gitleaks over new commits, OSV-Scanner | security.yml | The pinned binaries are not installed locally. `check_repo.py` covers the committed-secret patterns it knows. |
| Running on a clean Linux runner with Postgres 18 | ci.yml | Local runs use the developer's cluster. Differences show up only on a real CI run. |

## Rules

- Never point the script at a database that holds real data.
- Do not edit workflow files to make them pass. Do not mark a step as passed when it did not run.
- Record each milestone run (commit, command, counts) in EXECUTION_STATUS.md.
