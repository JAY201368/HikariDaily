# Shared journal persistence

`createJournalStore({ pool?, now, bodySchema, analysisSchema, projectionSchema, generationAnalysisSchema?, analysisStorageCodec? })`
uses the workspace PostgreSQL boundary when `pool` is omitted. `pool: null`
disables storage explicitly. The clock is mandatory; place/date keys and check identities use `Asia/Shanghai`. No upstream or model I/O runs in a store transaction.
Migrations `020_journal.sql`, `021_journal_generation_analysis.sql`, `022_journal_generation_target.sql` and `024_journal_artifact_reuse.sql` are discovered by the existing workspace migrator;
there is no separate registration or account schema modification. Migration 020 is unchanged.

The supplied schemas are **server-owned strict domain contracts**, supplied by T08/T10.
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
   `enqueueCurrentCheck(placeId)` derives the Shanghai date and the visit hour
   from the injected clock. It uses `0` before 08:00, `8` from 08:00, and `14` from
   14:00. `enqueueScheduledCheck(placeId)` enqueues only the `8` and `14` checks.
   `requestWeatherRecheck` attaches a supplemental revision to the current visit
   hour. Its `oncePerCheckHour` option deduplicates the reason across every revision
   for the place, date and hour. `availableAt` sets the earliest claim time.
   Revision zero is unique per date and hour. Sequences start with the ordinal
   `checkHour + 1` and remain unique when revisions are present. A later slot
   supersedes unfinished earlier checks. Backfill dates are explicit.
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
   Trusted schedulers may additionally provide
   `retainGeneration: { generationVersion, targetIdentity, evidenceId, versions }`
   with `generation: null`. This is a strict compare-and-swap against
   `read().generation` (map `version` to `generationVersion` and `identity` to
   `targetIdentity`). Under the day/job locks the store checks the full target,
   current site configuration and knowledge, then recomputes both weather
   identities from actual content, excluding the supplied top-level `id` and
   series `fetchedAt`/`checkedAt`. Every other weather field must match. It advances
   the latest check/evidence/projection while preserving the original generation
   job, lease fence, candidate and analysis evidence. Time-window and prose
   applicability are the scheduler's responsibility. A rejected retention rolls
   back the entire check; the same valid check lease can then submit a fresh
   target. Omitting retention preserves the default invalidation behavior.
5. `requireGeneration(dayKey, { evidenceId, versions })` can advance model,
   parameter, fusion, knowledge, prompt or site configuration versions using the
   latest already checked evidence, without duplicating a scheduled weather check.
   The evidence ID is a compare-and-swap precondition. Concurrent identical
   targets deduplicate. Returning to an earlier content identity creates a new
   monotonically numbered target, preserving previous jobs and editions.
6. A generation worker calls `transition(lease, 'generating')`, then
   `saveCandidate(lease, body, { generatedAt, runs }, generationAnalysis?)`,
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

## Immutable objects and explicit computation reuse

New evidence uses an `objects-v1` manifest and exactly two fixed object kinds:
`weather` and `analysis`. `canonical-json-gzip-v1` addresses canonical uncompressed
JSON by SHA-256, retaining compressed bytes and both lengths. Gzip runs before
transactions. Equal content with a different valid gzip representation preserves
the existing object. Reads check the codec, bounded decompression, lengths,
canonical digest, business schemas and the original logical evidence digest
`digest({ weather, analysis, projection })`. Existing `inline-v1` rows and their
IDs remain unchanged. Objects and evidence have database immutability triggers;
no retention deletion runs automatically.

Generic stores retain full analysis. `createGenerationStore` registers the fixed
`journal-analysis-external-weather-v1` codec from `generation/persistence.ts`.
It proves `analysis.models.evidence` deeply equals external weather, substitutes
one fixed reference, and reconstructs through the original analysis schema.
Candidate and generation-audit formulas remain unchanged.

`completeCheck` optionally accepts `reuseContext: { computationInputs,
verification }`. The strict computation contract includes actual normalized
weather identity, solar data, observer, goals, model versions, full effective
photography/sunset/fusion parameters, prompt/config versions and exact knowledge
references/content digest. `journalComputationInputs` expands defaults from the
exact preparation invocation. It excludes projection `now`; original model
`assessedAt` and input hashes are preserved. T10 must explicitly pass this context;
old preparation callers continue working and old evidence without it cannot be
explicitly reused. Current config and knowledge assertions run under the locks.

`completeReusedCheck(lease, { expectedLatest: { evidenceId, checkSequence },
evidenceId, weather, projection, computationInputs, verification,
retainGeneration? })` checks the actual weather and complete inputs, then performs
the latest completed-check CAS under day/job locks. It writes only a new check,
projection and receipt, preserving immutable evidence. Omitting `retainGeneration`
always invalidates the live generation target for this new API. Supplying it
requires the complete T07B target/version CAS and current authority checks.
The original `completeCheck` retains its existing same-ID invalidation condition.

