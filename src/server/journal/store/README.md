# Shared journal persistence

`createJournalStore({ pool?, now, bodySchema, analysisSchema, projectionSchema })`
uses the workspace PostgreSQL boundary when `pool` is omitted. `pool: null`
disables storage explicitly. The clock is mandatory; place/date keys and hourly
identity use `Asia/Shanghai`. No upstream or model I/O runs in a store transaction.
Migration `020_journal.sql` is discovered by the existing workspace migrator;
there is no separate registration or account schema modification.

The three schemas are **server-owned strict domain contracts**, supplied by T08/T10.
They are never accepted from an HTTP request. Weather uses `WeatherEvidenceSchema`.
The store validates before and after schema parsing, rejects private/account/image
and credential fields, credential-shaped text, non-JSON values, and authenticated
URLs. Callers supply only public weather, deterministic analyses and photography
knowledge. Exact article structure, factual/semantic checks and product copy rules
belong to the generation validator; successful storage is not that validation.

## Lifecycle and worker API

1. `visit(resolvedSourceTarget)` records an actual visit. It extends activity to
   `max(previous, now + 72 hours)`, preserving a later visit/expiry under clock
   rollback. `setPinned(target, boolean)` controls persistent common places without
   creating a visit. `listActivePlaces()` never extends activity. Targets retain the
   last explicit target date; the scheduler supplies the current date when working.
2. `enqueueCheck({ placeId, localDate }, checkHour)` deduplicates an hour `0..23`.
   `enqueueCurrentCheck(placeId)` derives both fields from the injected clock.
   The daily sequence is the chronological hour ordinal `checkHour + 1`; late
   enqueueing of an earlier hour cannot supersede a later hour. Backfill dates
   must be supplied explicitly. A newer hour supersedes unfinished older checks.
3. `claim({ kind?, leaseMs })` returns a `Lease` or `null`. The lease carries a
   random token, monotonically increasing database fence, attempt number and
   absolute expiry. It also carries generation versions/evidence references.
   `heartbeat(lease, leaseMs)` extends only an unexpired current lease. Reclaiming
   a crashed task returns to `leased` with a new fence; an older candidate remains
   historical and cannot be published by the new fence.
4. `completeCheck(lease, { weather, analysis, projection, generation })` atomically
   stores complete immutable weather/model artifacts, the compact risk/time
   projection and the successful check. `generation` is either the complete
   `GenerationVersions` or `null` for content reuse. It returns `evidenceId`,
   `generationJobId` and `weatherCheckedAt`. The digest includes complete weather,
   model analysis and projection; the source's original evidence identity is also
   retained. There is no small store payload cap: a 7 MiB artifact is tested.
5. `requireGeneration(dayKey, { evidenceId, versions })` can advance model,
   parameter, fusion, knowledge, prompt or site configuration versions using the
   latest already checked evidence, without duplicating an hourly weather check.
   The evidence ID is a compare-and-swap precondition. Concurrent identical
   targets deduplicate. Returning to an earlier content identity creates a new
   monotonically numbered target, preserving previous jobs and editions.
6. A generation worker calls `transition(lease, 'generating')`, then
   `saveCandidate(lease, body, { generatedAt, runs })`,
   `transition(lease, 'validating')` and
   `validateCandidate(lease, { passed, version })`. The validator version and
   actual validation time are retained. A passed candidate becomes `ready`.
   A rejected candidate can enter bounded retry through `failAttempt`.
7. `publish(lease, { operationId, expectedDigest })` locks the day then the job,
   checks target/evidence/fence/expiry and the passed candidate's digest, holds
   T06's site-config SHARE lock and knowledge SHARE locks, then inserts the
   immutable edition and switches its head in one transaction. It rechecks lease
   expiry after those guards and before returning. Failure rolls everything back.
   Retrying an identical publishing operation acknowledges the original edition,
   including after a later head or lease expiry; it never switches the head again.
   Reusing the operation ID for another job or digest fails with `PUBLISH_CONFLICT`.

`GenerationVersions` contains `evidence`, nonempty `models`/`parameters` maps,
`fusion`, `knowledge`, `prompt`, `siteConfig` and exact `knowledgeReferences`.
Public snapshots store those versions, the body and `runs`; each run stores
requested/observed model and effort, runtime version, duration and nullable token
usage. Unreported runtime/model/effort/usage stays null. A schema or adapter must
not invent observed values.

