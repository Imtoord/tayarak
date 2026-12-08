# Environment report (V4 directive, Phase 0)

Checked on 2026-12-07 on the development PC the owner authorised for this work. This is the machine the earlier work also ran on; the V4 directive's "collaborator PC" has not been used. Values are measured, not assumed.

## Machine

| Item | Value |
|---|---|
| OS | Windows 11 Pro 10.0.22631 |
| CPU | Intel Core i7-1355U, 10 cores, 12 threads |
| RAM | 15.7 GB total; 1.4–3 GB free while the editor and other apps run |
| Disk | C: 40 GB free, D: 40 GB free |
| Virtualisation | Firmware reports it off (`VirtualizationFirmwareEnabled=False`) |

## Tools

| Tool | Version or state | Notes |
|---|---|---|
| Git | 2.53.0 | |
| Node | 24.16.0 | The project needs Node 22 or newer |
| pnpm | 10.16.1 via Corepack | Pinned by the project |
| Flutter | 3.50.0 (Dart 3.14.0) at `D:/tayarak-toolchain/flutter` | The Flutter on PATH (3.44.1) is too old for the apps; every Flutter command here uses the pinned one |
| PostgreSQL | 18.6, local cluster on 127.0.0.1:55432 | Started by hand with `pg_ctl`; it was stopped at the start of this session |
| psql | in `D:/tayarak-toolchain/pgsql/bin`, not on PATH | Added to PATH for the db-roles check |
| Python | 3.14.3 | |
| Android SDK | present (`%LOCALAPPDATA%/Android/Sdk`, with an emulator) | Debug APKs and release bundles of both apps built on 2026-12-07 (ANDROID_RELEASE.md). The emulator works: `emulator -accel-check` reports WHPX installed and usable (2026-12-08); AVD `Medium_Phone` |
| Java | JDK 17.0.13 at `C:/Program Files/Java/jdk-17.0.13+11`, not on PATH | Set `JAVA_HOME` for Android builds |
| Docker | **not installed** | Blocks the OSRM graph build and the self-hosted tile build (LOG-01, F4.5) |
| WSL | not installed | |
| Microsoft Edge | installed | Used headless for map screenshots |
| Claude Code | 2.1.114 | |

## Git

- `main` was at 2806066 (PR #133 merged after #134), the reference the V4 directive names.
- The owner's checkout `D:/Apps/tayarak` was on `handoff/claude-prelaunch-completion` with one untracked file (`Tayarak_Master_Engineering_Prompt.txt`); it was not touched.
- This work is on branch `claude/v4-maps` in the separate worktree `D:/Apps/tayarak-maps`, from `origin/main` at 2806066.

## Databases

- `tayarak_maps_dev` and `tayarak_maps_test`, both new, owned by `tayarak_dev`, used only by this worktree. Synthetic data only.
- `check-migrations` passed for both before `migrate deploy`.

## Blockers found

| ID | Blocker | Effect | Next step |
|---|---|---|---|
| ENV-01 | No Docker. The earlier "virtualisation off" was wrong: WHPX is usable | No real OSRM graph (LOG-01) and no self-hosted tile build. OSRM stays tested with protocol fixtures only | The owner decides whether Docker Desktop (licence terms) or another Linux machine may be used |
| ENV-02 | Little free memory (1.4–3 GB) | Heavy builds and test runs run one at a time | Close other apps before full runs |
| ENV-03 | The development `.env` has no `IDENTITY_MFA_KEY` | The API refuses to start in development unless `IDENTITY_STAFF_MFA_REQUIRED=false` is passed for that run | Generate a local key for the development `.env` |
