# Runbooks

Short procedures for the single-host stack in `deploy/compose.prod.yml`. Every command uses `$compose`. Set it first in every terminal, in the release's folder on the server:

```sh
compose="docker compose -f deploy/compose.prod.yml -f deploy/routing/compose.routing.yml --env-file deploy/.env.prod --profile worker"
```

It names everything the server runs, so do not shorten it:
- Without the routing file the API restarts with no road distances: every delivery price answers 503 and nobody can order. Build the map before the first start ([ROUTING.md](../ROUTING.md)).
- Without `--profile worker` the dispatch worker is left as it was: on the old version after a release, on the old password after a rotation. Naming it opens nothing: real orders are offered to Riders only while `LOGISTICS_DISPATCH_ENABLED=true`.

A server with its own map tiles adds `-f deploy/maps/compose.maps.yml` ([MAPS.md](../MAPS.md)). `$compose config --services` lists what the command covers.

`TAYARAK_VERSION` in `deploy/.env.prod` names the running release. Without it, the next `$compose up -d` looks for images tagged `local`.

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

**Status:** written for phase F7. The restore drill, the stack start-up and the rollback command run in CI (`.github/workflows/images.yml`) on every change to `deploy/`, to this page and to `rollback.md`. The other procedures have not been rehearsed on a real server, because there is none yet.
