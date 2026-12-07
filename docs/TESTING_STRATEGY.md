# Testing strategy (index)

- **How to run everything locally, and what it does not cover:** [production/LOCAL_CI_GUIDE.md](production/LOCAL_CI_GUIDE.md). It does not cover the Android bundle, container images or gitleaks.
- **What the tests use:**
  - API: integration tests against an isolated `_test` PostgreSQL database, with synthetic users, shops, orders and positions only;
  - road routing and Protomaps: local stand-in servers;
  - Flutter and the portal: unit and widget tests.
- **Results of each slice:** [production/EXECUTION_STATUS.md](production/EXECUTION_STATUS.md).
- **Not covered by tests:**
  - a real OSRM engine, because there is no Docker (ENV-01);
  - a phone or emulator run;
  - GitHub CI, which has not run because of billing.
