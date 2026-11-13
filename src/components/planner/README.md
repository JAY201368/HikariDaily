# Planner client

The homepage owns `WorkspaceAccountProvider`; login/register/model settings are in its topbar and apply to newspaper, handbook, Agent and assessment. Manual planning needs an account but no model Key. `/planner` redirects to `/?notebook=open`.

## Book, pad and retained state

The current interface follows the user's hand-drawn design in [DESIGN_REFERENCE](../../../docs/DESIGN_REFERENCE.md#已确认的策划簿设计). The generated closed planner sits in the existing satchel, including an entry before a weather location is selected. Its dark green matte paper cover, cream sewn fold and blank facing pages share the `sewn-journal` assets recorded in [SOURCES](../../../public/objects/planner/SOURCES.md). The opening cover aligns with the measured reader, and horizontal leaves bend around the same fold while retaining the original editing stream. `EmbeddedNotebook` is mounted beside the replaceable imperative `PrototypeSheet`; weather updates cannot destroy the editor.

The central book displays two facing pages on wide layouts and one on narrow layouts. The left plan and spot catalogues search and scroll independently. Selecting a spot opens its full record in the central book; reuse is a separate explicit action. Assessment, scheduling, feedback, private materials and history live at the plan's end.

The independent top-bound pad opens as a nested native modal over a frosted backdrop, making the underlying book inert. Only Agent conversation and its selection/mode/write-scope settings appear there. Chronological prompts and replies paginate vertically. Closing the pad restores the book's stable text target, selection offsets, focus and page. Controllers, pending original files, request identities and editor state stay mounted during page turns and object closure. The initial cover transition temporarily gates hidden editing controls; reduced motion is immediate.

`paged-paper.tsx` derives page count from real CSS-column layout and DOM measurements, not character counts. Page positions never become plan versions or stored layout offsets. `paper-writing.tsx` keeps plaintext editing nodes mounted across columns, tracks composition input in the draft without rewriting the active IME node, and preserves selection offsets. Paste/drop remains plaintext. Explicit page navigation is independent of caret following, so an old caret cannot pull the reader back.

## Draft and collaboration boundary

`usePlanner()` supplies owner/resource generations, the editor, stable block/asset/annotation selection, configuration, upload recovery and resource refresh. Every private asynchronous callback checks its captured generation. Configuration reads retain the highest observed owner version; identity changes clear previous-owner private state. Sensitive account forms remount on closure, account mutations remain serialized in their provider, and native modal scroll locks/close events are fenced.

`EditorStore` separates `saved`, `serverDraft`, `draft`, `draftVersion`, `pendingStash` and the frozen explicit commit. `editor.edit()` only changes working content. `editor.stash()` captures the invoking action's content and serializes it after any earlier stash; the returned checkpoint supplies Agent, reuse and history operations. `integrateDraft()` merges their result with later input. Only explicit `save()` creates a complete version, starting atv1; identical saved content does not create another version. Never save implicitly before an auxiliary action. Assessment and feedback use the saved-version boundary, with a concrete first-save instruction forv0.

Property conflicts and saved-head drift retain both values for explicit choices; unresolved and ambiguous operations retain their identities across recovery. Recovery JSON is owner/plan scoped and contains no credentials. Payload-free identity/config invalidation is separate from ordinary `hikari:planner:records` updates, so draft or version writes do not regenerate paid newspaper advice. API contracts, migration014 and source/asset retraction are in the [server README](../../server/workspace/README.md#working-drafts-and-explicit-versions-t08a).

Private originals are authenticated no-store blobs. Upload retries preserve the original File, metadata and asset/operation identities. Four named icon tools sit above the rendered EXIF-oriented image; annotation points remain normalized to that exact image rectangle. Movement preserves shape at edges, resize is affine, and pointer cancellation, keyboard/touch, empty old notes and degenerate geometry have bounded handling. Caption/source/permission and independently editable annotations remain intact.

## Verification

Focused state/geometry checks:

```sh
pnpm exec vitest run tests/unit/planner-pagination-geometry.test.ts tests/unit/planner-editor-state.test.ts tests/unit/planner-collaboration-state.test.ts
```

The relevant browser files are `notebook-paged.spec.ts`, `planner-collaboration.spec.ts`, `planner-editor.spec.ts` and `notebook-embedded.spec.ts`, using `playwright.planner.config.ts`. Use an explicitly disposable PostgreSQL database, matching test/application database variables, an ephemeral credential ring, fixture source mode and `tests/fixtures/briefing-browser-preload.mjs`. When private dotenv files exist, run in an isolated source mirror without them; never substitute the user's database or model. Mirror-only dependency checks/Webpack settings must not change the repository's strict dependency configuration. Captures are local artifacts, not Git assets.

Actual local evidence and limits are recorded in [PROGRESS](../../../PROGRESS.md). Explicit model/fact transport injection exercises real services and persistence; it does not establish external provider quality or deployed scheduling/network readiness.
