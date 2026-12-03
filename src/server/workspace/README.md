# Account and photography advice services

## Persistence and identity

PostgreSQL15+ stores local accounts, independent Better Auth identity/session tables, encrypted model configuration, shared photography knowledge, rate limits and optional weather-source cache. Apply migrations explicitly with `pnpm workspace:migrate`.

The current migration set contains 005 (knowledge), 013 (source cache), 015 (legacy account foundation), 016 (private planner) 017 (Authing identity/deletion progress) and 018 (planner operation receipts). Migration015 uses idempotent table creation for existing installations. Previously applied migration records and stored data are retained.

Private writes validate same origin, authenticate the account and apply persistent rate limits. Account and model mutations serialize on the owner row. Authing handles hosted email-code identity; Better Auth 1.7.25 handles OIDC authorization codes, PKCE, ID-token verification and database sessions in HttpOnly cookies. Provider subjects map to fresh local UUIDs; legacy account data remains and legacy session cookies are rejected. Credential encryption uses an owner/version-bound AES-GCM key ring.

## HTTP API

The [backend API specification](../../../docs/BACKEND_API_AND_CAPABILITIES.md) records the wire contracts.

- `/api/auth/sign-in/social`, `/callback/authing`, `/sign-out` and `/error` expose the required Better Auth protocol surface. Other standard library management and token endpoints are not publicly exposed. Writes and callback destinations require the configured exact origin.
- `GET /api/workspace/auth/session` returns local UUID, display name (`username`) and email, with `deletionStage` while deletion is pending. `/api/workspace/auth/profile` redirects authenticated accounts to Authing's personal center. Legacy `/auth/register`, `/login`, `/logout` and `/password` return 410.
- `POST /api/workspace/auth/delete-code` sends Authing's deletion-purpose code to the session email. `DELETE /api/workspace/auth/account` accepts `{code}` for first verification and `{}` for pending retries. Only provider verification creates durable deletion intent; no private access remains after that point. External deletion is confirmed before transactional local cleanup. `pnpm workspace:resume-deletion <local-UUID>` resumes a verified job after session loss. See [setup and recovery](../../../docs/AUTHING_SETUP.md).
- `/api/workspace/model` reads or changes configuration; saving verifies a text challenge before writing and records text as available. `/api/workspace/model/probe` remains available to independently check text, image and tool capabilities.
- `/api/workspace/advice/context` exposes current owner/configuration eligibility.
- `/api/workspace/advice` returns authoritative paired briefing and private advice.
- `/api/workspace/knowledge` retrieves the public photography corpus for an authenticated account.

Business API responses use no-store envelopes; OIDC endpoints use Better Auth protocol responses. Model Keys never return to clients or enter logs, public caches or generation prompts.

## Model boundary

Custom endpoints require public HTTPS with DNS and connection pinning, TLS hostname validation and no redirects. Calls recheck current owner/configuration immediately before dispatch. Revocation cancels local calls and rejects stale responses across processes.

Advice permits one call within 60 seconds and 24 KiB text input. Capability probes permit three calls within 45 seconds, 24 KiB text and at most four images totalling 8 MiB. Input and output validation remain local and deterministic.

## Shared knowledge and bounded advice

Apply explicit migration `005_knowledge.sql` before use. The public knowledge store contains only reviewed original photography passages; it never queries `records`, private plans, assets or user feedback. Import the project-authored CC BY 4.0 corpus (30 passages, including distinct light/night/rain conditions) with:

```sh
pnpm workspace:knowledge import src/content/knowledge/original-fieldcraft.v1.json
pnpm workspace:knowledge withdraw hikari-original-fieldcraft 1
```

The CLI loads `.env`, then `.env.local`; keep database credentials private. Import is an operator action, not an authenticated end-user HTTP write. `knowledgeImportSchema` validates permission/provenance, source version, locators, unique chunk IDs and conditions. Revisions use a new file/source version exactly one higher, atomically replace the active searchable version and retain immutable history. Withdrawal deactivates only the expected current version. Re-enable by importing the next version; the application never auto-seeds missing knowledge or substitutes fixtures.

`knowledge/index.ts` exports `retrieveKnowledge(context,query,limit?)`, `rankKnowledge`, `applicable`, `evidenceReference`, `assertKnowledgeActive`, `importKnowledge`, `withdrawKnowledge`. `KnowledgeContext` supplies genre plus arrays of light phases/characters, weather, equipment, aesthetics and blocking risks. Empty entry conditions are unrestricted. Specific conditions require known matching context; every sampled light value must fit its allowed range; weather/equipment/aesthetic entry tags are required predicates, so every required tag must exist without excluding independent extra context (mixed or unknown light cannot establish all-day direct/diffuse light). Condition filtering always precedes keyword ranking. Search returns complete passages with source ID/version/file/JSON pointer, author, license and update time. Equipment/aesthetic tags must be supplied by a trusted caller; they are not inferred from model claims.

