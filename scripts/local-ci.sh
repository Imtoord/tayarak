#!/usr/bin/env bash
# Local CI for Linux, macOS and Git Bash on Windows. It runs the same checks as .github/workflows/ci.yml,
# mobile.yml (format, analyze, test) and the dependency audit from security.yml, on this machine.
#
#   scripts/local-ci.sh [all|api|portal|flutter|repo|audit]... [--skip-install] [--strict]
#
# - The default is `api portal flutter repo`. `audit` needs the network, so it runs only when you name it.
# - The API steps need DATABASE_URL and TEST_DATABASE_URL, from the environment or the root .env.
#   - The test database name must end in _test.
#   - Both databases must be local and synthetic. Never point this script at a database with real data.
# - check-migrations runs before every migrate, as the project rules require.
# - Optional settings:
#   - ROLES_ADMIN_DATABASE_URL: lets test/db-roles.test.mjs build its own database and probe every grant.
#     Without it, that test reports itself as skipped.
#   - LOCAL_CI_SESSION_ROLE=tayarak_app: runs the API tests as the restricted role, as CI does.
#     This needs roles.sql and grants.sql applied to the test database.
#   - FLUTTER: the flutter executable (default: `flutter` on PATH).
# - Each step's full output goes to .local/ci-logs/<step>.log, and a summary table ends the run.
# - The exit status is non-zero when any step failed. A skipped step is listed as SKIP, never as a pass.
# - --strict (V4 section 4): a mandatory step that could not run (no database, no roles probe, no Flutter, no Python)
#   fails the run with exit status 3, and the gates this machine cannot run are listed as BLOCKED. --skip-install is
#   the one optional skip. Use --strict before an integration milestone; it is still not GitHub CI.
# - PYTHON: the python executable for the repo checks (default: python3, then python).
set -u
root=$(cd "$(dirname "$0")/.." && pwd); cd "$root"
logs="$root/.local/ci-logs"; mkdir -p "$logs"
groups=(); install=1; strict=0
for a in "$@"; do case $a in --skip-install) install=0;; --strict) strict=1;; all) groups+=(api portal flutter repo audit);; api|portal|flutter|repo|audit) groups+=("$a");; *) echo "unknown argument: $a" >&2; exit 2;; esac; done
[ ${#groups[@]} -eq 0 ] && groups=(api portal flutter repo)
want() { local g; for g in "${groups[@]}"; do [ "$g" = "$1" ] && return 0; done; return 1; }

results=(); failed=0; missing=0
step() { # step <name> <command...>
  local name=$1; shift; local started=$SECONDS
  printf '%-34s ' "$name"
  if "$@" >"$logs/$name.log" 2>&1; then results+=("PASS  $name ($((SECONDS - started))s)"); echo PASS
  else results+=("FAIL  $name ($((SECONDS - started))s) -> .local/ci-logs/$name.log"); failed=1; echo "FAIL (see .local/ci-logs/$name.log)"; return 1; fi
}
skip() { # skip <name> <why> [optional]
  if [ $strict = 1 ] && [ "${3:-}" != optional ]; then missing=1; results+=("SKIP! $1: $2 (mandatory in --strict)"); else results+=("SKIP  $1: $2"); fi
  printf '%-34s SKIP (%s)\n' "$1" "$2"
}

node -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)' || { echo "Node 22 or newer is required" >&2; exit 2; }
pnpm=(corepack pnpm)
if want api || want portal || want audit; then
  if [ $install = 1 ]; then step install "${pnpm[@]}" install --frozen-lockfile; else skip install "--skip-install" optional; fi
fi

if want api || want portal; then
  step prisma-validate "${pnpm[@]}" db:validate
  step build env TAYARAK_API_ORIGIN=http://127.0.0.1:3001 "${pnpm[@]}" build
  step lint "${pnpm[@]}" lint
fi

if want api; then
  # The .env is read by Node, never sourced into this shell, and no value is printed.
  if ! node -e 'try { process.loadEnvFile(); } catch {} process.exit(process.env.DATABASE_URL && process.env.TEST_DATABASE_URL ? 0 : 1)'; then skip api-database "DATABASE_URL and TEST_DATABASE_URL are not set"
  else
    checked=1
    step check-migrations-dev node apps/api/scripts/check-migrations.mjs || checked=0
    step check-migrations-test node apps/api/scripts/check-migrations.mjs --test || checked=0
    if [ $checked = 1 ]; then
      step migrate-dev "${pnpm[@]}" db:migrate
      step migrate-test "${pnpm[@]}" db:migrate:test
      if [ -n "${LOCAL_CI_SESSION_ROLE:-}" ]; then step api-tests env DB_SESSION_ROLE="$LOCAL_CI_SESSION_ROLE" "${pnpm[@]}" test
      else step api-tests "${pnpm[@]}" test; fi
      [ -z "${ROLES_ADMIN_DATABASE_URL:-}" ] && skip db-roles-probe "ROLES_ADMIN_DATABASE_URL is not set; test/db-roles.test.mjs skipped its probe"
    else skip migrate-and-test "a migration check failed, so nothing was migrated"; fi
  fi
elif want portal; then
  step portal-tests "${pnpm[@]}" --filter @tayarak/admin test
fi

if want flutter; then
  fl=${FLUTTER:-flutter}
  if ! command -v "$fl" >/dev/null 2>&1; then skip flutter "flutter not found; set FLUTTER"
  else
    dart=$(dirname "$(command -v "$fl")")/dart
    for p in packages/tayarak_api apps/customer apps/rider; do
      n=$(basename "$p")
      step "flutter-$n-pub" bash -c "cd '$p' && '$fl' pub get --enforce-lockfile"
      step "flutter-$n-format" bash -c "cd '$p' && '$dart' format --output=none --set-exit-if-changed lib test"
      step "flutter-$n-analyze" bash -c "cd '$p' && '$fl' analyze --no-pub"
      step "flutter-$n-test" bash -c "cd '$p' && '$fl' test --no-pub"
    done
  fi
fi

if want repo; then
  if [ -n "${PYTHON:-}" ]; then py=$(command -v "$PYTHON" || true); else py=$(command -v python3 || command -v python || true); fi
  if [ -n "$py" ]; then step repo-checks "$py" scripts/check_repo.py; else skip repo-checks "python not found"; fi
fi

want audit && step audit-prod "${pnpm[@]}" audit --prod --audit-level high

dirty=$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')
echo; echo "Local CI summary ($(date -u +%Y-%m-%dT%H:%M:%SZ), $(git rev-parse --short HEAD 2>/dev/null), $dirty uncommitted paths$([ $strict = 1 ] && echo ', strict')):"
printf '  %s\n' "${results[@]}"
if [ $strict = 1 ]; then
  for g in "android-bundle: not run here (mobile.yml)" "container-images: not run here (images.yml)" "gitleaks-osv-trivy: not run here (security.yml)"; do echo "  BLOCKED $g"; done
  echo "BLOCKED gates are release gates this script does not run. A strict PASS is local evidence, not GitHub CI."
else
  echo "Not covered here: Android bundle build, container images and gitleaks. See docs/production/LOCAL_CI_GUIDE.md."
fi
[ $failed = 1 ] && exit 1
[ $missing = 1 ] && { echo "STRICT: a mandatory step was skipped" >&2; exit 3; }
exit 0
