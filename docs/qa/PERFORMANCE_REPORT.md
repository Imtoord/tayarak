# Performance report

**No new performance measurement was made in the gap plan (2026-12-08 and 09).** The last measurement is in [../LOAD_AND_ACCESSIBILITY.md](../LOAD_AND_ACCESSIBILITY.md) (3 December 2026, on the development PC: 60,000 products, 30,000 orders, 25 simultaneous users), with the slow spots it found and fixed.

What the new features add to the load, and how it is bounded:

| Feature | Cost | Bound |
|---|---|---|
| Real-order notices | One `ChatNotice` insert per party per step | Unique key per event; skip duplicates |
| Push worker | One query a round for unsent notices of the last 15 minutes | Partial index `ChatNotice_push_pending_idx`; 200 a round; leader-locked |
| Returns, reports, ledger export | Reads of one order or one region and period | 92 days at most; 5000 rows at most; indexes on `(regionId, state, createdAt)` |
| Catalog import | One transaction per file | 500 rows at most; 60 imports an hour per person |
| Search suggestions | Two `LIKE` prefix scans on the generated search column | 8 results; the search column is indexed |
| Overdue commission check | One window query per Rider at offer and accept | Runs only when `LIVE_COD_COMMISSION_DUE_DAYS` is set |
| Health page | Six small counts | Staff only |

**Not measured, and needed before a pilot:** a load test on the real server (owner decision D1), with the planned 3,000 registered and 1,000 active synthetic accounts. No user count is claimed from the development PC.
