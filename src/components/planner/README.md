# Planner client

`/planner` is independent of the weather page and needs an authenticated workspace account for private data, but no model configuration for manual editing. All classes are prefixed `planner-`; the planner stylesheet is scoped independently of the homepage and fixed-page handbook. `PlannerWorkspace` owns account/configuration, the plan shelf and a mounted editor/collaboration spread.

## Successor integration

Pass a component through the `CollaborationPanel` prop of `PlannerWorkspace` (default `HistoryPanel`). `usePlanner()` exposes:

- `owner`, `accountGeneration`, `resourceGeneration`, `isCurrent(accountGeneration, resourceGeneration)` for every private asynchronous callback. Resource changes unmount plan-specific panel/editor state; changing the mobile side only hides its scroll container, preserving mounted state, inputs, selection and scroll.
- `editor`, `state.saved`, `state.draft`, `dirty`, `save()`. Use `editor.edit(draft => …)` for local changes. Never assign returned server content directly to an editor input.
- `selection` / `select({blockId,assetId,annotationId})` using stable domain IDs.
- `integrateExternal(baseSavedPlan, returnedPlan)` for history/Agent/library results. Capture `baseSavedPlan` before the request and retain that exact snapshot. The store merges with input typed during the request, exposes conflicts per property, and rejects integration while a save's outcome is unresolved. Await `save()`, then check `editor.dirty`, `editor.state.pending` and conflict state before starting a server mutation that requires a fully saved plan. Saving a request that was already in flight does not promise to flush later input.
- `config`, `refreshConfig()`, `refreshPlans()`, `refreshCurrent()`. Config GETs have request sequencing, account fencing and a nondecreasing version fence. Focus and payload-free cross-tab signals revalidate the actual session/config. No API Key is exposed by context.
- `uploads`: an account-scoped in-memory map of pending original files/metadata/operation identities by plan+section. This keeps a failed/interrupted upload retryable after switching plans in the same page. Switching accounts discards the map. It is deliberately not persisted in browser storage; reloading a page with pending files triggers the normal unsaved-work navigation prompt.

`EditorStore` separates the server snapshot, current draft and a frozen pending save. Only a successful response advances the saved snapshot. Edits made during a request survive its acknowledgment. Ambiguous network/5xx responses retry the same operation ID and payload, including after browser draft recovery. Other failures retain input and pause autosave. JSON object comparison is structural, including PostgreSQL JSONB key reordering. Conflict resolution is explicit per changed property and preserves independent edits. Unresolved choices are persisted with local recovery and remain blocked across reloads or later independent server revisions. Removing an image and its final annotations is one plan write; concurrent image deletion/new annotations becomes an actionable membership conflict.

Recovery JSON contains only plan content and save identities under `hikari:planner:draft:<owner>:<plan>`. Credentials never enter it. Logout/account changes dispose editors and clear previous-owner recovery. All JSON API requests use `no-store`; private images are fetched as authenticated no-store blobs and object URLs are revoked on unmount. The native image orientation and SVG surface share the same rendered dimensions, matching the server's EXIF-oriented model view.

## Verification

```sh
pnpm exec vitest run tests/unit/planner-editor-state.test.ts
pnpm exec eslint src/app/planner src/components/planner tests/unit/planner-editor-state.test.ts tests/e2e/planner-editor.spec.ts playwright.planner.config.ts --max-warnings=0
pnpm typecheck
```

Real API/browser checks use the existing disposable PostgreSQL database with migrations001–012 applied, an ephemeral32-byte credential ring and explicit `HIKARI_DATABASE_URL`. Do not point them at a user database. Set `HIKARI_APP_ORIGIN=http://localhost:3100`, then run:

```sh
pnpm exec playwright test tests/e2e/planner-editor.spec.ts --config playwright.planner.config.ts --workers=1
```

The dedicated config starts its own `.next-e2e` server bound to127.0.0.1 but accesses it through localhost: NextURL normalizes loopback hosts before same-origin checks. This does not relax production validation. The browser scenarios use real accounts, plans, original image decoding/storage, revisions and CAS. Upload network failure, a delayed response and a probe429 are explicitly browser-injected; no live model call or model-quality claim is made. The synthetic public-IP model configuration is stored/deleted to exercise settings without sending requests to that address. Screenshots are opt-in with `HIKARI_PLANNER_CAPTURE=<project-name>` so a successful visual check is not repeatedly captured.


## Collaboration and private records (T06b)

`/planner` now renders `CollaborativeWorkspace`, with mounted Agent/assessment/feedback/library/history panels. `NotificationCenter` sits above the plan shelf. Context adds `openPlan(id,assessmentId?)`, `createPlan()`, `reuseInNewPlan(entry)`, `targetAssessmentId`, `notificationEpoch`, `refreshNotifications()` and `lockNavigation(name,locked)`. Unsaved side forms and pending files block plan changes; navigation checks again after an awaited open/create so input typed while waiting survives. Mobile tabs hide mounted panels. Local plan drafts still use the accepted serialized EditorStore; the side panels retain their input in memory and warn before page navigation.

Agent selection and explicit write scope are independent. Applied/accepted plans go through captured-base integration; ambiguous operations retain UUID/payload. Older history cannot replace a newer turn, including acceptance in the same millisecond. A model configuration change clears obsolete AI retry state while preserving questions, feedback and history. Plan metadata generation can advance without a content version; `EditorStore.refreshMetadata` updates only that scheduling metadata and never equal-version content.

Assessment history and jobs support independent stable cursors and loading earlier pages, including notification target lookup. A scheduled claim requires matching saved plan/config/generation and current server effective state, not an unsaved toggle or a page of old jobs. The plan shelf shows actual per-plan unread counts. Manual rechecks stay distinct from automatic triggers; facts render Chinese labels, exact fields, source times, coverage, old/conflicting/missing values and known risks.

Feedback and library use the actual APIs for persistence. Model extraction creates candidates for explicit adoption. Source correction/deletion refreshes or removes derived records; dirty library forms retain their original base until the user explicitly resolves the remote difference. Record-specific pending uploads block switching feedback/library records, and successful upload still requires saving the record. Place/spot access confirmation is explicit, unknown coordinates/direction stay null, and condition controls map Chinese labels to trusted retrieval tags. Parent-place and assessment choices can load older records.

Additional verification:

```sh
HIKARI_TEST_DATABASE_URL=<disposable-test-url> pnpm exec vitest run tests/contracts/workspace-assessments.test.ts tests/contracts/workspace-assessment-pagination.test.ts tests/contracts/workspace-plans.test.ts tests/unit/planner-editor-state.test.ts tests/unit/planner-collaboration-state.test.ts --fileParallelism=false
pnpm exec playwright test tests/e2e/planner-collaboration.spec.ts --config playwright.planner.config.ts --workers=1
```

The collaboration browser fixture is an explicit isolated child-process bridge: it invokes the actual bounded Agent, assessment and feedback extraction services with injected model/fact transports, while ordinary CRUD uses real HTTP/PostgreSQL. It requires nonproduction and exact equality of HIKARI_DATABASE_URL/HIKARI_TEST_DATABASE_URL; it is never imported by production or exposed as an HTTP endpoint. Registration/configuration, selected pixels/tools, actual plan writes, acceptance/undo, concurrent manual edits, feedback→candidate→adoption→later citation→source correction, alerts, merge/spot reuse and no-Key history were exercised. This establishes local integration, not live-provider vision/text quality or deployed scheduling/mainland availability.
