# Sandbox financial writes across transaction isolation levels

During client integration regression, the existing first-attempt-versus-compensation race exposed a real defect: both a logical outgoing start and a simple correction could commit in the isolated test schema. Row locks on unchanged Order/intent rows did not refresh an already established SERIALIZABLE snapshot after a trusted READ COMMITTED writer committed. Retrying only known serialization errors could not help when no conflicting row version was written. No real provider request or actual money was involved.

A deterministic regression established an old serializable snapshot, committed the correction in another transaction, then resumed the mock start. Before the fix it incorrectly committed; the expected-rejection test failed. The test remains active and is not weakened. Related paid-goods assignment/custody guards also read financial facts, so their mixed-isolation boundary is covered explicitly.

## Additive migrations25–26

20261122110000_finance_mutation_fence creates SandboxFinanceMutationFence: one persistent technical row per intent with a monotonic BIGINT revision. It seeds existing intent identities and updates that technical row whenever the shared sandbox_finance_intent_lock is acquired. A stale SERIALIZABLE writer must now fail40001 when the same intent has changed; the existing Mutations serializable retry starts a fresh transaction, rechecks current facts/authority and returns the appropriate business conflict. READ COMMITTED writers continue to acquire the same parent/intent locks and see current facts after waiting. No API isolation setting is weakened.

The revision is mutable synchronization metadata, **not a financial entry, balance, instruction version, payment status, refund, audit correction or source of money authority**. Identity cannot change, revision cannot decrease/jump, deletes are rejected, and failed mutations roll back the technical increment along with all other writes. Nothing exposes the revision through financial DTOs. All monetary facts, ledgers, consent/proof/instruction/acknowledgement history retain their existing immutable guards and exact arithmetic.

Both sides of an outgoing collision acquire the technical fences after stable parent-order locking, so cross-region quarantine cannot be hidden by an old snapshot. 20261122111000_assignment_finance_fences extends the same boundary to assignment updates/deletes, assignment closure and route-owner changes for every affected financial intent. It preserves the existing custody prohibition after Rider payment, supports any number of vendor intents and leaves ordinary orders without financial intents unchanged. Closing a paid assignment remains allowed for historical recovery; it does not release Rider cash.

## Verification

Actual isolated-schema PostgreSQL/Nest tests cover:

- The original competing first-start/correction race, with exactly one allowed result.
- Deterministic stale serializable start after a committed READ COMMITTED correction: serialization rejection, no attempt and preserved original/correcting journals.
- Stale assignment handoff after a canonical Rider advance commits: rejected, original route preserved and payment retained.
- Stale original-Rider claim receipt after a direct handoff commits: rejected without creating acknowledgement or money.
- Transactional technical revision rollback, monotonic/no-delete guards and no revision leakage through finance reads.
- A paused actual API transaction resumed after correction: automatic serializable retry observes the correction, returns409 and consumes neither an attempt nor the caller's command key.

The baseline failure and post-fix results are recorded in AUTONOMOUS_EXECUTION. Remaining funding, authorization, cancellation, quarantine, cash exposure and replay tests stay enabled. The test-owned schema is dropped only by its existing exact-name cleanup; no public financial row or trigger is erased/disabled to recover.

## Deployment and rollback

Apply both additive migrations on dev/test and verify schema drift. The technical row deliberately adds writes and may cause extra retries under contention; maintain the existing bounded retry/409 behavior rather than suppressing errors. This is a small-pilot correctness tradeoff; no throughput claim is made. Bootstrap changes only new synchronization metadata, not immutable history. No old migration, system clock or financial state is rewritten.

Prefer forward correction. Removing the technical fence or reverting assignment guards while financial mutations can run restores the demonstrated stale-snapshot defect. Any rollback requires disabled consumers, reviewed maintenance/backups and concurrency verification; do not purge the fence to make a write succeed. Actual financial sending, live checkout, quarantine resolution, business/provider/device and remaining C–G gates stay disabled/open as previously documented.

This is an independent correctness fix on PR33. Connected merchant/Rider client work is retained separately and excluded from this fix's source diff; it resumes after the fix checkpoint. No actual funds, automatic merge, deployment or scheduler.
