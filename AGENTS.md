# Repository execution rules

## Current stage and authority

- The visual prototype is complete. The current stage is preparation for the formal core website; the production application has not been initialized.
- Before planning or editing, read `requirement.md`, `spec.md`, `docs/DEVELOPMENT.md` and `docs/DESIGN_REFERENCE.md`, plus instructions applicable to the edited directory.
- Latest explicit user instructions take precedence. Product goals come from `requirement.md`; planned production contracts come from `spec.md`. The visual baseline describes presentation and does not silently extend data/API/service scope.
- `docs/archive/visual-prototype/` contains historical documents, not active architecture, task cards or execution instructions. Do not resume its completed T01–T07 ledger or apply its prototype-only scope to the formal application.
- Before formal implementation, establish fresh production architecture, task DAG, progress, decisions and dispatch prompts from current requirements/spec. Keep that workflow separate from the archived prototype ledger. Do not claim planned work is implemented.

## Preservation and ownership

- Inspect the worktree first; preserve unrelated edits and reference assets. Never reset, broadly format, delete or commit unrelated files. Do not modify `temp/refs/`.
- Keep `prototype/` runnable as the visual reference. Formal application code must not replace its fixtures with live services or depend on prototype runtime globals.
- Main agent owns authoritative workflow/design documents and acceptance. Workers own only their assigned scope; they must preserve others' work and leave acceptance checkboxes to the main agent.
- When the spec-driven implementation loop is used, use one fresh dedicated worker per task, at most one implementation worker active. No recursive delegation or later task reuse. Start at or below `spec-worker-sol-high`; Astra requires the applicable explicit task-specific request or evidenced failure escalation. Follow the installed routing reference, and distinguish configured model/thinking from observed runtime metadata.
- Preserve the user's Git checkpoint preference: commit scoped accepted work; never include secrets, local reference material or unrelated changes. No push, deployment or publishing is implied by a local commit.

## Production boundaries

- First stage: mainland-China location selection, same-day24h data, multi-source normalization, photography analysis, three-genre advice, complete object experience and Serverless delivery. Real WeChat identity/subscription/storage/sending/scheduling belongs to stage two.
- Product time is `Asia/Shanghai`; preserve source/time/unit context, distinguish forecast/calculation/inference, keep missing values null/unknown, and do not infer visibility or pollutant concentration from AQI.
- Fetch upstream weather only through the formal server-side provider boundary specified in `spec.md`. Do not expose secrets or create an arbitrary URL proxy. User-entered text must be safely rendered.
- Fixed fixtures must be explicitly labelled; do not silently fall back to prototype data in production. Fixture tests do not validate live-service coverage, licensing, accuracy or delivery.
- Source/reference-derived image rights remain unverified for public deployment; retain provenance and verify or replace assets before publication.

## Commands and verification

- No production install/test/build/deploy commands exist yet. Establish and document them with the formal application foundation; do not invent passing checks.
- Prototype viewing and checks are documented in `prototype/README.md`; its nested instructions apply to prototype changes only.
- Documentation-only changes require link/path and diff checks; no browser/build suite is needed when runtime files are unchanged.
- Once production tooling exists, use the task's meaningful unit/contract/browser checks. Report exact commands, outcomes, skipped checks, limitations and contract/environment impacts. Do not equate mocked fixtures with real upstream validation.
