# T05 — Blank newsprint reverse surfaces

Status: worker handoff, **not accepted by main agent**. Date: 2026-10-22.

Configured profile: `worker`, fresh dedicated T05 agent. Model/thinking inherited from parent with no explicit override; this worker has no independent runtime model/thinking attestation. No delegation or work on later tasks.

## Scope and change

Read repository execution/design/workflow documents and the T05 card. T02's existing worn crease layers and two independent folding hinges are present; T03/T04 geometry is retained. Only newspaper reverse surfaces change.

- `prototype/app.js`: remove fabricated headline/body elements from first-fold reverse panels; make the shared second-fold/static-pocket reverse generator return empty paper.
- `prototype/styles.css`: remove the now-unused reverse headline/body/mini-line print rules, including mobile variants. Existing background texture, faint crease artwork, panel geometry, padding, borders and angle-dependent hinge shading remain.
- `prototype/check-folds.cjs`: retain all previous fold assertions; add assertions for six empty textured reverse surfaces (four first-fold panels, second-fold back and static pocket replica), retained first-fold wear, static replica visibility/inertness. Add mobile reverse and static pocket screenshots. No old assertions weakened or removed.
- `prototype/review/T05/VERIFICATION.md`, `prototype/review/T05/folds/`: current evidence. Older review outputs preserved.
- `PROGRESS.md`: append this unaccepted handoff only. No completion boxes changed.

No front content, fixture, assets, timeline, bag/watch/form behavior or production contract changed. No external calls or dependencies added.

## Exact checks

Run from `/Users/jay/Desktop/SE/课题/HikariDaily`:

```sh
node --check prototype/app.js
node --check prototype/check-folds.cjs
node prototype/check-local.cjs
PLAYWRIGHT_MODULE='/Users/jay/Desktop/SE/课题/photo-or-not/node_modules/playwright' CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' REVIEW_DIR='prototype/review/T05/folds' node prototype/check-folds.cjs
```

Results: both syntax checks exit 0; local check passes 26 references plus 24-hour/context/fixture regressions; focused fold check passes **80 checks**, Chrome **155.0.8059.85**, file://, zero page errors and zero HTTP(S) requests. Raw results, pixel comparisons and sampled transforms: [folds/results.json](folds/results.json).

## Acceptance evidence

| T05 acceptance | Evidence |
| --- | --- |
| No invented reverse headline/body/mini-lines | Six empty reverse DOM surfaces asserted at 1440×960, 1920×958 and 390×844; all are still textured. Visually inspected desktop `.200`/`.280`, mobile `.1300`/`.2200` where blank backs are exposed. |
| Warm-white paper texture and faint wear retained | Same local `paper-texture.webp`, `--paper-image` and `paper-crease-h.svg` remain; wear opacity `.68` asserted. Desktop `.200` shows the existing faint horizontal wear across the unprinted back. |
| Two folds and reverse remain coherent | Existing 180° endpoint, local hinge shade, transform reversal and inert/ID-free safety checks pass. Screenshots captured for all existing desktop keyframes plus mobile forward/reverse samples. Inspected 1440 `.180`/`.260`, reverse `.260`, mobile `.0825`/`.1750` and reverse `.1750`; midpoint edge-on geometry and returning surfaces remain coherent. |
| Front/onset preserved | Existing zero-angle full-paper and both-crease pixel registration checks pass at both desktop sizes (mean <1/255, every-channel delta ≤4/255), clone dimensions/crease parity retained. No front markup or styling edited. |
| Mobile/static/reduced coherent | Mobile native-size reading, reduced-mode readable original and no page overflow checks pass. All four manual/reduced static pocket samples assert empty textured inert paper and capture bag views. Inspected `1440x960-static-pocket-paper.png` and `390x844-reduced-static-pocket-paper.png`: exposed paper above pocket is blank. |

Selected visual evidence (all under `folds/`):

- [Desktop first-fold reverse](folds/1440x960-0.200.png), [desktop second-fold reverse](folds/1440x960-0.280.png)
- [1920 first-fold reverse](folds/1920x958-0.200.png), [1920 second-fold reverse](folds/1920x958-0.280.png)
- [Mobile first-fold back](folds/390x844-0.1300.png), [mobile second-fold back](folds/390x844-0.2200.png)
- [Desktop static pocket](folds/1440x960-static-pocket-paper.png), [mobile reduced pocket](folds/390x844-reduced-static-pocket-paper.png)

## Limits and impacts

Offline Chrome desktop/mobile touch emulation, not physical phone/Safari/Firefox certification. Reverse continuity is keyframe sampled and visually inspected, not every-frame proof. Tests exercise a fixed fixture and do not validate production weather or subscription services. Full aggregate/watch/slip suites were not rerun for this bounded paper-only task; main agent may run the final combined regression. Existing asset licensing/public-deployment limits remain. No blockers.
