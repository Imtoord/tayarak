# Incident checklist

1. **Contain.** Use the smallest switch that stops the harm:
   - [disable a region](disable-region.md);
   - [revoke sessions](revoke-sessions.md);
   - stop the API and the dispatch worker with `$compose stop api worker`;
   - or [roll back](rollback.md).
2. **Preserve evidence.** Do not delete logs, volumes or rows:
   - `$compose logs --no-color > incident-<date>.log`;
   - copy the `backups` volume.
3. **Tell the owner** at once. If personal data may have been exposed, the owner and counsel decide on notification under Egyptian law (DEPLOYMENT_PLAN.md, EXTERNAL_SERVICES.md §9).
4. **Money.** Never "fix" balances by editing rows. Record corrections as new entries through the reviewed flows, and let finance reconcile.
5. **Recover**, then write a short report: timeline, cause, what was lost, and what changes so it does not recur.
