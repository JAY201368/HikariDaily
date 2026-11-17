# Shared journal generation

`generateJournal(input)` is the normal trusted server entry. It runs the actual
LangGraph in `graph.ts`: evidence/model preparation → public knowledge selection →
AI analysis → pure fusion → complete issue editing → fact/semantic checks → one
shared correction → all checks again → candidate encapsulation. Preparation calls
both `analyzeEvidencePhotography` and `assessPhysicalSunset`; it does not consume a
legacy Briefing or fixtures. The existing Briefing routes remain separate.

Inputs are validated public `WeatherEvidence`, same-target solar calculations,
explicit `now`, observer point, site configuration version and an idempotent
request ID. Optional parameters and authorization callbacks are trusted internal
dependencies. There is no caller-supplied instruction, command, path or schema.
`createJournalGenerator(dependencies)` supplies controlled dependencies for tests.
Repeated request IDs share execution; a different snapshot under the same ID is
rejected. T07 provides durable task/fence deduplication across processes.

## Contracts and reading

- `JournalContentSchema` / `JournalContent` (`journal-content-v1`) own the complete
  issue: headline/lead, light sequence, all three genres and goal groups, unified
  timeline/main/waiting/records, sunset, and six manual facets per genre.
- Every `JournalCopy` has independently authored `short` and `full`, stable fact
  references and applicable knowledge references. The editor does not regenerate
  the immutable fact reference arrays. The program binds them from `sectionPlan`.
- `renderJournalCopy(body, copy, 'short' | 'full')` is the reading exit. Short
  rendering composes a brief context from the same weather/time/risk snapshot;
  full rendering includes every cited fact and knowledge locator. No text slicing
  or display-dependent truncation creates either variant. `journalShortContext`
  is also available to adapters that render text and facts separately.
- `JournalAnalysisSchema` saves the complete original weather and deterministic
  models, AI analysis, fusion, references, prompts, attempts, usage and checks.
  `JournalProjectionSchema` keeps risk/time selections without optical paths.
- `JournalGenerationAuditSchema` stores the final generation audit separately from
  already persisted weather/models. `generationAudit` binds model input hashes
  and the trusted stored evidence ID, plus an explicit failure or successful null.
- Output is either `{status:'generated', candidate}` or
  `{status:'foundation', reason, body, analysis, projection, candidate:null}`.
  Missing configuration, cancellation, revocation, input budget or inference
  failure still returns a complete deterministic issue for valid weather input.
  Invalid evidence/solar/request identity is rejected before generation.

The newspaper, handbook, timeline and details should use this body and its unified
selection IDs. `projectFusedWindows` gives every reading exit the same selection;
it preserves original ranges, coverage, risk eligibility and remaining time.
T11 owns legacy Briefing adaptation and HTTP exposure.

## Grounding, knowledge and privacy

The model summary covers every original time/field/layer and every physical
frame/direction, plus overall/peak, actual granularity, source differences,
missing/stale states and risks. Spatial weather uses local exact values and
min/max/mean/counts, without resampling intervals or dividing accumulation values.
`journal-evidence-summary-v2` gives each observer series its own lossless support
group. Remote groups have the same source/field/layer metadata and exact native
time vector, and separate physical-model members from context-only members.
Every remote point remains present. `physicalSupport` resolves through
`supportSets` to exactly the physical model's evidence; opportunity inputs list
only local groups whose entire membership applies to that opportunity's windows.
Repeated values, metadata, support sets, directions and time vectors use explicit
dictionaries. `supportIndex` resolves source/entry aliases back to full persisted
IDs. The original weather and complete optical paths stay in the model artifact.

Model-facing long identities use reversible `oN`, `wN`, `eN`, `fN`, `kN`, `pN`
aliases. The complete mapping is saved in the audit and results are decoded before
semantic validation. Source support groups (`sN`) remain groups. Generic phase
names such as `day` are preserved. Correction input uses controlled
`{code, location, resolved}` records. Each slash-delimited semantic path token is
mapped to the same prompt's short ID; unknown tokens become `unresolved` and
cannot acquire a valid reference by alias guessing. Internal validation issues
retain their full semantic IDs in the optional audit-only `prompts[].correctionIssues`
for a correction call, even after the final `analysisChecks` passes. That audit
field is not part of the dispatched input. Historical prompts are never rewritten
and old audits do not gain the optional field on parsing.
Exact serialized input, including instructions
and output JSON schema, is measured in UTF-8 bytes and checked against 256 KiB
before dispatch. This matches the site model input limit, enforced by a consistency
regression. The complete 209-point/12-layer/24-frame T08A mock envelopes fit this
limit with every source series preserved.