Verification uses the accepted source-loader `WeatherValidationSchema`, including
metadata validations and exact per-series fetch/check clocks. A bound digest fixes
the check ID, place/date, sequence, completion time, evidence, projection, computation
identity and receipt. Data-only checks pass the loader's `verification` directly
to `completeCheck` with `generation: null`. Migration 034 allows the receipt to
bind a null computation identity. `getCompletedCheck(dayKey, sequence)` validates the receipt
and rebuilds normalized current weather with the real clocks, while `getEvidence`
returns the unchanged original weather and analysis. Top-level weather IDs are
normalized to the actual content identity during clock reconstruction.

## Generation analysis

`createJournalStore<B,A,P,G=unknown>` accepts the optional server-owned strict
`generationAnalysisSchema: z.ZodType<G>`. When configured, every new
`saveCandidate` must provide its fourth argument; it passes both the business
schema and the existing public JSON/credential checks. An unconfigured store
rejects a supplied fourth argument rather than storing unchecked JSON. The
business schema belongs to the generation module and references existing full
evidence instead of copying weather or physical model arrays.

Successful `saveCandidate` writes the candidate and the immutable analysis in
one transaction and returns `{ digest, evidenceId, generationAnalysisDigest }`.
`validateCandidate` returns that same analysis digest, and `publish` fixes it on
the immutable edition. Equal writes on the same job/fence are idempotent;
changed content or analysis is `PUBLISH_CONFLICT`. Expired, superseded or replaced
leases cannot write either record. Deferred composite foreign keys bind both
halves; transaction failure leaves neither half. A database trigger permits
candidate validation changes while rejecting content/binding changes.

A failed generation may have execution/usage metadata without a candidate.
`saveGenerationAnalysis(lease, analysis)` saves that immutable artifact under a
still-valid generation lease, returning `{ digest, evidenceId, candidateDigest:
null }`. Call it before `failAttempt`. It never creates a candidate and cannot
replace an existing artifact or candidate. Equal repeated writes are idempotent;
a different artifact conflicts. A failure artifact cannot become a successful
candidate under that fence; a retry receives a new fence and a separate record.
Check jobs and expired/obsolete generation leases are rejected. Unknown execution
fields remain the business schema's explicit null values.

`getGenerationAnalysis(digest)` is a trusted server-only read and requires the
configured analysis schema when an artifact exists. It returns `null` when absent,
or `{ digest, jobId, fence, evidenceId, candidateDigest, analysis }`, revalidating
the business payload and its digest. `candidateDigest` is null for an independent
failure artifact. It exposes no lease token. Normal `read` returns only
`edition.generationAnalysisDigest`, never the full artifact. Old editions and
unconfigured callers retain an explicit null binding.

All hashes use the stable canonical JSON SHA-256 implementation in `contracts.ts`:

- Analysis: `{ schemaVersion: 'journal-generation-analysis-v1', jobId, fence,
  evidenceId, analysis }`. The job, historical attempt fence and stored evidence
  identity are trusted database values, independent of references inside `analysis`.
- New candidate: `{ snapshot, generatedAt, generationAnalysisDigest }`, with
  `generatedAt` normalized to UTC ISO. The analysis record separately fixes this
  candidate digest using its composite foreign key.
- Legacy candidate with a null analysis binding: `{ snapshot, generatedAt }`,
  exactly preserving the pre-021 formula.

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
`inspectJob(jobId)` includes V3 run status, usage and per-item physical and logical
states, attempts, repairs, issues and update times. Terminal generation transitions
close open checkpoint runs in the same transaction. A successful check or publication
clears the job's current failure and preserves the attempt history.
It exposes bounded state/attempt metadata without lease tokens,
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
failure or missing migration gives the explicit storage status. The shared HTTP
reader returns a storage error with an empty journal body. Other programming/contract errors propagate.

`generation` exposes `{ version, identity, evidenceId, versions }`; the evidence
and versions are null when no current target exists. A generation lease validates
against this separate target pointer, so an explicitly retained queued or active
task can finish after a later same-slot supplemental check. Creating a new target still supersedes
unfinished old jobs. Immutable candidates, analyses and editions always retain
the original target evidence.

