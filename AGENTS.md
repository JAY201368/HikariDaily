# Repository guidance

## Start small

- Start with the user's current task and relevant code/tests. Read only the documentation needed to resolve a concrete uncertainty; no mandatory full-document preflight.
- [requirement.md](requirement.md) defines product goals; [spec.md](spec.md) holds detailed contracts. [docs/DESIGN_REFERENCE.md](docs/DESIGN_REFERENCE.md) describes the current visual experience. Code describes implementation, not permission to discard requirements. Latest explicit user instructions take precedence.
- Use [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) to locate modules, [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for commands/configuration, [docs/CURRENT.md](docs/CURRENT.md) for unfinished work, and [docs/DECISIONS.md](docs/DECISIONS.md) for durable rationale, all as needed.
- `docs/archive/` contains historical evidence, not active instructions. Do not read completed plans/logs by default or resume their task ledger. Search a specific archive only when current sources cannot answer the question. `.rgignore` excludes archives from ordinary ripgrep searches; use `rg --no-ignore <pattern> docs/archive/<specific-directory>` for deliberate retrieval.

## Change boundaries

- Inspect the worktree first. Preserve unrelated edits, `temp/refs/`, and reference assets. Keep `prototype/` independently runnable; its nested instructions apply only there. Formal code/assets live in `src/` and `public/` and must not depend on prototype fixture globals.
- Keep missing data null/unknown, product time `Asia/Shanghai`, and forecast/calculation/inference distinct. Fetch upstream weather only through server-side fixed provider boundaries; safely render user text and keep secrets server-side.
- Stage one is the core webpage. Real WeChat identity, subscription storage, sending and scheduling are stage two. Fixture data must be explicit and must never silently replace live failures.
- Prefer the smallest sufficient change. Routine tasks do not require task cards, workers, execution logs or new verification reports. Update current documents only when goals, architecture, durable decisions or unfinished work change; replace stale statements instead of appending iteration histories.
- Commit scoped completed work as local checkpoints, excluding unrelated edits, secrets, local references and test recordings. Push, deployment, publishing and paid services require explicit authorization. Preserve source/license metadata; public use rights remain unresolved where recorded.

## Proportionate verification

- L0 text/cosmetic: review the diff and run `git diff --check`; for documentation moves also check local paths/links. No tests/build/browser by default.
- L1 local behavior: directly relevant checks. L2 cross-component/stateful: targeted tests plus relevant typecheck/build. L3 security/critical flows: comprehensive relevant verification.
- Use browser/interactive checks only when visual correctness or runtime interaction is central, cheaper checks cannot establish correctness, or the user requests them. Do not inherit old browser matrices or full-suite requirements from archived task cards.
- Stop after sufficient evidence. Report what actually ran and any material failures/skips; historical or fixture checks do not establish current live coverage, licensing, shared-cache behavior or deployment readiness.