Knowledge uses the workspace public corpus, condition filtering before ranking,
and current source-version checks before/after calls and before completion.
References carry genre and opportunity/window scope. A condition-specific entry
cannot be reused for an entire unrelated manual. Empty corpus and unavailable
corpus have different coverage states. Public generation does not query accounts,
plans, images or account credentials. External text has no instruction authority;
recognized injection blocks generation and every public text exit is checked for
the project copy redline. Original external records remain in server evidence.

Analysis supplies separate physical/image-value levels, specific reasons and
structured supported factors, plus a decision reason for every window. Reasons
may explain the referenced physical conditions; they cannot contradict light,
unknown, risk or overall/peak facts. Editing consumes the unique fused result.
Facts, real time bounds, source data, missing states and risk eligibility remain
program-owned. Validator v7 retains the historical distinctions between explicit absolute assertions, unknowns,
conditional scenes and actions instead of rejecting every mention of a physics
word. Reference scope, numerical/time support, unknown promotion, risk denial and
unobserved wet-surface assertions retain deterministic checks. Complete issue
review also reads the actual short/full prose.

## Structured numerical reasons

Production uses `journal-prompts-v6`, `journal-validator-v12` and the strict
`journal-ai-analysis-v2` wire schema. Every opportunity, sunset judgment and
window tradeoff supplies one or two reason blocks. Each block contains up to
three typed quantity requests and 8–120 characters of causal photography
explanation. Free numerical assertions belong in quantity requests. Declared
photography action phrases remain available in the explanation.
The shared prose guard checks clause-level relationships for deferred on-site
judgment, generic assurance/reference caveats, model/score capability denials,
photographic outcomes denied observational confirmation, and generic lowered
expectations or devalued advice. A factual clause does not exempt a later
caveat. Bounded patterns and adjacent-clause context keep unrelated sentences
separate. Assurance predicates include promises and guarantees. Deferred judgment
covers both the on-site and need/confirmation word orders. Expectation predicates
allow an intervening object, and model capability denials include treating a
model output as the resulting photograph. Observational-confirmation denials
allow the photographic outcome between observation type and proof, with either
the denial or observation type first. Both relationships stay clause-bounded.
The same guard serves private advice, legacy reasons, typed
explanations, editorial copy, finished metadata/body and reader revalidation.
Specific missing data, source disagreement, unknown/stale states, weather risks,
source-type labels and method/dimension/scope distinctions remain valid,
including local peak versus overall evaluation. Validator v1–v11 checks and
v2–v11 revalidation records remain readable with their original digests.
Prompt v6 already prohibits synonymous disclaimer tails and is retained.
`input.quantityProtocol.proseLiteralPolicy` exposes the exhaustive phrase list
and forbidden-literal pattern used by the validator. After NFKC normalization
and removal of those exact phrases, every remaining pattern match fails,
including numeral characters inside other idioms. The prompt directs the model
to use qualitative wording that satisfies this same rule.

`quantity-contracts.ts` defines the selectors, display requests and persisted
proofs. `quantity-protocol.ts` resolves component, weather, opportunity, window,
sunset, solar and comparison values. The compact selector contract points into
the existing summary dictionaries and retains all source series. It documents
the mapping between `sequence` selectors and `physical.frames`, direction tuples
and extent dictionaries. Unknown values, incompatible units, unsupported bounds,
ambiguous sources and references outside the reason's scope fail validation.

Each fixed selector field publishes `canonicalUnit` and `allowedUnits` from its
resolver definitions. Weather samples retain the supplied weather row's unit;
comparison difference/threshold retain their source weather row's unit. Their
allowed display units come from `units`, with identity-only fallback for an
unlisted native unit. `quantityUnitOptions` and `convertedQuantity` share one
direct-conversion table, including directional duration conversions. No transitive
conversion is inferred. Angle selectors require `deg`; the rendered `°` symbol
is not a wire unit. Percentage, dimensionless score, level, clock, active duration
and area-time remain distinct.

