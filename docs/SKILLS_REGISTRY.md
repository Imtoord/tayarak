# Skills registry

Project skills for Claude Code live in `.claude/skills/<name>/SKILL.md` (V4 directive section 6). They are short, written for this repository, and run no third-party code. The seven role agents in `.claude/agents/` are unchanged.

| Skill | Use it for | Source |
|---|---|---|
| `tayarak-architecture-api` | NestJS endpoints, modules, contracts, workers | written here |
| `tayarak-db-finance` | migrations, grants, ledger and money rules | written here |
| `tayarak-flutter` | customer and Rider apps, shared Dart package | written here |
| `tayarak-portal-design` | Next.js portal pages, RTL, accessibility | written here |
| `tayarak-security` | authorization, sessions, privacy, secrets | written here |
| `tayarak-qa-debug` | reproduction, regression tests, load | written here |
| `tayarak-local-devops` | local environment, worktrees, Git flow, compose | written here |
| `tayarak-documentation` | status records and release gates | written here |

**Third-party skills:** none installed. None was needed; each would add code or instructions from outside the repository.

**Verification:** the files follow the documented `SKILL.md` format (front matter `name` and `description`). Claude Code reads skills when a session starts, so they appear in sessions started after this change; the session that wrote them could not list them.

Repeatable procedures that are scripts:

| Need | Command |
|---|---|
| Full local CI | `bash scripts/local-ci.sh --skip-install --strict` ([production/LOCAL_CI_GUIDE.md](production/LOCAL_CI_GUIDE.md)) |
| Migration safety | `node apps/api/scripts/check-migrations.mjs` |
| Route distances against real trips | `node apps/api/scripts/verify-routes.mjs` ([production/ROUTING.md](production/ROUTING.md)) |
| Flutter map style from the portal style | `node apps/admin/scripts/protomaps-flutter-style.mjs` |
| Repository and settings checks | `python scripts/check_repo.py` |
| Portal pictures and page checks | `node scripts/capture-portal.mjs` |
