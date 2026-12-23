# Roll back a release

**Application:** start the previous image tag. Migrations are forward-only, so the previous version must already be compatible with the current schema (see deploy.md).

```sh
export TAYARAK_VERSION=<previous sha>
$compose up -d --no-deps api worker retention portal
$compose ps
curl -fsS https://<api domain>/api/ready
```

- **`--no-deps` is required.** A full `up -d` first runs the previous version's `migrate`. It has no file for the migrations the new release added, prints `STOP`, and the API never starts. The tables and their rights stay as the new release left them.
- `$compose ps` must show the previous tag on all four services: they all run the release's images.
- Write the same `TAYARAK_VERSION` in `deploy/.env.prod`. Until the next release, start any service with `--no-deps` and its name.
- The previous images must still be on the server (`docker image ls tayarak-api`). If not, check out that commit and run `$compose build` first.

**Database:** there are no down migrations. If a migration itself damaged data:

1. Stop writes: `$compose stop api worker retention`.
2. Restore the pre-deploy point into a **new** database ([restore.md](restore.md), "Real restore").
3. Review the restored copy, then switch the stack to it. Never reset or edit the damaged database; keep it for investigation.