`failAttempt(lease, { code, retryAfterMs? })` accepts an enumerated reason rather
than provider exception text. An initial attempt plus three retries uses 1/5/15
minute delays, honoring longer Retry-After. Expired leases use the same delays
from their recorded expiry, so discovering an old crash does not restart its
waiting period. The fourth failure remains `failed`. `restartFailed(dayKey, jobId)`
starts an explicit new retry cycle only for the still-current target and retains
all historical attempts. It rechecks config/knowledge for generation jobs.
`inspectJob(jobId)` exposes bounded state/attempt metadata without lease tokens,
raw prompts, credentials or provider exception text. It is a server-only recovery
and diagnostics API, not an HTTP route.

All lease-driven writes check the database job, not the caller's copied versions.
Day-before-job lock ordering is shared by scheduling, checks, transitions and
publication. Claims use `SKIP LOCKED`; housekeeping commits before scanning another
day. Completed/published/superseded tasks are terminal. Network work happens
between calls and the caller maintains heartbeat while doing long work.

## Reading

`read(dayKey)` returns either `{ status: 'storage-unavailable' }` or
`{ status: 'available', edition, latest, generation, jobs }`. An available store
with no edition returns `edition: null`. Missing DB configuration, connection
failure or missing migration gives the explicit storage status, enabling T11's
independent foundation path. Other programming/contract errors propagate.

The edition retains original `contentGeneratedAt`, `weatherCheckedAt` at
publication and `publishedAt`. `latest.weatherCheckedAt` and `latest.projection`
advance independently on content reuse. Normal reads select only the compact
projection plus the published body; they do not load or serialize complete weather
and model evidence. `getEvidence(evidenceId)` retrieves full artifacts for trusted
server analysis/detail workflows. Consumer routes choose which detail to expose.
The store does not decide recommendation validity or freshness; T10/T11 use the
latest risk/time projection and explicit versions for that decision.

PostgreSQL triggers reject UPDATE/DELETE of immutable editions/evidence, and
composite foreign keys prevent heads/evidence/jobs crossing places or dates.
Publishing is atomic across every section because one body owns one edition head.

## Executable isolated recovery

The module exports `exportJournalBackup(store)` and
`restoreJournalBackup(isolatedStore, backup, { authority: currentPool, isolatedTarget: true })`
from `recovery.ts`. These are operator-only functions, not public routes.

1. Obtain a journal-only backup with `exportJournalBackup`; save it using existing
   private backup controls. It is a repeatable-read snapshot of a fixed allowlist
   of `journal_*` tables with a checksum. It contains no account, private plan,
   image, credential, site-config or knowledge table.
2. Create a distinct isolated PostgreSQL database/schema, apply the normal
   migrations, and leave all journal
   tables empty. Construct its store with an injected pool and the current exact
   body/analysis/projection schemas. Supply a separate pool for the **current
   authoritative environment**, never the backed-up config/knowledge.
3. Call `restoreJournalBackup`. It rejects the same running PostgreSQL instance/database/schema as authority,
   a nonempty journal target, a malformed/checksum-invalid backup, private fields,
   and inconsistent artifact/content digests. The import runs in a single target
   transaction with explicit isolation/table locks. It never imports non-journal
   tables, so deleted accounts and current deletion tombstones are untouched.
4. Restoration supersedes every backed-up job, clears its token/lease, closes open
   attempts as `restored`, preserves historical candidates/editions and advances
   fencing beyond restored jobs. No backup task becomes runnable. Heads are
   restored only when current site-config and knowledge SHARE-lock assertions
   pass; revoked heads remain null and the historical snapshots stay quarantined.
   Current authority failures roll back the import. Current configuration and
   knowledge tables in the target remain whatever the operator explicitly set.
5. Inspect the returned `restoredHeads`, `quarantinedHeads`, `restoredJobs` and the
   isolated reader. Keep schedulers/public traffic disconnected. Promotion and
   account-system restore are separate existing operational responsibilities;
   this API provides no whole-database replay or automatic production promotion.

Tests run the actual import with valid/revoked config and withdrawn knowledge,
check source deletion tombstones/target account absence, ensure no runnable jobs,
check duplicate-import rejection and verify fencing after subsequent fresh work.

## Verification

Only use an explicit isolated test URL, distinct from the application URL:

```sh
node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/test-workspace.mjs tests/contracts/journal-store.test.ts tests/contracts/workspace-foundation.test.ts tests/contracts/shooting-planner.test.ts
pnpm typecheck
```

The journal suite creates isolated schemas inside that test database, tests both
pre-020 upgrades and fresh migrations, and drops only those schemas on completion.
The real migrator is exercised on the configured test database, never on the
application database. Migration 020 must be reviewed/applied by the owning operator
before using the production store.