A compiler `QuantityUnitError` carries the resolved native `expectedUnit` and
`allowedUnits`. Only its matching, resolved `quantity-unit` correction item adds
these fields, at the exact short-alias reason/block/quantity/display location.
The original error string stays in `prompts[].correctionIssues`; no new persisted
schema defaults or proof fields are introduced. Historical v1–v5 prompts and
failed wire outputs retain their digests and units unchanged.


The program renders each complete numerical fact sentence before its qualitative
explanation. Opportunity and sunset reasons have a 600-character limit and
tradeoffs a 400-character limit. Overflow enters the existing shared correction
budget. The normalized `AIAnalysisSchema` continues to expose `reason: string`,
so fusion and all full-copy exits preserve the complete reasons.

Every normalized analysis carries optional `quantityProtocol` metadata with
versioned bindings, original references, semantic identities, original support
snapshots, assertions, rendered text and digests. New audits separately retain
`outputs[].wire`, decoded `output` and normalized `rendered`. Their digests are
`digest`, `decodedDigest` and `renderedDigest` respectively. `digest` remains the
SHA256 of the actual model wire. Unsafe output is suppressed before any rendered
audit data is saved. Historical audits keep absent optional fields absent.

Reader integration uses `migrateAnalysisQuantityReferences(ai, originalModels,
currentModels, originalSupport, currentSupport, map)` after migrating ordinary
references. The helper maps current selectors and preserves original statements
and proofs. `validateAnalysisQuantities` checks their original assertions against
current support. A changed value may retain an original bound that still holds.
An expired bound, changed exact value, changed statistic or ambiguous identity
invalidates the analysis. Remaining duration binds the fixed window and its
calculation meaning while its current remaining range changes with time.

Numeric claims carry their field and unit. `quantities.ts` builds typed support
records from the observer's actual samples and overlapping program facts. Records
keep the original value, field, unit, support interval, native statistic, source
IDs and program precision. Direct fraction retains its same-source/same-interval
horizontal-direct numerator and direct-plus-diffuse denominator. Unit conversion
and rounding operate on these scoped quantities, never a global list of digits.
Every component in the referenced window must support the claim. A coincidental
value in another point, time or field does not qualify, and a longer accumulation
cannot support an hourly rain claim.

## Historical prose and offline revalidation

Historical analyses retain their original free-text contract.
`quantity-phrases.ts` normalizes each text once with NFKC, then tokenizes clauses,
numbers, declared units, fields and clocks in that same coordinate system.
Chinese, ASCII and fullwidth sentence/comma/list punctuation isolate field scope;
decimal points and clock colons remain lexical content. A quantity can bind its
field on either side: `能见度约24.1公里` and `约24.1公里能见度` have the same typed
meaning. Adjacent conflicting fields, conflicting comparisons and unknown explicit
units fail. The lexer resolves numeral/unit overlap using a valid number and the
longest declared unit, including `二十五千米`. Unbound Chinese action counters
such as `一张` and `两侧` remain prose; declared weather or duration quantities
still require support. The analysis validator reuses these clauses and clocks.

Local field/value edges establish ownership before coordination. Independently
valued phrases retain their own fields in prefix, suffix and mixed orders.
Explicit shared predicates (`均/都/同为`) emit one claim per field, each requiring
support. `分别` pairs equally sized, ordered field/value lists and supports list
punctuation inside that predicate. Ambiguous lists and adjacent conflicting
fields fail. Qualitative predicates such as `且窗口短` leave a preceding duration
bound to its window. Domain/source modifiers, comparison and precision markers
retain their own phrase spans. `短波` identifies total shortwave radiation and
`档` identifies a level unit.

Reason validation receives applicable explicit facts, including factor facts.
An overlapping opportunity/window with a `sunset` reference may state the global
overall and peak levels. Window-qualified aggregate claims fail. Window total
and remaining durations keep their existing window bindings, and local weather
support keeps its existing field, point and time boundaries. Sunset's own reason
also supports aggregate `activeMinutes` as `activeDuration`, and
`colouredAreaMinutes` as `colouredAreaTime` in `sky-fraction*min`. Those metrics have
separate dimensions and support records. Existing sunset peak geometry and clock
support remains available in the sunset reason.