The edition retains original `contentGeneratedAt`, `weatherCheckedAt` at
publication and `publishedAt`. `latest.checkSequence`, `latest.weatherCheckedAt` and `latest.projection`
advance independently on content reuse. The latest projection comes from the completed check; pre-024 checks fall back to
the original evidence projection. Normal reads select only the compact
projection plus the published body; they do not load or serialize complete weather
and model evidence. `getEvidence(evidenceId)` retrieves full artifacts for trusted
server analysis/detail workflows. Consumer routes choose which detail to expose.
The reader and scheduler enforce the 12-hour stored journal weather limit and
reject future fetch clocks. The upstream cache has a separate 3-hour limit. The
reader verifies the original edition and projects its structured time fields
deterministically while preserving the stored reviewed copy.

PostgreSQL triggers reject UPDATE/DELETE of immutable editions/evidence, and
composite foreign keys prevent heads/evidence/jobs crossing places or dates.
Publishing is atomic across every section because one body owns one edition head.

## Executable isolated recovery

The module exports `exportJournalBackup(store)` and
`restoreJournalBackup(isolatedStore, backup, { authority: currentPool, isolatedTarget: true })`
from `recovery.ts`. These are operator-only functions, not public routes.

1. Obtain a journal-only backup with `exportJournalBackup`; save it using existing
   private backup controls. It is a repeatable-read snapshot of a fixed allowlist
   of `journal_*` tables with a checksum. The current format is `journal-backup-v4`, deduplicating each compressed object once with explicit base64
   encoding and byte length. It includes separate latest/target evidence pointers, complete
   generation artifacts and candidate/edition digest bindings. It contains no account, private plan,
   image, credential, site-config or knowledge table.
2. Create a distinct isolated PostgreSQL database/schema, apply the normal
   migrations, and leave all journal
   tables empty. Construct its store with an injected pool and the current exact
   body/analysis/projection schemas and generationAnalysisSchema when artifacts exist. Supply a separate pool for the **current
   authoritative environment**, never the backed-up config/knowledge.
3. Call `restoreJournalBackup`. It rejects the same running PostgreSQL instance/database/schema as authority,
   a nonempty journal target, a malformed/checksum-invalid backup, private fields,
   and inconsistent artifact/content digests. V1, v2 and v3 exact original column sets remain supported; their target pointer is derived using the same rules as migration 022;
   v1 records normalize to null generation analysis bindings. V2/v3 validate each
   artifact's job, historical attempt fence, evidence and reciprocal candidate
   relationship, plus matching edition content/versions/validation and day heads.
   V3/v4 additionally bind latest evidence to its completed check, the target tuple
   to its original job/evidence, and equal weather content across retained dual
   pointers. Relationships are checked even when a tampered checksum was recomputed.
   V4 validates object codecs, lengths, canonical/business/logical digests, computation
   inputs, receipt bindings, check jobs and the latest completed projection. Missing
   objects and rehashed relationship tampering are rejected before import.
   Failure artifacts require a real historical attempt and no same-fence candidate.
   A job's latest fence may exceed a historical artifact's fence after retries.
   The import runs in a single target
   transaction with explicit isolation/table locks. It never imports non-journal
   tables, so deleted accounts and current deletion tombstones are untouched.
4. Restoration supersedes every backed-up job, clears its token/lease, closes open
   attempts as `restored`, preserves historical candidates/editions and original job/evidence bindings, and advances
   fencing beyond restored jobs. The live generation target is cleared; a fresh
   same-evidence/version request creates a new job. No backup task becomes runnable. Heads are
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
node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/test-workspace.mjs tests/contracts/journal-store.test.ts tests/contracts/journal-store-reuse.test.ts tests/contracts/journal-generation-store.test.ts
pnpm typecheck
```

The journal suite creates isolated schemas inside that test database, tests both
pre-020 upgrades and fresh migrations, and drops only those schemas on completion.
The real migrator is exercised on the configured test database, never on the
application database. Migrations 020/021/022 must be reviewed/applied by the owning operator
before using the production store; 024 likewise requires operator application.

The opt-in `tests/contracts/journal-store-research.test.ts` reads only the approved
`OLUOL-2022-04-02` weather manifest/cache object and cached T09 normal physical
output. Set `HIKARI_JOURNAL_RESEARCH_MEASURE=1` with the same isolated test wrapper.
It measures gzip time, process peak RSS, actual PostgreSQL object/receipt storage
and 24 explicit replay checks without network, labels or physical recomputation.
Photography/fusion build one real JournalProjectionSchema structure at the cached
physical assessedAt; its original asOf and content are replayed into 24 rows.
The measured analysis object is the generic cached physical result; complete
production JournalAnalysis codec compatibility is covered separately by the
generation-store fixture/PG roundtrip.
It writes measurement evidence to `/tmp/hikari-t07c-research-measure.json`.
Its 209-point, 12-layer weather (105-minute requested range) and 24-frame physical input do not establish
final full-day production capacity. PostgreSQL relation allocation is reported
separately from immutable object counts and bytes.
