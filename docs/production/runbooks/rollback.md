# Roll back a release

**Application:** start the previous image tag. Migrations are forward-only, so the previous version must already be compatible with the current schema (see deploy.md).

```sh
export TAYARAK_VERSION=<previous sha>
$compose up -d --no-deps api portal
curl -fsS https://<api domain>/api/ready
```

`--no-deps` matters: without it, compose first runs the previous version's `migrate`, whose check stops on every migration newer than itself ("migrated from different files"), and the API does not start. If the dispatch worker is on, add `--profile worker` before `up` and `worker` at the end.

**Database:** there are no down migrations. If a migration itself damaged data:

1. Stop writes: `$compose stop api worker`.
2. Restore the pre-deploy point into a **new** database ([restore.md](restore.md), "Real restore").
3. Review the restored copy, then switch the stack to it. Never reset or edit the damaged database; keep it for investigation.