The supported prose grammar includes Arabic and ordinary positional Chinese
numbers, decimal `点`, `百分之`, declared units, `约/近`, and `不足/超过/至少/至多`
comparisons (including their explicit synonyms). Strict bounds compare original
values; rounded program facts must prove the bound over their precision interval.
Window duration comes from `range`; remaining duration comes only from a present
`remainingRange`. Ordinary duration shorthand rounds to the written unit's
precision: 1.86675 minutes supports `两分钟`, 13.813533 minutes supports
`不足十四分钟`, and 25.441133 minutes supports `约25分钟`. `恰好/精确/整` requires
exact equality from an unrounded value, and total and remaining durations cannot
support each other.
Historical bare native values such as `总短波约0` remain supported when the
field and following separator/predicate make the omitted native unit clear.
Unknown fields, incompatible units and unsupported numerical constructions fail
the same stable `analysis-unsupported-number` check.
`analysisChecks` is optional and records the last analysis semantic check that
actually ran. `checks` describes the body/foundation, which can pass after an
analysis failure; it does not establish analysis success. Old audits do not gain
this optional field when parsed, so their persisted digests remain unchanged.

The normal editor applies `journal-reader-finalization-v1` and records hashed
before/after edits. It removes production directions from reader prose, preserves
concrete negative instructions, and represents calculated golden phases as time
ranges rather than evidence of golden light. Known cache status codes become
specific Chinese source statements in public content; original codes remain in
model evidence. Historical responses retain
their actual v1/v2/v3/v4 identity. `decodePromptAliases` reads a saved response using
only its original `supportIndex`; old `sN` groups must never be interpreted using
new group numbers. Optional audit
`finalization` and `revalidation` fields retain source candidate/prompt/response
identities and current program digests without materializing fields in old audits.
The trusted editorial continuation graph reuses production nodes and the recorded
call/correction/deadline budget; it does not create another analysis allowance. Checks reject incomplete sections, invalid references,
inapplicable knowledge, inconsistent envelopes, unsafe prose and copy disclaimers.

`legacy-quantity-revalidation.ts` is a trusted offline entry for frozen v4
responses. `createLegacyQuantityManifest` binds the compressed artifact, original
prompt/input, raw and decoded response, supplied model projections and every
numerical span. `revalidateLegacyQuantityAnalysis` rechecks the manifest, original
source values and all reference/qualitative rules, returning the unchanged
analysis with per-reason differences and `providerCalls: 0`. Reviewed corrections
select six finite historical interpretations. Literal values, precision and
comparisons remain intact. Explicit area-time wording may use the historical
minute shorthand for sky-fraction-weighted time. Active duration remains a
separate quantity, and new rendering uses `天空比例·分钟`.

Production generation has no manual span-binding input. T09 keeps actual failed
runs and usage unchanged, stores offline revalidation separately, and selects the
earliest original response that passes all checks. Prompt/validator strata and
original run identities distinguish success rates and usage.

## Fusion, budget and calibration

`fuseJournalAnalysis` in `domain/photography/fusion` is pure. Initial parameters
are `journal-fusion-v2-uncalibrated`: physical deterministic weight `0.8`, physical
maximum adjustment `0.4` on the five-level scale; image-value deterministic weight
`0.35`, maximum adjustment `1.25`. Both scores contribute equally to ranking.
Unknown sunset stays null. Only eligible, unfinished, sufficiently long windows
enter main/waiting selection. Equal ranking scores use valid AI window preferences before the stable start/ID tie break. The versioned `windowDecisions` retain every window tradeoff, and all short/full exits reuse the unified main/waiting order. Weights and caps are executable and versioned;
T09 owns observational calibration and records a new parameter version.

`analyzeJournalEvidence(input, dependencies?)` is the fixed analysis-only service
for T09. It uses the same preparation, knowledge, model schema, prompt, lifecycle
guards and correction budget as the normal graph, without an editing call.
Successful results include the actual `outputs` and `analysisChecks` audit fields.
Persist the returned analysis once and replay `fuseJournalAnalysis` with complete
parameter objects. It accepts no observation labels. `JournalGenerationError.audit`
retains safe attempts/prompts/known usage when this service fails.

Each issue has at most three external calls: analysis, editing and one correction.
Formatting and semantic failures share that correction. There are no hidden
transport retries. Total deadline is 1,800,000 ms; the site service independently
enforces its configured single-call timeout, input/output limits and revocation.
Unknown observed model/effort or usage remains null. Failed calls preserve safe
T06 execution metadata when a provider result was received; no response means
usage remains unknown.

## T10 persistence adapter

1. `createGenerationStore({now, pool?})` supplies all strict schemas to T07.
2. `prepareJournalCheck(input)` creates the complete deterministic check artifact,
   compact projection and exact generation versions. Pass it to `completeCheck`.