`advice.enhanceJournalAdvice(ownerId, journal, {signal?,transport?,now?})` is the shared generation boundary. This is called only by explicitly requested private advice. The shared homepage reads the public journal and does not auto-generate private advice. There is no generated-content cache or generated persistence. The service checks an available text capability, retrieves applicable public evidence and makes at most one bounded call using the current owner's configuration. The strict JSON prompt does not require an optional `response_format` extension. `buildAdviceInput` exposes the exact serialized input for budget evaluation, including instructions, compact factual slots and complete retrieved passages. Model risk facts contain code/status/time ranges; original risk prose stays unchanged in returned constraints, avoiding repeated long risk descriptions in the model budget. Existing model cancellation and final owner/config-version checks apply.

The result is `{snapshot,factsHash,enhancement,metadata}`. `factsHash` is the canonical SHA-256 of the complete V3 read. `snapshot` binds the result to the location, product date, projection time, checked evidence and edition. `metadata` includes owner ID, location/date, `snapshotGeneratedAt` (base time), `generatedAt` (actual finish), prompt/quality/model/config versions, used source versions and non-content duration/usage. Each genre has generated/fallback status, a stable reason code, nullable seven-facet `full` narrative, same-source `short` projections and actual cited evidence. Missing or invalid one-genre output falls back independently; malformed whole JSON, call failure or revocation falls back all genres. Symmetric duplicate-subject rejection affects every repeated genre. No returned text replaces a numeric weather, solar, risk, film, grade, window or unknown object.

Always render each genre's deterministic `constraints` with its narrative alongside the journal. Constraints preserve timing eligibility, limitations, missing/conflict/stale note, chapter film and journal risks. Selected recommended-window hours determine blocking risks using the existing `excludesOutdoor` semantics; unrelated later storms and air-quality-only notes do not disqualify otherwise valid windows. The published chapter supplies film type and sensitivity when available. A genre crossing a solar, product-day or recommended-window status boundary while waiting returns `TIMING_CHANGED`; fetch a fresh base before trying again.

Facet short limits (characters) are timing52/light44/subject36/composition44/viewpoint44/alternative28/film45. Short text must be a complete sentence appearing verbatim in full text; nothing truncates it. Citations must be supplied, applicable, current and topic-relevant; final source SHARE locks serialize return authorization with revision/withdrawal. Free prose supplies specific technique, including conditional weather actions, window/artificial side light and non-numeric exposure methods. Measured weather/times/grades remain service-rendered facts. Unsupported solar light, wet-ground observations, false clear distance, past sunset, changed film, risk violations and disclaimer semantics are rejected deterministically. These guards constrain common failure classes; novel language and photographic insight still require the actual configured model's human quality review, not merely schema success.

HTTP boundaries (Node runtime, private/no-store):

- `POST /api/workspace/advice` body `{place:"geonames:<id>"}` requires Origin/session, rate-limits the owner and fetches authoritative `getBriefing` once. A client cannot submit a forged base. The response pairs the actual base and hash with the narrative. Explicit private consumers validate owner/configuration, location/date and snapshot identity before presenting it.
- `GET /api/workspace/advice/context` requires a session and returns only `{ownerId,configVersion,enabled,reason}`. Use it for the eligibility of explicit private actions. Private advice is not part of the public page, its refreshes or its no-script output.
- `GET /api/workspace/knowledge?genre=landscape|portrait|street&query=...` requires a session and searches unrestricted/unknown-safe public passages only. Trusted condition-based advice search uses `retrieveKnowledge` directly. Empty evidence returns explicit `not-covered`.

Verification:

```sh
HIKARI_TEST_DATABASE_URL=postgresql://user@127.0.0.1:port/hikari_test pnpm exec vitest run tests/contracts/workspace-advice.test.ts tests/contracts/workspace-foundation.test.ts tests/contracts/workspace-transport.test.ts
```

Tests migrate the disposable test database explicitly, use random source/owner IDs and clean only their own records. They verify real import/revision/withdrawal, active-source lock conflicts, owner/config revocation and no shared generation; injected transport supplies authored outputs, not live-provider quality evidence. Versioned adversarial text/recall cases and editorial review rubric are under `tests/fixtures/workspace/`. Actual user model and mainland/target environment acceptance remain unverified until configured.


Operation commands and remaining environment checks are in [DEVELOPMENT](../../../docs/DEVELOPMENT.md) and [CURRENT](../../../docs/CURRENT.md).
