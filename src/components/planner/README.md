# Planner client (T06a)

`/planner` is independent of the weather page and needs an authenticated workspace account for private data, but no model configuration for manual editing. All classes are prefixed `planner-`; homepage/handbook code and global styles are unchanged. `PlannerWorkspace` owns account/configuration, the plan shelf and a mounted editor/collaboration spread.

## Successor integration

Pass a component as `PlannerWorkspace.CollaborationPanel` (default `HistoryPanel`). `usePlanner()` exposes:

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