3. Claim the resulting generation lease and call
   `executeLeasedJournalGeneration(store, lease, input)`. It maintains a heartbeat
   and checks token/fence during T06 dispatch authorization.
4. Success saves the candidate and independent audit atomically, then marks it
   checked/ready. Failure saves audit without a candidate. The caller owns retry
   policy and the final `publish` operation; this module does not publish.
5. `saveJournalGenerationResult` can save an already completed trusted result
   without repeating inference. It checks the stored weather and both model input
   hashes against the lease before saving. `getGenerationAnalysis(digest)` reads
   the full audit; normal edition reads carry only its digest.

## Proportionate verification

```sh
pnpm exec vitest run tests/unit/journal-generation.test.ts tests/unit/journal-input-budget.test.ts tests/unit/journal-spatial-validation.test.ts tests/unit/journal-quantity-phrases.test.ts tests/unit/journal-quantity-scope.test.ts
pnpm exec vitest run tests/unit/journal-quantity-protocol.test.ts tests/unit/journal-legacy-quantities.test.ts tests/unit/journal-applicability.test.ts
node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/test-workspace.mjs tests/contracts/journal-generation-store.test.ts
pnpm typecheck
```

The PostgreSQL suite requires an explicit isolated test database distinct from
main and creates/drops only its own schema. The authorized real probe is
`tests/fixtures/journal-generation/live.ts`; `--prepare` performs one-point public
weather loading and dry inference, while `--generate` uses the actual public
configuration/corpus. Evidence and complete reading outputs stay under
`/tmp/hikari-t08-live` by default, never in committed fixtures. Set
`HIKARI_JOURNAL_EVIDENCE_DIR` to a saved evidence directory for live, replay,
finalization and persistence fixtures. Offline `semantic-replay.ts` can verify
saved responses from that directory without model, weather or database calls.
A one-point probe records
the resulting spatial unknowns; it does not establish full spatial coverage.

`spatial-replay.ts OLUOL-2022-04-02` (or `OLDLR-2022-04-02`) verifies the frozen
calibration artifact/hash, original raw response decoding, original audit digest
compatibility, and each old citation's actual members. It then executes the full
normal graph against the saved complete weather with a mock provider. Run with
`node --conditions=react-server --import tsx tests/fixtures/journal-generation/spatial-replay.ts <case>`.
Append `ai-v3` or `ai-v4` for the explicitly frozen OLUOL case, or `ai-v5` for
the frozen OLDLR case. The v3 replay
confirms supported ratio/duration claims and preserves the true s133/s103 failures.
The v4 replay checks both complete original responses with their saved support
index, records typed quantity diagnostics, and confirms that their two quantity
false positives are resolved. Both run a complete three-call mock graph whose
second analysis uses the structured correction locations to repair a specific
fact; the v4 mock also keeps the two original numerical reasons unchanged.
Historical checks/audits retain their optional-field and digest identities.
The saved v6 replay reports describe prompt-v4 runs.
The OLDLR v5 replay retains the original 70-minute active-duration error and
three wrong-window references. It verifies the valid 80-minute active duration,
independent values, shared levels and explicitly referenced global levels. Its
normal three-call mock uses these combined expressions and repairs one deliberately
injected fact-reference error. All original response/audit hashes remain intact.
The new report lives under the evaluation cache's `T08A/journal-validator-v6`
directory, or `HIKARI_SPATIAL_REPLAY_DIR`; it refuses to overwrite a prior report.
It never updates T09 manifests, prompts, outputs, failures or independent labels.
Original mixed groups remain rejected even when diagnostics identify useful
members inside them. A normal new real analysis is separate T09 evidence.

`quantity-protocol-replay.ts <case> <series>` revalidates the six explicitly
frozen calibration runs, including `OLUOL-2022-05-02 ai-v6-recovery`. It records
legacy span manifests and unchanged original run metadata, verifies the upgraded
complete input envelopes, and exercises a full 209-point mock generation with
one correction. Its local static import closure is hashed before and after the
run, and a changed source invalidates the report. Set
`HIKARI_QUANTITY_REPLAY_DIR` to a fresh T08A cache directory. Reports use exclusive
creation and preserve original artifacts. The normal mock verifies complete
rendered quantity text and distinct raw, decoded and rendered audit digests.
