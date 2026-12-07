# Skills registry

There are no project-specific Claude Code skills in this repository (`.claude/skills` does not exist). The repeatable procedures are scripts instead:

| Need | Command |
|---|---|
| Full local CI | `bash scripts/local-ci.sh --skip-install api portal flutter repo` ([production/LOCAL_CI_GUIDE.md](production/LOCAL_CI_GUIDE.md)) |
| Migration safety | `node apps/api/scripts/check-migrations.mjs` |
| Route distances against real trips | `node apps/api/scripts/verify-routes.mjs` ([production/ROUTING.md](production/ROUTING.md)) |
| Flutter map style from the portal style | `node apps/admin/scripts/protomaps-flutter-style.mjs` |
| Repository and settings checks | `python scripts/check_repo.py` |
