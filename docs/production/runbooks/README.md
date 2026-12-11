# Runbooks

Short procedures for the single-host stack in `deploy/compose.prod.yml`. Every command uses:

```sh
compose="docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod"
```

| Runbook | When |
|---|---|
| [deploy.md](deploy.md) | Releasing an approved commit |
| [rollback.md](rollback.md) | A release misbehaves |
| [restore.md](restore.md) | Data loss or corruption; the monthly drill |
| [rotate-secret.md](rotate-secret.md) | A password or key may have leaked, or on schedule |
| [revoke-sessions.md](revoke-sessions.md) | Sign everyone out (stolen token, staff departure) |
| [disable-region.md](disable-region.md) | Stop new orders in a region |
| [media.md](media.md) | Turn on the R2 picture bucket, check it, move pictures, rotate its key |
| [incident.md](incident.md) | Anything that affects customers, money or personal data |

**Status:** written for phase F7. The restore drill and the stack start-up run in CI on every change to `deploy/` (`.github/workflows/images.yml`). The other procedures have not been rehearsed on a real server, because there is none yet.
