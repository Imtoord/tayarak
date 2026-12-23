# Rotate a secret

Generate every new value with `openssl rand -hex 32` (passwords) and keep it only in `deploy/.env.prod` (mode 600) and the owner's offline store.

| Secret | Steps | Effect |
|---|---|---|
| `APP_DB_PASSWORD`, `MIGRATOR_DB_PASSWORD`, `BACKUP_DB_PASSWORD`, `RETENTION_DB_PASSWORD` | Edit `deploy/.env.prod`, then `$compose up -d`. `db-roles` sets the new passwords before the API, `worker`, `retention` and `backup` start again. `$compose ps` must show all four as just created: one that kept the old password works until its connections are renewed, then stops | A few seconds of API restart |
| `POSTGRES_ADMIN_PASSWORD` | `$compose exec -T postgres psql -U tayarak_admin -d tayarak -c '\password tayarak_admin'`, then update `deploy/.env.prod` | None |
| `IDENTITY_MFA_KEY` | **Not a simple swap.** Two-step secrets are encrypted with it, so a new key makes every staff member enrol two-step sign-in again. Only rotate if it leaked: set the new key, run `$compose up -d api worker` (a plain restart keeps the old key), then reset each staff member's two-step enrolment | Staff re-enrol |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Roll the `tayarak-backend` token in Cloudflare (R2 → API Tokens), put both values in `deploy/.env.prod`, run `$compose run --rm --no-deps api node scripts/media.mjs check`, then `$compose up -d api worker` ([media.md](media.md)) | None: pictures keep loading from the public address |
| TLS certificates | Automatic (Caddy). To force renewal, stop `caddy`, delete its `caddy_data` volume, start it again | Brief HTTPS outage |

After any leak, also [revoke-sessions.md](revoke-sessions.md).
