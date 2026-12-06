# Roll back a release

**Application:** start the previous image tag. Migrations are forward-only, so the previous version must already be compatible with the current schema (see deploy.md).

```sh
export TAYARAK_VERSION=<previous sha>
$compose up -d api portal
curl -fsS https://<api domain>/api/ready
```

**Database:** there are no down migrations. If a migration itself damaged data:

1. Stop writes: `$compose stop api worker`.
2. Restore the pre-deploy point into a **new** database ([restore.md](restore.md), "Real restore").
3. Review the restored copy, then switch the stack to it. Never reset or edit the damaged database; keep it for investigation.
