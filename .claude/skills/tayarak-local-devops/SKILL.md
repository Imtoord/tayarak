---
name: tayarak-local-devops
description: Use for the Tayarak local environment on Windows, worktrees and databases, Git/GitHub flow, local CI, Docker/compose files, backups and runbooks.
---

# Tayarak local DevOps

- Local PostgreSQL 18: `D:/tayarak-toolchain/pgsql/bin/pg_ctl.exe start -D D:/tayarak-toolchain/pgdata -l D:/tayarak-toolchain/pg.log -w -o "-p 55432"`.
- New feature worktree with its own databases: `bash D:/tayarak-toolchain/newwt.sh <short> claude/<branch>` (from origin/main).
- Never touch the owner's checkout `D:/Apps/tayarak`. Never reset, force-push, rewrite history, drop databases of unknown ownership, or change GitHub billing/branch protection.
- One branch and PR per slice; merge only after the full local CI passed on that exact commit (`gh pr merge --merge --match-head-commit <sha>`).
- Docker is not installed on the development PC; compose and images (`deploy/`, `.github/workflows/images.yml`) are verified only where Docker exists. Do not claim a compose run that did not happen.
- Production settings: `deploy/compose.prod.yml` must pass every API setting (`scripts/check_repo.py`).
- Runbooks: `docs/production/runbooks/`. Deploying, renting servers, buying anything and store publication need the owner.
