# Roll back a release

**Application:** start the previous image tag. Migrations are forward-only, so the previous version must already be compatible with the current schema (see deploy.md).

```sh
export TAYARAK_VERSION=<previous sha>
$compose up -d --no-deps --no-build api worker retention portal
$compose ps
curl -fsS https://<api domain>/api/ready
```

- **`--no-deps` is required.** A full `up -d` first runs the previous version's `migrate`. It has no file for the migrations the new release added, prints `STOP`, and the API never starts. The tables and their rights stay as the new release left them.
- `--no-build` stops here when the previous images are not on the server. Without it Compose builds the release folder you are in, and the new code runs under the old name.
- `$compose ps` must show the previous tag on all four services: they all run the release's images.
- When the release also changed the settings of the database or the road servers in the Compose files, `up -d` replaced those too. Work in the previous release's folder: bring back the database before the four services, `$compose up -d --no-deps --no-build --wait postgres`, and the road servers after them, `$compose up -d --no-deps --no-build --wait osrm-car osrm-bicycle`. The API starts without the road servers, but until they answer there is no new price and no order is offered to a Rider. The data of all three is in volumes and stays.
- Write the same `TAYARAK_VERSION` in `deploy/.env.prod`. Until the next release, start any service with `--no-deps` and its name.
- The previous images must still be on the server (`docker image ls tayarak-api`). If not, check out that commit and run `$compose build` first.
- Ask staff and shops to load the portal again, as after a release.
- Going back past the release that added shop commission, once a shop had a percentage: read "Going back to an older version" in [SHOP_COMMISSION.md](../SHOP_COMMISSION.md) before going forward again.
- Going back past the release that added pharmacy invoices, once someone pressed their area switch: read "Going back to an older version" in [PHARMACY_INVOICES.md](../PHARMACY_INVOICES.md) **before** starting the older version.

**Database:** there are no down migrations. If a migration itself damaged data:

1. Stop writes: `$compose stop api worker retention`.
2. Restore the pre-deploy point into a **new** database ([restore.md](restore.md), "Real restore").
3. Review the restored copy, then switch the stack to it. Never reset or edit the damaged database; keep it for investigation.
